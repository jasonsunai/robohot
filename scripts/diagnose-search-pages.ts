// Read-only HTTP evidence for the ten pages in the fixed Google exposure-loss sample.
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import * as cheerio from "cheerio";

const { values } = parseArgs({ options: {
  base: { type: "string", default: "https://robohot.news" },
  out: { type: "string", default: ".data/search-page-diagnostic.json" },
} });
const base = new URL(values.base!);
const checkedAt = new Date().toISOString();

async function read(url: string) {
  const started = performance.now();
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { "User-Agent": "RoboHot-SEO-Diagnostic/1.0" } });
    const html = await response.text();
    return { url, finalUrl: response.url, status: response.status, milliseconds: Math.round(performance.now() - started),
      contentType: response.headers.get("content-type"), xRobotsTag: response.headers.get("x-robots-tag"),
      cacheControl: response.headers.get("cache-control"), html };
  } catch (error) {
    return { url, milliseconds: Math.round(performance.now() - started), error: error instanceof Error ? error.message : String(error) };
  }
}

const sitemapResults = [await read(new URL("/sitemap.xml", base).href)];
const root = sitemapResults[0]!;
if (root.html?.includes("<sitemapindex")) {
  const xml = cheerio.load(root.html, { xml: true });
  for (const loc of xml("sitemap > loc").toArray()) {
    const url = new URL(xml(loc).text(), base);
    if (url.origin !== base.origin) throw new Error(`Sitemap origin differs: ${url.origin}`);
    sitemapResults.push(await read(url.href));
  }
}
const sitemapUrls = new Set(sitemapResults.flatMap((result) => result.html
  ? cheerio.load(result.html, { xml: true })("url > loc").toArray().map((node) => cheerio.load(node).text()) : []));
const pages = [];
const sampleUrls = [
  "/all?category=tip",
  "/?category=robo-models",
  "/all?tag=安全/对齐",
  "/topics/product-updates",
  "/story/fd839537-ab12-47d6-b3d2-ee7541d00386",
  "/all",
  "/",
  "/all?channel=firstParty&tag=评测/基准",
  "/topics/papers/page/3",
  "/story/49217d50-fe02-4ac4-8b8e-51c0efb6d238",
];
for (const sample of sampleUrls.map((url) => ({ url }))) {
  const original = new URL(sample.url);
  const result = await read(new URL(original.pathname + original.search, base).href);
  const { html, ...http } = result;
  if (!html) { pages.push(http); continue; }
  const $ = cheerio.load(html);
  $("script,style,noscript").remove();
  const main = $("main");
  const text = main.text().replace(/\s+/g, " ").trim();
  const links = main.find("a[href]").toArray().flatMap((node) => {
    const href = $(node).attr("href");
    if (!href) return [];
    const target = new URL(href, result.finalUrl ?? result.url);
    return target.origin === base.origin && target.pathname.startsWith("/story/") ? [target.href] : [];
  });
  pages.push({ ...http, title: $("title").text(), h1: $("h1").text(),
    canonical: $("link[rel='canonical']").map((_, node) => $(node).attr("href")).get(),
    robots: $("meta[name='robots']").map((_, node) => $(node).attr("content")).get(),
    mainTextCharacters: text.length, mainTextHash: createHash("sha256").update(text).digest("hex"),
    mainTextExcerpt: text.slice(0, 700), storyLinks: [...new Set(links)], inSitemap: sitemapUrls.has(result.url) });
}
const report = { checkedAt, base: base.href, scope: "public HTTP/SSR response evidence",
  sitemaps: sitemapResults.map(({ html, ...http }) => http), sitemapUrlCount: sitemapUrls.size, pages };
await mkdir(path.dirname(values.out!), { recursive: true });
await writeFile(values.out!, JSON.stringify(report, null, 2) + "\n");
console.log(`${pages.length} pages checked, ${sitemapUrls.size} sitemap URLs. Report: ${values.out}`);
if (pages.some((page) => "error" in page || page.status !== 200)) process.exitCode = 1;
