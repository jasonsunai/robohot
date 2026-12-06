import { createHash } from "node:crypto";
import { parseLooseDate } from "@aihot/backend/sources/dates";
import type { Candidate } from "@aihot/backend/sources/types";

export const AIMAGIC_LIST_URL = "https://www.aimagicrobot.com/api/iot-platform/website/list/open";
export const AIMAGIC_LIST_BODY = JSON.stringify({ dataTypeList: ["businessMovement", "activityReview", "industryInfo", "publicCharity"], page: { paged: true, offset: 0, pageSize: 100, pageNum: 1 } });
/** Public request format from the official BeWJvsZE.js frontend; no account credentials. */
export function aimagicHeaders(now: number) {
  const requestTime = String(now);
  const parts = ["ApiScr1234567890Id88", requestTime, "ApiScr1234567890Robot88"].map(s => [...s].reverse().join(""));
  parts.sort((a, b) => {
    const x = a[0]!.toLowerCase(), y = b[0]!.toLowerCase();
    return x !== y ? x.charCodeAt(0) - y.charCodeAt(0) : b.localeCompare(a);
  });
  return { requestTime, sign: createHash("md5").update(parts.join("")).digest("hex"), "content-type": "application/json" };
}
export function aimagicNews(response: unknown): Candidate[] {
  const result = response as { code?: number; data?: { list?: unknown[] } } | null;
  if (!result || result.code !== 200 || !Array.isArray(result.data?.list)) throw new Error("AIMagic newsroom returned an error or changed list structure");
  const seen = new Set<string>();
  return result.data.list.flatMap(value => {
    const item = value as { id?: unknown; title?: unknown; createTime?: unknown } | null;
    if (!item || typeof item.id !== "string" || !/^\d+$/.test(item.id) || typeof item.title !== "string" || !item.title.trim() || typeof item.createTime !== "string") throw new Error("Invalid AIMagic newsroom item");
    // Bg4ELIYE.js displays createTime as the article's publication day, not updateTime.
    const publishedAt = parseLooseDate(item.createTime, "+08:00");
    if (!publishedAt) throw new Error("Invalid AIMagic publication date");
    if (seen.has(item.id)) return [];
    seen.add(item.id);
    return [{ title: item.title.trim(), url: `https://www.aimagicrobot.com/aboutUs/newsCenter/${item.id}`, publishedAt, raw: { id: item.id, publicationDisplayField: "createTime", dateText: item.createTime } }];
  });
}
