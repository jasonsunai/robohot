import { pointModels, Reply, stub, tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { runTranslationTask } from "@aihot/backend/jobs/translation";
import { publishArticle } from "@aihot/backend/publication/publish";
import { localizePublication } from "@aihot/backend/editorial/localize";

const tagValue = tag();
const source = `translation-failures-${tagValue}`;
let failing = true;
let malformed = false;
let invalidCopy = false;
const provider = await stub((_hit, request) => {
  if (failing) return new Reply(503, { error: "test unavailable" });
  const input = JSON.parse(JSON.parse(request.body).messages[1].content);
  if (!input.segments) {
    if (malformed) { malformed = false; return { choices: [{ message: { content: 'invalid JSON' } }] }; }
    return { choices: [{ message: { content: JSON.stringify({ title: invalidCopy ? '中文标题' : 'Robot report', summary: 'A robot report.', reason: null }) } }] };
  }
  const { segments } = input;
  return { choices: [{ message: { content: JSON.stringify({ t: segments.map(() => "机器人报告。") }) } }] };
});
pointModels(provider.url);
before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, site_fulltext, next_fetch_at)
    VALUES (${source}, 'Translation failures', 'rss', 'T1', 'editorial', true, '2100-01-01')`;
});
after(async () => { await stopBoss(); await provider.close(); await closeDb(); });

async function article(name: string) {
  const text = `A robotics report ${tagValue} ${name}.`;
  const input = { sourceId: source, url: `https://example.com/${source}/${name}`, title: 'Robot report', language: 'en',
    bodyText: text, bodyHtml: `<p>${text}</p>`, bodyStatus: 'ok' as const, via: 'fetch' as const, publishedAt: new Date() };
  const { articleId } = await upsertMaterial(input);
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
    VALUES (${articleId}, 1, 'rule', 'pass', 'robo-models', '机器人报告', '摘要', 90, true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  return { articleId, input };
}

test('budget waits preserve retry eligibility without consuming correction attempts', async () => {
  const { articleId } = await article('budget');
  const [budget] = await sql<{ per_minute: number }[]>`SELECT per_minute FROM budgets WHERE service = 'deepseek'`;
  assert.ok(budget);
  await sql`UPDATE budgets SET per_minute = 0 WHERE service = 'deepseek'`;
  try {
    const before = provider.hits();
    const result = await runTranslationTask('body', { articleId, lang: 'zh' });
    assert.equal(result.status, 'waiting');
    assert.equal(provider.hits(), before);
    const [state] = await sql`SELECT attempts, correction_count, retry_at FROM translation_attempts
      WHERE task_kind = 'body' AND article_id = ${articleId} AND lang = 'zh'`;
    assert.equal(state?.attempts, 0);
    assert.equal(state?.correction_count, 0);
    assert.ok(state?.retry_at > new Date());
    const [run] = await sql`SELECT status FROM job_runs WHERE job = 'translation.body' ORDER BY id DESC LIMIT 1`;
    assert.equal(run?.status, 'skipped');
  } finally {
    await sql`UPDATE budgets SET per_minute = ${budget.per_minute} WHERE service = 'deepseek'`;
  }
});

