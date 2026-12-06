import { pointModels, stub, tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { enqueue, getBoss, QUEUES, stopBoss } from "@aihot/backend/jobs/queue";
import { registerTranslationJobs, runTranslationTask, sweepTranslationCopy } from "@aihot/backend/jobs/translation";
import { publishArticle, publishArticleTx } from "@aihot/backend/publication/publish";
import { overrideFields } from "@aihot/backend/admin/content";
import { englishItemState } from "@aihot/backend/publication/localizations";

const id = tag();
const source = `translation-jobs-${id}`;
let rejectCopy: "once" | "always" | null = null;
let rejected = 0;
const provider = await stub((_hit, request) => {
  const body = JSON.parse(request.body);
  const input = JSON.parse(body.messages.at(-1).content);
  if (input.segments) {
    return { choices: [{ message: { content: JSON.stringify({ t: input.segments.map(() => "机器人已经发布。") }) } }] };
  }
  const invalid = rejectCopy && (rejected++ === 0 || rejectCopy === "always");
  return { choices: [{ message: { content: JSON.stringify({ title: invalid ? "中文标题" : "Robot launch", summary: "A robot launched.", reason: null }) } }] };
});
pointModels(provider.url);
const oldEnglish = process.env.ENGLISH_PUBLIC_ENABLED;
process.env.ENGLISH_PUBLIC_ENABLED = "true";

before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, site_fulltext, syndicate_fulltext, next_fetch_at)
    VALUES (${source}, 'Translation jobs', 'rss', 'T1', 'editorial', true, false, '2100-01-01')`;
});
after(async () => {
  if (oldEnglish === undefined) delete process.env.ENGLISH_PUBLIC_ENABLED;
  else process.env.ENGLISH_PUBLIC_ENABLED = oldEnglish;
  await stopBoss();
  await provider.close();
  await closeDb();
});

async function article(suffix: string) {
  const text = `A robotics company launched a robot ${id} ${suffix}.`;
  const result = await upsertMaterial({ sourceId: source, url: `https://example.com/${source}/${suffix}`,
    title: 'Robot launch', language: 'en', bodyText: text, bodyHtml: `<p>${text}</p>`, bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
    VALUES (${result.articleId}, 1, 'rule', 'pass', 'robo-models', '机器人发布', '机器人发布了。', 90, true)`;
  return result.articleId;
}

async function waitFor(check: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await check()) return;
    await delay(100);
  }
  assert.fail('translation worker did not finish');
}

test('publication commits translation jobs atomically and workers process both kinds', async () => {
  const articleId = await article('transaction');
  await assert.rejects(sql.begin(async (tx) => {
    await publishArticleTx(tx, articleId, { releasedAt: new Date(Date.now() - 60_000) });
    throw new Error('rollback publication');
  }), /rollback publication/);
  assert.equal((await sql`SELECT 1 FROM pgboss.job WHERE data->>'articleId' = ${articleId}`).length, 0);
  await enqueue(QUEUES.translateCopy, { articleId, lang: 'en' }, { singletonKey: `${articleId}:en`, priority: 0 });
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  const jobs = await sql<{ name: string; priority: number }[]>`SELECT name, priority FROM pgboss.job WHERE data->>'articleId' = ${articleId}`;
  assert.ok(jobs.some((job) => job.name === QUEUES.translateCopy));
  assert.equal(jobs.find((job) => job.name === QUEUES.translateCopy)?.priority, 10);
  assert.ok(jobs.some((job) => job.name === QUEUES.translateBody));
  await registerTranslationJobs(await getBoss());
  await waitFor(async () => {
    const [row] = await sql`SELECT EXISTS (SELECT 1 FROM publication_localizations WHERE article_id = ${articleId} AND lang = 'en') AS copy,
      EXISTS (SELECT 1 FROM translations WHERE article_id = ${articleId} AND lang = 'zh' AND complete) AS body`;
    return !!row?.copy && !!row?.body;
  });
  await overrideFields(articleId, { fields: { category: 'robo-products' }, version: 0, reason: 'classification' }, 'test');
  assert.equal((await englishItemState(articleId)).status, 'ready', 'metadata changes retain valid English copy');
});

test('a rejected English copy receives exactly one persisted correction', async () => {
  rejectCopy = "once";
  rejected = 0;
  const articleId = await article('correction');
  await sql`UPDATE analyses SET summary_zh = '机器人已经开始试运行。' WHERE article_id = ${articleId}`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  await waitFor(async () => !!(await sql`SELECT 1 FROM publication_localizations WHERE article_id = ${articleId} AND lang = 'en'`).length);
  assert.equal(rejected, 2);
  const [attempt] = await sql`SELECT correction_count, receipt_id FROM translation_attempts
    WHERE task_kind = 'copy' AND article_id = ${articleId} AND lang = 'en'`;
  assert.equal(attempt?.correction_count, 1);
  assert.ok(attempt?.receipt_id);
});

test('an exhausted invalid copy stays blocked during later sweeps', async () => {
  rejectCopy = 'always';
  rejected = 0;
  const articleId = await article('exhausted');
  await sql`UPDATE analyses SET summary_zh = '机器人正在测试全新电池系统。' WHERE article_id = ${articleId}`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  await waitFor(async () => !!(await sql`SELECT 1 FROM translation_attempts WHERE task_kind = 'copy'
    AND article_id = ${articleId} AND lang = 'en' AND correction_count = 2`).length);
  assert.equal(rejected, 2);
  await overrideFields(articleId, { fields: { category: 'robo-products' }, version: 0, reason: 'classification' }, 'test');
  assert.equal((await runTranslationTask('copy', { articleId, lang: 'en' })).status, 'blocked');
  const [run] = await sql`SELECT status, error FROM job_runs WHERE job = 'translation.copy' ORDER BY id DESC LIMIT 1`;
  assert.equal(run?.status, 'failed');
  assert.match(run!.error, new RegExp(articleId));
  await sweepTranslationCopy();
  await delay(1200);
  assert.equal(rejected, 2);
  rejectCopy = null;
});

test('adding previously missing body HTML queues translation for the existing revision', async () => {
  const articleId = await article('body-arrival');
  await sql`UPDATE articles SET body_html = NULL WHERE id = ${articleId}`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  await waitFor(async () => !!(await sql`SELECT 1 FROM translation_attempts WHERE task_kind = 'body'
    AND article_id = ${articleId} AND lang = 'zh' AND outcome = 'skipped'`).length);
  const text = `A robotics company launched a robot ${id} body-arrival.`;
  await upsertMaterial({ sourceId: source, url: `https://example.com/${source}/body-arrival`, title: 'Robot launch', language: 'en',
    bodyText: text, bodyHtml: `<p>${text}</p>`, bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await waitFor(async () => !!(await sql`SELECT 1 FROM translations WHERE article_id = ${articleId} AND lang = 'zh' AND complete`).length);
  const [row] = await sql`SELECT revision FROM articles WHERE id = ${articleId}`;
  assert.equal(row?.revision, 1);
});
