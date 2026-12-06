import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { QUEUES, stopBoss } from "@aihot/backend/jobs/queue";
import { sweepTranslationBodies, sweepTranslationCopy } from "@aihot/backend/jobs/translation";
import { FRAGMENT_RECOVERY_EXHAUSTED, LEGACY_FRAGMENT_EXHAUSTION } from "@aihot/backend/editorial/translate";
import { publicationTranslationHash, readEnglishCopyRecord } from "@aihot/backend/publication/localizations";
import { publishArticle } from "@aihot/backend/publication/publish";

const name = `translation-sweep-${tag()}`;
const oldEnglish = process.env.ENGLISH_PUBLIC_ENABLED;
process.env.ENGLISH_PUBLIC_ENABLED = "true";
after(async () => {
  if (oldEnglish === undefined) delete process.env.ENGLISH_PUBLIC_ENABLED;
  else process.env.ENGLISH_PUBLIC_ENABLED = oldEnglish;
  await stopBoss();
  await closeDb();
});

test('sweeps restore missing jobs and leave exhausted translations blocked', async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, site_fulltext, next_fetch_at)
    VALUES (${name}, 'Translation sweep', 'rss', 'T1', 'editorial', true, '2100-01-01')`;
  const text = `A historical English robotics report ${name}.`;
  const { articleId } = await upsertMaterial({ sourceId: name, url: `https://example.com/${name}`, title: 'Robot report', language: 'en',
    bodyText: text, bodyHtml: `<p>${text}</p>`, bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
    VALUES (${articleId},1,'rule','pass','robo-models','机器人报告','摘要',90,true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  await sql`DELETE FROM pgboss.job WHERE data->>'articleId' = ${articleId}`;
  assert.equal((await sweepTranslationCopy()).queued, 1);
  assert.equal((await sweepTranslationBodies('zh')).queued, 1);
  assert.equal((await sweepTranslationBodies('en')).queued, 0, 'English original does not need English body translation');
  const jobs = await sql<{ name: string; lang: string }[]>`SELECT name, data->>'lang' AS lang FROM pgboss.job WHERE data->>'articleId' = ${articleId}`;
  assert.ok(jobs.some((job) => job.name === QUEUES.translateCopy && job.lang === 'en'));
  assert.ok(jobs.some((job) => job.name === QUEUES.translateBody && job.lang === 'zh'));
  await sql`DELETE FROM pgboss.job WHERE data->>'articleId' = ${articleId}`;
  const record = await readEnglishCopyRecord(articleId);
  assert.ok(record);
  await sql`INSERT INTO translation_attempts (task_kind, article_id, lang, revision, attempts, outcome, input_hash, correction_count)
    VALUES ('copy', ${articleId}, 'en', 1, 2, 'failed', ${publicationTranslationHash(record.input)}, 2),
      ('body', ${articleId}, 'zh', 1, 3, 'failed', NULL, 2)`;
  assert.equal((await sweepTranslationCopy()).queued, 0);
  assert.equal((await sweepTranslationBodies('zh')).queued, 0);
  assert.equal((await sql`SELECT 1 FROM pgboss.job WHERE data->>'articleId' = ${articleId}`).length, 0);
  await sql`UPDATE translation_attempts SET reason=${LEGACY_FRAGMENT_EXHAUSTION}
    WHERE task_kind='body' AND article_id=${articleId}`;
  assert.equal((await sweepTranslationBodies('zh')).queued, 1);
  const [recovery] = await sql`SELECT priority FROM pgboss.job
    WHERE name=${QUEUES.translateBody} AND data->>'articleId'=${articleId}`;
  assert.equal(recovery?.priority, 0);
  await sql`DELETE FROM pgboss.job WHERE name=${QUEUES.translateBody} AND data->>'articleId'=${articleId}`;
  await sql`UPDATE translation_attempts SET reason=${FRAGMENT_RECOVERY_EXHAUSTED}
    WHERE task_kind='body' AND article_id=${articleId}`;
  assert.equal((await sweepTranslationBodies('zh')).queued, 0);
});
