import { englishFeedItems } from "./feed-localizations.ts";
// Topics: stable slugs in three groups (companies, directions, content forms), defined by the industry
// pack (industry/topics.json) and read from there when the process starts. Which reports a topic takes
// is one SQL predicate, `membership`: a direction or a form takes its tags; a company takes the reports
// it is a subject of, but not those that only mention it — among several subject companies, its name must
// appear in the Chinese or the original title. Lists and counts read the selected set one report per
// fact, as v1 and RSS do.
import type { CategoryKey } from "@aihot/contracts/taxonomy";
import type {
  Brand, TopicGroup, TopicGroupKey, TopicLink, TopicPage, TopicSummary, TopicsResponse,
} from "@aihot/contracts/site";
import { readFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "../config.ts";
import { sql, type Db } from "../db.ts";
import { ENTITIES } from "../editorial/vocabulary.ts";
import { cached, type Cached } from "../lib/cache.ts";
import { serverModules } from "../modules.ts";
import { ITEM_COLUMNS, ITEM_FROM, toFeedItemSummary, type ItemRow } from "./items.ts";
import { evidenceCondition, listedCondition, ownFactEvidenceCondition, seatedCondition, selectedCondition, storyReportCondition } from "./scope.ts";
import { englishItemStates } from "./localizations.ts";

export interface Topic {
  slug: string;
  name: string;
  group: TopicGroupKey;
  definition: string;
  /** Companies: the subject id (industry/taxonomy.ts ENTITIES). */
  entityId: string | null;
  /** Tags that put a report in the topic: a company's subject tag, a direction's or a form's tags. */
  tags: string[];
  /** Companies: a title naming the company by any of its names (a PostgreSQL regular expression). */
  pattern: string | null;
  /** Companies: what a whole search query may call it. */
  aliases: string[];
}

interface TopicFile {
  groups: TopicGroup[];
  topics: Array<{
    slug: string; name: string; group: TopicGroupKey; entityId?: string; aliases?: string[]; tags?: string[]; definition: string;
  }>;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const nameParts = (name: string) => name.split("/").map((s) => s.trim()).filter(Boolean);

/** Any name of the company: the topic's name and its parts, the subject's names. Latin names match as whole words. */
function titlePattern(name: string, entityId: string): string {
  const e = ENTITIES[entityId];
  const names = new Set([name, ...nameParts(name), ...(e ? [e.name, ...e.aliases, ...(e.otherNames ?? [])] : [])]);
  return `(?<![A-Za-z])(${[...names].map(escape).join("|")})(?![A-Za-z])`;
}

const file = JSON.parse(readFileSync(path.join(REPO_ROOT, "industry/topics.json"), "utf8")) as TopicFile;
const englishFile = JSON.parse(readFileSync(path.join(REPO_ROOT, "industry/topics.en.json"), "utf8")) as {
  groups: TopicGroup[];
  topics: Record<string, { name: string; definition: string }>;
};

export const TOPIC_GROUPS: TopicGroup[] = file.groups;

export const TOPICS: Topic[] = file.topics.map((t) => ({
  slug: t.slug,
  name: t.name,
  group: t.group,
  definition: t.definition,
  entityId: t.entityId ?? null,
  tags: t.entityId ? [`entity:${t.entityId}`] : (t.tags ?? []),
  pattern: t.entityId ? titlePattern(t.name, t.entityId) : null,
  aliases: t.entityId ? [t.slug, t.name, ...nameParts(t.name), ...(t.aliases ?? [])] : [],
}));

export function englishTopic(t: Topic): Pick<Topic, "name" | "definition"> {
  const translated = englishFile.topics[t.slug];
  if (translated) return translated;
  if (t.group !== "company" || !/^.+的机器人产品、模型、研究、融资、应用与合作动态。$/.test(t.definition)) {
    throw new Error(`Missing English topic copy: ${t.slug}`);
  }
  const name = t.name.split("/")[0]!.trim();
  return { name, definition: `Updates on ${name}'s robotics products, models, research, funding, applications, and partnerships.` };
}

export const ENGLISH_TOPIC_GROUPS = englishFile.groups;

const BY_SLUG = new Map(TOPICS.map((t, position) => [t.slug, { topic: t, position }]));

export function findTopic(slug: string): Topic | null {
  return BY_SLUG.get(slug)?.topic ?? null;
}

const position = (slug: string) => BY_SLUG.get(slug)?.position ?? Number.MAX_SAFE_INTEGER;

export function topicLinks(slugs: string[], lang: "zh-CN" | "en" = "zh-CN"): TopicLink[] {
  return slugs.map((s) => findTopic(s)).filter((t): t is Topic => !!t)
    .map((t) => ({ slug: t.slug, name: lang === "en" ? englishTopic(t).name : t.name }));
}

/** Stable browse links in the same order as the topic directory, without its counts or modules. */
export function topicBrowseLinks(lang: "zh-CN" | "en" = "zh-CN") {
  return TOPICS.map((t) => ({ slug: t.slug, name: lang === "en" ? englishTopic(t).name : t.name, group: t.group }));
}

/** One membership rule for topic discovery and a single topic's page and count. */
function topicMatch(tags: ReturnType<typeof sql>, pattern: ReturnType<typeof sql>) {
  return sql`p.tags && ${tags} AND (${pattern} IS NULL OR p.title ~* ${pattern} OR coalesce(p.original_title, '') ~* ${pattern}
    OR (SELECT count(*) FROM unnest(p.tags) AS e(tag) WHERE e.tag LIKE 'entity:%') = 1)`;
}

/**
 * The topics report `p` belongs to, in topic order: its tags meet the topic's and, for a company, the
 * title names it or it is the report's only subject company.
 */
export function topicMembership(topics: Topic[] = TOPICS) {
  const rows = topics.map((t) => ({ slug: t.slug, tags: t.tags, pattern: t.pattern, position: position(t.slug) }));
  return sql`ARRAY(
    SELECT t.slug FROM jsonb_to_recordset(${sql.json(rows)}::jsonb) AS t(slug text, tags text[], pattern text, position int)
    WHERE ${topicMatch(sql`t.tags`, sql`t.pattern`)}
    ORDER BY t.position)`;
}

/** Report `p` is in topic `t`; the tag overlap comes first, for the tags index. */
function inTopic(t: Topic) {
  const pattern: ReturnType<typeof sql> = t.pattern === null ? sql`NULL::text` : sql`${t.pattern}::text`;
  return topicMatch(sql`${t.tags}::text[]`, pattern);
}

// ---------------------------------------------------------------------------------------------------
// The selected set by topic, read in one pass and kept a minute (counts may lag by that much; the
// rows of a page are checked again when read).

/** A selected report in the topic index: the facts about it that the topic pages and their modules' parts read. */
export interface TopicMember {
  id: string;
  at: Date;
  /** When the selected report became visible. */
  released: Date;
  title: string;
  summary?: string | null;
  sourceName?: string;
  sourceUrl?: string;
  /** The topics it belongs to, in topic order. */
  topics: string[];
  originalTitle: string | null;
  category: CategoryKey | null;
  tags: string[];
  score: number | null;
  publishedAt: Date | null;
  /** Its source is a first-party one. */
  firstParty: boolean;
  /** The fact it reports, and that fact's subject, action and date when known. */
  factId: number | null;
  factSubject: string | null;
  factAction: string | null;
  factOccurredAt: Date | null;
  /** Earliest currently public selected evidence of the same fact, including replaced representatives. */
  factPublishedAt: Date | null;
  /** Whether its analysis found one event or several ("composite"). */
  scope: string | null;
  /** Its public story's id, when it belongs to one. */
  story: string | null;
}

interface SeatRow {
  summary: string | null;
  source_name: string;
  source_url: string;
  id: string;
  at: Date;
  released: Date;
  title: string;
  original_title: string | null;
  published_at: Date | null;
  fact_published_at: Date | null;
  tags: string[];
  score: number | null;
  first_party: boolean;
  category: CategoryKey | null;
  fact_id: number | null;
  fact_subject: string | null;
  fact_action: string | null;
  fact_occurred_at: Date | null;
  scope: string | null;
  story: string | null;
  topics: string[];
}

interface TopicIndex {
  at: Date;
  /** Each topic's reports, newest first. */
  bySlug: Map<string, TopicMember[]>;
  /** What each module's part of the topic pages computed with the index, by the module's name. */
  modules: Map<string, unknown>;
}

/** The full index or a bounded set of its candidates, with their current content and membership. */
async function readSeats(now: Date, ids?: string[], topics: Topic[] = TOPICS): Promise<TopicMember[]> {
  const rows = await sql<SeatRow[]>`
    WITH seats AS (
      SELECT p.article_id AS id, p.timeline_at AS at, p.visible_after AS released, p.title, p.summary, s.name AS source_name, p.url AS source_url, p.score, (s.tier = 'T1') AS first_party,
        p.category, p.original_title, p.published_at, p.tags, p.fact_id,
        f.subject AS fact_subject, f.action AS fact_action, f.occurred_at AS fact_occurred_at, a.output->>'scope' AS scope,
        st.public_id::text AS story, ${topicMembership(topics)} AS topics
      FROM publications p JOIN sources s ON s.id = p.source_id
      LEFT JOIN facts f ON f.id = p.fact_id
      LEFT JOIN analyses a ON a.id = p.analysis_id
      LEFT JOIN stories st ON st.id = p.story_id AND st.merged_into IS NULL
      WHERE ${seatedCondition(now)}
        ${ids ? sql`AND p.article_id = ANY(${[...new Set(ids)]}::text[])` : sql``}
    ), dates AS (
      SELECT p.fact_id, min(coalesce(p.published_at, p.timeline_at)) AS fact_published_at
      FROM publications p WHERE p.fact_id IN (SELECT fact_id FROM seats WHERE fact_id IS NOT NULL)
        AND ${selectedCondition(now)} AND ${ownFactEvidenceCondition()}
      GROUP BY p.fact_id
    )
    SELECT seats.*, dates.fact_published_at FROM seats LEFT JOIN dates ON dates.fact_id = seats.fact_id
    ORDER BY seats.at DESC, seats.id DESC`;
  return rows.map((r) => ({
    id: r.id, at: r.at, released: r.released, title: r.title, topics: r.topics,
    summary: r.summary, sourceName: r.source_name, sourceUrl: r.source_url,
    score: r.score, firstParty: r.first_party, category: r.category, factId: r.fact_id, story: r.story,
    originalTitle: r.original_title, publishedAt: r.published_at, factPublishedAt: r.fact_published_at, tags: r.tags,
    factSubject: r.fact_subject, factAction: r.fact_action, factOccurredAt: r.fact_occurred_at, scope: r.scope,
  }));
}

async function readIndex(now: Date): Promise<TopicIndex> {
  const members = (await readSeats(now)).filter((seat) => seat.topics.length > 0);
  const bySlug = new Map(TOPICS.map((t) => [t.slug, [] as TopicMember[]]));
  for (const seat of members) for (const slug of seat.topics) bySlug.get(slug)?.push(seat);
  const parts = serverModules().flatMap((m) => (m.topics?.page?.index ? [{ name: m.name, index: m.topics.page.index }] : []));
  return { at: now, bySlug, modules: new Map(await Promise.all(parts.map(async (p) => [p.name, await p.index(members, now)] as const))) };
}

const indexCache = cached(() => readIndex(new Date()), { freshMs: 60_000, maxStaleMs: 60_000 });

/** A given `now` reads afresh (tests, a clock other than this minute's). */
const topicIndex = (now?: Date) => (now ? readIndex(now) : indexCache.get());

const DAY = 86400_000;
const RECENT_DAYS = 30;
export const TOPIC_PAGE_SIZE = 20;

/** A company's initial, drawn as its mark. */
const monogram = (t: Topic): Brand => ({ src: null, monogram: t.name.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 1).toUpperCase(), raster: false });

/** Every company's mark, by its topic's slug. */
async function companyBrands(): Promise<Map<string, Brand>> {
  const companies = TOPICS.filter((t) => t.group === "company");
  const brands = new Map<string, Brand>(companies.map((t) => [t.slug, monogram(t)]));
  // The modules' marks over the monograms.
  for (const m of serverModules()) {
    if (!m.topics?.marks) continue;
    for (const [slug, mark] of Object.entries(await m.topics.marks())) if (brands.has(slug)) brands.set(slug, mark);
  }
  return brands;
}

const recentCount = (seats: TopicMember[], now: Date) => seats.filter((s) => s.at.getTime() > now.getTime() - RECENT_DAYS * DAY).length;

/** Thin topics keep their page but stay out of the sitemap and search engines. */
const isIndexable = (total: number, recent: number) => total >= 50 || (total >= 20 && recent > 0);

/** Reports to look at for a topic's newest one, in case the newest was withdrawn since the index was read. */
const LATEST_CANDIDATES = 3;

/** Find each topic's first still-public English edition, even when newer Chinese seats await translation. */
async function englishLatest(index: TopicIndex, topics: Topic[], at: Date): Promise<Map<string, { title: string; at: string }>> {
  const latest = new Map<string, { title: string; at: string }>();
  const offsets = new Map(topics.map((topic) => [topic.slug, 0]));
  let pending = topics.filter((topic) => index.bySlug.get(topic.slug)!.length > 0);
  while (pending.length > 0) {
    const candidates = new Map(pending.map((topic) => {
      const seats = index.bySlug.get(topic.slug)!;
      const offset = offsets.get(topic.slug)!;
      offsets.set(topic.slug, offset + 20);
      return [topic.slug, seats.slice(offset, offset + 20)] as const;
    }));
    const ids = [...new Set([...candidates.values()].flatMap((seats) => seats.map((seat) => seat.id)))];
    const [live, english] = await Promise.all([currentSeats(ids, at, topics), englishItemStates(ids, at)]);
    for (const topic of pending) {
      const seat = candidates.get(topic.slug)!.find((seat) => live.get(seat.id)?.topics.includes(topic.slug)
        && english.get(seat.id)?.status === "ready");
      if (seat) {
        const state = english.get(seat.id);
        if (state?.status === "ready") latest.set(topic.slug, { title: state.copy.title, at: seat.at.toISOString() });
      }
    }
    pending = pending.filter((topic) => !latest.has(topic.slug) && offsets.get(topic.slug)! < index.bySlug.get(topic.slug)!.length);
  }
  return latest;
}

/**
 * Recheck only the reports a page may name: withdrawals and corrections, including the title and
 * membership, take effect even while counts are cached.
 */
async function currentSeats(ids: string[], now: Date, topics: Topic[] = TOPICS): Promise<Map<string, TopicMember>> {
  if (ids.length === 0) return new Map();
  return new Map((await readSeats(now, ids, topics)).map((s) => [s.id, s]));
}

function summarize(t: Topic, seats: TopicMember[], now: Date, brands: Map<string, Brand>, live: Map<string, TopicMember>): TopicSummary {
  const recent = recentCount(seats, now);
  const latest = seats.slice(0, LATEST_CANDIDATES).map((s) => live.get(s.id)).find((s) => s?.topics.includes(t.slug));
  return {
    slug: t.slug,
    name: t.name,
    group: t.group,
    definition: t.definition,
    brand: brands.get(t.slug) ?? null,
    total: seats.length,
    recent,
    indexable: isIndexable(seats.length, recent),
    latest: latest ? { title: latest.title, at: latest.at.toISOString() } : null,
  };
}

export async function listTopicSummaries(lang: "zh-CN" | "en" = "zh-CN"): Promise<TopicsResponse> {
  const [index, brands] = await Promise.all([topicIndex(), companyBrands()]);
  const at = new Date();
  const [live, latestEn] = await Promise.all([
    lang === "en" ? Promise.resolve(new Map<string, TopicMember>())
      : currentSeats(TOPICS.flatMap((t) => index.bySlug.get(t.slug)!.slice(0, LATEST_CANDIDATES).map((s) => s.id)), at),
    lang === "en" ? englishLatest(index, TOPICS, at) : Promise.resolve(null),
  ]);
  return {
    groups: latestEn ? ENGLISH_TOPIC_GROUPS : TOPIC_GROUPS,
    topics: TOPICS.map((t) => {
      const summary = summarize(t, index.bySlug.get(t.slug)!, index.at, brands, live);
      if (!latestEn) return summary;
      return { ...summary, ...englishTopic(t), latest: latestEn.get(t.slug) ?? null };
    }),
  };
}

export interface TopicCount {
  slug: string;
  pages: number;
  indexable: boolean;
  /** When a report last appeared in the topic. */
  changedAt: Date | null;
}

/** For the sitemap and IndexNow: every topic's pages and when they last changed. */
export async function topicPageCounts(now?: Date): Promise<TopicCount[]> {
  const index = await topicIndex(now);
  return TOPICS.map((t) => {
    const seats = index.bySlug.get(t.slug)!;
    return {
      slug: t.slug,
      pages: Math.max(1, Math.ceil(seats.length / TOPIC_PAGE_SIZE)),
      indexable: isIndexable(seats.length, recentCount(seats, index.at)),
      changedAt: seats.reduce<Date | null>((m, s) => (!m || s.released > m ? s.released : m), null),
    };
  });
}

/** Sitemap page counts use the English ready set, which can have fewer pages than the shared seats. */
export async function englishTopicPageCounts(now = new Date()): Promise<TopicCount[]> {
  const index = await topicIndex(now);
  const ids = [...new Set(TOPICS.flatMap((topic) => index.bySlug.get(topic.slug)!.map((seat) => seat.id)))];
  const ready = new Set<string>();
  for (let start = 0; start < ids.length; start += 500) {
    const states = await englishItemStates(ids.slice(start, start + 500), now);
    for (const [id, state] of states) if (state.status === "ready") ready.add(id);
  }
  return TOPICS.map((topic) => {
    const seats = index.bySlug.get(topic.slug)!;
    const english = seats.filter((seat) => ready.has(seat.id));
    return {
      slug: topic.slug,
      pages: Math.max(1, Math.ceil(english.length / TOPIC_PAGE_SIZE)),
      // Topic introductions exist in both languages; the site's index threshold stays shared.
      indexable: isIndexable(seats.length, recentCount(seats, index.at)),
      changedAt: english.reduce<Date | null>((last, seat) => (!last || seat.released > last ? seat.released : last), null),
    };
  });
}

const poolCounts = new Map<string, Cached<number>>();

/** English pages paginate the current ready seats, so pending translations cannot create empty pages. */
async function englishReadySeats(seats: TopicMember[], topic: Topic, at: Date): Promise<TopicMember[]> {
  const ready: TopicMember[] = [];
  for (let start = 0; start < seats.length; start += 500) {
    const batch = seats.slice(start, start + 500);
    const ids = batch.map((seat) => seat.id);
    const [live, english] = await Promise.all([currentSeats(ids, at, [topic]), englishItemStates(ids, at)]);
    for (const seat of batch) if (live.get(seat.id)?.topics.includes(topic.slug)
      && english.get(seat.id)?.status === "ready") ready.push(seat);
  }
  return ready;
}

/** Every listed report of the topic, selected or not (收录). */
function poolTotal(t: Topic, now?: Date): Promise<number> {
  const read = async (at: Date) => (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM publications p WHERE ${listedCondition(at)} AND ${inTopic(t)}`)[0]?.n ?? 0;
  if (now) return read(now);
  let count = poolCounts.get(t.slug);
  if (!count) poolCounts.set(t.slug, (count = cached(() => read(new Date()), { freshMs: 60_000, maxStaleMs: 60_000 })));
  return count.get();
}

export async function loadTopicPage(slug: string, page: number, now?: Date, lang: "zh-CN" | "en" = "zh-CN"): Promise<TopicPage | null> {
  const topic = findTopic(slug);
  if (!topic || !Number.isInteger(page) || page < 1) return null;
  const index = await topicIndex(now);
  const seats = index.bySlug.get(slug)!;
  if (page > Math.max(1, Math.ceil(seats.length / TOPIC_PAGE_SIZE))) return null;
  const at = now ?? new Date();
  const readySeats = lang === "en" ? await englishReadySeats(seats, topic, at) : null;
  const pageCount = Math.max(1, Math.ceil((readySeats ?? seats).length / TOPIC_PAGE_SIZE));
  if (page > pageCount) return null;
  const ids = (readySeats ?? seats).slice((page - 1) * TOPIC_PAGE_SIZE, page * TOPIC_PAGE_SIZE).map((s) => s.id);
  // Reports read again before the page names them: the newest few, for the topic's latest one, and the
  // ones the modules' parts may name.
  const recheck = seats.slice(0, LATEST_CANDIDATES).map((s) => s.id);
  const parts = serverModules().flatMap((m) => {
    const part = m.topics?.page?.read({ topic, page, members: seats, index: index.modules.get(m.name), now: at });
    return part ? [{ name: m.name, ...part }] : [];
  });
  for (const part of parts) recheck.push(...part.recheck);
  const [rows, pool, brands, live] = await Promise.all([
    ids.length
      ? sql<ItemRow[]>`SELECT ${ITEM_COLUMNS} ${ITEM_FROM} WHERE p.article_id = ANY(${ids}::text[]) AND ${seatedCondition(at)} AND ${inTopic(topic)}
          ORDER BY p.timeline_at DESC, p.article_id DESC`
      : [],
    poolTotal(topic, now),
    companyBrands(),
    currentSeats(recheck, at, [topic]),
  ]);
  const groupName = TOPIC_GROUPS.find((g) => g.key === topic.group)?.name ?? "";
  const english = lang === "en" ? await englishItemStates([...new Set([...ids, ...recheck,
    ...(readySeats?.[0] ? [readySeats[0].id] : [])])], at) : null;
  const projected = english ? await englishFeedItems(rows.map(row => toFeedItemSummary(row)), at) : null;
  const summary = summarize(topic, seats, index.at, brands, live);
  const firstReady = readySeats?.[0];
  const firstState = firstReady ? english?.get(firstReady.id) : null;
  const latestEn = firstReady && firstState?.status === "ready"
    ? { title: firstState.copy.title, at: firstReady.at.toISOString() } : null;
  return {
    topic: english ? { ...summary, ...englishTopic(topic),
      latest: latestEn,
      groupName: ENGLISH_TOPIC_GROUPS.find((g) => g.key === topic.group)?.name ?? "", poolTotal: pool }
      : { ...summary, groupName, poolTotal: pool },
    modules: english ? {} : Object.fromEntries(parts.map((part) => [part.name, part.part(live)])),
    items: rows.flatMap(row => {
      const item = projected?.get(row.id) ?? (projected ? null : toFeedItemSummary(row));
      return item ? [item] : [];
    }),
    page,
    pageCount,
    pageSize: TOPIC_PAGE_SIZE,
  };
}

const STORY_TOPICS = 6;

/** The topics of a story's reports, most reports first. */
export async function topicsOfStory(storyId: number, now = new Date(), db: Db = sql): Promise<TopicLink[]> {
  const rows = await db<{ topics: string[] }[]>`
    SELECT DISTINCT ON (p.article_id) ${topicMembership()} AS topics
    FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id JOIN publications p ON p.article_id = fa.article_id
    JOIN sources s ON s.id = p.source_id
    WHERE f.story_id = ${storyId} AND ${evidenceCondition()} AND ${storyReportCondition(now)}
    ORDER BY p.article_id`;
  const reports = new Map<string, number>();
  for (const r of rows) for (const slug of r.topics) reports.set(slug, (reports.get(slug) ?? 0) + 1);
  const slugs = [...reports].sort(([a, x], [b, y]) => y - x || position(a) - position(b)).map(([slug]) => slug);
  return topicLinks(slugs.slice(0, STORY_TOPICS));
}
