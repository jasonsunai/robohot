// Applies this site's reviewed source pack. Existing source content, cursors and operator metadata stay.
import { sql } from '@aihot/backend/db';
import { audit } from '@aihot/backend/audit';
import { enqueue, QUEUES } from '@aihot/backend/jobs/queue';
import { groupingReset } from '@aihot/backend/content/provenance';
import { assertSupportedConfig } from '@aihot/backend/sources/config-keys';
import { stableJson } from '@aihot/backend/lib/ids';
import { republishKey } from '@aihot/backend/jobs/publication';
import type { SourceRow } from '@aihot/backend/sources/types';

export type Definition = Pick<SourceRow, 'id' | 'name' | 'kind' | 'config' | 'tier' | 'participation_mode' | 'interval_minutes' | 'enabled'> & {
  owner_entity_id?: string | null; tags?: string[]; site_fulltext: boolean; syndicate_fulltext: boolean;
};

export async function syncSources(sources: Definition[], apply = false) {
  for (const source of sources) assertSupportedConfig(source.kind, source.config);
  const changes: Array<{ id: string; action: 'insert' | 'update'; kind: string; enabled: boolean }> = [];
  await sql.begin(async tx => {
    for (const source of sources) {
      const [before] = await tx`SELECT * FROM sources WHERE id = ${source.id} ${apply ? tx`FOR UPDATE` : tx``}`;
      const patch = { kind: source.kind, config: source.config, enabled: source.enabled, participation_mode: source.participation_mode };
      const different = !before || Object.entries(patch).some(([key, value]) => stableJson(before[key]) !== stableJson(value));
      if (!different) continue;
      changes.push({ id: source.id, action: before ? 'update' : 'insert', kind: source.kind, enabled: source.enabled });
      if (!apply) continue;
      if (before) {
        await tx`UPDATE sources SET kind = ${source.kind}, config = ${tx.json(source.config as never)},
          enabled = ${source.enabled}, participation_mode = ${source.participation_mode},
          health = ${source.enabled ? 'unknown' : 'paused'}, fail_count = 0, last_error = NULL,
          next_fetch_at = ${source.enabled ? tx`now()` : tx`NULL`}, updated_at = now() WHERE id = ${source.id}`;
        if (before.participation_mode !== 'editorial' && source.participation_mode === 'editorial') {
          await tx`UPDATE articles a SET ${groupingReset()} WHERE a.source_id = ${source.id} AND NOT EXISTS (
            SELECT 1 FROM analyses an WHERE an.article_id = a.id AND an.input_revision = a.revision AND an.relevance IS NOT NULL)`;
        }
        if (before.participation_mode !== source.participation_mode || before.kind !== source.kind || before.config.publisherRole !== source.config.publisherRole) {
          await tx`INSERT INTO settings (key,value,updated_by) VALUES (${republishKey(source.id)},
            ${tx.json({ status: 'queued', queuedAt: new Date().toISOString() })},'robotics-source-sync')
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`;
          await enqueue(QUEUES.republishSource, { sourceId: source.id }, { singletonKey: source.id }, tx);
        }
      } else {
        await tx`INSERT INTO sources (id,name,kind,config,tier,first_party,owner_entity_id,participation_mode,
          interval_minutes,tags,site_fulltext,syndicate_fulltext,enabled,health,next_fetch_at)
          VALUES (${source.id},${source.name},${source.kind},${tx.json(source.config as never)},${source.tier},${source.tier === 'T1'},
            ${source.owner_entity_id ?? null},${source.participation_mode},${source.interval_minutes},${source.tags ?? []},
            ${source.site_fulltext},${source.syndicate_fulltext},${source.enabled},${source.enabled ? 'unknown' : 'paused'},
            ${source.enabled ? tx`now()` : tx`NULL`})`;
      }
      await audit('robotics-source-sync', before ? 'source.update' : 'source.create', `source:${source.id}`,
        'Apply verified robotics source access configuration', before ? { kind: before.kind, config: before.config, enabled: before.enabled, participation_mode: before.participation_mode } : null,
        before ? patch : source, { db: tx });
    }
  });
  return { applied: apply, changes };
}
