import { load } from "cheerio";
import { sanitizeBody } from "./sanitize.ts";

/** Public article markup; a challenge or login response has neither the article title nor content. */
export function wechatArticle(html: string, url: string): { html: string; publishedAt: Date } | null {
  if (new URL(url).hostname !== "mp.weixin.qq.com") return null;
  const $ = load(html), content = $("#js_content"), title = $("#activity-name").text().trim();
  const seconds = /^\s*var\s+ct\s*=\s*["'](\d{10})["']\s*;/m.exec(html)?.[1];
  if (!title || !content.length || !seconds) return null;
  const publishedAt = new Date(Number(seconds) * 1000);
  if (!Number.isFinite(publishedAt.getTime())) return null;
  return { html: sanitizeBody(content.html() ?? "", url), publishedAt };
}