test('retryable service failures stop after two retries and a new revision can proceed', async () => {
  const { articleId, input } = await article('provider');
  const before = provider.hits();
  await assert.rejects(runTranslationTask('body', { articleId, lang: 'zh' }));
  await assert.rejects(runTranslationTask('body', { articleId, lang: 'zh' }));
  assert.equal((await runTranslationTask('body', { articleId, lang: 'zh' })).status, 'blocked');
  assert.equal((await runTranslationTask('body', { articleId, lang: 'zh' })).status, 'blocked');
  assert.equal(provider.hits(), before + 3);
  const [failed] = await sql`SELECT error_count FROM translation_attempts WHERE task_kind = 'body' AND article_id = ${articleId} AND lang = 'zh'`;
  assert.equal(failed?.error_count, 3);
  const revisedText = `${input.bodyText} A correction.`;
  await upsertMaterial({ ...input, bodyText: revisedText, bodyHtml: `<p>${revisedText}</p>` });
  await sql`UPDATE analyses SET input_revision = 2 WHERE article_id = ${articleId}`;
  await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${articleId}`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  failing = false;
  assert.equal((await runTranslationTask('body', { articleId, lang: 'zh' })).status, 'translated');
  assert.equal(provider.hits(), before + 4);
});

test('a failed invalid-copy checkpoint replays the paid answer before correcting it', async () => {
  const { articleId } = await article('invalid-copy');
  malformed = true;
  await sql.unsafe(`CREATE FUNCTION reject_invalid_copy_checkpoint() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.task_kind = 'copy' THEN RAISE EXCEPTION 'copy checkpoint rejected'; END IF; RETURN NEW; END $$`);
  await sql`CREATE TRIGGER reject_invalid_copy_checkpoint BEFORE INSERT ON translation_attempts FOR EACH ROW EXECUTE FUNCTION reject_invalid_copy_checkpoint()`;
  const before = provider.hits();
  try { await assert.rejects(localizePublication(articleId), /copy checkpoint rejected/); }
  finally {
    await sql`DROP TRIGGER reject_invalid_copy_checkpoint ON translation_attempts`;
    await sql`DROP FUNCTION reject_invalid_copy_checkpoint()`;
  }
  assert.equal(provider.hits(), before + 1);
  const [receipt] = await sql`SELECT status FROM receipts WHERE purpose='localize_publication' AND subject LIKE ${`article:${articleId}@en:%`}`;
  assert.equal(receipt?.status, 'received');
  assert.equal(await localizePublication(articleId), 'invalid');
  assert.equal(provider.hits(), before + 1);
  assert.equal(await localizePublication(articleId), 'model');
  assert.equal(provider.hits(), before + 2);
});

test('a late copy failure cannot count the same receipt twice or replace the correction receipt', async () => {
  const { articleId } = await article('copy-race');
  await sql`UPDATE analyses SET summary_zh = '机器人在封闭场地开展全新测试。' WHERE article_id = ${articleId}`;
  await publishArticle(articleId);
  invalidCopy = true;
  await sql`CREATE SEQUENCE copy_race_sequence`;
  await sql.unsafe(`CREATE FUNCTION block_first_copy_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.task_kind = 'copy' AND nextval('copy_race_sequence') = 1 THEN PERFORM pg_advisory_xact_lock(7110712); END IF;
    RETURN NEW; END $$`);
  await sql`CREATE TRIGGER block_first_copy_failure BEFORE INSERT ON translation_attempts FOR EACH ROW EXECUTE FUNCTION block_first_copy_failure()`;
  const lock = await sql.reserve();
  await lock`SELECT pg_advisory_lock(7110712)`;
  const first = localizePublication(articleId);
  let correctedReceipt: string | number | null = null;
  const before = provider.hits();
  try {
    let waiting = false;
    for (let i = 0; i < 100 && !waiting; i++) {
      const [row] = await sql`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
        AND wait_event = 'advisory' AND query LIKE '%translation_attempts%') AS waiting`;
      waiting = !!row?.waiting;
      if (!waiting) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(waiting);
    assert.equal(await localizePublication(articleId), 'invalid');
    assert.equal(await localizePublication(articleId), 'invalid');
    const [state] = await sql`SELECT correction_count, receipt_id FROM translation_attempts
      WHERE task_kind = 'copy' AND article_id = ${articleId} AND lang = 'en'`;
    assert.equal(state?.correction_count, 2);
    correctedReceipt = state!.receipt_id;
  } finally {
    await lock`SELECT pg_advisory_unlock(7110712)`;
    lock.release();
    await first;
    await sql`DROP TRIGGER block_first_copy_failure ON translation_attempts`;
    await sql`DROP FUNCTION block_first_copy_failure()`;
    await sql`DROP SEQUENCE copy_race_sequence`;
    invalidCopy = false;
  }
  const [state] = await sql`SELECT correction_count, receipt_id FROM translation_attempts
    WHERE task_kind = 'copy' AND article_id = ${articleId} AND lang = 'en'`;
  assert.equal(state?.correction_count, 2);
  assert.equal(state?.receipt_id, correctedReceipt);
  assert.equal(provider.hits() - before, 2);
});
