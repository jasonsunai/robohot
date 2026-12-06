import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { startWebServer, type WebServer } from "./web-server.ts";
import { articleLd, reportLd, siteUrl, topicLd } from "../app/lib/seo.ts";
import type { ReportDetail } from "@aihot/contracts/site";
import { chromium } from "@playwright/test";

let web: WebServer;
let englishOpen = true;
let storyEnglishReady = true;
let reportEnglishReady = true;
let topicSecondEnglishReady = false;
let adminAuthorized = false;
const api = createServer((req, res) => {
  const url = new URL(req.url!, "http://api.local");
  res.setHeader("Content-Type", "application/json");
  if (url.pathname === "/api/site/meta") return res.end(JSON.stringify({ changelogVersion: "seo-fixture" }));
  if (url.pathname === "/api/site/changelog") return res.end(JSON.stringify({ latestVersion: "seo-fixture", releases: [
    { date: "2026-10-17", time: "12:49", kind: "更新", title: url.searchParams.get("lang") === "en" ? "Expanded sources" : "扩充信源", body: ["A site update"] },
  ] }));
  if (url.pathname === "/api/site/reports/daily/2026-10-31") {
    if (url.searchParams.get("lang") === "en" && !reportEnglishReady) {
      res.statusCode = 404;
      return res.end(JSON.stringify({ code: "not_found" }));
    }
    const english = url.searchParams.get("lang") === "en";
    const citation = { itemId: "item-1", title: english ? "Robot launch" : "机器人发布", summary: english ? "A robot launched." : "机器人已发布。",
      sourceName: "Robot Lab", sourceUrl: "https://example.com/source", firstParty: true, available: true, otherSources: 2, followUp: "2026-10-30" };
    return res.end(JSON.stringify({ kind: "daily", key: "2026-10-31", issueNumber: 2,
      title: url.searchParams.get("lang") === "en" ? "Robotics daily" : "机器人日报", generatedAt: "2026-10-31T08:00:00Z",
      lead: null, leadItemId: null, overview: null, highlights: [citation], sections: [{ label: english ? "Products" : "产品", summary: null, items: [citation] }], flashes: [],
      cover: { url: "https://example.com/cover.jpg", width: 1200, height: 800, caption: english ? "Robot launch" : "机器人发布" },
      metrics: {}, readingMinutes: 1, prev: null, next: null }));
  }
  if (url.pathname === "/api/site/reports/daily/navigation/2026-10-31") {
    return res.end(JSON.stringify({ items: [{ key: "2026-10-31", issueNumber: 2, title: "机器人日报", count: 0 }] }));
  }
  if (url.pathname === "/api/site/reports/daily") return res.end(JSON.stringify({ kind: "daily", items: url.searchParams.get("lang") === "en"
    ? [{ key: "2026-10-31", title: "Robotics daily", count: 2, issueNumber: 2 }]
    : [{ key: "2026-10-31", title: "机器人日报", count: 2, issueNumber: 2 }, { key: "2026-10-30", title: "旧中文日报", count: 1, issueNumber: 1 }] }));
  if (url.pathname === "/api/site/topics") {
    const english = url.searchParams.get("lang") === "en";
    return res.end(JSON.stringify({ groups: [
      { key: "company", name: english ? "Companies and products" : "公司与产品", blurb: "" },
      { key: "field", name: english ? "Technology areas" : "技术方向", blurb: english ? "Explore technology areas." : "浏览技术方向。" },
      { key: "genre", name: english ? "Content types" : "内容形态", blurb: "" },
    ], topics: [{ slug: "example-robotics", name: "Example Robotics", group: "company", definition: "", brand: null,
        total: 1, recent: 1, indexable: true, latest: null },
      { slug: "motion-control", name: english ? "Motion control" : "运动控制", group: "field",
        definition: english ? "Robot motion and balance." : "机器人运动与平衡。", brand: null,
        total: 50, recent: 5, indexable: true, latest: { title: english ? "A robot learns to balance" : "机器人学会平衡", at: "2026-10-17T00:00:00Z" } }] }));
  }
  if (url.pathname === "/api/site/topics/motion-control") {
    const english = url.searchParams.get("lang") === "en";
    const topicPage = Number(url.searchParams.get("page") ?? "1");
    if (english && topicPage > 1 && !topicSecondEnglishReady) {
      res.statusCode = 404;
      return res.end(JSON.stringify({ code: "not_found" }));
    }
    return res.end(JSON.stringify({ topic: { slug: "motion-control", name: english ? "Motion control" : "运动控制", group: "field",
      definition: english ? "Robot motion and balance." : "机器人运动与平衡。", brand: null,
      total: 50, recent: 5, indexable: true, latest: null, groupName: english ? "Technology areas" : "技术方向", poolTotal: 55 },
      modules: {}, items: [], page: topicPage, pageCount: english && !topicSecondEnglishReady ? 1 : 2, pageSize: 20 }));
  }
  if (url.pathname === "/api/site/items/availability") return res.end(JSON.stringify(url.searchParams.get("lang") === "en"
    ? { "item-1": { status: "public", sourceName: "Example", title: "English robot title", summary: "English robot summary" }, "item-2": { status: "unavailable" } }
    : { "item-1": { status: "public", sourceName: "Example", title: "中文机器人标题", summary: "中文机器人摘要" }, "item-2": { status: "unavailable" } }));
  if (url.pathname === "/api/site/items/item-1/original" && url.searchParams.get("lang") === "en") return res.end(JSON.stringify({
    id: "item-1", channel: "news", title: "English robot title", summary: "English robot summary", reason: null,
    source: { name: "Example" }, links: { original: "https://example.test/robot" },
    publishedAt: "2026-10-31T00:00:00Z", discoveredAt: "2026-10-31T00:00:00Z",
    selected: true, readingMode: "full", body: { html: "<p>来源原文</p>", kind: "original" },
    bodyLanguage: "original", indexable: false, x: null, story: null, relatedStories: [], topics: [],
  }));
  if ((url.pathname === "/api/site/items/item-2" || url.pathname === "/api/site/items/item-3") && url.searchParams.get("lang") === "en") {
    const summaryOnly = url.pathname.endsWith("item-3");
    return res.end(JSON.stringify({ id: summaryOnly ? "item-3" : "item-2", channel: "news", title: "English article", summary: "English summary", reason: null,
      source: { name: "Example" }, links: { original: "https://example.test/robot" },
      publishedAt: "2026-10-31T00:00:00Z", discoveredAt: "2026-10-31T00:00:00Z",
      selected: false, readingMode: summaryOnly ? "summary-only" : "full", body: null, bodyLanguage: null,
      indexable: !summaryOnly, x: null, story: null, relatedStories: [], topics: [] }));
  }
  if (url.pathname === "/api/site/items/item-x" && url.searchParams.get("lang") === "en") return res.end(JSON.stringify({
    id: "item-x", channel: "x", title: "Robot demo post", summary: null, reason: null,
    source: { name: "Robot Lab" }, links: { original: "https://x.com/robot/status/123" },
    publishedAt: "2026-10-31T00:00:00Z", discoveredAt: "2026-10-31T00:00:00Z",
    selected: true, readingMode: "full", body: { html: "<p>Robot demo</p>", kind: "original" },
    bodyLanguage: "en", indexable: true,
    x: { authorName: "Robot Lab", handle: "robot", avatarUrl: null,
      media: [{ kind: "image", url: "https://example.test/robot.jpg", width: 800, height: 600, alt: "Robot demo", poster: null }],
      quoted: { authorName: "Research Lab", handle: "research", text: "Robot research update", url: "https://x.com/research/status/456", translation: null } },
    story: null, relatedStories: [], topics: [],
  }));
  if (url.pathname === "/api/site/items/item-link" && url.searchParams.get("lang") === "en") return res.end(JSON.stringify({
    id: "item-link", channel: "x", title: "Robot link post", summary: null, reason: null,
    source: { name: "Robot Lab" }, links: { original: "https://x.com/robot/status/789" },
    publishedAt: "2026-10-31T00:00:00Z", discoveredAt: "2026-10-31T00:00:00Z",
    selected: false, readingMode: "summary-only", body: null, bodyLanguage: null, indexable: false,
    x: null, story: null, relatedStories: [], topics: [],
  }));
  if (url.pathname === "/api/site/items/item-1" && url.searchParams.get("lang") === "en") return res.end(JSON.stringify({
    id: "item-1", channel: "news", title: "English robot title", summary: "English robot summary", reason: null,
    source: { name: "Example" }, links: { original: "https://example.test/robot" },
    publishedAt: "2026-10-31T00:00:00Z", discoveredAt: "2026-10-31T00:00:00Z",
    selected: true, readingMode: "full", body: null, bodyLanguage: null, indexable: true, x: null,
    story: { publicId: "story-1", title: "Robot launch" },
    relatedStories: [{ publicId: "story-2", title: "Related robot event" }],
    topics: [{ slug: "product-updates", name: "Product updates" }],
  }));
  if (url.pathname === "/api/site/stories/story-1") {
    if (url.searchParams.get("lang") === "en") {
      if (!storyEnglishReady) res.statusCode = 404;
      return res.end(JSON.stringify(storyEnglishReady ? { publicId: "story-1", title: "Robot launch", status: "active",
        reportCount: 0, sourceCount: 0, firstReportAt: "2026-10-31T00:00:00Z", latestAt: "2026-10-31T02:00:00Z",
        latest: "Robot launch", summary: null, digest: null, reports: [], developments: [],
        officialReports: [{ id: "item-1", title: "Official launch report", source: { name: "Robot Lab", firstParty: true } }],
        topics: [{ slug: "product-updates", name: "Product updates" }],
        related: [{ publicId: "story-2", title: "A related event", relation: "related" }],
        heat: [0, 1, 2].map((hour) => ({ hour: `2026-10-31T0${hour}:00:00Z`, heat: hour + 1, participants: hour + 1 }))
      } : { code: "not_found" }));
    }
    return res.end(JSON.stringify({ publicId: "story-1", title: "机器人发布", status: "settled", reportCount: 0,
      sourceCount: 0, firstReportAt: null, latestAt: null, digest: null, digestUpdatedAt: null, summary: "事件摘要",
      excerpt: null, latest: null, latestReport: null, whyHot: { participants48h: 0, newParticipants6h: 0,
        recentReports24h: 0, observationComplete: true, rank: null }, developments: [], officialReports: [],
      timeline: [], heat: [], related: [], topics: [] }));
  }
  if (url.pathname === "/api/auth/options") return res.end(JSON.stringify({ password: true, feishu: false }));
  if (url.pathname === "/api/admin/me") {
    if (adminAuthorized) return res.end(JSON.stringify({ name: "Editor", csrf: "test", dev: false }));
    res.statusCode = 401;
    return res.end(JSON.stringify({ code: "unauthorized" }));
  }
  if (url.pathname === "/api/admin/nav-counts") return res.end("{}");
  if (url.pathname === "/api/admin/sources" && adminAuthorized) return res.end(JSON.stringify({ page: 1,
    totals: { total: 1, enabled: 1, failing: 0, degraded: 0 }, rows: [{ id: "source-1", name: "Example source",
      kind: "web_list", tier: "T1", participation_mode: "editorial", enabled: true, health: "ok",
      fail_count: 0, interval_minutes: 30, last_ok_at: "2026-10-31T00:00:00Z", last_fetch_at: null,
      last_error: null, first_party: true, next_fetch_at: null, items_7d: 5, selected_30d: 2 }] }));
  if (url.pathname === "/api/admin/sources/source-1" && adminAuthorized) return res.end(JSON.stringify({
    source: { id: "source-1", name: "Example source", kind: "web_list", config: { url: "https://example.test" },
      tags: [], first_party: true, owner_entity_id: null, tier: "T1", participation_mode: "editorial",
      signal_group_id: null, interval_minutes: 30, site_fulltext: false, syndicate_fulltext: false,
      enabled: true, health: "ok", fail_count: 0, last_fetch_at: null, last_ok_at: null,
      last_error: null, cursor: null, next_fetch_at: null,
      created_at: "2026-10-31T00:00:00Z", updated_at: "2026-10-31T00:00:00Z" },
    runs: [{ id: 1, started_at: "2026-10-31T00:00:00Z", finished_at: null, status: "ok",
      found_count: 1, new_count: 1, error: null, detail: { backlog: 1 } }],
    items: [], stats: { total: 1, last7d: 1, selected: 0 }, history: [], republish: null,
  }));
  if (url.pathname === "/api/admin/content" && url.searchParams.get("q") === "robot") return res.end(JSON.stringify({ rows: [{
    id: "item-1", title: "Robot launch", url: "https://example.test/robot", source: "Example",
    discovered_at: "2026-10-31T00:00:00Z", processing_state: "published", visibility: "public", selected: true, score: 80,
  }] }));
  if (url.pathname === "/api/admin/content/item-1" && adminAuthorized) return res.end(JSON.stringify({
    article: { id: "item-1", source_id: "source-1", url: "https://example.test/robot", identity_key: "robot",
      title: "Robot launch", author: null, language: "en", published_at: "2026-10-31T00:00:00Z",
      published_at_claim: null, discovered_at: "2026-10-31T00:00:00Z", timeline_at: "2026-10-31T00:00:00Z",
      backfill: false, body_status: "ready", revision: 1, processing_state: "published", processing_error: null,
      grouped_at: null, body_chars: 100, source_name: "Example source", source_kind: "web_list", tier: "T1",
      participation_mode: "editorial", site_fulltext: false, syndicate_fulltext: false },
    discoveries: [], revisions: [], analyses: [], publication: { article_id: "item-1", analysis_id: null,
      revision: 1, visibility: "public", eligible: true, selected: true, seat: true,
      title: "Robot launch", original_title: null, summary: "Summary", reason: "Reason", category: null,
      tags: [], score: 80, source_id: "source-1", channel: "editorial", first_party: false,
      url: "https://example.test/robot", published_at: "2026-10-31T00:00:00Z",
      discovered_at: "2026-10-31T00:00:00Z", timeline_at: "2026-10-31T00:00:00Z", sort_at: null,
      backfill: false, selected_ready_at: null, visible_after: null, body_mode: "summary_only", syndicate: false,
      indexable: false, seo_indexed_at: null, seo_excluded_at: null, story_id: null, fact_id: null,
      updated_at: "2026-10-31T00:00:00Z" },
    override: null, ledger: [], membership: [], decisions: [], deliveries: [], history: [],
  }));
  if (url.pathname === "/api/admin/feedback" && adminAuthorized) return res.end(JSON.stringify({
    page: 1, counts: { new: 1, triaged: 0, replied: 0, resolved: 0, spam: 0 }, bans: [], rows: [{
      id: 1, content: "Please correct this article.", email: null, page_url: null, screenshot: null,
      source_hash: "fixture", status: "new", note: null, forwarded_at: null, forward_error: null,
      created_at: "2026-10-17T00:00:00Z", updated_at: "2026-10-17T00:00:00Z", banned: false, from_source: 2,
    }],
  }));
  if (url.pathname === "/api/admin/audit" && adminAuthorized) return res.end(JSON.stringify({ page: 1, rows: [] }));
  if (url.pathname === "/api/admin/settings" && adminAuthorized) return res.end(JSON.stringify({
    contact: { wechatQr: null, feishuQr: null }, targets: [], budgets: [{ service: "model",
      per_minute: 10, per_hour: 100, per_day: 1000, note: null,
      updated_at: "2026-10-31T00:00:00Z", used_day: 2, used_hour: 1 }],
  }));
  if (url.pathname === "/api/admin/models" && adminAuthorized) return res.end(JSON.stringify({
    days: 7, capabilities: [{ key: "translate", label: "英文文案与精选全文翻译（含引用帖）",
      env: "TRANSLATE_MODEL", defaultModel: "default", vision: false,
      current: { model: "fixture-model", source: "default" }, usage: [] }],
    choices: [{ key: "fixture-model", service: "local", vision: false }], history: [], benches: [],
  }));
  if (url.pathname === "/api/admin/runs" && adminAuthorized) return res.end(JSON.stringify({
    checkedAt: "2026-10-31T00:00:00Z",
    processes: [{ role: "worker", pid: 1, host: "fixture", release: "test", startedAt: "2026-10-31T00:00:00Z", at: "2026-10-31T00:00:00Z", alive: true }],
    jobs: [], timeline: [], queues: [{ name: "article", state: "created", n: 1, oldest: "2026-10-31T00:00:00Z" }], failedJobs: [],
    grouping: { waiting: 1, needsAttention: 0, items: [{ articleId: "item-1", title: "Robot launch", since: "2026-10-31T00:00:00Z", failed: false, recovery: "receipt", receiptId: 7, error: null }] },
    lagging: [], receipts: { counts: { unknown: 1 }, issues: [{ id: 7, service: "model", model: "fixture-model", purpose: "analyze", subject: "item-1", status: "unknown", attempts: 1, error: null, created_at: "2026-10-31T00:00:00Z", updated_at: "2026-10-31T00:00:00Z" }] },
    deliveries: [{ id: 8, target_key: "feishu", subject_kind: "selected", subject_id: "item-1", status: "unknown", attempts: 1, response: null, created_at: "2026-10-31T00:00:00Z", updated_at: "2026-10-31T00:00:00Z" }],
    errors: [{ error: "fixture failure", n: 1, last: "2026-10-31T00:00:00Z", example: "item-1" }], retrying: { count: 1, next: "2026-10-31T00:00:00Z" }, ingest: [], modules: {},
  }));
  if (url.pathname === "/api/admin/calibration" && adminAuthorized) return res.end(JSON.stringify({
    datasets: [{ id: "dataset-1", name: "Robot samples", kind: "selection", description: "", count: 0, labelled: 0 }],
    prompts: [], runs: [], models: [], defaults: {}, roots: {},
  }));
  if (url.pathname === "/api/admin/calibration/material/item-1" && adminAuthorized) return res.end(JSON.stringify({
    article: { title: "Robot launch", bodyText: "Robot body", excerpt: "Robot excerpt", publishedAt: "2026-10-31T00:00:00Z", source: "Example" },
    report: { title: "Robot launch", summary: "Robot summary", source: "Example", at: "2026-10-31T00:00:00Z" },
    provenance: { id: "item-1", revision: 1, analysisId: null },
  }));
  if (url.pathname === "/api/admin/selectbench" && adminAuthorized) return res.end(JSON.stringify({ runs: [{
    id: "bench-1", label: "Fixture comparison", split: null, sample_size: 2, prompt_version: null,
    models: ["fixture-model"], summary: { "fixture-model": { f1: 0.8, accuracy: 0.8, coverage: 1 } },
    created_at: "2026-10-31T00:00:00Z", imported_by: "Editor", cases: 2,
  }] }));
  if (url.pathname === "/api/admin/selectbench/bench-1" && adminAuthorized) return res.end(JSON.stringify({
    run: { id: "bench-1", label: "Fixture comparison", split: null, sample_size: 1, prompt_version: null,
      models: ["fixture-model"], summary: { "fixture-model": { f1: 0.8, accuracy: 0.8, coverage: 1 } },
      created_at: "2026-10-31T00:00:00Z" },
    strata: [{ stratum: null, n: 1 }], rows: [{ case_id: "case-1", title: "Robot sample", stratum: null,
      gold: "select", by_model: { "fixture-model": { decision: "select", score: 80, relevance: "high",
        category: "robotics", reason: "Fixture reason", error: null, receiptId: 1 } } }],
  }));
  if (url.pathname === "/sitemap-en-1.xml") {
    res.setHeader("Content-Type", "application/xml");
    res.setHeader("Cache-Control", "no-store");
    return res.end("<urlset><url><loc>english-sitemap-proxy</loc></url></urlset>");
  }
  if (url.pathname === "/api/site/timeline" && url.searchParams.get("lang") === "en" && !englishOpen) { res.statusCode = 404; return res.end(JSON.stringify({ code: "not_found" })); }
  if (url.pathname === "/api/site/timeline") return res.end(JSON.stringify({
    filters: { channel: "all", category: null, tag: null }, cards: [], nextCursor: null, dayCounts: {}, hot: null,
  }));
  if (url.pathname === "/api/site/pool" && url.searchParams.get("q") === "busy") {
    res.statusCode = 503;
    return res.end(JSON.stringify({ code: "busy" }));
  }
  if (url.pathname === "/api/v1/selected/snapshot" && url.searchParams.get("lang") === "en" && englishOpen) {
    return res.end(JSON.stringify({ items: [], nextPage: null }));
  }
  res.statusCode = 404;
  res.end(JSON.stringify({ code: "not_found" }));
});

