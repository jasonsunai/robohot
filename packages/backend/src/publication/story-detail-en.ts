import type { EnglishStoryDetail } from "@aihot/contracts/site";
import { sql, type Db } from "../db.ts";
import { englishItemStates } from "./localizations.ts";
import { loadEnglishStories, loadEnglishStory } from "./story-localizations.ts";
import { compositeCondition, evidenceCondition, storyReportCondition } from "./scope.ts";
import { publicSourceName } from "./rules.ts";
import { storyActivity } from "./stories.ts";
import { heatSeries } from "../events/hot.ts";
import { relatedEvidence, RELATED_MIN_REPORTS } from "../events/related.ts";
import { topicsOfStory, topicLinks } from "./topics.ts";

interface Member {
  story_id: number;
  id: string;
  fact_id: number;
  fact_public_id: string;
  source_id: string;
  source_name: string;
  first_party: boolean;
  selected: boolean;
  role: string;
  at: Date;
}

async function englishStoryMembers(storyIds: number[], now: Date, tx: Db): Promise<Member[]> {
  if (!storyIds.length) return [];
  return tx<Member[]>`
    SELECT DISTINCT ON (f.story_id, p.article_id) f.story_id, p.article_id AS id,
      f.id AS fact_id, f.public_id::text AS fact_public_id,
      s.id AS source_id, s.name AS source_name, (s.tier = 'T1') AS first_party,
      p.selected, CASE WHEN ${compositeCondition()} THEN 'mention' ELSE fa.role END AS role,
      coalesce(p.published_at, p.discovered_at) AS at
    FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id
    JOIN publications p ON p.article_id = fa.article_id JOIN sources s ON s.id = p.source_id
    WHERE f.story_id = ANY(${storyIds}::bigint[]) AND ${storyReportCondition(now)}
    ORDER BY f.story_id, p.article_id, (fa.role = 'primary') DESC, (fa.role <> 'mention') DESC, f.id`;
}

function membersReady(rows: Member[], states: Awaited<ReturnType<typeof englishItemStates>>) {
  return rows.some((row) => row.role !== "mention") && rows.every((row) => states.get(row.id)?.status === "ready");
}

/** Sitemap readiness uses the detail's current evidence gates without building charts, topics or related events. */
export async function englishStoryDetailIds(storyIds: number[], now = new Date(), db: Db = sql): Promise<Set<number>> {
  const stories = await loadEnglishStories(storyIds, db, now);
  const readyIds = storyIds.filter((id) => stories.get(id)?.status === "ready");
  const rows = await englishStoryMembers(readyIds, now, db);
  const ids = [...new Set(rows.map((row) => row.id))];
  const states: Awaited<ReturnType<typeof englishItemStates>> = new Map();
  for (let start = 0; start < ids.length; start += 500) {
    for (const [id, state] of await englishItemStates(ids.slice(start, start + 500), now, db)) states.set(id, state);
  }
  const members = new Map<number, Member[]>();
  for (const row of rows) {
    const id = Number(row.story_id);
    if (!members.has(id)) members.set(id, []);
    members.get(id)!.push(row);
  }
  return new Set(readyIds.filter((id) => membersReady(members.get(id) ?? [], states)));
}

/** Keep the Chinese relationship order, but link only to English details whose members are ready. */
async function englishRelatedStories(storyId: number, now: Date, tx: Db): Promise<EnglishStoryDetail["related"]> {
  const linked = await tx<{ id: number; public_id: string; relation: "storyline" | "related" }[]>`
    SELECT st.id, st.public_id::text, l.relation FROM story_links l JOIN stories st ON st.id = l.other_id
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE valid) AS reports, bool_and(valid) AS unchanged
      FROM ${relatedEvidence(sql`l.story_id`, sql`l.other_id`, now)} evidence
    ) support ON l.relation = 'related'
    WHERE l.story_id = ${storyId} AND st.merged_into IS NULL
      AND (l.relation <> 'related' OR support.unchanged IS NOT FALSE OR support.reports >= ${RELATED_MIN_REPORTS})
      AND EXISTS (
      SELECT 1 FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id
      JOIN publications p ON p.article_id = fa.article_id JOIN sources s ON s.id = p.source_id
      WHERE f.story_id = st.id AND ${evidenceCondition()} AND ${storyReportCondition(now)}
    ) ORDER BY st.latest_at DESC NULLS LAST, st.id DESC LIMIT 40`;
  if (!linked.length) return [];
  const members = await tx<{ story_id: number; article_id: string }[]>`
    SELECT DISTINCT f.story_id, p.article_id FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id
    JOIN publications p ON p.article_id = fa.article_id JOIN sources s ON s.id = p.source_id
    WHERE f.story_id = ANY(${linked.map((story) => story.id)}::bigint[])
      AND ${storyReportCondition(now)}`;
  const states = await englishItemStates([...new Set(members.map((row) => row.article_id))], now, tx);
  const byStory = new Map<number, string[]>();
  for (const row of members) byStory.set(row.story_id, [...(byStory.get(row.story_id) ?? []), row.article_id]);
  const related: EnglishStoryDetail["related"] = [];
  for (const story of linked) {
    const ids = byStory.get(story.id);
    if (!ids?.length || ids.some((id) => states.get(id)?.status !== "ready")) continue;
    const state = await loadEnglishStory(story.id, tx, now);
    if (state.status !== "ready") continue;
    related.push({ publicId: story.public_id, title: state.copy.title, relation: story.relation });
    if (related.length === 8) break;
  }
  return related;
}

