import { pointModels, stub, tag } from "./setup.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { sql, closeDb } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { publishArticle, publishArticleTx } from "@aihot/backend/publication/publish";
import { getBoss, QUEUES, stopBoss } from "@aihot/backend/jobs/queue";
import { enqueueStoryTranslation, enqueueHotStoryTranslations, localizeStoriesScheduled, registerStoryTranslationJobs, runStoryTranslation } from "@aihot/backend/jobs/story-translation";
import { loadEnglishStory, storyEnglishHash, storyEnglishInput } from "@aihot/backend/publication/story-localizations";
import { composeStoryDigest } from "@aihot/backend/events/digest";
import { moveToFact, detachFromFact } from "@aihot/backend/events/corrections";

const source = `story-queue-${tag()}`;
const oldEnglish = process.env.ENGLISH_PUBLIC_ENABLED;
process.env.ENGLISH_PUBLIC_ENABLED = "true";
let rejectEnglish: "once" | "always" | undefined;
let duringCall: (() => Promise<void>) | undefined;
const provider = await stub(async (_hit, request) => {
  const body = JSON.parse(request.body);
  const digest = body.messages[0].content.includes("事件编辑");
  const input = digest ? null : JSON.parse(body.messages.at(-1).content);
  const callback = duringCall;
  duringCall = undefined;
  if (callback) await callback();
  return { choices: [{ message: { content: JSON.stringify(digest
    ? { title: "机器人更新", digest: "机器人发布了新版本，现已开始测试。" }
    : { title: rejectEnglish && (rejectEnglish === "always" || !input.previous) ? "仍含中文" : "Robot update", summary: input.summary ? "A robot was updated." : null, digest: input.digest ? "The robot has a new version." : null }) } }] };
});
pointModels(provider.url);
before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, next_fetch_at)
    VALUES (${source}, 'Story queue', 'rss', 'T1', 'editorial', '2100-01-01')`;
});
after(async () => {
  if (oldEnglish === undefined) delete process.env.ENGLISH_PUBLIC_ENABLED;
  else process.env.ENGLISH_PUBLIC_ENABLED = oldEnglish;
  await stopBoss(); await provider.close(); await closeDb();
});

async function fixture() {
  const uid = randomUUID();
  const [story] = await sql<{ id: number }[]>`INSERT INTO stories (public_id, title, digest, first_report_at, latest_at)
    VALUES (${uid}, ${`机器人更新 ${uid}`}, '机器人发布了新版本。', now(), now()) RETURNING id`;
  const storyId = Number(story!.id);
  const factPublicId = `f-${uid.slice(0, 8)}`;
  const [fact] = await sql<{ id: number }[]>`INSERT INTO facts (public_id, story_id, title)
    VALUES (${factPublicId}, ${storyId}, '机器人发布') RETURNING id`;
  const { articleId } = await upsertMaterial({ sourceId: source, url: `https://example.com/${uid}`, title: 'Robot update',
    language: 'en', bodyText: 'A robot was updated.', publishedAt: new Date(), via: 'fetch' });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
    VALUES (${articleId}, 1, 'rule', 'pass', 'robo-models', '机器人更新', '机器人发布了新版本。', 90, true)`;
  await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${fact!.id}, ${articleId}, 'primary')`;
  await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${articleId}`;
  return { storyId, articleId, factPublicId };
}

const jobs = (storyId: number) => sql<{ id: string; data: { storyId: number; inputHash: string }; priority: number; state: string; start_after: Date }[]>`
  SELECT id, data, priority, state, start_after FROM pgboss.job WHERE name = ${QUEUES.translateStory}
    AND data->>'storyId' = ${String(storyId)} ORDER BY created_on`;

test('event publication enqueues atomically; hot promotion preserves delayed work and ready/manual copies are skipped', async () => {
  const { storyId, articleId } = await fixture();
  await assert.rejects(sql.begin(async tx => {
    await publishArticleTx(tx, articleId, { releasedAt: new Date(Date.now() - 60_000) });
    throw new Error('rollback');
  }), /rollback/);
  assert.equal((await jobs(storyId)).length, 0);
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  assert.equal((await jobs(storyId)).length, 1);
  await sql`UPDATE pgboss.job SET priority = 0, start_after = now() + interval '1 hour' WHERE name = ${QUEUES.translateStory}`;
  const first = (await jobs(storyId))[0]!;
  await sql`INSERT INTO hot_rankings (rule_version, entries, published) VALUES ('test', ${sql.json([{ storyId, rank: 1 }])}, true)`;
  assert.deepEqual(await enqueueHotStoryTranslations(), [{ id: storyId, status: 'pending' }]);
  const promoted = (await jobs(storyId))[0]!;
  assert.equal(promoted.priority, 10);
  assert.equal(promoted.start_after.getTime(), first.start_after.getTime());
  assert.equal((await jobs(storyId)).length, 1);
  const translated = await runStoryTranslation(first.data);
  assert.equal(translated.status, 'model');
  assert.equal((await loadEnglishStory(storyId)).status, 'ready');
  assert.equal(await enqueueStoryTranslation(sql, storyId), 'ready');
  await sql`UPDATE story_localizations SET origin = 'manual' WHERE story_id = ${storyId}`;
  await sql`UPDATE stories SET title = '人工校订后的事件', version = version + 1 WHERE id = ${storyId}`;
  assert.equal(await enqueueStoryTranslation(sql, storyId), 'needs_human_review');
});

test('digest commits and membership corrections enqueue fresh identities immediately', async () => {
  const a = await fixture(), b = await fixture();
  await publishArticle(a.articleId, { releasedAt: new Date(Date.now() - 60_000) });
  await publishArticle(b.articleId, { releasedAt: new Date(Date.now() - 60_000) });
  const before = (await jobs(a.storyId)).length;
  assert.equal((await composeStoryDigest(a.storyId)).updated, true);
  assert.ok((await jobs(a.storyId)).length > before, 'digest publication queues its new input');
  await moveToFact(a.articleId, b.factPublicId, 'test move', 'test');
  const input = await storyEnglishInput(b.storyId);
  assert.ok((await jobs(b.storyId)).some(job => job.data.inputHash === storyEnglishHash(input!)));
  await detachFromFact(a.articleId, 'test detach', 'test');
  const detached = await storyEnglishInput(b.storyId);
  assert.ok((await jobs(b.storyId)).some(job => job.data.inputHash === storyEnglishHash(detached!)));
});

test('a revision arriving during a paid call queues a successor and never publishes the stale answer', async () => {
  const { storyId, articleId } = await fixture();
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  const first = (await jobs(storyId))[0]!;
  duringCall = async () => { await sql`UPDATE stories SET title = '机器人新进展', version = version + 1 WHERE id = ${storyId}`; };
  assert.equal((await runStoryTranslation(first.data)).status, 'stale');
  assert.equal((await loadEnglishStory(storyId)).status, 'pending');
  const input = (await storyEnglishInput(storyId))!;
  assert.ok((await jobs(storyId)).some(job => job.data.inputHash === storyEnglishHash(input)));
  const hits = provider.hits();
  assert.equal((await runStoryTranslation(first.data)).status, 'superseded');
  assert.equal(provider.hits(), hits, 'obsolete queued revisions do not call the model');
});

test('history and hot sweeps respect terminal failures and invalid results for the same input', async () => {
  const { storyId, articleId } = await fixture();
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  await sql`UPDATE pgboss.job SET state = 'failed', completed_on = now() WHERE name = ${QUEUES.translateStory} AND data->>'storyId' = ${String(storyId)}`;
  assert.equal(await enqueueStoryTranslation(sql, storyId), 'blocked');
  await sql`UPDATE pgboss.job SET state = 'completed', output = '{"status":"invalid","validationVersion":"english-only-v1"}' WHERE name = ${QUEUES.translateStory} AND data->>'storyId' = ${String(storyId)}`;
  assert.equal(await enqueueStoryTranslation(sql, storyId), 'blocked');
  await sql`UPDATE stories SET version = version + 1 WHERE id = ${storyId}`;
  assert.equal(await enqueueStoryTranslation(sql, storyId), 'queued');
  const hits = provider.hits();
  await localizeStoriesScheduled(100);
  assert.equal(provider.hits(), hits, 'scans only enqueue');
});

test('budget waits leave one delayed successor and ranking promotion preserves the wait', async () => {
  const { storyId, articleId } = await fixture();
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  const first = (await jobs(storyId))[0]!;
  await sql`UPDATE pgboss.job SET state = 'active', started_on = now() WHERE id = ${first.id}`;
  const [budget] = await sql<{ per_minute: number }[]>`SELECT per_minute FROM budgets WHERE service = 'deepseek'`;
  await sql`UPDATE budgets SET per_minute = 0 WHERE service = 'deepseek'`;
  const hits = provider.hits();
  try {
    const result = await runStoryTranslation(first.data);
    assert.equal(result.status, 'waiting');
    assert.equal(provider.hits(), hits);
    const pending = (await jobs(storyId)).filter(job => job.state === 'created');
    assert.equal(pending.length, 1);
    const delayed = pending[0]!;
    assert.ok(delayed.start_after.getTime() > Date.now());
    await enqueueStoryTranslation(sql, storyId, 10);
    assert.equal((await jobs(storyId)).find(job => job.id === delayed.id)!.start_after.getTime(), delayed.start_after.getTime());
    assert.equal((await jobs(storyId)).filter(job => job.state === 'created').length, 1);
  } finally {
    await sql`UPDATE budgets SET per_minute = ${budget!.per_minute} WHERE service = 'deepseek'`;
  }
});

test('an English-invalid event gets one bounded correction and then blocks repeated invalid work', async () => {
  for (const mode of ['once', 'always'] as const) {
    rejectEnglish = mode;
    const { storyId, articleId } = await fixture();
    await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
    const first = (await jobs(storyId))[0]!;
    const hits = provider.hits();
    const result = await runStoryTranslation(first.data);
    assert.equal(provider.hits() - hits, 2);
    assert.equal(result.status, mode === 'once' ? 'model' : 'invalid');
    await sql`UPDATE pgboss.job SET state='completed', output=${sql.json(result)} WHERE id=${first.id}`;
    assert.equal(await enqueueStoryTranslation(sql, storyId), mode === 'once' ? 'ready' : 'blocked');
    const again = provider.hits();
    await enqueueStoryTranslation(sql, storyId);
    assert.equal(provider.hits(), again);
  }
  rejectEnglish = undefined;
});

test('registered worker consumes event work without waiting for the historical cursor', async () => {
  // Previous fixtures deliberately left queued and delayed work; isolate this worker exercise.
  await sql`DELETE FROM pgboss.job WHERE name = ${QUEUES.translateStory}`;
  const { storyId, articleId } = await fixture();
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  await registerStoryTranslationJobs(await getBoss());
  for (let i = 0; i < 100; i++) {
    if ((await loadEnglishStory(storyId)).status === 'ready') return;
    await delay(100);
  }
  assert.fail('event worker did not complete');
});
