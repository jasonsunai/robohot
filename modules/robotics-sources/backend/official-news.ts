import { load } from "cheerio";
import { parseLooseDate, sourcePublicationTime } from "@aihot/backend/sources/dates";
import { identityKeyForUrl } from "@aihot/backend/lib/url";
import type { Candidate } from "@aihot/backend/sources/types";
import { literalRecords, field } from "./script-news.ts";

type Read = (url: string) => Promise<string>;
export const OFFICIAL_NEWS_CONNECTORS = ["aiman-stepfun-com", "aiman-guomaoreducer-com", "aiman-iflytek-com", "aiman-highpowertech-com", "vinmotion"];
const text = (v: unknown) => typeof v === "string" ? v.trim() : "";
const object = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("Official news object changed");
  return v as Record<string, unknown>;
};
const array = (v: unknown) => { if (!Array.isArray(v)) throw new Error("Official news list changed"); return v.map(object); };
const body = (html: string) => load(html).text().replace(/\s+/g, " ").trim();
function item(title: string, url: string, day: string, content: string, dateField: string, articleMediaCount = 0): Candidate {
  const publishedAt = parseLooseDate(day, "+08:00");
  if (!title || !publishedAt || (!content.trim() && !articleMediaCount)) throw new Error("Official news title, publication date or body missing");
  return { title, url, publishedAt, bodyText: content || null, bodyStatus: content ? "ok" : "none", excerpt: content.slice(0, 2000) || null, raw: { dateText: day, dateField, articleMediaCount } };
}