before(async () => { web = await startWebServer(api, { ENGLISH_PUBLIC_ENABLED: "true" }); });
after(async () => { await web?.stop(); });

async function page(path: string) {
  const response = await fetch(web.origin + path, { headers: { "user-agent": "Googlebot" } });
  return { status: response.status, cache: response.headers.get("cache-control"), html: await response.text() };
}

test("ready home pages reciprocate full hreflang URLs and stay uncached", async () => {
  const chinese = await page("/");
  const english = await page("/en");
  for (const result of [chinese, english]) {
    assert.equal(result.status, 200);
    assert.match(result.cache ?? "", /no-store/);
    assert.match(result.html, new RegExp(`hreflang="zh-CN" href="${web.origin}/"`, "i"));
    assert.match(result.html, new RegExp(`hreflang="en" href="${web.origin}/en"`, "i"));
  }
  assert.match(chinese.html, new RegExp(`rel="canonical" href="${web.origin}/"`));
  assert.match(english.html, new RegExp(`rel="canonical" href="${web.origin}/en"`));
  assert.match(english.html, /"inLanguage":"en"/);
  assert.match(english.html, /\/en#website/);
  assert.match(english.html, /\/en\/feed\.xml/);
});

test("event language switch follows the current English readiness and preserves the query", async () => {
  const ready = await page("/story/story-1?tab=reports");
  assert.equal(ready.status, 200);
  assert.match(ready.html, /href="\/en\/story\/story-1\?tab=reports"/);
  storyEnglishReady = false;
  try {
    const pending = await page("/story/story-1?tab=reports");
    assert.equal(pending.status, 200);
    assert.doesNotMatch(pending.html, /href="\/en\/story\/story-1/);
    assert.match(pending.html, /aria-disabled="true"/);
  } finally { storyEnglishReady = true; }
});

test("English event shows the shared heat series with English chart labels", async () => {
  const english = await page("/en/story/story-1");
  assert.equal(english.status, 200);
  assert.match(english.html, /Interest trend/);
  assert.match(english.html, /Past 24 hours/);
  assert.match(english.html, /Interest trend: current 3, peak 3/);
  assert.match(english.html, /First-party reports/);
  assert.match(english.html, /href="\/en\/topics\/product-updates"/);
  assert.match(english.html, /href="\/en\/story\/story-2"/);
  assert.doesNotMatch(english.html, /热度走势|可比范围峰值/);
});

test("English source mode labels the original and stays out of search alternates", async () => {
  const original = await page("/en/items/item-1/original");
  assert.equal(original.status, 200);
  assert.match(original.html, /Source original/);
  assert.match(original.html, /Original text in the source language/);
  assert.match(original.html, /来源原文/);
  assert.match(original.html, /name="robots" content="noindex/);
  assert.doesNotMatch(original.html, /hreflang=/i);
  const article = await page("/en/items/item-1");
  assert.doesNotMatch(article.html, /Original text in the source language/);
});

test("unselected articles do not link to the full-text source mode", async () => {
  const licensed = await page("/en/items/item-2");
  assert.equal(licensed.status, 200);
  assert.doesNotMatch(licensed.html, /href="\/en\/items\/item-2\/original"/);
  const summaryOnly = await page("/en/items/item-3");
  assert.equal(summaryOnly.status, 200);
  assert.doesNotMatch(summaryOnly.html, /href="\/en\/items\/item-3\/original"/);
  assert.match(summaryOnly.html, /This page provides a summary and source link only/);
});

test("edition language switch follows the frozen issue's English readiness", async () => {
  const ready = await page("/daily/2026-10-31?from=archive");
  assert.equal(ready.status, 200);
  assert.match(ready.html, /href="\/en\/daily\/2026-10-31\?from=archive"/);
  reportEnglishReady = false;
  try {
    const pending = await page("/daily/2026-10-31?from=archive");
    assert.equal(pending.status, 200);
    assert.doesNotMatch(pending.html, /href="\/en\/daily\/2026-10-31/);
    assert.match(pending.html, /aria-disabled="true"/);
  } finally { reportEnglishReady = true; }
});

test("English edition renders its frozen cover, highlights and source context", async () => {
  const english = await page("/en/daily/2026-10-31");
  assert.equal(english.status, 200);
  assert.match(english.html, /Highlights/);
  assert.match(english.html, /Robot launch/);
  assert.match(english.html, /cover\.jpg/);
  assert.match(english.html, /First-party/);
  assert.match(english.html, /2(?:<!-- -->)? other sources/);
  assert.doesNotMatch(english.html, /机器人发布|产品/);
});

test("a closed English read removes the Chinese alternate on the next request", async () => {
  englishOpen = false;
  try {
    const chinese = await page("/");
    assert.equal(chinese.status, 200);
    assert.doesNotMatch(chinese.html, /hreflang=/i);
    const english = await page("/en");
    assert.equal(english.status, 404);
  } finally { englishOpen = true; }
});

test("English error pages keep recovery links in English", async () => {
  const result = await page("/en/unknown-page");
  assert.equal(result.status, 404);
  assert.match(result.html, /href="\/en"/);
  assert.match(result.html, /href="\/en\/all"/);
  assert.doesNotMatch(result.html, /href="\/all"/);
});

test("noindex English pagination never advertises alternates", async () => {
  const result = await page("/en?page=2");
  assert.equal(result.status, 200);
  assert.match(result.html, /name="robots" content="noindex/);
  assert.doesNotMatch(result.html, /hreflang=/i);
});

test("English sitemap shards reach the API through the production Web server", async () => {
  const response = await fetch(`${web.origin}/sitemap-en-1.xml`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /application\/xml/);
  assert.match(await response.text(), /english-sitemap-proxy/);
});

test("English daily archive links only ready issues and keeps its own canonical", async () => {
  const result = await page("/en/daily/archive");
  assert.equal(result.status, 200);
  assert.match(result.cache ?? "", /no-store/);
  assert.match(result.html, /Robotics daily/);
  assert.match(result.html, /href="\/en\/daily\/2026-10-31"/);
  assert.doesNotMatch(result.html, /旧中文日报|hreflang=/);
  assert.match(result.html, new RegExp(`rel="canonical" href="${web.origin}/en/daily/archive"`));
});

test("English Agent page points to English public interfaces", async () => {
  const result = await page("/en/agent");
  assert.equal(result.status, 200);
  assert.match(result.cache ?? "", /no-store/);
  assert.match(result.html, /Agent access/);
  assert.match(result.html, /href="\/api\/v1\/agent\?lang=en"/);
  assert.match(result.html, /href="\/api\/v1\/selected\/snapshot\?lang=en"/);
  assert.match(result.html, /href="\/en\/llms.txt"/);
  assert.match(result.html, /href="\/en\/feed.xml"/);
  assert.match(result.html, /href="\/api\/mcp"/);
  assert.match(result.html, new RegExp(`rel="canonical" href="${web.origin}/en/agent"`));
});

test("admin remains Chinese and has no English route", async () => {
  const english = await page("/en/admin");
  assert.equal(english.status, 404);
  const englishLogin = await page("/en/admin/login");
  assert.equal(englishLogin.status, 404);
  const login = await page("/admin/login");
  assert.equal(login.status, 200);
  assert.match(login.html, /管理员密码/);
  adminAuthorized = true;
  try {
    const admin = await page("/admin/calibration");
    assert.equal(admin.status, 200);
    assert.match(admin.html, /精选与校准/);
    assert.doesNotMatch(admin.html, /Selection and calibration/);
  } finally { adminAuthorized = false; }
});

test("English My page keeps the language control above translated appearance choices", async () => {
  const result = await page("/en/more");
  assert.equal(result.status, 200);
  assert.match(result.cache ?? "", /no-store/);
  assert.match(result.html, /href="\/en\/more"/);
  assert.match(result.html, /href="\/more"/);
  assert.match(result.html, /lang="zh-CN"/);
  assert.match(result.html, /aria-label="Appearance"/);
  assert.match(result.html, /title="Dark"/);
  assert.match(result.html, /Selected robotics news and research, with source links/);
  assert.match(result.html, /\/og\/en\/site\.png/);
  assert.ok(result.html.indexOf("Language") < result.html.indexOf("Appearance"));
  assert.match(result.html, /href="\/en\/weekly"/);
  assert.match(result.html, /href="\/en\/privacy"/);
});

test("English feedback keeps the existing form and privacy flow in English", async () => {
  const result = await page("/en/feedback?from=%2Fen%2Fitems%2Fitem-1");
  assert.equal(result.status, 200);
  assert.match(result.cache ?? "", /no-store/);
  assert.match(result.html, /Tell us what you think/);
  assert.match(result.html, /Add a screenshot/);
  assert.match(result.html, /Send feedback/);
  assert.match(result.html, /href="\/en\/privacy"/);
  assert.match(result.html, /href="\/en\/more"/);
  assert.match(result.html, /name="robots" content="noindex/);
  assert.doesNotMatch(result.html, /href="\/privacy"/);
});

test("English busy search retains its filters and English navigation", async () => {
  const result = await page("/en/all/search-busy?q=robot&channel=x&page=2");
  assert.equal(result.status, 200);
  assert.match(result.html, /Search is busy/);
  assert.match(result.html, /Retry in 5s/);
  assert.match(result.html, /href="\/en\/all\/search-busy\?q=robot&amp;channel=x&amp;page=2"/);
  assert.match(result.html, /href="\/en\/all"/);
  assert.match(result.html, /href="\/en"/);
  assert.match(result.html, /name="robots" content="noindex/);
});

test("English home search busy route keeps its English retry target", async () => {
  const result = await page("/en/search-busy?q=robot&page=2");
  assert.equal(result.status, 200);
  assert.match(result.html, /Search is busy/);
  assert.match(result.html, /href="\/en\/all"/);
  assert.doesNotMatch(result.html, /href="\/all"/);
});

test("English overloaded search redirects to its language-specific busy page", async () => {
  const response = await fetch(`${web.origin}/en/all?q=busy&channel=x&page=2`, { redirect: "manual" });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "/en/all/search-busy?q=busy&channel=x&page=2");
});

test("About pages reciprocate language links and English copy stays on English routes", async () => {
  const english = await page("/en/about");
  const chinese = await page("/about");
  for (const result of [english, chinese]) {
    assert.equal(result.status, 200);
    const alternates = [...result.html.matchAll(/<link[^>]+rel="alternate"[^>]+>/g)].map(([tag]) => tag);
    assert.ok(alternates.some((tag) => new RegExp(`hreflang="zh-CN" href="${web.origin}/about"`, "i").test(tag)), alternates.join("\n"));
    assert.ok(alternates.some((tag) => new RegExp(`hreflang="en" href="${web.origin}/en/about"`, "i").test(tag)), alternates.join("\n"));
  }
  assert.match(english.cache ?? "", /no-store/);
  assert.match(chinese.cache ?? "", /no-store/);
  assert.match(english.html, /Only a few updates deserve your time/);
  assert.match(english.html, /How it works/);
  assert.match(english.html, /href="\/en\/feedback"/);
  assert.match(english.html, /href="\/en\/terms"/);
  assert.match(english.html, /href="\/en\/privacy"/);
  assert.match(english.html, /\/og\/en\/site\.png/);
  assert.match(english.html, /title="RoboHot — Featured" href="\/en\/feed\.xml"/);
  assert.match(chinese.html, /title="RoboHot — 精选" href="\/feed\.xml"/);
  assert.doesNotMatch(english.html, /name="robots" content="noindex/);
});

test("English changelog renders translated releases and reciprocal language URLs", async () => {
  const english = await page("/en/changelog");
  const chinese = await page("/changelog");
  assert.equal(english.status, 200);
  assert.equal(chinese.status, 200);
  assert.match(english.html, /Expanded sources/);
  assert.match(english.html, /Announcement|Update/);
  assert.match(english.html, /href="\/en\/more"/);
  assert.match(english.cache ?? "", /no-store/);
  assert.match(chinese.cache ?? "", /no-store/);
  for (const result of [english, chinese]) {
    assert.ok(result.html.includes(`hrefLang="en" href="${web.origin}/en/changelog"`));
    assert.ok(result.html.includes(`hrefLang="zh-CN" href="${web.origin}/changelog"`));
  }
});

test("English bookmarks use an independent private route and translated shell", async () => {
  const result = await page("/en/starred");
  assert.equal(result.status, 200);
  assert.match(result.cache ?? "", /no-store/);
  assert.match(result.html, /Bookmarks are saved only in this browser/);
  assert.match(result.html, /Import file/);
  assert.match(result.html, /href="\/en\/more"/);
  assert.match(result.html, /name="robots" content="noindex/);
  assert.doesNotMatch(result.html, /href="\/more"/);
});

test("English topic directory and detail use translated metadata and stable slugs", async () => {
  const directory = await page("/en/topics");
  const detail = await page("/en/topics/motion-control");
  const chinese = await page("/topics/motion-control");
  assert.equal(directory.status, 200);
  assert.equal(detail.status, 200);
  assert.equal(chinese.status, 200);
  assert.match(directory.cache ?? "", /no-store/);
  assert.match(detail.cache ?? "", /no-store/);
  assert.match(directory.html, /Technology areas/);
  assert.match(directory.html, /href="\/en\/topics\/motion-control"/);
  assert.match(detail.html, /Robot motion and balance/);
  assert.match(detail.html, /og\/en\/topics\/motion-control\.png/);
  assert.match(detail.html, /"inLanguage":"en"/);
  assert.match(detail.html, /\/en#website/);
  assert.match(detail.html, /No featured updates for this topic yet/);
  assert.doesNotMatch(detail.html, /机器人运动与平衡/);
  for (const result of [detail, chinese]) {
    assert.ok(result.html.includes(`hrefLang="en" href="${web.origin}/en/topics/motion-control"`));
    assert.ok(result.html.includes(`hrefLang="zh-CN" href="${web.origin}/topics/motion-control"`));
  }
});

test("topic category pages switch directly and keep their category when changing language", async () => {
  const category = await page("/en/topics/group/field");
  assert.equal(category.status, 200);
  assert.ok(category.html.includes(`rel="canonical" href="${web.origin}/en/topics/group/field"`));
  assert.ok(category.html.includes(`hrefLang="zh-CN" href="${web.origin}/topics/group/field"`));
  assert.match(category.html, /href="\/en\/topics\/motion-control"/);
  assert.doesNotMatch(category.html, /href="\/en\/topics\/example-robotics"/);
  assert.equal((await page("/topics/group/unknown")).status, 404);

  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const tab = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await tab.goto(web.origin + "/topics");
    const categories = tab.getByRole("navigation", { name: "主题分类" });
    await categories.getByRole("link", { name: "公司与产品" }).click();
    await tab.waitForURL("**/topics/group/company");
    await categories.getByRole("link", { name: "技术方向" }).click();
    await tab.waitForURL("**/topics/group/field");
    await categories.locator('a[href="/topics/group/field"][aria-current="page"]').waitFor();
    await categories.getByRole("link", { name: "内容形态" }).click();
    await tab.waitForURL("**/topics/group/genre");
    await tab.setViewportSize({ width: 1280, height: 800 });
    await tab.locator('a[lang="en"][href="/en/topics/group/genre"]').click();
    await tab.waitForURL("**/en/topics/group/genre");
  } finally {
    await browser.close();
  }
});

test("topic page language switch waits for the matching English page and keeps its query", async () => {
  const path = "/topics/motion-control/page/2?sort=latest";
  const unavailable = await page(path);
  assert.equal(unavailable.status, 200);
  assert.doesNotMatch(unavailable.html, /href="\/en\/topics\/motion-control\/page\/2\?sort=latest"/);
  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const tab = await browser.newPage();
    await tab.goto(web.origin + path);
    assert.equal(await tab.locator('a[href="/en/topics/motion-control/page/2?sort=latest"]').count(), 0);
    topicSecondEnglishReady = true;
    await tab.reload();
    await tab.locator('a[href="/en/topics/motion-control/page/2?sort=latest"]').waitFor();
  } finally {
    topicSecondEnglishReady = false;
    await browser.close();
  }
});

test("saved Chinese and English bookmarks display only the current language when hydrated", async () => {
  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => localStorage.setItem("aihot-starred-items", JSON.stringify([
      { id: "item-1", title: "旧中文标题", summary: "旧中文摘要", sourceName: "旧来源", savedAt: "2026-10-17T00:00:00Z", publishedAt: null, score: null, aiSelected: true },
      { id: "item-2", title: "撤稿标题", summary: "撤稿摘要", sourceName: "旧来源", savedAt: "2026-10-17T00:00:00Z", publishedAt: null, score: null, aiSelected: true },
    ])));
    await page.goto(`${web.origin}/en/starred`);
    await page.getByRole("link", { name: "English robot title" }).waitFor();
    assert.equal(await page.getByText("旧中文标题").count(), 0);
    assert.equal(await page.getByText("撤稿标题").count(), 0);
    await page.goto(`${web.origin}/starred`);
    await page.getByRole("link", { name: "中文机器人标题" }).waitFor();
    assert.equal(await page.getByText("English robot title").count(), 0);
  } finally {
    await browser.close();
  }
});

test("English article links only to English events and topics", async () => {
  const result = await page("/en/items/item-1");
  assert.equal(result.status, 200);
  assert.match(result.html, /href="\/en\/story\/story-1"[^>]*>Robot launch/);
  assert.match(result.html, /href="\/en\/story\/story-2"[^>]*>Related robot event/);
  assert.match(result.html, /href="\/en\/topics\/product-updates"[^>]*>Product updates/);
  assert.doesNotMatch(result.html, /中文机器人标题|相关事件|产品更新/);
});

test("English X article renders licensed media and English quoted post", async () => {
  const result = await page("/en/items/item-x");
  assert.equal(result.status, 200);
  assert.match(result.html, /X post/);
  assert.match(result.html, /https:\/\/example\.test\/robot\.jpg/);
  assert.match(result.html, /Quoted post by.*Research Lab/);
  assert.match(result.html, /Robot research update/);
  assert.match(result.html, /View quoted post on X/);
});

test("English pure-link X detail keeps its X label without exposing post text", async () => {
  const result = await page("/en/items/item-link");
  assert.equal(result.status, 200);
  assert.match(result.html, /X post/);
  assert.match(result.html, /Robot link post/);
  assert.match(result.html, /This page provides a summary and source link only/);
  assert.doesNotMatch(result.html, /Quoted post by|Post image/);
});

test("English article and edition structured data use English language and addresses", () => {
  const base = siteUrl();
  const article = articleLd({ path: "/en/items/example", headline: "Robots ship", locale: "en" });
  assert.equal(article.inLanguage, "en");
  assert.deepEqual(article.isPartOf, { "@id": `${base}/en#website` });
  assert.equal(article.url, `${base}/en/items/example`);
  const edition: ReportDetail = { kind: "weekly", key: "2026-W01", issueNumber: 1, title: "RoboHot Weekly",
    generatedAt: "2026-01-01T00:00:00Z", lead: null, leadItemId: null, overview: null, highlights: [], sections: [],
    flashes: [], cover: null, metrics: {}, readingMinutes: 1, prev: null, next: null };
  const report = reportLd(edition,
    "/en/weekly/2026-W01", "Weekly robotics edition", "en");
  assert.equal(report.inLanguage, "en");
  assert.equal(report.headline, "RoboHot Weekly · 2026-W01");
  assert.equal(report.url, `${base}/en/weekly/2026-W01`);
  const topic = topicLd({ path: "/en/topics/motion-control", name: "Motion control", description: "Robot motion.",
    dateModified: null, lists: [{ name: "Events", entries: [{ title: "Robot launch", href: "/en/story/example" }] }] }, "en");
  assert.equal(topic.inLanguage, "en");
  assert.deepEqual(topic.isPartOf, { "@id": `${base}/en#website` });
  assert.ok(topic.mainEntity && !Array.isArray(topic.mainEntity));
  assert.equal(topic.mainEntity.itemListElement[0]?.url, `${base}/en/story/example`);
});
