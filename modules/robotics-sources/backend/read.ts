// Site-specific public news data and APIs that need discovery or a frontend signature.
import { createHash } from "node:crypto";
import { credential } from "@aihot/backend/config";
import { guardedFetch } from "@aihot/backend/lib/http-fetch";
import { parseLooseDate } from "@aihot/backend/sources/dates";
import { embeddedJson } from "@aihot/backend/sources/json-list";
import type { Candidate } from "@aihot/backend/sources/types";
import { load } from "cheerio";
import { XMLParser } from "fast-xml-parser";
import { nuxtEntry } from "./nuxt.ts";
import { AIMAGIC_LIST_URL, AIMAGIC_LIST_BODY, aimagicHeaders, aimagicNews } from "./aimagic-news.ts";
import { readBraincoNews } from "./brainco-news.ts";
import { readScriptNews } from "./script-news.ts";
import { bearNews } from "./bear-news.ts";

export const BILIBILI_ACCOUNTS: Record<string, string> = {
  "unitree-wechat-bilibili": "521974986",
  "agibot-wechat-bilibili": "3494380742642452",
  "limx-dynamics-wechat-bilibili": "1172054289",
  "robotera-social": "3546561487309464",
  "guyuehome-wechat-bilibili": "386919562",
};
import { OFFICIAL_NEWS_CONNECTORS, readOfficialNews } from "./official-news.ts";

export const CONNECTORS = [...OFFICIAL_NEWS_CONNECTORS, "github-robotics-topic", "github-embodied-ai-topic", "open-robotics-github", "astribot", "fourier-intelligence", "guyuehome", "pku-epic-lab", "berkeley-autolab", "dyna-robotics", "crossdim-intelligence", "jaka-robotics", "boshi", "holiday-robotics", "bearrobotics", "aimagicrobot", "brainco", "lightwheel", "spirit-ai", "haribit", ...Object.keys(BILIBILI_ACCOUNTS)];
type Json = Record<string, unknown>;
export type ReadJson = (url: string, headers?: Record<string, string>, body?: string) => Promise<unknown>;

export const readJson: ReadJson = async (url, headers, body) => {
  const response = await guardedFetch(url, { headers, body, method: body ? "POST" : "GET", timeoutMs: 25_000, redirectPolicy: "same-origin" });
  if (response.status !== 200) throw new Error(`HTTP ${response.status} for ${new URL(url).hostname}`);
  try { return JSON.parse(response.text()); }
  catch { throw new Error(`Response is not JSON from ${new URL(url).hostname}`); }
};

function object(value: unknown): Json {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an API object");
  return value as Json;
}

function array(value: unknown): Json[] {
  if (!Array.isArray(value)) throw new Error("Expected an API list");
  return value.map(object);
}

function text(value: unknown): string { return typeof value === "string" ? value.trim() : ""; }

export async function readText(url: string): Promise<string> {
  const response = await guardedFetch(url, { timeoutMs: 25_000, redirectPolicy: "same-origin" });
  if (response.status !== 200) throw new Error(`HTTP ${response.status} for ${new URL(url).hostname}`);
  return response.text();
}

const LAB_PAGES: Record<string, string> = {
  "pku-epic-lab": "https://pku-epic.github.io/",
  "berkeley-autolab": "https://autolab.berkeley.edu/publications.shtml",
};

async function readPapers(id: string, read: (url: string) => Promise<string>): Promise<Candidate[]> {
  const $ = load(await read(LAB_PAGES[id]!));
  const ids = new Set<string>();
  $("a[href]").each((_i, a) => {
    const match = /^https?:\/\/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?$/.exec($(a).attr("href") ?? "");
    if (match) ids.add(match[1]!);
  });
  if (!ids.size) throw new Error("The official lab page has no arXiv paper links");
  // Discover identities from the lab, then read actual publication times from arXiv, never site mtime.
  const recent = [...ids].sort((a, b) => b.localeCompare(a)).slice(0, 30);
  const doc = new XMLParser().parse(await read(`https://export.arxiv.org/api/query?${new URLSearchParams({ id_list: recent.join(","), max_results: "30" })}`));
  if (!doc.feed) throw new Error("arXiv returned no Atom feed");
  const entries = doc.feed.entry ? Array.isArray(doc.feed.entry) ? doc.feed.entry : [doc.feed.entry] : [];
  return entries.flatMap((entry: Json) => {
    const match = /^https?:\/\/arxiv\.org\/abs\/(\d{4}\.\d{4,5})(?:v\d+)?$/.exec(text(entry.id));
    const title = text(entry.title).replace(/\s+/g, " "), publishedAt = parseLooseDate(text(entry.published));
    if (!match || !ids.has(match[1]!) || !title || !publishedAt) return [];
    return [{ title, url: `https://arxiv.org/abs/${match[1]}`, publishedAt, excerpt: text(entry.summary).replace(/\s+/g, " ").slice(0, 2000), raw: { arxivId: match[1] } }];
  }).sort((a: Candidate, b: Candidate) => b.publishedAt!.getTime() - a.publishedAt!.getTime());
}

