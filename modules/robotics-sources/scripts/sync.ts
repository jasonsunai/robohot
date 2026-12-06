// node --env-file=.env modules/robotics-sources/scripts/sync.ts [--apply]
// Dry-run unless --apply is supplied. Never starts the worker or calls any source/model/provider.
import { readFileSync } from 'node:fs';
import { closeDb } from '@aihot/backend/db';
import { stopBoss } from '@aihot/backend/jobs/queue';
import { syncSources, type Definition } from '../backend/sync.ts';

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL explicitly; refusing an implicit database target');
if (process.argv.slice(2).some(arg => arg !== '--apply')) throw new Error('Usage: sync.ts [--apply]');
const { sources } = JSON.parse(readFileSync(new URL('../../../industry/sources.json', import.meta.url), 'utf8')) as { sources: Definition[] };
try { console.log(JSON.stringify(await syncSources(sources, process.argv.includes('--apply')), null, 2)); }
finally { await stopBoss(); await closeDb(); }
