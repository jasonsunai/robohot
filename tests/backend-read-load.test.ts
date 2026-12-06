import './setup.ts';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeDb, sql } from '@aihot/backend/db';
import { latestHotRanking } from '@aihot/backend/publication/hot';
import { storyActivity } from '@aihot/backend/publication/stories';
import { loadSiteStats } from '@aihot/backend/site/stats';

after(closeDb);

test('a cold read that finds nothing yet does not stick: later reads see the first published ranking', async () => {
  await sql`INSERT INTO sources (id, name, kind, participation_mode, enabled) VALUES
    ('editorial', 'Editorial', 'rss', 'editorial', true),
    ('signal', 'Signal', 'x_search', 'hot_signal', true),
    ('disabled', 'Disabled', 'rss', 'editorial', false)`;
  const stats = await loadSiteStats();
  assert.deepEqual([stats.sources, stats.sourceKinds], [2, { rss: 1, x_search: 1 }]);
  assert.equal(await latestHotRanking(), null);
  const [published] = await sql`INSERT INTO hot_rankings (computed_at, rule_version, entries, published)
    VALUES (now(), 'test', '[]', true) RETURNING id`;
  assert.equal((await latestHotRanking())?.id, published!.id);
});


test('concurrent story snapshots finish when every pool connection is reserved', async () => {
  await sql`UPDATE hot_rankings SET entries = '[{"storyId":0,"representativeItemId":"missing-report"}]'::jsonb`;
  const count = sql.options.max;
  let started = 0;
  let release!: () => void;
  const allStarted = new Promise<void>(resolve => { release = resolve; });
  await Promise.all(Array.from({ length: count }, () => sql.begin(async tx => {
    await tx`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
    if (++started === count) release();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        (async () => {
          await allStarted;
          const activity = await storyActivity(0, new Date(), tx);
          assert.equal(activity.participants48h, 0);
          assert.equal(activity.rank, null);
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('story snapshot waited for an extra pool connection')), 5000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  })));
});
