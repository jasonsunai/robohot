import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { publishArticle } from "@aihot/backend/publication/publish";
import { loadEnglishReport, reportEnglishHash, reportEnglishInput } from "@aihot/backend/publication/report-localizations";
import { localizeReport } from "@aihot/backend/editorial/localize-report";
import { buildApp } from "../apps/api/src/app.ts";

const T = tag();
const SOURCE = `test-english-issue-${T}`;
const KEY = "2049-03-12";
const app = await buildApp();
const oldFlag = process.env.ENGLISH_PUBLIC_ENABLED;

after(async () => {
  if (oldFlag === undefined) delete process.env.ENGLISH_PUBLIC_ENABLED;
  else process.env.ENGLISH_PUBLIC_ENABLED = oldFlag;
  await app.close();
  await stopBoss();
  await closeDb();
});

test("English issue detail needs a current frozen projection and loses access on withdrawal", async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, next_fetch_at)
    VALUES (${SOURCE}, 'Issue source', 'rss', 'T1', 'editorial', '2100-01-01')`;
  const { articleId } = await upsertMaterial({
    sourceId: SOURCE, url: `https://example.com/english-issue-${T}`, title: "机器人发布",
    language: "zh", bodyText: "机器人发布。", bodyHtml: "<p>机器人发布。</p>",
    bodyStatus: "ok", via: "fetch", publishedAt: new Date(),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
    VALUES (${articleId}, 1, 'rule', 'pass', 'robo-models', '机器人发布', '新的机器人已经发布。', 90, true)`;
  await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${articleId}`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  const citation = { itemId: articleId, title: "机器人发布", summary: "新的机器人已经发布。", sourceName: "Issue source", sourceUrl: `https://example.com/english-issue-${T}` };
  const content = { leadItemId: articleId, lead: { title: citation.title, leadParagraph: citation.summary }, sections: [{ label: "产品", items: [citation] }] };
  const [report] = await sql<{ id: number }[]>`INSERT INTO reports (kind, key, window_start, window_end, content, generated_at, origin)
    VALUES ('daily', ${KEY}, '2049-03-12', '2049-03-13', ${sql.json(content as never)}, now(), 'manual') RETURNING id`;
  assert.ok(report);
  const path = `/api/site/reports/daily/${KEY}?lang=en`;
  delete process.env.ENGLISH_PUBLIC_ENABLED;
  const closed = await app.inject({ method: "GET", url: path });
  assert.equal(closed.statusCode, 404);
  assert.equal(closed.headers["cache-control"], "no-store");
  const closedFeed = await app.inject({ method: "GET", url: "/en/feed/daily.xml" });
  assert.equal(closedFeed.statusCode, 404);
  process.env.ENGLISH_PUBLIC_ENABLED = "true";
  const pending = await app.inject({ method: "GET", url: path });
  assert.equal(pending.statusCode, 404);
  const pendingIndex = await app.inject({ method: "GET", url: "/api/site/reports/daily?lang=en" });
  assert.equal(pendingIndex.statusCode, 200);
  assert.equal(JSON.parse(pendingIndex.body).items.some((item: { key: string }) => item.key === KEY), false);
  const input = await reportEnglishInput(report.id);
  assert.ok(input);
  const translated = {
    leadItemId: articleId, lead: { title: "Robot launched", leadParagraph: "A new robot has launched." },
    sections: [{ label: "Products", items: [{ ...citation, title: "Robot launched", summary: "A new robot has launched." }] }],
  };
  await sql`INSERT INTO report_localizations (report_id, lang, report_revision, source_hash, content, origin)
    VALUES (${report.id}, 'en', ${input.revision}, ${reportEnglishHash(input)}, ${sql.json(translated as never)}, 'manual')`;
  await sql`UPDATE report_localizations SET content = ${sql.json({ ...translated, lead: { title: "机器人发布" } } as never)}
    WHERE report_id = ${report.id} AND lang = 'en'`;
  assert.equal((await loadEnglishReport(report.id)).status, "needs_human_review");
  assert.equal(await localizeReport(report.id), "needs_human_review");
  const incomplete = await app.inject({ method: "GET", url: path });
  assert.equal(incomplete.statusCode, 404);
  const incompleteIndex = await app.inject({ method: "GET", url: "/api/site/reports/daily?lang=en" });
  assert.equal(JSON.parse(incompleteIndex.body).items.some((item: { key: string }) => item.key === KEY), false);
  await sql`UPDATE report_localizations SET content = ${sql.json(translated as never)}
    WHERE report_id = ${report.id} AND lang = 'en'`;
  const ready = await app.inject({ method: "GET", url: path });
  assert.equal(ready.statusCode, 200, ready.body);
  assert.equal(ready.headers["cache-control"], "no-store");
  const body = JSON.parse(ready.body) as { title: string; lead: { title: string }; sections: Array<{ label: string; items: Array<{ title: string; summary: string }> }> };
  assert.equal(body.lead.title, "Robot launched");
  assert.equal(body.sections[0]?.label, "Products");
  assert.equal(body.sections[0]?.items[0]?.summary, "A new robot has launched.");
  assert.doesNotMatch(JSON.stringify(body), /机器人|新的机器人/);
  const index = await app.inject({ method: "GET", url: "/api/site/reports/daily?lang=en" });
  assert.equal(index.statusCode, 200, index.body);
  assert.equal(JSON.parse(index.body).items.find((item: { key: string }) => item.key === KEY)?.title, "Robot launched");
  const sitemap = await app.inject({ method: "GET", url: "/sitemaps/en-1.xml" });
  assert.equal(sitemap.statusCode, 200, sitemap.body);
  assert.match(sitemap.body, new RegExp(`/en/daily/${KEY}`));
  const latest = await app.inject({ method: "GET", url: "/api/site/reports/daily/latest-page?lang=en" });
  assert.equal(latest.statusCode, 200, latest.body);
  assert.equal(JSON.parse(latest.body).report?.key, KEY);
  const feed = await app.inject({ method: "GET", url: "/en/feed/daily.xml" });
  assert.equal(feed.statusCode, 200, feed.body);
  assert.equal(feed.headers["cache-control"], "no-store");
  assert.match(feed.body, /<language>en<\/language>/);
  assert.match(feed.body, /Robot launched/);
  assert.match(feed.body, new RegExp(`<guid isPermaLink="false">daily-${KEY}</guid>`));
  assert.doesNotMatch(feed.body, /机器人/);
  await sql`INSERT INTO reports (kind, key, window_start, window_end, content, generated_at, origin)
    SELECT 'daily', (date '2050-01-01' + n)::text, date '2050-01-01' + n,
      date '2050-01-02' + n, ${sql.json({ sections: [] } as never)}, now(), 'manual'
    FROM generate_series(0, 400) AS n`;
  const feedPastPending = await app.inject({ method: "GET", url: "/en/feed/daily.xml" });
  assert.equal(feedPastPending.statusCode, 200, feedPastPending.body);
  assert.match(feedPastPending.body, new RegExp(`<guid isPermaLink="false">daily-${KEY}</guid>`));
  const agent = await app.inject({ method: "GET", url: `/api/v1/agent/daily/${KEY}?lang=en` });
  assert.equal(agent.statusCode, 200, agent.body);
  assert.match(agent.body, /Robot launched/);
  assert.doesNotMatch(agent.body, /机器人/);
  const chinese = await app.inject({ method: "GET", url: `/api/site/reports/daily/${KEY}` });
  assert.equal(chinese.statusCode, 200);
  assert.match(chinese.body, /机器人/);
  await sql`UPDATE publications SET visibility = 'withdrawn' WHERE article_id = ${articleId}`;
  const withdrawn = await app.inject({ method: "GET", url: path });
  assert.equal(withdrawn.statusCode, 404);
  assert.equal(withdrawn.headers["cache-control"], "no-store");
  const afterIndex = await app.inject({ method: "GET", url: "/api/site/reports/daily?lang=en" });
  assert.equal(JSON.parse(afterIndex.body).items.some((item: { key: string }) => item.key === KEY), false);
  const withdrawnFeed = await app.inject({ method: "GET", url: "/en/feed/daily.xml" });
  assert.doesNotMatch(withdrawnFeed.body, /Robot launched/);
  const withdrawnSitemap = await app.inject({ method: "GET", url: "/sitemaps/en-1.xml" });
  assert.doesNotMatch(withdrawnSitemap.body, new RegExp(`/en/daily/${KEY}`));
  await sql`DELETE FROM publications WHERE article_id = ${articleId}`;
  const missing = await reportEnglishInput(report.id);
  assert.deepEqual(missing?.unavailableCitations, []);
  assert.equal(await localizeReport(report.id), "needs_human_review");
  assert.equal((await loadEnglishReport(report.id)).status, "needs_human_review");
});

