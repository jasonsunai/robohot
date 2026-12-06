import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeDb, sql } from '@aihot/backend/db';
import { stopBoss } from '@aihot/backend/jobs/queue';
import { collectConnector } from '../backend/collect.ts';
import type { Candidate } from '@aihot/backend/sources/types';

const id = 'astribot';
after(async () => { await stopBoss(); await closeDb(); });

test('connector respects valves, archives first import, deduplicates, and records failures', async () => {
  let hits = 0;
  let candidates: Candidate[] = [{ title: 'Robot update', url: 'https://www.astribot.com/news/test-release', publishedAt: new Date(), excerpt: 'Robot official release summary' }];
  const read = async () => { hits += 1; return candidates; };
  process.env.COLLECT_ENABLED = 'false';
  assert.equal((await collectConnector(id, read)).status, 'disabled');
  assert.equal(hits, 0);
  process.env.COLLECT_ENABLED = 'true';
  await sql`INSERT INTO sources (id,name,kind,config,tier,participation_mode,enabled) VALUES (${id},'Astribot','external','{}','T1','editorial',false)`;
  assert.equal((await collectConnector(id, read)).status, 'paused');
  assert.equal(hits, 0);
  await sql`UPDATE sources SET enabled = true WHERE id = ${id}`;
  assert.equal((await collectConnector(id, read)).created, 1);
  const [first] = await sql`SELECT backfill, backfill_reason FROM articles WHERE source_id = ${id}`;
  assert.equal(first!.backfill, true);
  assert.equal(first!.backfill_reason, 'first-import');
  assert.equal((await collectConnector(id, read)).created, 0);
  assert.equal((await sql`SELECT id FROM articles WHERE source_id = ${id}`).length, 1);
  candidates = [{ ...candidates[0]!, url: 'https://www.astribot.com/news/another-release' }];
  assert.equal((await collectConnector(id, read)).created, 1);
  const [current] = await sql`SELECT backfill FROM articles WHERE url = 'https://www.astribot.com/news/another-release'`;
  assert.equal(current!.backfill, false);
  // An archive beyond the first-import limit must not trickle into later paid processing.
  candidates = [{ ...candidates[0]!, url: 'https://www.astribot.com/news/old-unseen', publishedAt: new Date(Date.now() - 10 * 86400000) }];
  assert.equal((await collectConnector(id, read)).created, 0);
  assert.equal((await sql`SELECT id FROM articles WHERE url = 'https://www.astribot.com/news/old-unseen'`).length, 0);
  // Stored identities remain eligible for corrections even when their source date is old.
  candidates = [{ ...candidates[0]!, url: 'https://www.astribot.com/news/test-release', title: 'Corrected robot update' }];
  await collectConnector(id, read);
  const [corrected] = await sql`SELECT title, revision FROM articles WHERE url = 'https://www.astribot.com/news/test-release'`;
  assert.equal(corrected!.title, 'Corrected robot update');
  assert.equal(corrected!.revision, 2);
  const failed = await collectConnector(id, async () => { throw new Error('HTTP 403 rate limit'); });
  assert.equal(failed.status, 'failed');
  const [health] = await sql`SELECT health, fail_count, last_error, next_fetch_at > now() AS later FROM sources WHERE id = ${id}`;
  assert.equal(health!.health, 'degraded');
  assert.equal(health!.fail_count, 1);
  assert.match(health!.last_error, /rate limit/);
  assert.equal(health!.later, true);
  const [run] = await sql`SELECT status FROM fetch_runs WHERE source_id = ${id} ORDER BY id DESC LIMIT 1`;
  assert.equal(run!.status, 'failed');
});

test('scheduled connectors respect the collection valve and next-fetch time', async () => {
  const { collectDueConnectors } = await import('../backend/collect.ts');
  let hits = 0;
  const read = async () => { hits += 1; return []; };
  process.env.COLLECT_ENABLED = 'false';
  assert.equal((await collectDueConnectors(read)).checked, 0);
  process.env.COLLECT_ENABLED = 'true';
  assert.equal((await collectDueConnectors(read)).checked, 0);
  assert.equal(hits, 0);
  await sql`UPDATE sources SET next_fetch_at = now() - interval '1 minute' WHERE id = ${id}`;
  assert.equal((await collectDueConnectors(read)).checked, 1);
  assert.equal(hits, 1);
});

test('a long release archive is bounded on first import and cannot spill into later runs', async () => {
  process.env.COLLECT_ENABLED = 'true';
  const sourceId = 'fourier-intelligence';
  await sql`INSERT INTO sources (id,name,kind,config,tier,participation_mode,enabled)
    VALUES (${sourceId},'Fourier','external','{}','T1','editorial',true)`;
  const archive: Candidate[] = Array.from({ length: 12 }, (_, i) => ({
    title: `Historical release ${i}`, url: `https://www.fftai.com/fourier/article/test-${i}`,
    publishedAt: new Date(Date.now() - (i + 10) * 86400000),
  }));
  // The same URL in a listing must not consume another slot in the bounded import.
  const read = async () => [archive[0]!, ...archive];
  assert.equal((await collectConnector(sourceId, read)).created, 8);
  assert.equal((await sql`SELECT id FROM articles WHERE source_id = ${sourceId} AND backfill_reason = 'first-import'`).length, 8);
  assert.equal((await collectConnector(sourceId, read)).created, 0);
  assert.equal((await sql`SELECT id FROM articles WHERE source_id = ${sourceId}`).length, 8);
});
