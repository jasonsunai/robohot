import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { publishArticle } from "@aihot/backend/publication/publish";
import { localizeStory } from "@aihot/backend/editorial/localize-story";
import { loadEnglishStories, loadEnglishStory } from "@aihot/backend/publication/story-localizations";
import { englishStoryDetailIds } from "@aihot/backend/publication/story-detail-en";
import { publicationCopyHash, readEnglishCopyRecord } from "@aihot/backend/publication/localizations";
import { buildApp } from "../apps/api/src/app.ts";

const T = tag();
const SOURCE = `test-english-story-${T}`;
const app = await buildApp();
const oldFlag = process.env.ENGLISH_PUBLIC_ENABLED;
before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, site_fulltext, next_fetch_at)
    VALUES (${SOURCE}, 'Story test', 'rss', 'T1', 'editorial', false, '2100-01-01')`;
});
after(async () => {
  if (oldFlag === undefined) delete process.env.ENGLISH_PUBLIC_ENABLED;
  else process.env.ENGLISH_PUBLIC_ENABLED = oldFlag;
  await app.close(); await stopBoss(); await closeDb();
});

test("English event projection follows the current story and disappears on merge", async () => {
  const [story] = await sql<{ id: number; public_id: string }[]>`
    INSERT INTO stories (public_id, title, first_report_at, latest_at)
    VALUES (${randomUUID()}, 'Robot launch', now(), now()) RETURNING id, public_id`;
  const [fact] = await sql<{ id: number }[]>`
    INSERT INTO facts (public_id, story_id, title) VALUES (${`en-story-${T}`}, ${story!.id}, 'Robot launch') RETURNING id`;
  const { articleId } = await upsertMaterial({
    sourceId: SOURCE, url: `https://example.com/en-story-${T}`, title: "Robot launch", language: "en",
    bodyText: "A robot was launched.", via: "fetch", publishedAt: new Date(),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
    VALUES (${articleId}, 1, 'rule', 'pass', 'robo-models', '机器人发布', '机器人已经发布。', 90, true)`;
  await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${fact!.id}, ${articleId}, 'primary')`;
  await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${articleId}`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  const path = `/api/site/stories/${story!.public_id}?lang=en`;
  delete process.env.ENGLISH_PUBLIC_ENABLED;
  const closed = await app.inject({ method: "GET", url: path });
  assert.equal(closed.statusCode, 404);
  const closedHot = await app.inject({ method: "GET", url: "/api/site/hot?lang=en" });
  assert.equal(closedHot.statusCode, 404);
  assert.equal(closedHot.headers["cache-control"], "no-store");
  process.env.ENGLISH_PUBLIC_ENABLED = "true";
  const hot = await app.inject({ method: "GET", url: "/api/site/hot?lang=en" });
  assert.equal(hot.statusCode, 200, hot.body);
  assert.equal(hot.headers["cache-control"], "no-store");
  assert.equal((await loadEnglishStory(story!.id)).status, "pending");
  assert.equal(await localizeStory(story!.id), "source");
  assert.deepEqual(await loadEnglishStory(story!.id), { status: "ready", copy: { title: "Robot launch", summary: null, digest: null } });
  const pendingMember = await app.inject({ method: "GET", url: path });
  assert.equal(pendingMember.statusCode, 404);
  assert.deepEqual([...await englishStoryDetailIds([story!.id])], [], "batch availability also waits for English members");
  const record = await readEnglishCopyRecord(articleId);
  assert.ok(record);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${articleId}, 'en', 'Robot launch', 'A robot has launched.', null, ${publicationCopyHash(record.input)}, 'manual')`;
  const readyDetail = await app.inject({ method: "GET", url: path });
  assert.equal(readyDetail.statusCode, 200, readyDetail.body);
  assert.equal(readyDetail.headers["cache-control"], "no-store");
  const englishDetail = JSON.parse(readyDetail.body);
  assert.equal(englishDetail.reports[0].title, "Robot launch");
  assert.ok(Array.isArray(englishDetail.heat));
  assert.doesNotMatch(readyDetail.body, /机器人/);
  await sql`UPDATE story_localizations SET title = '机器人发布', origin = 'manual' WHERE story_id = ${story!.id} AND lang = 'en'`;
  assert.equal((await loadEnglishStory(story!.id)).status, "needs_human_review");
  assert.equal(await localizeStory(story!.id), "needs_human_review", "the worker must not overwrite a manual event draft");
  assert.equal((await app.inject({ method: "GET", url: path })).statusCode, 404);
  await sql`UPDATE story_localizations SET title = 'Robot launch', origin = 'source' WHERE story_id = ${story!.id} AND lang = 'en'`;
  assert.equal((await loadEnglishStory(story!.id)).status, "ready");
  const [relatedStory] = await sql<{ id: number; public_id: string }[]>`
    INSERT INTO stories (public_id, title, first_report_at, latest_at)
    VALUES (${randomUUID()}, 'Related robot launch', now(), now()) RETURNING id, public_id`;
  const [relatedFact] = await sql<{ id: number }[]>`
    INSERT INTO facts (public_id, story_id, title)
    VALUES (${`en-related-${T}`}, ${relatedStory!.id}, 'Related robot launch') RETURNING id`;
  await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${relatedFact!.id}, ${articleId}, 'report')`;
  assert.equal(await localizeStory(relatedStory!.id), "source");
  await sql`INSERT INTO story_links (story_id, other_id, relation) VALUES (${story!.id}, ${relatedStory!.id}, 'related')`;
  const linkedEvent = await app.inject({ method: "GET", url: path });
  assert.equal(linkedEvent.statusCode, 200, linkedEvent.body);
  assert.deepEqual(JSON.parse(linkedEvent.body).related, [{ publicId: relatedStory!.public_id, title: "Related robot launch", relation: "related" }]);
  const ids = [story!.id, relatedStory!.id, -1];
  const batched = await loadEnglishStories(ids);
  for (const id of ids) assert.deepEqual(batched.get(id), await loadEnglishStory(id));
  assert.deepEqual(await englishStoryDetailIds(ids), new Set([story!.id, relatedStory!.id]));
  await sql`UPDATE story_localizations SET title = '关联事件', origin = 'manual' WHERE story_id = ${relatedStory!.id} AND lang = 'en'`;
  assert.deepEqual(JSON.parse((await app.inject({ method: "GET", url: path })).body).related, [],
    "a related event with invalid English copy must not link to its unavailable detail");
  assert.deepEqual(await englishStoryDetailIds(ids), new Set([story!.id]), "invalid manual event copy is excluded in the batch too");
  await sql`UPDATE story_localizations SET title = 'Related robot launch', origin = 'source' WHERE story_id = ${relatedStory!.id} AND lang = 'en'`;
  await sql`UPDATE publications SET tags = ARRAY['产品更新']::text[] WHERE article_id = ${articleId}`;
  const enrichedEvent = await app.inject({ method: "GET", url: path });
  assert.equal(enrichedEvent.statusCode, 200, enrichedEvent.body);
  assert.deepEqual(JSON.parse(enrichedEvent.body).officialReports.map((report: { id: string }) => report.id), [articleId]);
  assert.ok(JSON.parse(enrichedEvent.body).topics.some((topic: { slug: string; name: string }) =>
    topic.slug === "product-updates" && topic.name === "Product updates"));
  const item = await app.inject({ method: "GET", url: `/api/site/items/${articleId}?lang=en` });
  assert.equal(item.statusCode, 200, item.body);
  const itemDetail = JSON.parse(item.body);
  assert.deepEqual(itemDetail.story, { publicId: story!.public_id, title: "Robot launch" });
  assert.deepEqual(itemDetail.relatedStories, [{ publicId: relatedStory!.public_id, title: "Related robot launch" }]);
  assert.ok(itemDetail.topics.some((topic: { slug: string; name: string }) => topic.slug === "product-updates" && topic.name === "Product updates"));
  assert.doesNotMatch(item.body, /相关事件|产品更新/);
  const sitemap = await app.inject({ method: "GET", url: "/sitemaps/en-1.xml" });
  assert.equal(sitemap.statusCode, 200, sitemap.body);
  assert.match(sitemap.body, new RegExp(`/en/story/${story!.public_id}`));
  const agent = await app.inject({ method: "GET", url: `/api/v1/agent/stories/${story!.public_id}?lang=en` });
  assert.equal(agent.statusCode, 200, agent.body);
  assert.match(agent.body, /Robot launch/);
  assert.doesNotMatch(agent.body, /机器人/);

  const { articleId: mentionId } = await upsertMaterial({
    sourceId: SOURCE, url: `https://example.com/en-mention-${T}`, title: "An adjacent robotics update", language: "en",
    bodyText: "This report mentions the robot launch.", via: "fetch", publishedAt: new Date(Date.now() + 1_000),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
    VALUES (${mentionId}, 1, 'rule', 'pass', 'robo-models', '相关机器人动态', '报道提及机器人发布。', 30, false)`;
  await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${relatedFact!.id}, ${mentionId}, 'mention')`;
  await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${mentionId}`;
  await publishArticle(mentionId, { releasedAt: new Date(Date.now() - 60_000) });
  const linkedWithPendingMention = await app.inject({ method: "GET", url: path });
  assert.equal(linkedWithPendingMention.statusCode, 200, linkedWithPendingMention.body);
  assert.deepEqual(JSON.parse(linkedWithPendingMention.body).related, [],
    "a linked English event must wait for its mentioned reports too");
  await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${fact!.id}, ${mentionId}, 'mention')`;
  assert.equal((await app.inject({ method: "GET", url: path })).statusCode, 404,
    "a new mention waits for its English item copy before the event is ready");
  assert.deepEqual([...await englishStoryDetailIds(ids)], [], "untranslated mentions close batch availability for both events");
  const mentionRecord = await readEnglishCopyRecord(mentionId);
  assert.ok(mentionRecord);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${mentionId}, 'en', 'An adjacent robotics update', 'This report mentions the robot launch.',
      null, ${publicationCopyHash(mentionRecord.input)}, 'manual')`;
  const englishWithMention = JSON.parse((await app.inject({ method: "GET", url: path })).body);
  const chineseWithMention = JSON.parse((await app.inject({ method: "GET", url: `/api/site/stories/${story!.public_id}` })).body);
  assert.deepEqual(englishWithMention.reports.map((report: { id: string }) => report.id),
    chineseWithMention.timeline.map((report: { id: string }) => report.id));
  assert.equal(englishWithMention.reportCount, chineseWithMention.reportCount);
  assert.equal(englishWithMention.developments.length, chineseWithMention.developments.length,
    "mentions belong to the timeline, not to a new development");

  await sql`UPDATE stories SET title = 'Updated robot launch', version = version + 1 WHERE id = ${story!.id}`;
  assert.equal((await loadEnglishStory(story!.id)).status, "stale");
  const staleItem = await app.inject({ method: "GET", url: `/api/site/items/${articleId}?lang=en` });
  assert.equal(staleItem.statusCode, 200, staleItem.body);
  assert.equal(JSON.parse(staleItem.body).story, null, "an unavailable English event must not be linked");
  assert.equal(await localizeStory(story!.id), "source");
  assert.equal((await loadEnglishStory(story!.id)).status, "ready");
  await sql`UPDATE publications SET summary = 'Corrected report summary' WHERE article_id = ${articleId}`;
  assert.equal((await loadEnglishStory(story!.id)).status, "stale", "a member wording change invalidates even an event without a digest");
  const staleDetail = await app.inject({ method: "GET", url: path });
  assert.equal(staleDetail.statusCode, 404);
  const staleSitemap = await app.inject({ method: "GET", url: "/sitemaps/en-1.xml" });
  assert.doesNotMatch(staleSitemap.body, new RegExp(`/en/story/${story!.public_id}`));
  await sql`UPDATE publications SET summary = '机器人已经发布。' WHERE article_id = ${articleId}`;
  const [survivor] = await sql<{ id: number; public_id: string }[]>`
    INSERT INTO stories (public_id, title) VALUES (${randomUUID()}, 'Survivor') RETURNING id, public_id`;
  await sql`UPDATE stories SET merged_into = ${survivor!.id} WHERE id = ${story!.id}`;
  assert.equal((await loadEnglishStory(story!.id)).status, "not_found");
  const merged = await app.inject({ method: "GET", url: path });
  assert.equal(merged.statusCode, 308);
  assert.equal(merged.headers.location, `/api/site/stories/${survivor.public_id}?lang=en`);
  const mergedSitemap = await app.inject({ method: "GET", url: "/sitemaps/en-1.xml" });
  assert.doesNotMatch(mergedSitemap.body, new RegExp(`/en/story/${story!.public_id}`));
});