export function astribotListingUrl(now = Date.now()): string {
  const from = "astribot-website-frontend", ti = String(Math.floor(now / 1000));
  // This public salt and signing format are published by the site's BkQq17LP frontend bundle.
  const sign = createHash("md5").update(`from=${from}&ti=${ti}&e99a18c428cb38d5f260853678922e03`).digest("hex");
  const query = new URLSearchParams({ from, ti, sign, pageNum: "1", pageSize: "30", labelId: "0" });
  return `https://website-backend.astribot.com/astribot-website/api/v1/news/list?${query}`;
}

function bilibiliListingUrl(mid: string, keys: Json, now = Date.now()): string {
  const key = [text(keys.img_url), text(keys.sub_url)].map(url => /\/([a-f0-9]{32})\./.exec(url)?.[1] ?? "").join("");
  if (key.length !== 64) throw new Error("Bilibili returned no WBI signing keys");
  // Format published at github.com/pskdje/bilibili-API-collect/docs/misc/sign/wbi.md.
  const order = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52];
  const mixin = order.map(i => key[i]).join("").slice(0, 32);
  const params: Record<string, string> = { mid, pn: "1", ps: "30", order: "pubdate", tid: "0", keyword: "", web_location: "1550101", platform: "web", wts: String(Math.floor(now / 1000)) };
  const query = Object.keys(params).sort().map(k => `${encodeURIComponent(k)}=${encodeURIComponent(params[k]!.replace(/[!'()*]/g, ""))}`).join("&");
  return `https://api.bilibili.com/x/space/wbi/arc/search?${query}&w_rid=${createHash("md5").update(query + mixin).digest("hex")}`;
}

