import { sql } from "../db.ts";
import { listedStoryCondition } from "./scope.ts";
import { storyTexts } from "./story-text.ts";
import { englishStoryDetailIds } from "./story-detail-en.ts";
import { loadEnglishStories } from "./story-localizations.ts";
import type { StoryArchive } from "@aihot/contracts/site";

const PAGE_SIZE = 40;

/** One crawlable page of the same current events that Sitemap may list, without a recency cutoff. */
export async function loadStoryArchive(page: number, at = new Date(), lang: "zh-CN" | "en" = "zh-CN"): Promise<StoryArchive | null> {
  if (!Number.isSafeInteger(page) || page < 1) return null;
  const rows = await sql<{ id: number; public_id: string; total: number }[]>`
    SELECT id,public_id::text,count(*) OVER ()::int AS total FROM stories
    WHERE ${listedStoryCondition(at)}
    ORDER BY latest_at DESC NULLS LAST,id DESC ${lang === "en" ? sql`` : sql`LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`}`;
  if (lang === "en") {
    const ready = await englishStoryDetailIds(rows.map((row) => row.id), at);
    const available = rows.filter((row) => ready.has(row.id));
    const current = available.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    if (current.length === 0 && page > 1) return null;
    const [copies, texts] = await Promise.all([loadEnglishStories(current.map((row) => row.id), sql, at), storyTexts(current.map((row) => row.id), at)]);
    return { page, pageCount: Math.max(1, Math.ceil(available.length / PAGE_SIZE)), total: available.length,
      stories: current.flatMap((row) => {
        const copy = copies.get(row.id);
        return copy?.status === "ready" ? [{ publicId: row.public_id, title: copy.copy.title, at: texts.get(row.id)?.latest?.at.toISOString() ?? null }] : [];
      }) };
  }
  if (rows.length === 0 && page > 1) return null;
  const texts = await storyTexts(rows.map((row) => row.id), at);
  const total = rows[0]?.total ?? 0;
  return { page, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)), total,
    stories: rows.flatMap((row) => {
      const latest = texts.get(row.id)?.latest;
      return latest ? [{ publicId: row.public_id, title: latest.title, at: latest.at.toISOString() }] : [];
    }) };
}