test("an old frozen citation without a publication row stays available in both languages", async () => {
  process.env.ENGLISH_PUBLIC_ENABLED = "true";
  const key = "2049-03-13";
  const oldId = `old-frozen-${T}`;
  const source = { itemId: oldId, title: "旧刊引用", summary: "历史摘要", sourceUrl: "https://example.com/frozen" };
  const content = { title: "旧刊", sections: [{ label: "存档", items: [source] }] };
  const [report] = await sql<{ id: number }[]>`INSERT INTO reports (kind, key, window_start, window_end, content, generated_at, origin)
    VALUES ('daily', ${key}, '2049-03-13', '2049-03-14', ${sql.json(content as never)}, now(), 'manual') RETURNING id`;
  assert.ok(report);
  const input = await reportEnglishInput(report.id);
  assert.ok(input);
  assert.deepEqual(input.unavailableCitations, []);
  const translated = { title: "Archived edition", sections: [{ label: "Archive", items: [
    { ...source, title: "Frozen citation", summary: "Historical summary" },
  ] }] };
  await sql`INSERT INTO report_localizations (report_id, lang, report_revision, source_hash, content, origin)
    VALUES (${report.id}, 'en', ${input.revision}, ${reportEnglishHash(input)}, ${sql.json(translated as never)}, 'manual')`;
  assert.equal((await loadEnglishReport(report.id)).status, "ready");
  const detail = await app.inject({ method: "GET", url: `/api/site/reports/daily/${key}?lang=en` });
  assert.equal(detail.statusCode, 200, detail.body);
  assert.match(detail.body, /Frozen citation/);
  const chinese = await app.inject({ method: "GET", url: `/api/site/reports/daily/${key}` });
  assert.equal(chinese.statusCode, 200, chinese.body);
  assert.match(chinese.body, /旧刊引用/);
  const index = await app.inject({ method: "GET", url: "/api/site/reports/daily?lang=en" });
  assert.equal(JSON.parse(index.body).items.some((item: { key: string }) => item.key === key), true);
});

