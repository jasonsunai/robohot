import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { publishArticle } from "@aihot/backend/publication/publish";
import { localizePublication } from "@aihot/backend/editorial/localize";
import { englishItemState, englishItemStates, publicationCopyHash, readEnglishCopyRecord } from "@aihot/backend/publication/localizations";
import { syncEnglishLedger } from "@aihot/backend/publication/english-ledger";
import { setVisibility } from "@aihot/backend/admin/content";
import { updateSource } from "@aihot/backend/admin/sources";
import { buildApp } from "../apps/api/src/app.ts";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { MCP_TOOL_NAMES } from "@aihot/contracts/mcp";
import { loadTopicPage } from "@aihot/backend/publication/topics";
import { sha256 } from "@aihot/backend/lib/ids";

const T = tag();
const SOURCE = `test-english-ledger-${T}`;
const FULL_SOURCE = `test-english-full-${T}`;
const X_SOURCE = `test-english-x-${T}`;
const oldFlag = process.env.ENGLISH_PUBLIC_ENABLED;
const app = await buildApp();

before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, site_fulltext, syndicate_fulltext, next_fetch_at)
    VALUES (${SOURCE}, 'English ledger test', 'rss', 'T1', 'editorial', false, false, '2100-01-01')`;
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, site_fulltext, syndicate_fulltext, next_fetch_at)
    VALUES (${FULL_SOURCE}, 'English licensed full body', 'rss', 'T1', 'editorial', true, false, '2100-01-01')`;
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, site_fulltext, syndicate_fulltext, next_fetch_at)
    VALUES (${X_SOURCE}, 'English licensed X post', 'x_search', 'T1', 'editorial', true, true, '2100-01-01')`;
});

test("licensed English X detail keeps its copy while its quote translation is pending", async () => {
  process.env.ENGLISH_PUBLIC_ENABLED = "true";
  const tweetId = String(Date.now());
  const url = `https://x.com/robot/status/${tweetId}`;
  const { articleId } = await upsertMaterial({
    sourceId: X_SOURCE, url, title: "Robot gripper demo", language: "en",
    bodyText: "Robots launched a new gripper.", bodyHtml: "<p>Robots launched a new gripper.</p>",
    bodyStatus: "ok", via: "fetch", publishedAt: new Date(),
    xPost: { tweetId, authorName: "Robot Lab", handle: "robot", avatarUrl: null,
      text: "Robots launched a new gripper.",
      quoted: { authorName: "Research Lab", handle: "research", text: "机器人引用", url: "https://x.com/research/status/456" },
      media: [{ kind: "image", url: "https://example.com/gripper.jpg", alt: "机器人照片", width: 800, height: 600 }] },
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
    VALUES (${articleId}, 1, 'rule', 'pass', 'robo-products', '机器人夹爪演示', '新夹爪公开演示。', '夹爪现已公开。', 90, true)`;
  await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${articleId}`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  const record = await readEnglishCopyRecord(articleId);
  assert.ok(record);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${articleId}, 'en', 'Robot gripper demo', 'A new gripper was demonstrated.',
      'The gripper is now public.', ${publicationCopyHash(record.input)}, 'manual')`;
  assert.equal((await englishItemState(articleId)).status, "ready");
  assert.equal((await englishItemStates([articleId])).get(articleId)?.status, "ready");
  assert.equal((await app.inject({ url: `/api/site/items/${articleId}?lang=en` })).json().x.quoted, null);
  await sql`INSERT INTO quote_translations_en (tweet_id, text_hash, source_text, text_en, origin)
    VALUES ('456', ${sha256("机器人引用")}, '机器人引用', 'Robotics quote.', 'model')`;
  assert.equal((await englishItemStates([articleId])).get(articleId)?.status, "ready");
  await sql`UPDATE quote_translations_en SET text_hash = 'stale' WHERE tweet_id = '456'`;
  assert.equal((await englishItemState(articleId)).status, "ready");
  assert.equal((await app.inject({ url: `/api/site/items/${articleId}?lang=en` })).json().x.quoted, null);
  await sql`UPDATE quote_translations_en SET text_hash = ${sha256("机器人引用")} WHERE tweet_id = '456'`;
  const detail = await app.inject({ url: `/api/site/items/${articleId}?lang=en` });
  assert.equal(detail.statusCode, 200, detail.body);
  assert.equal(detail.json().channel, "x");
  assert.equal(detail.json().x.media.length, 1);
  assert.equal(detail.json().x.media[0].alt, "Post image");
  assert.equal(detail.json().x.quoted.text, "Robotics quote.");
  const original = await app.inject({ url: `/api/site/items/${articleId}/original?lang=en` });
  assert.equal(original.statusCode, 200, original.body);
  assert.equal(original.json().x.media[0].alt, "机器人照片");
  assert.equal(original.json().x.quoted.text, "机器人引用");
  assert.equal(original.headers["x-robots-tag"], "noindex");
  const fullFeed = await app.inject({ url: "/en/feed/full.xml" });
  assert.equal(fullFeed.statusCode, 200, fullFeed.body);
  const entry = fullFeed.body.match(/<item>[\s\S]*?<\/item>/g)?.find((part) => part.includes(`<guid isPermaLink="false">${articleId}</guid>`));
  assert.ok(entry, "licensed X post appears in the English full feed");
  assert.match(entry, /<content:encoded>/);
  assert.match(entry, /gripper\.jpg|gripper%2Ejpg/);
  assert.match(entry, /Robotics quote/);
  assert.doesNotMatch(entry, /机器人引用|机器人照片/);
});

test("conflicting quote languages keep the English seat but suppress the unverified quote", async () => {
  const nonce = Date.now();
  const quoteId = `${nonce + 40}`;
  const quoteText = "Hola robots";
  const input = (tweetId: string, lang: string) => ({
    sourceId: X_SOURCE, url: `https://x.com/robot/status/${tweetId}`, title: "Robot briefing",
    language: "en", bodyText: "A robot briefing was published.", bodyStatus: "ok" as const,
    via: "fetch" as const, publishedAt: new Date(),
    xPost: { tweetId, authorName: "Robot Lab", handle: "robot", text: "A robot briefing was published.",
      quoted: { authorName: "Research Lab", handle: "research", text: quoteText, lang,
        url: `https://x.com/research/status/${quoteId}` } },
  });
  const firstId = `${nonce + 41}`;
  const { articleId: first } = await upsertMaterial(input(firstId, "en"));
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
    VALUES (${first}, 1, 'rule', 'pass', 'robo-products', '机器人简报', '机器人简报已发布。', 90, true)`;
  await publishArticle(first, { releasedAt: new Date(Date.now() - 60_000) });
  const copy = await readEnglishCopyRecord(first);
  assert.ok(copy);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${first}, 'en', 'Robot briefing', 'A robot briefing was published.', NULL,
      ${publicationCopyHash(copy.input)}, 'manual')`;
  await sql.begin((tx) => syncEnglishLedger(tx, first));
  assert.equal((await englishItemState(first)).status, "ready");
  const [before] = await sql<{ in_set: boolean }[]>`SELECT in_set FROM selected_state_en WHERE article_id = ${first}`;
  assert.equal(before?.in_set, true);

  const secondId = `${nonce + 42}`;
  const { articleId: second } = await upsertMaterial(input(secondId, "es"));
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
    VALUES (${second}, 1, 'rule', 'pass', 'robo-products', '第二篇简报', '第二篇简报已发布。', 90, true)`;
  await publishArticle(second, { releasedAt: new Date(Date.now() - 60_000) });
  assert.equal((await englishItemState(first)).status, "ready");
  const [removed] = await sql<{ in_set: boolean }[]>`SELECT in_set FROM selected_state_en WHERE article_id = ${first}`;
  assert.equal(removed?.in_set, true);
  assert.equal((await app.inject({ url: `/api/site/items/${first}?lang=en` })).json().x.quoted, null);

  const movedInput = input(secondId, "es");
  movedInput.xPost.quoted.text = "Otro robots";
  const moved = await upsertMaterial(movedInput);
  assert.equal(moved.revised, false);
  assert.equal((await englishItemState(first)).status, "ready", "removing the conflicting citation restores the old quote");
  const returned = await upsertMaterial(input(secondId, "es"));
  assert.equal(returned.revised, false);
  assert.equal((await englishItemState(first)).status, "ready");

  const corrected = await upsertMaterial(input(secondId, "en"));
  assert.equal(corrected.revised, false, "a quote language correction does not reanalyse the main post");
  assert.equal((await englishItemState(first)).status, "ready");
  const [restored] = await sql<{ in_set: boolean }[]>`SELECT in_set FROM selected_state_en WHERE article_id = ${first}`;
  assert.equal(restored?.in_set, true);
  const operations = await sql<{ op: string }[]>`SELECT op FROM selected_ledger_en WHERE article_id = ${first} ORDER BY seq`;
  assert.deepEqual(operations.map((row) => row.op), ["upsert"]);
});

test("unselected English X detail hides the original post", async () => {
  process.env.ENGLISH_PUBLIC_ENABLED = "true";
  const tweetId = String(Date.now() + 1);
  const { articleId } = await upsertMaterial({
    sourceId: X_SOURCE, url: `https://x.com/robot/status/${tweetId}`, title: "机器人演示", language: "zh",
    bodyText: "机器人演示正文。", bodyHtml: "<p>机器人演示正文。</p>", bodyStatus: "ok", via: "fetch",
    publishedAt: new Date(),
    xPost: { tweetId, authorName: "Robot Lab", handle: "robot", text: "机器人演示正文。",
      media: [{ kind: "image", url: "https://example.com/robot.jpg", alt: "机器人照片" }] },
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
    VALUES (${articleId}, 1, 'rule', 'pass', 'robo-products', '机器人演示', '展示新机器人。', 50, false)`;
  await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${articleId}`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  const record = await readEnglishCopyRecord(articleId);
  assert.ok(record);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${articleId}, 'en', 'Robot demonstration', 'A new robot was demonstrated.', NULL,
      ${publicationCopyHash(record.input)}, 'manual')`;
  const detail = await app.inject({ url: `/api/site/items/${articleId}?lang=en` });
  assert.equal(detail.statusCode, 200, detail.body);
  assert.equal(detail.json().body, null);
  assert.equal(detail.json().x, null);
  const original = await app.inject({ url: `/api/site/items/${articleId}/original?lang=en` });
  assert.equal(original.statusCode, 200, original.body);
  assert.equal(original.json().body, null);
  assert.equal(original.json().x, null);
  assert.equal(original.headers["x-robots-tag"], "noindex");
});

test("licensed selected English copy stays visible while its body translation is pending", async () => {
  process.env.ENGLISH_PUBLIC_ENABLED = "true";
  const initialSnapshot = await app.inject({ method: "GET", url: "/api/v1/selected/snapshot?lang=en&limit=1000" });
  const initialCursor = JSON.parse(initialSnapshot.body).cursor as string;
  const { articleId } = await upsertMaterial({
    sourceId: FULL_SOURCE, url: `https://example.com/english-full-${T}`, title: "机器人全文报道",
    language: "zh", bodyText: "机器人发布详细技术报告。", bodyHtml: "<p>机器人发布详细技术报告。</p>",
    bodyStatus: "ok", via: "fetch", publishedAt: new Date(),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
    VALUES (${articleId}, 1, 'rule', 'pass', 'robo-models', '机器人全文报道', '发布技术报告。', '技术细节已公布。', 90, true)`;
  await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${articleId}`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  const [publication] = await sql<{ body_mode: string }[]>`SELECT body_mode FROM publications WHERE article_id = ${articleId}`;
  assert.equal(publication?.body_mode, "full");
  const record = await readEnglishCopyRecord(articleId);
  assert.ok(record);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${articleId}, 'en', 'Detailed robotics report', 'A technical report was released.',
      'Technical details are public.', ${publicationCopyHash(record.input)}, 'manual')`;
  const path = `/api/site/items/${articleId}?lang=en`;
  const pending = await app.inject({ method: "GET", url: path });
  assert.equal(pending.statusCode, 200);
  assert.equal(pending.json().body.html, null);
  await sql`INSERT INTO translations (article_id, lang, revision, body_text, body_html, complete, origin)
    VALUES (${articleId}, 'en', 1, 'A detailed robotics report was published.', '<p>A detailed robotics report was published.</p>', false, 'model')`;
  const partial = await app.inject({ method: "GET", url: path });
  assert.equal(partial.statusCode, 200);
  assert.equal(partial.json().body.html, null);
  await sql`UPDATE translations SET complete = true WHERE article_id = ${articleId} AND lang = 'en'`;
  await sql.begin((tx) => syncEnglishLedger(tx, articleId));
  const ready = await app.inject({ method: "GET", url: path });
  assert.equal(ready.statusCode, 200, ready.body);
  await sql`UPDATE publication_localizations SET title = '机器人全文报道' WHERE article_id = ${articleId} AND lang = 'en'`;
  assert.equal((await app.inject({ method: "GET", url: path })).statusCode, 404);
  const invalidSnapshot = await app.inject({ method: "GET", url: "/api/v1/selected/snapshot?lang=en&limit=1000" });
  assert.equal((JSON.parse(invalidSnapshot.body).items as { id: string }[]).some((item) => item.id === articleId), false);
  await sql`UPDATE publication_localizations SET title = 'Detailed robotics report' WHERE article_id = ${articleId} AND lang = 'en'`;
  const chineseDetail = await app.inject({ method: "GET", url: `/api/site/items/${articleId}` });
  assert.equal(chineseDetail.statusCode, 200, chineseDetail.body);
  assert.equal(chineseDetail.headers["cache-control"], "no-store");
  assert.equal(chineseDetail.headers["x-accel-expires"], "0");
  const chineseFeed = await app.inject({ method: "GET", url: "/feed.xml" });
  assert.equal(chineseFeed.headers["cache-control"], "no-store");
  const chineseSnapshot = await app.inject({ method: "GET", url: "/api/v1/selected/snapshot" });
  assert.equal(chineseSnapshot.headers["cache-control"], "no-store");
  await sql`UPDATE publications SET indexable = true WHERE article_id = ${articleId}`;
  assert.deepEqual((await englishItemStates([articleId])).get(articleId), await englishItemState(articleId));
  const sitemapIndex = await app.inject({ method: "GET", url: "/sitemap.xml" });
  assert.equal(sitemapIndex.statusCode, 200, sitemapIndex.body);
  assert.equal(sitemapIndex.headers["cache-control"], "no-store");
  assert.match(sitemapIndex.body, /\/sitemap-zh-1\.xml<\/loc>/);
  assert.match(sitemapIndex.body, /\/sitemap-en-1\.xml<\/loc>/);
  const englishSitemap = await app.inject({ method: "GET", url: "/sitemap-en-1.xml" });
  assert.equal(englishSitemap.statusCode, 200, englishSitemap.body);
  assert.equal(englishSitemap.headers["cache-control"], "no-store");
  assert.match(englishSitemap.body, new RegExp(`/en/items/${articleId}`));
  assert.doesNotMatch(englishSitemap.body, /\/original/);
  const og = await app.inject({ method: "GET", url: `/og/en/items/${articleId}.png` });
  assert.equal(og.statusCode, 200);
  assert.equal(og.headers["cache-control"], "no-store");
  assert.equal(og.headers["content-type"], "image/png");
  const topicOg = await app.inject({ method: "GET", url: "/og/en/topics/not-a-topic.png" });
  assert.equal(topicOg.statusCode, 404, "unknown English topic must not generate a card");
  const knownTopicOg = await app.inject({ method: "GET", url: "/og/en/topics/figure-ai.png" });
  assert.equal(knownTopicOg.statusCode, 200, knownTopicOg.body);
  assert.equal(knownTopicOg.headers["cache-control"], "no-store");
  const body = JSON.parse(ready.body) as { body: { html: string; kind: string } };
  assert.match(body.body.html, /A detailed robotics report/);
  assert.equal(body.body.kind, "translation");
  assert.doesNotMatch(body.body.html, /机器人/);
  const markdown = await app.inject({ method: "GET", url: `/en/items/${articleId}/markdown` });
  assert.equal(markdown.statusCode, 200, markdown.body);
  assert.match(markdown.body, /A detailed robotics report was published/);
  assert.doesNotMatch(markdown.body, /机器人发布详细技术报告/);
  const fullFeed = await app.inject({ method: "GET", url: "/en/feed/full.xml" });
  assert.equal(fullFeed.statusCode, 200, fullFeed.body);
  assert.match(fullFeed.body, new RegExp(`/en/items/${articleId}`));
  assert.match(fullFeed.body, new RegExp(`<guid isPermaLink="false">${articleId}</guid>`));
  assert.match(fullFeed.body, /<category>Models<\/category>/);
  const fullFeedEntry = fullFeed.body.match(/<item>[\s\S]*?<\/item>/g)?.find((entry) => entry.includes(`<guid isPermaLink="false">${articleId}</guid>`));
  assert.ok(fullFeedEntry);
  assert.doesNotMatch(fullFeedEntry, /<content:encoded>/, "the source does not permit redistribution");
  const categoryFeed = await app.inject({ method: "GET", url: "/en/feed/category/robo-models.xml" });
  assert.equal(categoryFeed.statusCode, 200, categoryFeed.body);
  assert.match(categoryFeed.body, /Featured · Models/);
  assert.match(categoryFeed.body, new RegExp(`/en/items/${articleId}`));
  const allFeed = await app.inject({ method: "GET", url: "/en/feed/all.xml" });
  assert.equal(allFeed.statusCode, 200, allFeed.body);
  assert.equal(allFeed.headers["cache-control"], "no-store");
  assert.match(allFeed.body, /All updates/);
  assert.match(allFeed.body, new RegExp(`/en/items/${articleId}`));
  const discovery = await app.inject({ method: "GET", url: "/en/llms.txt" });
  assert.equal(discovery.statusCode, 200, discovery.body);
  assert.equal(discovery.headers["cache-control"], "no-store");
  assert.match(discovery.body, /\/en\/feed\/all\.xml/);
  assert.match(discovery.body, /\/api\/v1\/selected\/snapshot\?lang=en/);
  const openApi = await app.inject({ method: "GET", url: "/openapi-v1.json" });
  assert.equal(openApi.statusCode, 200, openApi.body);
  const paths = JSON.parse(openApi.body).paths;
  for (const path of ["/api/v1/selected/snapshot", "/api/v1/selected/changes"]) {
    const lang = paths[path].get.parameters.find((parameter: { name?: string }) => parameter.name === "lang");
    assert.deepEqual(lang.schema.enum, ["zh-CN", "en"]);
    assert.equal(lang.schema.default, "zh-CN");
  }
  const agentLatest = await app.inject({ method: "GET", url: "/api/v1/agent/latest?lang=en" });
  assert.equal(agentLatest.statusCode, 200, agentLatest.body);
  assert.match(agentLatest.body, /Detailed robotics report/);
  assert.doesNotMatch(agentLatest.body, /机器人全文报道/);
  const agentSearch = await app.inject({ method: "GET", url: "/api/v1/agent/search?lang=en&q=robotics" });
  assert.equal(agentSearch.statusCode, 200, agentSearch.body);
  assert.match(agentSearch.body, /Detailed robotics report/);
  const pool = await app.inject({ method: "GET", url: "/api/site/pool?lang=en&q=robotics" });
  assert.equal(pool.statusCode, 200, pool.body);
  assert.equal(pool.headers["cache-control"], "no-store");
  assert.equal(JSON.parse(pool.body).items.find((item: { id: string }) => item.id === articleId)?.title, "Detailed robotics report");
  assert.doesNotMatch(pool.body, /机器人全文报道/);
  const chineseSearch = await app.inject({ method: "GET", url: "/api/site/pool?lang=en&q=机器人全文报道" });
  assert.equal(JSON.parse(chineseSearch.body).items.some((item: { id: string }) => item.id === articleId), false);
  const titleOnlySearch = await app.inject({ method: "GET", url: "/api/site/pool?lang=en&q=published" });
  assert.equal(JSON.parse(titleOnlySearch.body).items.some((item: { id: string }) => item.id === articleId), false);
  const fullTextSearch = await app.inject({ method: "GET", url: "/api/site/pool?lang=en&q=published&tab=relevance" });
  assert.equal(JSON.parse(fullTextSearch.body).items.some((item: { id: string }) => item.id === articleId), true);
  await sql`UPDATE publications SET tags = ARRAY['entity:figure-ai'] WHERE article_id = ${articleId}`;
  const aliasSearch = await app.inject({ method: "GET", url: "/api/site/pool?lang=en&q=Figure&tab=relevance" });
  assert.equal(aliasSearch.statusCode, 200, aliasSearch.body);
  assert.equal(JSON.parse(aliasSearch.body).items.some((item: { id: string }) => item.id === articleId), true);
  const aliasNewest = await app.inject({ method: "GET", url: "/api/site/pool?lang=en&q=Figure" });
  assert.equal(JSON.parse(aliasNewest.body).items.some((item: { id: string }) => item.id === articleId), true);
  const aliasAgent = await app.inject({ method: "GET", url: "/api/v1/agent/search?lang=en&q=Figure" });
  assert.equal(aliasAgent.statusCode, 200, aliasAgent.body);
  assert.match(aliasAgent.body, /Detailed robotics report/);
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  const client = new Client({ name: "english-test", version: "1.0.0" });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`${address}/api/mcp`)));
    const latest = await client.callTool({ name: MCP_TOOL_NAMES.latest, arguments: { lang: "en" } });
    assert.equal(latest.isError, undefined);
    assert.match(JSON.stringify(latest.structuredContent), /Detailed robotics report/);
    assert.doesNotMatch(JSON.stringify(latest.structuredContent), /机器人全文报道/);
    for (const [name, args, expected] of [
      [MCP_TOOL_NAMES.search, { lang: "en", q: "  " }, "Search query must contain 2 to 200 characters."],
      [MCP_TOOL_NAMES.daily, { lang: "en", date: "2026-02-31" }, "2026-02-31 is not a valid calendar date."],
      [MCP_TOOL_NAMES.weekly, { lang: "en", week: "2026-W99" }, "2026-W99 is not a valid ISO week."],
      [MCP_TOOL_NAMES.monthly, { lang: "en", month: "2026-13" }, "2026-13 is not a valid month."],
    ] as const) {
      const invalid = await client.callTool({ name, arguments: args });
      assert.equal(invalid.isError, true);
      assert.equal((invalid.structuredContent as { error: { message: string } }).error.message, expected);
      assert.doesNotMatch(JSON.stringify(invalid.structuredContent), /[\u3400-\u9fff]/);
    }
    delete process.env.ENGLISH_PUBLIC_ENABLED;
    const closed = await client.callTool({ name: MCP_TOOL_NAMES.latest, arguments: { lang: "en" } });
    assert.equal(closed.isError, true);
    assert.match(JSON.stringify(closed.structuredContent), /not_found/);
    process.env.ENGLISH_PUBLIC_ENABLED = "true";
  } finally {
    await client.close();
    app.server.closeAllConnections();
  }
  const chineseBeforeRestriction = await app.inject({ method: "GET", url: `/api/site/items/${articleId}` });
  assert.match(chineseBeforeRestriction.body, /机器人发布详细技术报告/);
  await sql`UPDATE sources SET syndicate_fulltext = true WHERE id = ${FULL_SOURCE}`;
  await sql`UPDATE publications SET syndicate = true WHERE article_id = ${articleId}`;
  const chineseFullFeed = await app.inject({ method: "GET", url: "/feed/full.xml" });
  assert.match(chineseFullFeed.body, /机器人发布详细技术报告/);
  const beforeRevocation = await app.inject({ method: "GET", url: "/api/v1/selected/snapshot?lang=en&limit=1000" });
  assert.equal(JSON.parse(beforeRevocation.body).items.some((item: { id: string }) => item.id === articleId), true);
  const [sourceBeforeRevocation] = await sql<{ updated_at: Date }[]>`SELECT updated_at FROM sources WHERE id = ${FULL_SOURCE}`;
  await updateSource(FULL_SOURCE, { patch: { site_fulltext: false, syndicate_fulltext: false },
    version: sourceBeforeRevocation!.updated_at.toISOString(), reason: "test licence revocation" }, "test");
  const chineseAfterRestriction = await app.inject({ method: "GET", url: `/api/site/items/${articleId}` });
  assert.equal(chineseAfterRestriction.statusCode, 200, chineseAfterRestriction.body);
  assert.doesNotMatch(JSON.stringify(JSON.parse(chineseAfterRestriction.body).body), /机器人发布详细技术报告/);
  const chineseMarkdown = await app.inject({ method: "GET", url: `/items/${articleId}/markdown` });
  assert.doesNotMatch(chineseMarkdown.body, /机器人发布详细技术报告/);
  const chineseFeedAfterRestriction = await app.inject({ method: "GET", url: "/feed/full.xml" });
  assert.doesNotMatch(chineseFeedAfterRestriction.body, /机器人发布详细技术报告/);
  const revokedDetail = await app.inject({ method: "GET", url: path });
  assert.equal(revokedDetail.statusCode, 200);
  assert.equal(revokedDetail.json().body, null, "source licence closes the English body before republishing");
  const revokedSnapshot = await app.inject({ method: "GET", url: "/api/v1/selected/snapshot?lang=en&limit=1000" });
  assert.equal(JSON.parse(revokedSnapshot.body).items.some((item: { id: string }) => item.id === articleId), true);
  const revokedChanges = await app.inject({ method: "GET", url: `/api/v1/selected/changes?lang=en&cursor=${encodeURIComponent(initialCursor)}` });
  assert.equal(JSON.parse(revokedChanges.body).changes.some((change: { op: string; id?: string }) => change.op === "remove" && change.id === articleId), false);
  const revocationDelta = await app.inject({ method: "GET", url: `/api/v1/selected/changes?lang=en&cursor=${encodeURIComponent(JSON.parse(beforeRevocation.body).cursor)}` });
  assert.equal(JSON.parse(revocationDelta.body).changes.some((change: { op: string; id?: string }) => change.op === "remove" && change.id === articleId), false);
  assert.deepEqual((await englishItemStates([articleId])).get(articleId), await englishItemState(articleId));
  const revokedOg = await app.inject({ method: "GET", url: `/og/en/items/${articleId}.png` });
  assert.equal(revokedOg.statusCode, 200);
  const revokedPool = await app.inject({ method: "GET", url: "/api/site/pool?lang=en&q=robotics" });
  assert.equal(JSON.parse(revokedPool.body).items.some((item: { id: string }) => item.id === articleId), true);
  const revokedSitemap = await app.inject({ method: "GET", url: "/sitemaps/en-1.xml" });
  assert.match(revokedSitemap.body, new RegExp(`/en/items/${articleId}`));
  const revokedFullTextSearch = await app.inject({ method: "GET", url: "/api/site/pool?lang=en&q=published&tab=relevance" });
  assert.equal(JSON.parse(revokedFullTextSearch.body).items.some((item: { id: string }) => item.id === articleId), false);
  const revokedFeed = await app.inject({ method: "GET", url: "/en/feed.xml" });
  assert.match(revokedFeed.body, new RegExp(`/en/items/${articleId}`));
  await sql`UPDATE sources SET site_fulltext = true WHERE id = ${FULL_SOURCE}`;
  const original = await app.inject({ method: "GET", url: `/api/site/items/${articleId}/original?lang=en` });
  assert.equal(original.statusCode, 200);
  assert.match(JSON.parse(original.body).body.html, /机器人/);
  assert.equal(original.headers["x-robots-tag"], "noindex");
});

test("unselected English detail and original mode offer only the summary", async () => {
  process.env.ENGLISH_PUBLIC_ENABLED = "true";
  const { articleId } = await upsertMaterial({
    sourceId: FULL_SOURCE, url: `https://example.com/english-original-${T}`, title: "机器人原文报道",
    language: "zh", bodyText: "机器人原文正文。", bodyHtml: "<p>机器人原文正文。</p>",
    bodyStatus: "ok", via: "fetch", publishedAt: new Date(),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
    VALUES (${articleId}, 1, 'rule', 'pass', 'robo-models', '机器人原文报道', '机器人原文摘要。', 50, false)`;
  await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${articleId}`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  const record = await readEnglishCopyRecord(articleId);
  assert.ok(record);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${articleId}, 'en', 'Original robotics report', 'A robotics report summary.', NULL,
      ${publicationCopyHash(record.input)}, 'manual')`;
  const detail = await app.inject({ method: "GET", url: `/api/site/items/${articleId}?lang=en` });
  assert.equal(detail.statusCode, 200, detail.body);
  assert.equal(JSON.parse(detail.body).readingMode, "summary-only");
  assert.equal(JSON.parse(detail.body).body, null);
  const original = await app.inject({ method: "GET", url: `/api/site/items/${articleId}/original?lang=en` });
  assert.equal(original.statusCode, 200, original.body);
  assert.equal(original.json().body, null);
  assert.equal(original.headers["x-robots-tag"], "noindex");
});

test("English all-updates RSS includes ready unselected items and removes withdrawals", async () => {
  process.env.ENGLISH_PUBLIC_ENABLED = "true";
  const { articleId } = await upsertMaterial({
    sourceId: SOURCE, url: `https://example.com/english-all-${T}`, title: "机器人新品发布",
    language: "zh", bodyText: "机器人公司公布新品。", bodyStatus: "ok", via: "fetch", publishedAt: new Date(),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
    VALUES (${articleId}, 1, 'rule', 'pass', 'robo-models', '机器人新品发布', '机器人公司公布新品。', 50, false)`;
  await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${articleId}`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  const record = await readEnglishCopyRecord(articleId);
  assert.ok(record);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${articleId}, 'en', 'Robotics company launches a new product', 'A robotics company announced a new product.',
      NULL, ${publicationCopyHash(record.input)}, 'manual')`;
  const summaryDetail = await app.inject({ method: "GET", url: `/api/site/items/${articleId}?lang=en` });
  assert.equal(summaryDetail.statusCode, 200, summaryDetail.body);
  assert.equal(JSON.parse(summaryDetail.body).readingMode, "summary-only");
  const featured = await app.inject({ method: "GET", url: "/en/feed.xml" });
  const all = await app.inject({ method: "GET", url: "/en/feed/all.xml" });
  assert.equal(all.statusCode, 200, all.body);
  assert.doesNotMatch(featured.body, new RegExp(`/en/items/${articleId}`));
  assert.match(all.body, new RegExp(`/en/items/${articleId}`));
  assert.match(all.body, /Robotics company launches a new product/);
  assert.doesNotMatch(all.body, /机器人新品发布|<content:encoded>/);
  await sql`UPDATE publications SET published_at = now() - interval '8 days' WHERE article_id = ${articleId}`;
  const outsideWindow = await app.inject({ method: "GET", url: "/en/feed/all.xml" });
  assert.doesNotMatch(outsideWindow.body, new RegExp(`/en/items/${articleId}`));
  await sql`UPDATE publications SET published_at = now() - interval '2 minutes' WHERE article_id = ${articleId}`;
  const pendingPrefix = `test-en-feed-pending-${T}-`;
  await sql`INSERT INTO articles (id, source_id, identity_key, url, title, discovered_at, timeline_at, published_at)
    SELECT ${pendingPrefix} || g::text, ${SOURCE}, ${pendingPrefix} || 'identity-' || g::text,
      'https://example.com/' || ${pendingPrefix} || g::text, '待翻译', now() - interval '1 minute',
      now() - interval '1 minute', now() - interval '1 minute' FROM generate_series(1, 201) AS g`;
  await sql`INSERT INTO publications (article_id, source_id, channel, url, title, discovered_at, timeline_at, sort_at, published_at, eligible)
    SELECT id, source_id, 'news', url, title, discovered_at, timeline_at, timeline_at, published_at, true
    FROM articles WHERE id LIKE ${`${pendingPrefix}%`}`;
  const afterPendingPage = await app.inject({ method: "GET", url: "/en/feed/all.xml" });
  assert.match(afterPendingPage.body, new RegExp(`/en/items/${articleId}`), "ready item beyond 200 pending candidates remains in the feed");
  await sql`DELETE FROM articles WHERE id LIKE ${`${pendingPrefix}%`}`;
  await setVisibility(articleId, { visibility: "withdrawn", reason: "test withdrawal", version: 0 }, "test");
  const removed = await app.inject({ method: "GET", url: "/en/feed/all.xml" });
  assert.doesNotMatch(removed.body, new RegExp(`/en/items/${articleId}`));
});
after(async () => {
  if (oldFlag === undefined) delete process.env.ENGLISH_PUBLIC_ENABLED;
  else process.env.ENGLISH_PUBLIC_ENABLED = oldFlag;
  await app.close();
  await stopBoss();
  await closeDb();
});

test("English sync has independent cursors, waits for current copy, and removes withdrawals", async () => {
  delete process.env.ENGLISH_PUBLIC_ENABLED;
  const closed = await app.inject({ method: "GET", url: "/api/v1/selected/snapshot?lang=en" });
  assert.equal(closed.statusCode, 404);
  assert.equal(closed.headers["cache-control"], "no-store");
  const closedDetail = await app.inject({ method: "GET", url: "/api/site/items/example?lang=en" });
  assert.equal(closedDetail.statusCode, 404);
  assert.equal(closedDetail.headers["cache-control"], "no-store");
  const closedMarkdown = await app.inject({ method: "GET", url: "/en/items/example/markdown" });
  assert.equal(closedMarkdown.statusCode, 404);
  assert.equal(closedMarkdown.headers["cache-control"], "no-store");
  const closedFeed = await app.inject({ method: "GET", url: "/en/feed.xml" });
  assert.equal(closedFeed.statusCode, 404);
  assert.equal(closedFeed.headers["cache-control"], "no-store");
  const closedAllFeed = await app.inject({ method: "GET", url: "/en/feed/all.xml" });
  assert.equal(closedAllFeed.statusCode, 404);
  assert.equal(closedAllFeed.headers["cache-control"], "no-store");
  const closedDiscovery = await app.inject({ method: "GET", url: "/en/llms.txt" });
  assert.equal(closedDiscovery.statusCode, 404);
  assert.equal(closedDiscovery.headers["cache-control"], "no-store");
  const closedAgent = await app.inject({ method: "GET", url: "/api/v1/agent/latest?lang=en" });
  assert.equal(closedAgent.statusCode, 404);
  assert.equal(closedAgent.headers["cache-control"], "no-store");
  const closedPool = await app.inject({ method: "GET", url: "/api/site/pool?lang=en" });
  assert.equal(closedPool.statusCode, 404);
  assert.equal(closedPool.headers["cache-control"], "no-store");
  const closedSitemap = await app.inject({ method: "GET", url: "/sitemaps/en-1.xml" });
  assert.equal(closedSitemap.statusCode, 404);
  assert.equal(closedSitemap.headers["cache-control"], "no-store");
  const closedOpenApi = await app.inject({ method: "GET", url: "/openapi-v1.json" });
  assert.equal(closedOpenApi.statusCode, 200);
  assert.equal(closedOpenApi.headers["cache-control"], "no-store");
  for (const path of ["/api/v1/selected/snapshot", "/api/v1/selected/changes"]) {
    assert.equal(JSON.parse(closedOpenApi.body).paths[path].get.parameters.some((parameter: { name?: string }) => parameter.name === "lang"), false);
  }
  assert.doesNotMatch(closedOpenApi.body, /lang=en|English returns only current ready content/);
  const chineseSitemap = await app.inject({ method: "GET", url: "/sitemap.xml" });
  assert.equal(chineseSitemap.statusCode, 200, chineseSitemap.body);
  assert.match(chineseSitemap.body, /<urlset /);
  assert.doesNotMatch(chineseSitemap.body, /\/sitemap-en-1\.xml/);

  process.env.ENGLISH_PUBLIC_ENABLED = "true";
  const openOpenApi = await app.inject({ method: "GET", url: "/openapi-v1.json", headers: { "if-none-match": String(closedOpenApi.headers.etag) } });
  assert.equal(openOpenApi.statusCode, 200);
  assert.notEqual(openOpenApi.headers.etag, closedOpenApi.headers.etag);
  assert.deepEqual(JSON.parse(openOpenApi.body).paths["/api/v1/selected/snapshot"].get.parameters
    .find((parameter: { name?: string }) => parameter.name === "lang").schema.enum, ["zh-CN", "en"]);
  const baseline = await app.inject({ method: "GET", url: "/api/v1/selected/snapshot?lang=en&limit=1000" });
  assert.equal(baseline.statusCode, 200, baseline.body);
  const before = JSON.parse(baseline.body) as { cursor: string };

  const { articleId } = await upsertMaterial({
    sourceId: SOURCE, url: `https://example.com/english-ledger-${T}`, title: `机器人发布新产品 ${T}`,
    language: "zh", bodyText: "机器人发布新产品。", bodyHtml: "<p>机器人发布新产品。</p>",
    bodyStatus: "ok", via: "fetch", publishedAt: new Date(),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
    VALUES (${articleId}, 1, 'rule', 'pass', 'robo-models', '机器人发布新产品', '该公司发布新产品。', '产品正式发布。', 90, true)`;
  await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${articleId}`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  await sql`UPDATE publications SET tags = ARRAY['运动控制']::text[] WHERE article_id = ${articleId}`;

  const notReady = await app.inject({ method: "GET", url: "/api/v1/selected/snapshot?lang=en&limit=1000" });
  assert.equal(JSON.parse(notReady.body).items.some((item: { id: string }) => item.id === articleId), false);
  const pendingDetail = await app.inject({ method: "GET", url: `/api/site/items/${articleId}?lang=en` });
  assert.equal(pendingDetail.statusCode, 404);
  assert.equal(pendingDetail.headers["cache-control"], "no-store");
  const availabilityUrl = `/api/site/items/availability?ids=${articleId}&lang=en`;
  const pendingAvailability = await app.inject({ method: "GET", url: availabilityUrl });
  assert.equal(JSON.parse(pendingAvailability.body)[articleId].status, "unavailable");
  const pendingTopic = await loadTopicPage("motion-control", 1, new Date(), "en");
  assert.equal(pendingTopic?.items.some((item) => item.id === articleId), false);
  const record = await readEnglishCopyRecord(articleId);
  assert.ok(record);
  await sql.begin(async (tx) => {
    await tx`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
      VALUES (${articleId}, 'en', 'Robotics company launches a product', 'The company launches a new product.',
        'A product was launched.', ${publicationCopyHash(record.input)}, 'manual')`;
    await syncEnglishLedger(tx, articleId);
  });
  const ready = await app.inject({ method: "GET", url: "/api/v1/selected/snapshot?lang=en&limit=1000" });
  const snapshot = JSON.parse(ready.body) as { cursor: string; items: Array<{ id: string; title: string; links: { aihot: string } }> };
  const item = snapshot.items.find((entry) => entry.id === articleId);
  assert.equal(item?.title, "Robotics company launches a product");
  assert.ok(item?.links.aihot.endsWith(`/en/items/${articleId}`));
  assert.equal(ready.headers["cache-control"], "no-store");
  const detail = await app.inject({ method: "GET", url: `/api/site/items/${articleId}?lang=en` });
  assert.equal(detail.statusCode, 200, detail.body);
  assert.equal(JSON.parse(detail.body).title, "Robotics company launches a product");
  assert.equal(detail.headers["cache-control"], "no-store");
  const changesFrom = async (cursor: string) => {
    const response = await app.inject({ method: "GET", url: `/api/v1/selected/changes?lang=en&cursor=${encodeURIComponent(cursor)}` });
    assert.equal(response.statusCode, 200, response.body);
    return JSON.parse(response.body) as { cursor: string; changes: Array<{ op: string; id?: string; item?: { id: string; title: string } }> };
  };
  await sql`UPDATE publication_localizations SET title = 'Robotics firm launches a new product' WHERE article_id = ${articleId} AND lang = 'en'`;
  assert.equal(await localizePublication(articleId), "ready");
  const revised = await changesFrom(snapshot.cursor);
  const replayed = await changesFrom(before.cursor);
  assert.ok(replayed.changes.filter(entry => entry.op === "upsert" && entry.item?.id === articleId).every(entry => entry.item?.title === "Robotics firm launches a new product"));
  assert.equal(revised.changes.at(-1)?.op, "upsert");
  assert.equal(revised.changes.at(-1)?.item?.id, articleId);
  assert.equal(revised.changes.at(-1)?.item?.title, "Robotics firm launches a new product");
  await sql`UPDATE publication_localizations SET title = '仍是中文标题' WHERE article_id = ${articleId} AND lang = 'en'`;
  const reconcileScript = fileURLToPath(new URL("../scripts/reconcile-manual-english.ts", import.meta.url));
  const reconciliation = JSON.parse(execFileSync(process.execPath, [reconcileScript, articleId], { env: process.env, encoding: "utf8" }));
  assert.deepEqual(reconciliation, { articleId, status: "needs_human_review", ledger: "remove" });
  const removedChange = await changesFrom(revised.cursor);
  assert.equal(removedChange.changes.at(-1)?.op, "remove");
  assert.equal(removedChange.changes.at(-1)?.id, articleId);
  await sql`UPDATE publication_localizations SET title = 'Robotics company launches a product' WHERE article_id = ${articleId} AND lang = 'en'`;
  assert.equal(await localizePublication(articleId), "ready");
  const restored = await changesFrom(removedChange.cursor);
  assert.equal(restored.changes.at(-1)?.op, "upsert");
  assert.equal(restored.changes.at(-1)?.item?.title, "Robotics company launches a product");
  const englishAvailability = await app.inject({ method: "GET", url: availabilityUrl });
  assert.equal(JSON.parse(englishAvailability.body)[articleId].title, "Robotics company launches a product");
  const chineseAvailability = await app.inject({ method: "GET", url: `/api/site/items/availability?ids=${articleId}` });
  assert.equal(JSON.parse(chineseAvailability.body)[articleId].title, "机器人发布新产品");
  const englishTopic = await loadTopicPage("motion-control", 1, new Date(), "en");
  const chineseTopic = await loadTopicPage("motion-control", 1, new Date());
  assert.equal(englishTopic?.topic.name, "Motion control");
  const englishTopicItem = englishTopic?.items.find((entry) => entry.id === articleId);
  assert.equal(englishTopicItem?.title, "Robotics company launches a product");
  assert.deepEqual(englishTopicItem?.tags, ["Motion control"]);
  assert.equal(englishTopicItem?.x, null);
  assert.equal(chineseTopic?.items.find((entry) => entry.id === articleId)?.title, "机器人发布新产品");
  const englishTopicApi = await app.inject({ method: "GET", url: "/api/site/topics/motion-control?lang=en" });
  assert.equal(englishTopicApi.statusCode, 200, englishTopicApi.body);
  assert.equal(englishTopicApi.headers["cache-control"], "no-store");
  assert.equal(JSON.parse(englishTopicApi.body).items.find((entry: { id: string }) => entry.id === articleId)?.title,
    "Robotics company launches a product");
  const englishTopicsApi = await app.inject({ method: "GET", url: "/api/site/topics?lang=en" });
  assert.equal(englishTopicsApi.statusCode, 200, englishTopicsApi.body);
  assert.equal(englishTopicsApi.headers["cache-control"], "no-store");
  assert.equal(JSON.parse(englishTopicsApi.body).topics.find((entry: { slug: string }) => entry.slug === "motion-control")?.name,
    "Motion control");
  for (let n = 0; n < 21; n++) {
    const pendingId = `topic-pending-${n}-${T}`;
    const later = new Date(Date.now() + (n + 1) * 60_000);
    await sql`INSERT INTO articles (id, source_id, identity_key, url, title, timeline_at, discovered_at)
      VALUES (${pendingId}, ${SOURCE}, ${pendingId}, ${`https://example.com/${pendingId}`}, '待译文章', ${later}, now())`;
    await sql`INSERT INTO publications (article_id, source_id, title, summary, url, timeline_at, discovered_at,
        sort_at, selected, eligible, visible_after, tags, channel, category)
      VALUES (${pendingId}, ${SOURCE}, '待译文章', '待译摘要', ${`https://example.com/${pendingId}`},
        ${later}, now(), ${later}, true, true, now() - interval '1 minute', ARRAY['运动控制'], 'news', 'robo-models')`;
  }
  const olderReady = await loadTopicPage("motion-control", 1, new Date(), "en");
  assert.equal(olderReady?.topic.latest?.title, "Robotics company launches a product",
    "newer pending translations must not hide the latest ready English issue");
  assert.equal(olderReady?.items.some((entry) => entry.id === articleId), true,
    "the first English page must fill from ready seats beyond pending Chinese seats");
  assert.equal(olderReady?.pageCount, 1);
  assert.equal(await loadTopicPage("motion-control", 2, new Date(), "en"), null);
  const pendingTopicSitemap = await app.inject({ method: "GET", url: "/sitemaps/en-1.xml" });
  assert.doesNotMatch(pendingTopicSitemap.body, /\/en\/topics\/motion-control\/page\/2<\/loc>/);
  for (let n = 0; n < 21; n++) {
    const pendingId = `topic-pending-${n}-${T}`;
    const pendingRecord = await readEnglishCopyRecord(pendingId);
    assert.ok(pendingRecord);
    await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
      VALUES (${pendingId}, 'en', ${`Ready topic update ${n}`}, ${`English summary ${n}.`}, NULL,
        ${publicationCopyHash(pendingRecord.input)}, 'manual')`;
  }
  const secondEnglishPage = await loadTopicPage("motion-control", 2, new Date(), "en");
  assert.equal(secondEnglishPage?.pageCount, 2);
  assert.ok(secondEnglishPage?.items.length);
  const topicSitemap = await app.inject({ method: "GET", url: "/sitemaps/en-1.xml" });
  assert.equal(topicSitemap.statusCode, 200, topicSitemap.body);
  assert.match(topicSitemap.body, /\/en\/topics\/motion-control\/page\/2<\/loc>/);
  assert.doesNotMatch(topicSitemap.body, /\/en\/topics\/motion-control\/page\/3<\/loc>/);
  const markdown = await app.inject({ method: "GET", url: `/en/items/${articleId}/markdown` });
  assert.equal(markdown.statusCode, 200, markdown.body);
  assert.equal(markdown.headers["cache-control"], "no-store");
  assert.match(markdown.body, /# Robotics company launches a product/);
  assert.doesNotMatch(markdown.body, /机器人发布新产品/);
  const original = await app.inject({ method: "GET", url: `/api/site/items/${articleId}/original?lang=en` });
  assert.equal(original.statusCode, 200, original.body);
  assert.equal(original.headers["x-robots-tag"], "noindex");
  const readyAvailability = await app.inject({ method: "GET", url: availabilityUrl });
  assert.equal(JSON.parse(readyAvailability.body)[articleId].status, "public");
  const feed = await app.inject({ method: "GET", url: "/en/feed.xml" });
  assert.equal(feed.statusCode, 200, feed.body);
  assert.equal(feed.headers["cache-control"], "no-store");
  assert.match(feed.body, /Robotics company launches a product/);
  assert.match(feed.body, new RegExp(`/en/items/${articleId}`));
  assert.match(feed.body, new RegExp(`<guid isPermaLink="false">${articleId}</guid>`));
  assert.doesNotMatch(feed.body, /机器人发布新产品/);

  const delta = await app.inject({ method: "GET", url: `/api/v1/selected/changes?lang=en&cursor=${encodeURIComponent(before.cursor)}` });
  assert.equal(JSON.parse(delta.body).changes.some((change: { op: string; item?: { id: string } }) => change.op === "upsert" && change.item?.id === articleId), true);
  const wrongCursor = await app.inject({ method: "GET", url: `/api/v1/selected/changes?cursor=${encodeURIComponent(before.cursor)}` });
  assert.equal(wrongCursor.statusCode, 409);

  await sql`UPDATE articles SET selection_adds_value=false WHERE id=${articleId}`;
  await publishArticle(articleId);
  const deselected = (await app.inject({ url: `/api/v1/selected/changes?lang=en&cursor=${encodeURIComponent(before.cursor)}` })).json();
  assert.ok(deselected.changes.some((entry: { op: string; id?: string }) => entry.op === 'remove' && entry.id === articleId));
  assert.ok(!deselected.changes.some((entry: { item?: { id: string } }) => entry.item?.id === articleId));
  await sql`UPDATE articles SET selection_adds_value=true WHERE id=${articleId}`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  await setVisibility(articleId, { visibility: "withdrawn", reason: "test withdrawal", version: 0 }, "test");
  const withdrawnReplay = (await app.inject({ url: `/api/v1/selected/changes?lang=en&cursor=${encodeURIComponent(before.cursor)}` })).json();
  assert.ok(!withdrawnReplay.changes.some((entry: { item?: { id: string } }) => entry.item?.id === articleId));
  const after = await app.inject({ method: "GET", url: `/api/v1/selected/changes?lang=en&cursor=${encodeURIComponent(snapshot.cursor)}` });
  assert.equal(JSON.parse(after.body).changes.some((change: { op: string; id?: string }) => change.op === "remove" && change.id === articleId), true);
  const removed = await app.inject({ method: "GET", url: "/api/v1/selected/snapshot?lang=en&limit=1000" });
  assert.equal(JSON.parse(removed.body).items.some((entry: { id: string }) => entry.id === articleId), false);
  const removedAvailability = await app.inject({ method: "GET", url: availabilityUrl });
  assert.equal(JSON.parse(removedAvailability.body)[articleId].status, "unavailable");
  const removedDetail = await app.inject({ method: "GET", url: `/api/site/items/${articleId}?lang=en` });
  assert.equal(removedDetail.statusCode, 404);
  assert.equal(removedDetail.headers["cache-control"], "no-store");
  const removedMarkdown = await app.inject({ method: "GET", url: `/en/items/${articleId}/markdown` });
  assert.equal(removedMarkdown.statusCode, 404);
  const removedFeed = await app.inject({ method: "GET", url: "/en/feed.xml" });
  assert.doesNotMatch(removedFeed.body, new RegExp(`/en/items/${articleId}`));
});

