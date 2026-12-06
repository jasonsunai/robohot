import { load } from "cheerio";
import { parseLooseDate } from "@aihot/backend/sources/dates";
import type { Candidate } from "@aihot/backend/sources/types";

const STRING = '"(?:[^"\\\\]|\\\\.)*"';

/** The official newsroom publishes literal cards inside drawNewsTable; never execute its script. */
export function bearNews(html: string): Candidate[] {
  const $ = load(html);
  const script = $("script").toArray().map(el => $(el).text())
    .find(text => /drawNewsTable\s*\(/.test(text) && text.includes('"en-news-root"'));
  if (!script) throw new Error("Bear newsroom literal table is missing");
  if (/getElementById\("en-news-root"\)\s*,\s*\[\s*\]/.test(script)) return [];
  const pattern = new RegExp(`\\{\\s*date:\\s*(${STRING}),\\s*text:\\s*(${STRING}),\\s*href:\\s*(${STRING}),?\\s*\\}`, "g");
  const table = /getElementById\("en-news-root"\)\s*,\s*\[([\s\S]*?)\]\s*\)/.exec(script)?.[1];
  if (table === undefined) throw new Error("Bear newsroom card structure changed");
  const matches = [...table.matchAll(pattern)];
  if (table.replace(pattern, "").replace(/[\s,]/g, "")) throw new Error("Bear newsroom card structure changed");
  if (!matches.length) throw new Error("Bear newsroom card structure changed");
  const seen = new Set<string>();
  return matches.flatMap(([, date, headline, href]) => {
    const dateText = JSON.parse(date!), title = JSON.parse(headline!).trim(), url = JSON.parse(href!);
    const publishedAt = parseLooseDate(dateText);
    if (!title || !publishedAt || !/^https?:\/\//.test(url)) throw new Error("Bear newsroom card has invalid title, URL or publication date");
    if (seen.has(url)) return [];
    seen.add(url);
    return [{ title, url, publishedAt, raw: { dateText, dateField: "official drawNewsTable.date", listingUrl: "https://www.bearrobotics.ai/news" } }];
  });
}