export function stepfunNews(script: string): Candidate[] {
  // Locate the literal article table by its schema, not a minifier's variable name. Never execute JS.
  const variable = /\b(\w+)\s*=\s*\[\{slug:"[^"\\]+",date:"\d{4}-\d{2}-\d{2}",dateLabel:/.exec(script)?.[1];
  if (!variable) throw new Error("StepFun official article table changed");
  return literalRecords(script, variable).map(record => {
    const slug = field(record, "slug"), title = field(record, "title"), date = field(record, "date");
    if (!/^[a-z0-9-]+$/.test(slug)) throw new Error("StepFun article identity changed");
    const paragraphs = [...record.matchAll(/\bmd:("(?:[^"\\]|\\.)*")/g)].map(m => JSON.parse(m[1]!) as string);
    return item(title, `https://www.stepfun.com/news/${slug}`, date, paragraphs.join("\n\n"), "official article.date (dateLabel on news page)");
  });
}
export function guomaoNews(data: unknown): Candidate[] {
  return array(object(data).list).map(row => {
    const id = text(row.id);
    if (!/^\d+$/.test(id)) throw new Error("Guomao article identity changed");
    // The newsTime frontend prints publishDate. createDate/updateDate are CMS maintenance times.
    const url = `https://www.guomaoreducer.com/#/newsDetail?type=${id}`;
    return { ...item(text(row.firmInfo), url, text(row.publishDate), body(text(row.content)), "official API publishDate (frontend newsTime)"),
      identityKey: identityKeyForUrl(url, { keepFragment: true })! };
  });
}
export function iflytekArticle(data: unknown, expectedId: string): Candidate {
  const response = object(data), row = object(response.data);
  if (response.flag !== true || response.code !== 0 || String(row.newId) !== expectedId) throw new Error("iFlytek official article response changed");
  return item(text(row.newTitle), `https://www.iflytek.com/news/${expectedId}`, text(row.newPublishTime), body(text(row.content)), "official API newPublishTime", load(text(row.content))("img[src],video[src],source[src]").length);
}
export function highpowerNews(html: string): Candidate[] {
  const $ = load(html), cards = $(".bnews-list > .artblock").toArray();
  if (!cards.length) throw new Error("Highpower news cards changed");
  return cards.map(card => {
    const el = $(card), link = el.find(".name a[href]").first(), title = link.text().trim();
    const dateText = el.find(".article-meta").first().text(), day = /\b(\d{2})\.(\d{2})\.(\d{4})\b/.exec(dateText);
    const publishedAt = day ? parseLooseDate(`${day[3]}-${day[2]}-${day[1]}`, "+08:00") : null;
    const url = new URL(link.attr("href") ?? "", "https://www.highpowertech.com").href;
    if (!title || !publishedAt || !/^https:\/\/www\.highpowertech\.com\/events\/(?:corporate-events\/)?blogart\d+$/.test(url)) throw new Error("Highpower article title, route or date changed");
    return { title, url, publishedAt, raw: { dateText: day![0], dateField: "official news card.article-meta (DD.MM.YYYY)" } };
  });
}
async function readVinMotionNews(read: Read): Promise<Candidate[]> {
  const base = "https://vinmotion.net";
  const $ = load(await read(`${base}/en/news/`));
  const paths = [...new Set($("a.link-arrow[href]").toArray().map(link => $(link).attr("href")!)
    .filter(path => /^\/en\/news\/[a-z0-9-]+\/$/.test(path)))].slice(0, 8);
  if (!paths.length) throw new Error("VinMotion official news links are missing");
  return Promise.all(paths.map(async path => {
    const url = `${base}${path}`;
    const $article = load(await read(url));
    const title = $article("h1#article-title").text().trim();
    const dateLabel = $article("header.motion-hero-copy > p").first().text().trim();
    // The English newsroom displays Vietnamese day/month/year dates, including ambiguous days.
    const date = /(\d{2})\/(\d{2})\/(\d{4})$/.exec(dateLabel);
    const day = date ? `${date[3]}/${date[2]}/${date[1]}` : null;
    const publishedAt = parseLooseDate(day, "+07:00");
    if (!title || !publishedAt) throw new Error(`VinMotion article title or date is missing: ${path}`);
    return { title, url, publishedAt, publicationTime: sourcePublicationTime(day, publishedAt, "+07:00") };
  }));
}

export async function readOfficialNews(id: string, read: Read): Promise<Candidate[]> {
  if (id === "vinmotion") return readVinMotionNews(read);
  if (id === "aiman-highpowertech-com") return highpowerNews(await read("https://www.highpowertech.com/events"));
  if (id === "aiman-stepfun-com") {
    const base = "https://www.stepfun.com", $ = load(await read(base + "/news"));
    const src = $('script[type="module"][src]').toArray().map(e => $(e).attr("src")!).find(s => { const u = new URL(s, base); return u.origin === base && /^\/assets\/index-[\w-]+\.js$/.test(u.pathname); });
    if (!src) throw new Error("StepFun entry script changed");
    return stepfunNews(await read(new URL(src, base).href));
  }
  if (id === "aiman-guomaoreducer-com") return guomaoNews(JSON.parse(await read("https://www.guomaoreducer.com/gmjs/api/operate/news?newsType=")));
  if (id === "aiman-iflytek-com") {
    const response = object(JSON.parse(await read("https://www.iflytek.com/iflytek-api-service/api/news/index-news")));
    if (response.flag !== true || response.code !== 0) throw new Error("iFlytek index news response changed");
    const rows: Candidate[] = [];
    for (const card of array(response.data).slice(0, 10)) {
      const articleId = String(card.newId);
      if (!/^\d+$/.test(articleId)) throw new Error("iFlytek article identity changed");
      const article = iflytekArticle(JSON.parse(await read(`https://www.iflytek.com/iflytek-api-service/api/news/news-detail?newsId=${articleId}`)), articleId);
      if (article.title !== text(card.newTitle) || article.publishedAt?.getTime() !== parseLooseDate(text(card.newPublishTime))?.getTime()) throw new Error("iFlytek listing and article disagree");
      rows.push(article);
    }
    return rows;
  }
  throw new Error(`No official news connector for ${id}`);
}
