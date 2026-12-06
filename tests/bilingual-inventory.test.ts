import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { publishArticle } from "@aihot/backend/publication/publish";
import { localizePending, localizePriority, localizeScheduled } from "@aihot/backend/editorial/localize";
import { englishItemState, publicationCopyHash, readEnglishCopyRecord } from "@aihot/backend/publication/localizations";

const sourceId = `test-bilingual-inventory-${tag()}`;
const script = fileURLToPath(new URL("../scripts/bilingual-inventory.ts", import.meta.url));
const inventory = () => JSON.parse(execFileSync(process.execPath, [script], {
  env: process.env, encoding: "utf8",
})) as {
  readiness: { articles: { counts: Record<string, number>; blockers: Array<{ id: string; status: string }>;
    oldestBlockedAt: string | null; oldestBlockedSeconds: number } };
  receipts: Array<{ service: string; model: string | null; purpose: string; count: number;
    usage_count: number; priced_count: number; input_tokens: number; output_tokens: number; cost: string | null }>;
  translateModel: { key: string; service: string; model: string };
  quotedPosts: { variants: number; sourceEnglish: number; savedReady: number; structuralEmpty: number;
    pending: number; longestChars: number };
  sitemapCapacity: {
    maxUrlsPerShard: number;
    indexableArticleUrls: { zh: number; enReady: number };
    articleOnlyShardLowerBound: { zh: number; en: number };
  };
};

after(async () => {
  await stopBoss();
  await closeDb();
});

