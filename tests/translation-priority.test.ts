import { pointModels, stub, tag } from './setup.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { closeDb, sql } from '@aihot/backend/db';
import { upsertMaterial } from '@aihot/backend/content/materials';
import { publishArticle, republishSource } from '@aihot/backend/publication/publish';
import { enqueueArticleTranslations } from '@aihot/backend/jobs/translation-enqueue';
import { runTranslationTask } from '@aihot/backend/jobs/translation';
import { QUEUES, stopBoss } from '@aihot/backend/jobs/queue';

const source = `translation-priority-${tag()}`;
const provider = await stub((_hit, request) => {
  const input = JSON.parse(JSON.parse(request.body).messages.at(-1).content);
  return { choices: [{ message: { content: JSON.stringify({ t: input.segments.map(() => '机器人正在进行安全测试。') }) } }] };
});
pointModels(provider.url);
before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, site_fulltext, next_fetch_at)
    VALUES (${source}, 'Translation priority', 'rss', 'T1', 'editorial', true, '2100-01-01')`;
});
after(async () => { await stopBoss(); await provider.close(); await closeDb(); });

async function article(priority?: number) {
  const uid = randomUUID();
  const text = `Robot ${uid}. ` + 'A robot is moving safely in a warehouse. '.repeat(230);
  const { articleId } = await upsertMaterial({ sourceId: source, url: `https://example.org/${uid}`, title: 'Robot test', language: 'en',
    bodyText: text, bodyHtml: `<p>${text}</p>`, bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
    VALUES (${articleId}, 1, 'rule', 'pass', 'robo-models', '机器人测试', '机器人正在进行安全测试。', 90, true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000), bodyTranslationPriority: priority });
  return articleId;
}

async function pending(articleId: string) {
  return sql<{ id: string; priority: number }[]>`SELECT id, priority FROM pgboss.job
    WHERE name = ${QUEUES.translateBody} AND data->>'articleId' = ${articleId} AND data->>'lang' = 'zh' AND state = 'created'`;
}

test('bulk history yields to new full text and a live promotion is never lowered by history', async () => {
  const live = await article(), history = await article(0);
  assert.equal((await pending(live))[0]?.priority, 10);
  assert.equal((await pending(history))[0]?.priority, 0);
  await sql.begin(tx => enqueueArticleTranslations(tx, history));
  assert.equal((await pending(history))[0]?.priority, 10);
  await sql.begin(tx => enqueueArticleTranslations(tx, history, false, 0));
  assert.equal((await pending(history))[0]?.priority, 10);
  // A source permission change reprojects historical publications at the lower priority.
  const older = await article();
  await sql`DELETE FROM pgboss.job WHERE name = ${QUEUES.translateBody} AND data->>'articleId' = ${older}`;
  await sql`UPDATE publications SET body_mode = 'summary' WHERE article_id = ${older}`;
  await republishSource(source);
  assert.equal((await pending(older))[0]?.priority, 0);
});

test('incremental body continuation retains live or history priority', async () => {
  for (const priority of [10, 0]) {
    const articleId = await article(priority);
    const [first] = await pending(articleId);
    await sql`UPDATE pgboss.job SET state = 'active', started_on = now() WHERE id = ${first!.id}`;
    assert.equal((await runTranslationTask('body', { articleId, lang: 'zh' }, priority)).status, 'partial');
    const continuation = await pending(articleId);
    assert.equal(continuation.length, 1);
    assert.equal(continuation[0]!.priority, priority);
  }
});

test('budget delayed continuation retains its original body priority', async () => {
  const articleId = await article(10);
  const [first] = await pending(articleId);
  await sql`UPDATE pgboss.job SET state = 'active', started_on = now() WHERE id = ${first!.id}`;
  const [budget] = await sql<{ per_minute: number }[]>`SELECT per_minute FROM budgets WHERE service = 'deepseek'`;
  await sql`UPDATE budgets SET per_minute = 0 WHERE service = 'deepseek'`;
  try {
    assert.equal((await runTranslationTask('body', { articleId, lang: 'zh' }, 10)).status, 'waiting');
    assert.equal((await pending(articleId))[0]?.priority, 10);
  } finally { await sql`UPDATE budgets SET per_minute = ${budget!.per_minute} WHERE service = 'deepseek'`; }
});
