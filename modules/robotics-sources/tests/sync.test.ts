import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { sql, closeDb } from '@aihot/backend/db';
import { stopBoss } from '@aihot/backend/jobs/queue';
import { syncSources, type Definition } from '../backend/sync.ts';

after(async () => { await stopBoss(); await closeDb(); });

test('source sync is previewable, audited and idempotent without replacing cursors or unrelated sources', async () => {
  const source: Definition = { id: 'astribot', name: 'Astribot', kind: 'external', config: { publisherUrlPrefixes: ['https://www.astribot.com/'], publisherRole: 'organization' }, tier: 'T1', enabled: true,
    participation_mode: 'editorial', interval_minutes: 240, site_fulltext: false, syndicate_fulltext: false };
  await sql`INSERT INTO sources (id,name,kind,config,tier,participation_mode,enabled,cursor) VALUES
    ('astribot','Operator name','rss','{"feedUrl":"https://example.com/old"}','T2','isolated',false,'{"initializedAt":"2026-01-01"}'),
    ('unrelated-source','Other','external','{}','T2','isolated',false,NULL)`;
  const preview = await syncSources([source]);
  assert.equal(preview.applied, false);
  assert.equal(preview.changes.length, 1);
  const [untouched] = await sql`SELECT kind,enabled FROM sources WHERE id = 'astribot'`;
  assert.equal(untouched!.kind, 'rss');
  assert.equal(untouched!.enabled, false);
  assert.equal((await sql`SELECT id FROM audit_log`).length, 0);
  const applied = await syncSources([source], true);
  assert.equal(applied.changes.length, 1);
  const [updated] = await sql`SELECT kind,enabled,name,tier,cursor FROM sources WHERE id = 'astribot'`;
  assert.equal(updated!.kind, 'external');
  assert.equal(updated!.enabled, true);
  assert.equal(updated!.name, 'Operator name');
  assert.equal(updated!.tier, 'T2');
  assert.deepEqual(updated!.cursor, { initializedAt: '2026-01-01' });
  assert.equal((await sql`SELECT id FROM audit_log WHERE actor = 'robotics-source-sync'`).length, 1);
  assert.equal((await syncSources([source], true)).changes.length, 0);
  assert.equal((await sql`SELECT id FROM sources WHERE id = 'unrelated-source' AND NOT enabled`).length, 1);
  await syncSources([{ ...source, id: 'new-source' }], true);
  assert.equal((await sql`SELECT id FROM sources WHERE id = 'new-source' AND enabled`).length, 1);
});