test("an English weekly without a written overview generates English fallback prose", async () => {
  process.env.ENGLISH_PUBLIC_ENABLED = "true";
  const key = "2049-W13";
  const source = { itemId: `frozen-weekly-${T}`, title: "机器人发布", summary: "历史摘要", sourceUrl: "https://example.com/weekly-frozen" };
  const content = { themes: [{ heading: "产品", storyRefs: [source] }] };
  const [report] = await sql<{ id: number }[]>`INSERT INTO reports (kind, key, window_start, window_end, content, generated_at, origin)
    VALUES ('weekly', ${key}, '2049-03-22', '2049-03-29', ${sql.json(content as never)}, now(), 'manual') RETURNING id`;
  assert.ok(report);
  const input = await reportEnglishInput(report.id);
  assert.ok(input);
  const translated = { themes: [{ heading: "Products", storyRefs: [{ ...source, title: "Robot launched", summary: "Historical summary" }] }] };
  await sql`INSERT INTO report_localizations (report_id, lang, report_revision, source_hash, content, origin)
    VALUES (${report.id}, 'en', ${input.revision}, ${reportEnglishHash(input)}, ${sql.json(translated as never)}, 'manual')`;
  const english = await app.inject({ method: "GET", url: `/api/site/reports/weekly/${key}?lang=en` });
  assert.equal(english.statusCode, 200, english.body);
  const body = JSON.parse(english.body) as { overview: string; lead: { leadParagraph: string } | null };
  assert.equal(body.overview, "This week features 1 story. Highlights: Robot launched.");
  assert.doesNotMatch(english.body, /本周|机器人发布|历史摘要/);
  const chinese = await app.inject({ method: "GET", url: `/api/site/reports/weekly/${key}` });
  assert.match(JSON.parse(chinese.body).overview, /本周/);
});
