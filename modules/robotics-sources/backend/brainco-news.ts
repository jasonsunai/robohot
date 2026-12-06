import { load } from "cheerio";
import { parseLooseDate } from "@aihot/backend/sources/dates";
import type { Candidate } from "@aihot/backend/sources/types";

export const BRAINCO_NEWS_URL = "https://www.brainco.cn/zh-CN/news/press-center";
/** Read literal Next Flight JSON strings, never execute publisher JavaScript. */
export function braincoNews(html: string): Candidate[] {
  const $ = load(html);
  const chunks = $("script").toArray().flatMap(el => {
    const match = /^self\.__next_f\.push\((\[[\s\S]*\])\)\s*;?$/.exec($(el).text().trim());
    if (!match) return [];
    try { const value = JSON.parse(match[1]!); return value[0] === 1 && typeof value[1] === "string" ? [value[1]] : []; }
    catch { return []; }
  }).join("");
  const marker = /"initialNewsList"\s*:\s*\[/.exec(chunks);
  if (!marker) throw new Error("BrainCo official news array is missing");
  const start = marker.index + marker[0].length - 1;
  let depth = 0, quoted = false, escape = false, records: unknown;
  for (let i = start; i < chunks.length; i++) {
    const ch = chunks[i];
    if (quoted) { if (escape) escape = false; else if (ch === "\\") escape = true; else if (ch === '"') quoted = false; }
    else if (ch === '"') quoted = true;
    else if (ch === "[") depth++;
    else if (ch === "]" && --depth === 0) { records = JSON.parse(chunks.slice(start, i + 1)); break; }
  }
  if (!Array.isArray(records)) throw new Error("BrainCo official news array is incomplete");
  const seen = new Set<string>();
  return records.flatMap(value => {
    const item = value as { documentId?: unknown; title?: unknown; time?: unknown } | null;
    if (!item || typeof item.documentId !== "string" || !/^[a-z0-9]+$/i.test(item.documentId) || typeof item.title !== "string" || !item.title.trim() || typeof item.time !== "string") throw new Error("Invalid BrainCo article identity or title");
    const publishedAt = parseLooseDate(item.time, "+08:00");
    if (!publishedAt) throw new Error("Invalid BrainCo article publication date");
    if (seen.has(item.documentId)) return [];
    seen.add(item.documentId);
    return [{ title: item.title.trim(), url: `https://www.brainco.cn/zh-CN/news/${item.documentId}`, publishedAt, raw: { dateText: item.time, dateField: "official initialNewsList.time", documentId: item.documentId } }];
  });
}

/** The site owner chose original full timestamps over the listing's calendar date (2026-10-15). */
export async function readBraincoNews(read: (url: string) => Promise<string>): Promise<Candidate[]> {
  const listed = braincoNews(await read(BRAINCO_NEWS_URL)).sort((a,b)=>b.publishedAt!.getTime()-a.publishedAt!.getTime()).slice(0,8);
  const articles: Candidate[] = [];
  for (const item of listed) {
    const $ = load(await read(item.url));
    let raw = $("meta[property='article:published_time']").attr("content");
    if (!raw) for (const el of $("script[type='application/ld+json']").toArray()) {
      try {
        const value = JSON.parse($(el).text());
        if (["Article","NewsArticle","BlogPosting"].includes(value["@type"]) && typeof value.datePublished === "string") { raw=value.datePublished; break; }
      } catch { /* Other structured blocks are not article timestamps. */ }
    }
    // Require a full, zoned timestamp; no inferred midnight or machine timezone.
    if (!raw || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw)) throw new Error(`BrainCo original timestamp is missing: ${item.url}`);
    const publishedAt = parseLooseDate(raw,"+08:00");
    if (!publishedAt) throw new Error(`Invalid BrainCo original timestamp: ${item.url}`);
    articles.push({...item,publishedAt,raw:{...(item.raw as object),dateText:raw,dateField:"original article publication timestamp",displayTimezone:"Asia/Shanghai"}});
  }
  return articles;
}