test("English Agent latest follows the site's timeline for a newly surfaced old article", async () => {
  process.env.ENGLISH_PUBLIC_ENABLED = "true";
  const id = `agent-backfill-${T}`;
  const url = `https://example.com/${id}`;
  const surfaced = new Date(Date.now() - 60_000);
  const original = new Date(Date.now() - 30 * 86400_000);
  await sql`INSERT INTO articles (id, source_id, identity_key, url, title, timeline_at, discovered_at, published_at)
    VALUES (${id}, ${SOURCE}, ${id}, ${url}, '补录的旧文章', ${surfaced}, ${surfaced}, ${original})`;
  await sql`INSERT INTO publications (article_id, source_id, title, summary, reason, url, timeline_at, sort_at,
      published_at, discovered_at, selected, eligible, visible_after, category, channel)
    VALUES (${id}, ${SOURCE}, '补录的旧文章', '旧稿今日进入精选。', '该事件值得关注。', ${url},
      ${surfaced}, ${surfaced}, ${original}, ${surfaced}, true, true, ${surfaced}, 'robo-models', 'news')`;
  const record = await readEnglishCopyRecord(id);
  assert.ok(record);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${id}, 'en', 'A historical robotics report newly featured', 'An older report entered the featured timeline today.',
      'The event is relevant.', ${publicationCopyHash(record.input)}, 'manual')`;
  const chinese = await app.inject({ method: "GET", url: "/api/v1/items?window=24h" });
  assert.equal(JSON.parse(chinese.body).items.some((item: { id: string }) => item.id === id), true);
  const english = await app.inject({ method: "GET", url: "/api/v1/agent/latest?lang=en&window=24h" });
  assert.equal(english.statusCode, 200, english.body);
  assert.match(english.body, /A historical robotics report newly featured/);
  assert.doesNotMatch(english.body, /补录的旧文章/);
});

test("topic APIs keep Chinese defaults and hide English while the public gate is closed", async () => {
  process.env.ENGLISH_PUBLIC_ENABLED = "false";
  const english = await app.inject({ method: "GET", url: "/api/site/topics?lang=en" });
  assert.equal(english.statusCode, 404);
  assert.equal(english.headers["cache-control"], "no-store");
  const detail = await app.inject({ method: "GET", url: "/api/site/topics/motion-control?lang=en" });
  assert.equal(detail.statusCode, 404);
  const chinese = await app.inject({ method: "GET", url: "/api/site/topics" });
  assert.equal(chinese.statusCode, 200, chinese.body);
  assert.equal(JSON.parse(chinese.body).topics.find((topic: { slug: string }) => topic.slug === "motion-control").name, "运动控制");
  const thirdLanguage = await app.inject({ method: "GET", url: "/api/site/topics?lang=fr" });
  assert.equal(thirdLanguage.statusCode, 400);
});