/** A merged, stale or partly untranslated event has no English public detail. */
export async function loadEnglishStoryDetail(storyId: number, now = new Date(), db?: Db): Promise<EnglishStoryDetail | null> {
  const read = async (tx: Db): Promise<EnglishStoryDetail | null> => {
    const state = await loadEnglishStory(storyId, tx, now);
    if (state.status !== "ready") return null;
    const rows = await englishStoryMembers([storyId], now, tx);
    const states = await englishItemStates(rows.map((row) => row.id), now, tx);
    if (!membersReady(rows, states)) return null;
    const copies = rows.map((row) => states.get(row.id));
    const reports = rows.map((row, index) => {
      const copy = copies[index];
      return {
        id: row.id,
        title: copy?.status === "ready" ? copy.copy.title : "",
        summary: copy?.status === "ready" ? copy.copy.summary : null,
        source: { name: publicSourceName(row.source_name), firstParty: row.first_party },
        publishedAt: row.at.toISOString(), selected: row.selected,
      };
    });
    const ordered = rows.map((row, index) => ({ row, report: reports[index]! }))
      .sort((a, b) => b.row.at.getTime() - a.row.at.getTime() || a.row.id.localeCompare(b.row.id));
    const primary = ordered.filter((entry) => entry.row.role !== "mention");
    if (!primary.length) return null;
    const facts = new Map<number, typeof ordered>();
    for (const entry of primary) facts.set(entry.row.fact_id, [...(facts.get(entry.row.fact_id) ?? []), entry]);
    const developments = [...facts.values()].map((entries) => ({
      factId: entries[0]!.row.fact_public_id,
      title: entries[0]!.report.title,
      firstReportAt: entries.at(-1)!.row.at.toISOString(),
      reportCount: entries.length, representative: entries[0]!.report,
    }));
    const latestAt = primary[0]!.row.at;
    const age = now.getTime() - latestAt.getTime();
    const heat = await heatSeries(storyId, now, 7, tx);
    const topics = topicLinks((await topicsOfStory(storyId, now, tx)).map((topic) => topic.slug), "en");
    const related = await englishRelatedStories(storyId, now, tx);
    const activity = await storyActivity(storyId, now, tx);
    const [meta] = await tx<{ digest_updated_at: Date | null }[]>`SELECT digest_updated_at FROM stories WHERE id = ${storyId}`;
    return {
      display: { whyHot: activity, latestReport: { id: primary[0]!.report.id }, digestUpdatedAt: state.copy.digest ? meta?.digest_updated_at?.toISOString() ?? null : null },
      publicId: (await tx<{ public_id: string }[]>`SELECT public_id::text FROM stories WHERE id = ${storyId}`)[0]!.public_id,
      title: state.copy.title, summary: state.copy.summary, digest: state.copy.digest,
      status: age < 24 * 3600_000 ? "active" : age < 72 * 3600_000 ? "watching" : "settled",
      reportCount: ordered.length, sourceCount: new Set(rows.map((row) => row.source_id)).size,
      firstReportAt: primary.at(-1)!.row.at.toISOString(), latestAt: latestAt.toISOString(),
      latest: primary[0]!.report.title,
      reports: ordered.map((entry) => entry.report), developments,
      heat: heat.map((point) => ({ hour: point.hour.toISOString(), heat: point.heat, participants: point.participants })),
      officialReports: primary.filter((entry) => entry.row.first_party).slice(0, 12).map((entry) => entry.report),
      topics, related,
    } satisfies EnglishStoryDetail;
  };
  if (db) return read(db);
  return sql.begin(async (tx) => {
    await tx`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
    return read(tx);
  });
}