export async function readConnector(id: string, options: { read?: ReadJson; readText?: (url: string) => Promise<string>; now?: number } = {}): Promise<Candidate[]> {
  const read = options.read ?? readJson;
  if (OFFICIAL_NEWS_CONNECTORS.includes(id)) return readOfficialNews(id, options.readText ?? readText);
  if (id === "aimagicrobot") return aimagicNews(await read(AIMAGIC_LIST_URL, aimagicHeaders(options.now ?? Date.now()), AIMAGIC_LIST_BODY));
  if (id === "lightwheel" || id === "spirit-ai" || id === "haribit") return readScriptNews(id, options.readText ?? readText);
  if (id === "brainco") return readBraincoNews(options.readText ?? readText);
  if (id === "bearrobotics") return bearNews(await (options.readText ?? readText)("https://www.bearrobotics.ai/news"));
  if (id === "holiday-robotics") {
    const readPage = options.readText ?? readText, base = "https://holiday-robotics.com/newsroom";
    const $ = load(await readPage(base));
    const src = $('script[type="module"][src^="/assets/index-"]').attr("src");
    if (!src) throw new Error("Holiday newsroom bundle is missing");
    const script = await readPage(new URL(src, base).href);
    // Read only the newsroom's literal cards. Never execute the publisher's JavaScript.
    const cards = [...script.matchAll(/\{id:(\d+),image:"\/newsroom\/[^"\\]+",title:("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'),date:"(\d{4}-\d{2}-\d{2})",url:"(https?:\/\/[^"\\]+)"\}/g)];
    if (!cards.length) throw new Error("Holiday returned no dated newsroom cards");
    return cards.flatMap(([, externalId, literal, day, url]) => {
      let quoted = literal!;
      if (quoted.startsWith("'")) {
        let inner = "";
        for (let i = 1; i < quoted.length - 1; i++) {
          const ch = quoted[i]!;
          if (ch === "\\") {
            const next = quoted[++i]!;
            inner += next === "'" ? "'" : `\\${next}`;
          } else inner += ch === '"' ? '\\"' : ch;
        }
        quoted = `"${inner}"`;
      }
      const title = text(JSON.parse(quoted)), publishedAt = parseLooseDate(day);
      return title && publishedAt ? [{ title, url: url!, publishedAt, raw: { externalId } }] : [];
    });
  }
  if (id === "jaka-robotics") {
    const data = object(nuxtEntry(await (options.readText ?? readText)("https://www.jaka.com/zh/news"), "newsList"));
    return array(object(data.newsData).rows).flatMap(row => {
      const title = text(row.title), publishedAt = parseLooseDate(text(row.releaseTime), "+08:00");
      if (!title || !publishedAt || !/^\d+$/.test(String(row.id))) return [];
      return [{ title, url: `https://www.jaka.com/zh/newsDetail/${row.id}`, publishedAt, excerpt: text(row.introduce) || null, raw: { externalId: row.id } }];
    });
  }
  if (id === "boshi") {
    const groups = array(nuxtEntry(await (options.readText ?? readText)("https://www.boshi.cn/intro/5?cid=37"), "introList"));
    const group = groups.flatMap(group => array(group.children)).find(group => String(group.key) === "37");
    if (!group) throw new Error("Boshi news group is missing");
    return array(group.dataContainer).flatMap(row => {
      // The public news cards display createTime as their date; it was checked against rendered cards.
      const title = text(row.title), publishedAt = parseLooseDate(text(row.createTime), "+08:00");
      if (!title || !publishedAt || row.type !== "content" || !/^\d+$/.test(String(row.id))) return [];
      const bodyText = load(text(row.contentHtml)).text().trim();
      return [{ title, url: `https://www.boshi.cn/news/${row.id}`, publishedAt, excerpt: bodyText.slice(0, 2000) || null,
        ...(bodyText ? { bodyText, bodyStatus: "ok" as const } : {}), raw: { externalId: row.id } }];
    });
  }
  if (id === "dyna-robotics") {
    const html = await (options.readText ?? readText)("https://www.dyna.co/news");
    const data = object(embeddedJson(html, { config: { mode: "html_json_key", jsonKey: "posts" } }));
    return array(data.posts).flatMap(row => {
      // cardDate is MM.DD.YY; its own four-digit year disambiguates the century.
      const day = /^(\d{2})\.(\d{2})\.(\d{2})$/.exec(text(row.cardDate)), year = text(row.year);
      const slug = text(row.id), title = text(row.name);
      const publishedAt = day && /^\d{4}$/.test(year) && year.endsWith(day[3]!) ? parseLooseDate(`${year}-${day[1]}-${day[2]}`, "-07:00") : null;
      if (!title || !/^[a-z0-9-]+$/.test(slug) || !publishedAt) return [];
      // Keep the site's explicit original URL, including its external media links.
      const href = text(row.href);
      if (!href || !/^(?:https?:\/\/|\/news\/)/.test(href)) return [];
      const url = new URL(href, "https://www.dyna.co").href;
      return [{ title, url, publishedAt, excerpt: text(row.description) || null, raw: { externalId: slug } }];
    });
  }
  if (id === "crossdim-intelligence") {
    const $ = load(await (options.readText ?? readText)("https://dexforce.com/media.html"));
    const cards = $(".news-list > a.item[href]").toArray();
    if (!cards.length) throw new Error("DexForce returned no news cards");
    const candidates = cards.flatMap(card => {
      const el = $(card), title = el.find("h3.t2").text().trim(), year = el.find(".time .t4").text().trim(), day = el.find(".time .t3").text().trim();
      const publishedAt = /^\d{4}$/.test(year) && /^\d{2}\.\d{2}$/.test(day) ? parseLooseDate(`${year}-${day.replace(".", "-")}`) : null;
      const url = new URL(el.attr("href")!, "https://dexforce.com/media.html").href;
      if (!title || !publishedAt || !["https://dexforce.com/news_detail.php?", "https://mp.weixin.qq.com/s"].some(prefix => url.startsWith(prefix))) return [];
      return [{ title, url, publishedAt }];
    });
    return candidates;
  }
  if (BILIBILI_ACCOUNTS[id]) {
    const mid = BILIBILI_ACCOUNTS[id]!;
    const cookie = credential("collectors", "BILIBILI_COOKIE");
    const headers = { Referer: `https://space.bilibili.com/${mid}`, ...(cookie ? { Cookie: cookie } : {}) };
    const nav = object(await read("https://api.bilibili.com/x/web-interface/nav", headers));
    const keys = object(object(nav.data).wbi_img);
    const result = object(await read(bilibiliListingUrl(mid, keys, options.now), headers));
    if (result.code !== 0) throw new Error(`Bilibili API rejected the list: ${String(result.code)} ${text(result.message).slice(0, 100)}`);
    return array(object(object(result.data).list).vlist).flatMap(row => {
      const title = text(row.title), bvid = text(row.bvid), seconds = Number(row.created);
      if (!title || !/^BV[\w]+$/.test(bvid) || !Number.isFinite(seconds) || seconds <= 0) return [];
      return [{ title, url: `https://www.bilibili.com/video/${bvid}`, publishedAt: new Date(seconds * 1000),
        author: text(row.author) || null, excerpt: text(row.description) || null, bodyStatus: "none" as const, raw: { bilibili: { mid, bvid } } }];
    });
  }
  if (LAB_PAGES[id]) return readPapers(id, options.readText ?? readText);
  if (id === "fourier-intelligence") {
    const result = object(await read("https://www.fftai.com/api/user/news/findPageByTypeList?typeList=1,2,3,4&pageNum=1&pageSize=30&enable=1&lang=zh_CN", { "Accept-Language": "zh_CN" }));
    if (result.success !== true) throw new Error(`Fourier API rejected the list: ${String(result.code)}`);
    return array(object(result.data).content).flatMap((row) => {
      const title = text(row.title), publishedAt = parseLooseDate(text(row.publishDate) || text(row.createTime), "+08:00");
      if (!title || !publishedAt || ![1, 2].includes(Number(row.contentType)) || row.id === undefined) return [];
      const profile = text(row.profile);
      if (row.contentType === 2 && !/^https?:\/\//.test(profile)) return [];
      const url = row.contentType === 2 ? profile : `https://www.fftai.com/fourier/article/${encodeURIComponent(String(row.id))}`;
      return [{ title, url, publishedAt, raw: { externalId: row.id } }];
    });
  }
  if (id === "guyuehome") {
    const result = object(await read("https://www.guyuehome.com/api/article/list", { "content-type": "application/x-www-form-urlencoded" },
      new URLSearchParams({ pageIndex: "1", pageSize: "30", classId: "", type: "0", sortType: "2" }).toString()));
    if (result.code !== 0) throw new Error(`Guyue API rejected the list: ${String(result.code)}`);
    return array(result.data).flatMap((row) => {
      const title = text(row.articleTitle), publishedAt = parseLooseDate(text(row.releaseDate), "+08:00"), articleId = text(row.articleId);
      if (!title || !publishedAt || !/^\d+$/.test(articleId) || row.isSoldout === true) return [];
      return [{ title, url: `https://www.guyuehome.com/detail?id=${articleId}`, publishedAt, excerpt: text(row.articleAbstract) || null, raw: { externalId: articleId } }];
    });
  }
  if (id === "astribot") {
    const result = object(await read(astribotListingUrl(options.now), { "Content-Language": "zh" }));
    const rows = array(object(result.data).items);
    return rows.flatMap((row) => {
      const title = text(row.title) || text(row.newsTitle);
      const publishedAt = typeof row.releaseTime === "number" ? new Date(row.releaseTime) : null;
      const newsId = row.newsId;
      if (row.state !== "RELEASE" || !title || !publishedAt || !Number.isFinite(publishedAt.getTime()) || newsId === undefined || newsId === null) return [];
      const link = text(row.appJumpUrl);
      const url = link.startsWith("https://mp.weixin.qq.com/") ? link : `https://www.astribot.com/news/${encodeURIComponent(String(newsId))}`;
      return [{ title, url, publishedAt, excerpt: text(row.newsSubTitle) || null, raw: { externalId: String(newsId) } }];
    });
  }
  if (!CONNECTORS.includes(id as typeof CONNECTORS[number])) throw new Error(`No connector for ${id}`);
  const token = credential("collectors", "GITHUB_TOKEN");
  const headers = { accept: "application/vnd.github+json", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const repositories = id === "open-robotics-github"
    ? array(await read("https://api.github.com/orgs/osrf/repos?type=public&sort=pushed&per_page=10", headers))
    : array(object(await read(`https://api.github.com/search/repositories?${new URLSearchParams({
      q: `topic:${id === "github-robotics-topic" ? "robotics" : "embodied-ai"}`, sort: "updated", order: "desc", per_page: "10",
    })}`, headers)).items);
  const candidates: Candidate[] = [];
  for (const repository of repositories) {
    const name = text(repository.full_name);
    if (!/^[\w.-]+\/[\w.-]+$/.test(name) || repository.fork === true || repository.archived === true) continue;
    const releases = array(await read(`https://api.github.com/repos/${name}/releases?per_page=3`, headers));
    for (const release of releases) {
      const publishedAt = parseLooseDate(text(release.published_at));
      const title = text(release.name) || text(release.tag_name), url = text(release.html_url);
      if (release.draft === true || !publishedAt || !title || !url.startsWith(`https://github.com/${name}/releases/`)) continue;
      candidates.push({ title: `${name}: ${title}`, url, publishedAt, excerpt: text(release.body) || null, raw: { github: { repository: name, releaseId: release.id } } });
    }
  }
  return candidates.sort((a, b) => b.publishedAt!.getTime() - a.publishedAt!.getTime());
}
