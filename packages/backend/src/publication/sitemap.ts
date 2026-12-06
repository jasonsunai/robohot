// Sitemap from the same public metadata as pages. Process and HTTP caches share one five-minute
// deadline; a saved copy may bridge a restart only for the remainder of that original lifetime.
import { mkdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "../config.ts";
import { sql } from "../db.ts";
import { cached, SHARED_ONLY } from "../lib/cache.ts";
import { escapeXml } from "../lib/text.ts";
import { siteUrl } from "./links.ts";
import { listedStoryCondition, storyReportCondition } from "./scope.ts";
import { englishTopicPageCounts, topicPageCounts } from "./topics.ts";
import { serverModules, type SitemapEntry } from "../modules.ts";
import { englishItemStates } from "./localizations.ts";
import { englishStoryDetailIds } from "./story-detail-en.ts";
import { englishReportIndexRows } from "./report-localizations.ts";

const MAX_URLS = 45_000;
const TTL_MS = 5 * 60 * 1000;
const CACHE_FILE = path.join(config.dataDir, "sitemap-last.xml");

interface SitemapDocument { xml: string; expiresAt: number }

let lastGood: SitemapDocument | null = null;

type Entry = SitemapEntry;

async function collectChinese(at: Date): Promise<Entry[]> {
  const entries: Entry[] = [];
  const [latestDaily] = await sql<{ key: string | null; t: Date | null }[]>`SELECT max(key) AS key, max(generated_at) AS t FROM reports WHERE kind = 'daily'`;
  // These pages have no reliable modification timestamp; a selected item's timeline time does not
  // track their edits, withdrawals or expiring entries. Omit lastmod rather than invent freshness.
  entries.push(
    { loc: "/", changefreq: "hourly", priority: 1 },
    { loc: "/all", changefreq: "hourly", priority: 0.9 },
    { loc: "/daily", lastmod: latestDaily?.t, changefreq: "daily", priority: 0.9 },
    { loc: "/hot", changefreq: "hourly", priority: 0.9 },
    { loc: "/daily/archive", lastmod: latestDaily?.t, changefreq: "daily", priority: 0.7 },
    { loc: "/weekly", changefreq: "weekly", priority: 0.7 },
    { loc: "/monthly", changefreq: "monthly", priority: 0.6 },
    { loc: "/topics", changefreq: "daily", priority: 0.7 },
    // The modules' pages, between the content pages and the site's own.
    ...serverModules().flatMap((m) => m.sitemap?.pages ?? []),
    { loc: "/agent", changefreq: "weekly", priority: 0.7 },
    { loc: "/about", changefreq: "monthly", priority: 0.5 },
    { loc: "/terms", changefreq: "monthly", priority: 0.4 },
    { loc: "/privacy", changefreq: "monthly", priority: 0.4 },
    { loc: "/changelog", changefreq: "weekly", priority: 0.5 },
  );
  const reports = await sql<{ kind: string; key: string; generated_at: Date }[]>`SELECT kind, key, generated_at FROM reports ORDER BY kind, key DESC`;
  for (const r of reports) entries.push({ loc: `/${r.kind}/${r.key}`, lastmod: r.generated_at, changefreq: r.kind === "daily" ? "never" : "monthly", priority: r.kind === "daily" ? 0.6 : 0.6 });
  for (const t of await topicPageCounts(at)) {
    if (!t.indexable) continue;
    entries.push({ loc: `/topics/${t.slug}`, lastmod: t.changedAt, changefreq: "daily", priority: 0.6 });
    for (let p = 2; p <= t.pages; p++) entries.push({ loc: `/topics/${t.slug}/page/${p}`, lastmod: t.changedAt, changefreq: "weekly", priority: 0.3 });
  }
  // Stories with listed evidence of their own; pages that only gather reports grouped elsewhere (imported
  // story levels, regrouped history) or only mention facts are reachable but not listed.
  const stories = await sql<{ public_id: string; latest_at: Date | null }[]>`
    SELECT public_id::text, latest_at FROM stories WHERE ${listedStoryCondition(at)}
    ORDER BY latest_at DESC NULLS LAST, id DESC`;
  for (const s of stories) entries.push({ loc: `/story/${s.public_id}`, lastmod: s.latest_at, changefreq: "daily", priority: 0.5 });
  for (const m of serverModules()) if (m.sitemap?.entries) entries.push(...(await m.sitemap.entries()));
  const items = await sql<{ id: string; t: Date }[]>`
    SELECT p.article_id AS id, p.updated_at AS t FROM publications p JOIN sources s ON s.id = p.source_id
    WHERE ${storyReportCondition(at)} AND p.indexable
    ORDER BY p.timeline_at DESC, p.article_id DESC`;
  for (const it of items) entries.push({ loc: `/items/${it.id}`, lastmod: it.t, changefreq: "monthly", priority: 0.5 });
  return entries;
}

function render(entries: Entry[]): string {
  const body = entries
    .map((e) => {
      const parts = [`<loc>${escapeXml(siteUrl(e.loc))}</loc>`];
      if (e.lastmod) parts.push(`<lastmod>${e.lastmod.toISOString()}</lastmod>`);
      if (e.changefreq) parts.push(`<changefreq>${e.changefreq}</changefreq>`);
      if (e.priority !== undefined) parts.push(`<priority>${e.priority}</priority>`);
      return `<url>\n${parts.join("\n")}\n</url>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

async function build(at: Date): Promise<string> {
  const entries = await collectChinese(at);
  return entries.length > MAX_URLS ? renderIndex([{ lang: "zh", entries }]) : render(entries);
}

async function collectEnglish(at: Date): Promise<Entry[]> {
  const entries: Entry[] = [
    { loc: "/en", changefreq: "hourly", priority: 1 },
    { loc: "/en/all", changefreq: "hourly", priority: 0.9 },
    { loc: "/en/hot", changefreq: "hourly", priority: 0.9 },
    { loc: "/en/topics", changefreq: "daily", priority: 0.7 },
    { loc: "/en/about", changefreq: "monthly", priority: 0.5 },
    { loc: "/en/agent", changefreq: "monthly", priority: 0.5 },
    { loc: "/en/changelog", changefreq: "weekly", priority: 0.5 },
  ];
  for (const topic of await englishTopicPageCounts(at)) {
    if (!topic.indexable) continue;
    entries.push({ loc: `/en/topics/${topic.slug}`, lastmod: topic.changedAt, changefreq: "daily", priority: 0.6 });
    for (let page = 2; page <= topic.pages; page++) entries.push({ loc: `/en/topics/${topic.slug}/page/${page}`,
      lastmod: topic.changedAt, changefreq: "weekly", priority: 0.3 });
  }
  for (const kind of ["daily", "weekly", "monthly"] as const) {
    const issues = await englishReportIndexRows(kind, 2_147_483_647, at);
    const latestKeys = await sql<{ key: string }[]>`SELECT key FROM reports WHERE kind = ${kind} ORDER BY key DESC LIMIT 400`;
    const latest = new Set(latestKeys.map((row) => row.key));
    if (issues.some((issue) => latest.has(issue.key))) {
      entries.push({ loc: `/en/${kind}`, changefreq: kind === "daily" ? "daily" : kind, priority: 0.7 });
    }
    if (kind === "daily" && issues.length > 0) entries.push({ loc: "/en/daily/archive", changefreq: "daily", priority: 0.6 });
    for (const issue of issues) entries.push({ loc: `/en/${kind}/${issue.key}`, changefreq: "never", priority: 0.6 });
  }
  const stories = await sql<{ id: number; public_id: string; latest_at: Date | null }[]>`
    SELECT id, public_id::text, latest_at FROM stories WHERE ${listedStoryCondition(at)}
    ORDER BY latest_at DESC NULLS LAST, id DESC`;
  const readyStories = await englishStoryDetailIds(stories.map((story) => Number(story.id)), at);
  for (const story of stories) if (readyStories.has(Number(story.id))) {
    entries.push({ loc: `/en/story/${story.public_id}`, lastmod: story.latest_at, changefreq: "daily", priority: 0.5 });
  }
  const items = await sql<{ id: string; t: Date }[]>`
    SELECT p.article_id AS id, p.updated_at AS t FROM publications p JOIN sources s ON s.id = p.source_id
    WHERE ${storyReportCondition(at)} AND p.indexable
    ORDER BY p.timeline_at DESC, p.article_id DESC`;
  for (let start = 0; start < items.length; start += 500) {
    const batch = items.slice(start, start + 500);
    const states = await englishItemStates(batch.map((item) => item.id), at);
    for (const item of batch) if (states.get(item.id)?.status === "ready") {
      entries.push({ loc: `/en/items/${item.id}`, lastmod: item.t, changefreq: "monthly", priority: 0.5 });
    }
  }
  return entries;
}

function renderIndex(groups: Array<{ lang: "zh" | "en"; entries: Entry[] }>): string {
  const shards = groups
    .flatMap(({ lang, entries }) => Array.from({ length: Math.ceil(entries.length / MAX_URLS) }, (_, i) =>
      `<sitemap><loc>${escapeXml(siteUrl(`/sitemap-${lang}-${i + 1}.xml`))}</loc></sitemap>`))
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${shards}\n</sitemapindex>\n`;
}

/** After the English gate opens, a fresh index splits both languages into 45,000-URL shards. */
export async function bilingualSitemapIndex(at = new Date()): Promise<string> {
  const [zh, en] = await Promise.all([collectChinese(at), collectEnglish(at)]);
  return renderIndex([{ lang: "zh", entries: zh }, { lang: "en", entries: en }]);
}

export async function bilingualSitemapShard(lang: "zh" | "en", page: number, at = new Date()): Promise<string | null> {
  if (!Number.isInteger(page) || page < 1) return null;
  const entries = lang === "zh" ? await collectChinese(at) : await collectEnglish(at);
  const start = (page - 1) * MAX_URLS;
  return start < entries.length ? render(entries.slice(start, start + MAX_URLS)) : null;
}

const rebuilding = cached(refreshSitemap, SHARED_ONLY);

export function loadSitemap(): Promise<SitemapDocument> {
  if (lastGood && lastGood.expiresAt > Date.now()) return Promise.resolve(lastGood);
  return rebuilding.get();
}

async function refreshSitemap(): Promise<SitemapDocument> {
  try {
    const at = Date.now();
    const xml = await build(new Date(at));
    lastGood = { xml, expiresAt: at + TTL_MS };
    await mkdir(path.dirname(CACHE_FILE), { recursive: true });
    // The file's timestamp preserves the same deadline when another process loads it after restart.
    await writeFile(CACHE_FILE, xml).then(() => utimes(CACHE_FILE, new Date(at), new Date(at))).catch(() => {});
    return lastGood;
  } catch (error) {
    if (lastGood && lastGood.expiresAt > Date.now()) return lastGood;
    const saved = await Promise.all([readFile(CACHE_FILE, "utf8"), stat(CACHE_FILE)]).catch(() => null);
    if (saved && saved[1].mtimeMs + TTL_MS > Date.now()) {
      return (lastGood = { xml: saved[0], expiresAt: saved[1].mtimeMs + TTL_MS });
    }
    throw error;
  }
}
