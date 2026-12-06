import { credential } from "@aihot/backend/config";
import { sanitizeBody } from "@aihot/backend/content/sanitize";
import { collapseWhitespace, stripTags } from "@aihot/backend/lib/text";
import { normalizeUrl } from "@aihot/backend/lib/url";
import type { Candidate } from "@aihot/backend/sources/types";
import { load } from "cheerio";

export const WEMPRSS_ACCOUNTS = {
  "robotics-v2-092-wechat": { name: "CVer", biz: "MzUxNjcxMjQxNg==", feedId: "MP_WXS_3516712416" },
  "engineai-wechat": { name: "众擎机器人", biz: "Mzk0NjcwOTU3OQ==", feedId: "MP_WXS_3946709579" },
} as const;

type WeRssSource = keyof typeof WEMPRSS_ACCOUNTS;
type Account = (typeof WEMPRSS_ACCOUNTS)[WeRssSource];
type Json = Record<string, unknown>;
const PAGE_SIZE = 20;
const MAX_PAGES = 7;
const MAX_PAGE_BYTES = 12 * 1024 * 1024;

export function isWeRssSource(id: string): id is WeRssSource {
  return Object.hasOwn(WEMPRSS_ACCOUNTS, id);
}

function object(value: unknown): Json | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Json : null;
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function originalLink(raw: string, account: Account): string | null {
  const link = URL.parse(raw);
  if (!link || link.host !== "mp.weixin.qq.com" || !["https:", "http:"].includes(link.protocol) || link.username || link.password) return null;
  if (/^\/s\/[A-Za-z0-9_~-]+$/.test(link.pathname)) {
    // Older WeRSS emits the WeRead token verbatim. The original article link uses underscores.
    link.pathname = link.pathname.replaceAll("~", "_");
    return normalizeUrl(link.href);
  }
  if (link.pathname !== "/s" || link.searchParams.get("__biz") !== account.biz) return null;
  if (!["mid", "idx", "sn"].every(key => link.searchParams.get(key))) return null;
  return normalizeUrl(link.href);
}

function parseEntry(value: unknown, account: Account): Candidate {
  const entry = object(value);
  const id = str(entry?.id);
  const title = collapseWhitespace(str(entry?.title));
  const date = str(entry?.updated);
  const time = Date.parse(date);
  const url = originalLink(str(entry?.link), account);
  if (object(entry?.feed)?.id !== account.feedId || !id || !title || !url || !/(?:Z|[+-]\d\d:\d\d)$/i.test(date) || !Number.isFinite(time)) {
    throw new Error(`WeRSS returned an invalid article for ${account.name}`);
  }
  const publishedAt = new Date(time);
  const content = str(entry?.content);
  const excerpt = collapseWhitespace(stripTags(str(entry?.description))).slice(0, 2000);
  const bodyHtml = content ? sanitizeBody(content, url) : "";
  const bodyText = bodyHtml ? stripTags(bodyHtml.replace(/<\/p>|<br\s*\/?>/gi, "\n")).trim() : "";
  const $ = load(bodyHtml, null, false);
  const media = [...new Set($("img[src]").toArray().map(node => $(node).attr("src")!))]
    .filter(src => /^https?:\/\//i.test(src)).slice(0, 6).map(url => ({ kind: "image" as const, url }));
  const hasBody = !!(bodyText || media.length);
  return { title, url, publishedAt, publicationTime: publishedAt.toISOString(), language: "zh", excerpt: excerpt || null,
    bodyHtml: hasBody ? bodyHtml : null, bodyText: bodyText || null, bodyStatus: hasBody ? "ok" : "none", media,
    raw: { wemprss: { id } } };
}

async function readPage(url: URL, read: typeof fetch): Promise<Json> {
  // Only this fixed feed path uses the operator's private sidecar origin. A feed cannot redirect it.
  const response = await read(url, { redirect: "error", signal: AbortSignal.timeout(12_000) });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`WeRSS feed returned HTTP ${response.status}`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_PAGE_BYTES) {
        await reader.cancel();
        throw new Error("WeRSS feed page exceeded the response limit");
      }
      chunks.push(decoder.decode(chunk.value, { stream: true }));
    }
  } finally {
    reader.releaseLock();
  }
  const page = object(JSON.parse(chunks.join("") + decoder.decode()));
  if (!page) throw new Error("WeRSS feed returned an invalid document");
  return page;
}

/** WeRSS's JSON exporter reads its stored articles. Regenerate cached feed bytes for every poll. */
export async function readWeRss(id: WeRssSource, options: { baseUrl?: string; fetch?: typeof fetch; now?: number } = {}): Promise<Candidate[]> {
  const baseUrl = options.baseUrl ?? credential("collectors", "WEMPRSS_BASE_URL");
  const base = baseUrl ? URL.parse(baseUrl) : null;
  if (!base || !["http:", "https:"].includes(base.protocol) || base.username || base.password || base.pathname !== "/" || base.search || base.hash) {
    throw new Error("WEMPRSS_BASE_URL must be the origin of the private WeRSS service");
  }
  const account = WEMPRSS_ACCOUNTS[id];
  const cutoff = (options.now ?? Date.now()) - 7 * 86400000;
  const items = new Map<string, Candidate>();
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL(`/feed/${account.feedId}.json`, base);
    url.search = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE), ctype: "html", is_update: "true" }).toString();
    const data = await readPage(url, options.fetch ?? fetch);
    if (data.name !== account.name || !Array.isArray(data.items)) throw new Error(`WeRSS feed did not identify ${account.name}`);
    const entries = data.items.map(entry => parseEntry(entry, account));
    for (const entry of entries) items.set(entry.url, entry);
    // Read past the observation window. Retain the latest issue of low-volume accounts for checks.
    if (entries.length < PAGE_SIZE || entries.some(entry => entry.publishedAt!.getTime() < cutoff)) {
      if (!items.size) throw new Error(`WeRSS has no articles for ${account.name}`);
      return [...items.values()];
    }
  }
  throw new Error(`WeRSS feed for ${account.name} exceeded ${MAX_PAGES * PAGE_SIZE} recent articles`);
}
