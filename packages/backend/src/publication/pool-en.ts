// English all-items list and search. Candidate matching runs on English fields, then every result
// passes the same current-version and licence gate as English detail and machine endpoints.
import type { FeedItemSummary, EnglishPoolQuery, EnglishPoolResponse } from "@aihot/contracts/site";
import { sql, type Db } from "../db.ts";
import { ITEM_COLUMNS, ITEM_FROM, toFeedItemSummary, type ItemRow, categoryCondition, channelCondition, tagCondition } from "./items.ts";
import { englishFeedItems } from "./feed-localizations.ts";
import { englishItemStates } from "./localizations.ts";
import { queryEntityTag, withSearchCapacity } from "./pool.ts";
import { publicSourceName } from "./rules.ts";
import { listedCondition } from "./scope.ts";

const PAGE_SIZE = 40;
const SCAN_SIZE = 200;

export async function loadEnglishPool(query: EnglishPoolQuery, now = new Date()): Promise<EnglishPoolResponse> {
  const page = Math.min(Math.max(query.page, 1), 50);
  const q = query.q?.trim().slice(0, 200) || null;
  const terms = q?.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6) ?? [];
  const entityTag = q ? queryEntityTag(q) : null;
  const relevance = q !== null && query.tab === "relevance";
  const match = terms.reduce((condition, term) => sql`${condition} AND (
    strpos(lower(en.title), ${term}) > 0 OR strpos(lower(coalesce(en.summary, '')), ${term}) > 0
    ${relevance ? sql`OR (p.selected AND p.body_mode = 'full' AND s.site_fulltext AND (
      (a.language = 'en' AND left(coalesce(a.body_text, ''), 500) ~ '[A-Za-z]{2}'
        AND left(coalesce(a.body_text, ''), 500) !~ '[一-鿿ぁ-ゟ゠-ヿ가-힣]'
        AND strpos(lower(coalesce(a.body_text, '')), ${term}) > 0)
      OR (tr.complete AND tr.revision = a.revision AND strpos(lower(coalesce(tr.body_text, '')), ${term}) > 0)))` : sql``}
  )`, sql``);
  // A searched candidate can be pending or stale. Scan further until the requested page contains
  // 40 ready items, or the entire matching history has been checked.
  const run = async (db: Db) => {
    const ready: Array<{ id: string; timelineAt: string }> = [];
    let todayCount = 0;
    let offset = 0;
    const target = 2000;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    for (;;) {
      const rows = await db<{
        id: string; source_name: string; published_at: Date | null; timeline_at: Date; selected: boolean;
      }[]>`
        SELECT p.article_id AS id, s.name AS source_name, p.published_at, p.timeline_at, p.selected
        FROM publications p JOIN sources s ON s.id = p.source_id
        JOIN articles a ON a.id = p.article_id
        JOIN publication_localizations en ON en.article_id = p.article_id AND en.lang = 'en'
        LEFT JOIN translations tr ON tr.article_id = p.article_id AND tr.lang = 'en'
        WHERE ${listedCondition(now)} ${channelCondition(query.channel)} ${categoryCondition(query.category)} ${tagCondition(query.tag)}
          ${entityTag ? sql`AND (p.tags @> ${[entityTag]}::text[] OR (TRUE ${match}))` : match}
        ORDER BY ${relevance && terms.length ? sql`(
          CASE WHEN strpos(lower(en.title), ${terms[0]!}) > 0 THEN 6 ELSE 0 END
          + CASE WHEN strpos(lower(coalesce(en.summary, '')), ${terms[0]!}) > 0 THEN 3 ELSE 0 END
          + ${entityTag ? sql`CASE WHEN p.tags @> ${[entityTag]}::text[] THEN 10 ELSE 0 END` : sql`0`}
        ) DESC,` : sql``} p.timeline_at DESC, p.article_id DESC
        LIMIT ${SCAN_SIZE} OFFSET ${offset}`;
      const states = await englishItemStates(rows.map((row) => row.id), now, db);
      for (const row of rows) {
        const state = states.get(row.id);
        if (state?.status !== "ready") continue;
        ready.push({ id: row.id, timelineAt: row.timeline_at.toISOString() });
        if (new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(row.timeline_at) === today) todayCount++;
        if (ready.length >= target) break;
      }
      if (ready.length >= target || rows.length < SCAN_SIZE) break;
      offset += rows.length;
    }
    const start = (page - 1) * PAGE_SIZE;
    const pageIds = ready.slice(start, start + PAGE_SIZE).map(item => item.id);
    const rows = pageIds.length ? await db<ItemRow[]>`SELECT ${ITEM_COLUMNS} ${ITEM_FROM}
      WHERE p.article_id = ANY(${pageIds}::text[]) AND ${listedCondition(now)}` : [];
    const projected = await englishFeedItems(rows.map(row => toFeedItemSummary(row)), now, db);
    return { filters: { ...query, q, page, tab: relevance ? "relevance" as const : "time" as const },
      items: pageIds.flatMap(id => projected.has(id) ? [projected.get(id)!] : []), page,
      hasMore: ready.length > start + PAGE_SIZE, total: ready.length,
      pageCount: Math.max(1, Math.ceil(ready.length / PAGE_SIZE)), todayCount,
      freshness: now.toISOString() };
  };
  return q ? withSearchCapacity(run) : run(sql);
}