test("T0 inventory tracks missing, ready and stale manual English articles", async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, site_fulltext, syndicate_fulltext, next_fetch_at)
    VALUES (${sourceId}, 'Inventory fixture', 'rss', 'T1', 'editorial', false, false, '2100-01-01')`;
  const { articleId } = await upsertMaterial({
    sourceId, url: `https://example.com/${sourceId}`, title: "机器人盘点条目",
    language: "zh", bodyText: "机器人研究进展。", bodyStatus: "ok", via: "fetch", publishedAt: new Date(),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
    VALUES (${articleId}, 1, 'rule', 'pass', 'robo-models', '机器人盘点条目', '机器人研究进展。', 50, false)`;
  await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${articleId}`;
  await publishArticle(articleId);
  await sql`INSERT INTO receipts (logical_key, service, model, purpose, status, usage)
    VALUES (${`${sourceId}-model`}, 'mimo', 'mimo-v2.6-flash', 'localize_publication', 'completed',
      ${sql.json({ prompt_tokens: 120, completion_tokens: 34 })})`;
  await sql`INSERT INTO receipts (logical_key, service, purpose, status, usage)
    VALUES (${`${sourceId}-social`}, 'socialdata', 'x_search', 'completed',
      ${sql.json({ prompt_tokens: 999, completion_tokens: 999 })})`;
  await sql`INSERT INTO settings (key, value) VALUES ('models.translate', ${sql.json({ model: "deepseek-flash" })})`;
  const first = inventory();
  const pending = first.readiness.articles;
  assert.equal(pending.counts.pending, 1);
  assert.deepEqual(pending.blockers, [{ id: articleId, status: "pending" }]);
  assert.ok(pending.oldestBlockedAt);
  assert.ok(pending.oldestBlockedSeconds >= 0);
  assert.deepEqual(first.receipts.map(({ service, model, purpose, count, usage_count, priced_count, input_tokens, output_tokens, cost }) =>
    ({ service, model, purpose, count, usage_count, priced_count, input_tokens, output_tokens, cost })), [{
    service: "mimo", model: "mimo-v2.6-flash", purpose: "localize_publication", count: 1,
    usage_count: 1, priced_count: 0, input_tokens: 120, output_tokens: 34, cost: null,
  }]);
  assert.deepEqual(first.translateModel, { key: "deepseek-flash", service: "deepseek", model: "deepseek-flash" });
  assert.deepEqual(first.quotedPosts, { variants: 0, sourceEnglish: 0, savedReady: 0,
    structuralEmpty: 0, pending: 0, longestChars: 0 });
  const [article] = await sql<{ indexable: boolean }[]>`SELECT indexable FROM publications WHERE article_id = ${articleId}`;
  assert.equal(first.sitemapCapacity.maxUrlsPerShard, 45_000);
  assert.deepEqual(first.sitemapCapacity.indexableArticleUrls, { zh: article?.indexable ? 1 : 0, enReady: 0 });
  assert.deepEqual(first.sitemapCapacity.articleOnlyShardLowerBound, { zh: 1, en: 1 });

  const record = await readEnglishCopyRecord(articleId);
  assert.ok(record);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${articleId}, 'en', 'Robotics inventory item', 'Robotics research progressed.', NULL,
      ${publicationCopyHash(record.input)}, 'manual')`;
  await sql`UPDATE publication_localizations SET title = '仍是中文标题' WHERE article_id = ${articleId} AND lang = 'en'`;
  assert.equal((await englishItemState(articleId)).status, "needs_human_review");
  assert.deepEqual(inventory().readiness.articles.blockers, [{ id: articleId, status: "needs_human_review" }]);
  await sql`UPDATE publication_localizations SET title = 'Robotics inventory item' WHERE article_id = ${articleId} AND lang = 'en'`;
  const readyInventory = inventory();
  const ready = readyInventory.readiness.articles;
  assert.equal(ready.counts.ready, 1);
  assert.deepEqual(ready.blockers, []);
  assert.equal(ready.oldestBlockedAt, null);
  assert.equal(ready.oldestBlockedSeconds, 0);
  assert.equal(readyInventory.sitemapCapacity.indexableArticleUrls.enReady, article?.indexable ? 1 : 0);

  await sql`UPDATE publications SET revision = revision + 1 WHERE article_id = ${articleId}`;
  const review = inventory().readiness.articles;
  assert.equal(review.counts.needs_human_review, 1);
  assert.deepEqual(review.blockers, [{ id: articleId, status: "needs_human_review" }]);

  await sql`UPDATE sources SET participation_mode = 'hot_signal' WHERE id = ${sourceId}`;
  assert.equal((await englishItemState(articleId)).status, "not_found");
  const signalOnly = inventory().readiness.articles;
  assert.equal(Object.values(signalOnly.counts).reduce((sum, count) => sum + count, 0), 0);
  assert.deepEqual(signalOnly.blockers, []);
  assert.equal((await localizePending({ limit: 10 })).reachedEnd, true);
});


test("priority localizes new selected and revised copy without moving the historic cursor", async () => {
  const source = `${sourceId}-priority`;
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, next_fetch_at)
    VALUES (${source}, 'Priority fixture', 'rss', 'T1', 'editorial', '2100-01-01')`;
  const ids: string[] = [];
  for (const selected of [true, false]) {
    const { articleId } = await upsertMaterial({ sourceId: source, url: `https://example.com/${source}/${selected}`,
      title: "Robotics research", language: "en", bodyText: "Research advanced.", bodyStatus: "ok", via: "fetch", publishedAt: new Date() });
    ids.push(articleId);
    await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
      VALUES (${articleId}, 1, 'rule', 'pass', 'robo-models', 'Robotics research', 'Research advanced.', 80, ${selected})`;
    await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${articleId}`;
    await publishArticle(articleId);
    await sql`UPDATE articles SET excerpt = NULL WHERE id = ${articleId}`;
    await sql`UPDATE publications SET title = 'Robotics research', summary = NULL, reason = NULL, selected = ${selected}, visible_after = now() - interval '1 hour' WHERE article_id = ${articleId}`;
  }
  const [fresh, revised] = ids;
  const initial = await localizePending({ limit: 100 });
  assert.deepEqual(initial.errors, []);
  assert.equal(initial.outcomes.source, 2, JSON.stringify(initial));
  await sql`DELETE FROM publication_localizations WHERE article_id = ${fresh}`;
  await sql`UPDATE publications SET revision = revision + 1, updated_at = now() + interval '1 second' WHERE article_id = ${revised}`;
  await sql`INSERT INTO settings (key, value) VALUES ('localize_en_cursor', '{"after":"zzzz"}')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  const result = await localizePriority();
  assert.equal(result.attempted, 2);
  assert.equal((await englishItemState(fresh)).status, "ready");
  assert.equal((await englishItemState(revised)).status, "ready");
  const [cursor] = await sql`SELECT value->>'after' AS after FROM settings WHERE key = 'localize_en_cursor'`;
  assert.equal(cursor.after, "zzzz");
  assert.equal((await localizePriority()).attempted, 0);
  const scheduled = await localizeScheduled();
  assert.equal(scheduled.reachedEnd, true);
  assert.equal(scheduled.priority.attempted, 0);
  await sql`DELETE FROM publication_localizations WHERE article_id = ${fresh}`;
  const current = await readEnglishCopyRecord(fresh);
  assert.ok(current);
  await sql`INSERT INTO receipts (logical_key, service, purpose, subject, status, response)
    VALUES (${`${source}-rejected`}, 'deepseek', 'localize_publication',
      ${`article:${fresh}@en:${publicationCopyHash(current.input)}`}, 'completed', '{}'::jsonb)`;
  await sql`UPDATE publication_localizations SET origin = 'manual' WHERE article_id = ${revised}`;
  await sql`UPDATE publications SET revision = revision + 1, updated_at = now() + interval '2 seconds' WHERE article_id = ${revised}`;
  assert.equal((await localizePriority()).attempted, 0, "cached rejections and human copy do not consume fresh-copy slots");
  assert.equal((await englishItemState(revised)).status, "needs_human_review");
});
