import { sql } from "@aihot/backend/db";
import { upsertMaterial, identityKeyFor, STALE_ON_DISCOVERY_MS } from "@aihot/backend/content/materials";
import { queueProcessing } from "@aihot/backend/jobs/content";
import { runOwner } from "@aihot/backend/jobs/runs";
import { admitListing } from "@aihot/backend/sources/filters";
import type { SourceRow } from "@aihot/backend/sources/types";
import { CONNECTORS, readConnector } from "./read.ts";

export async function collectConnector(sourceId: string, read: typeof readConnector = readConnector): Promise<Record<string, unknown>> {
  if (process.env.COLLECT_ENABLED !== "true") return { sourceId, status: "disabled" };
  if (!CONNECTORS.includes(sourceId as typeof CONNECTORS[number])) throw new Error(`No connector for ${sourceId}`);
  const [source] = await sql<SourceRow[]>`SELECT * FROM sources WHERE id = ${sourceId}`;
  if (!source?.enabled || source.kind !== "external") return { sourceId, status: "paused" };
  const [run] = await sql<{ id: number }[]>`INSERT INTO fetch_runs (source_id, detail) VALUES (${sourceId}, ${sql.json({ owner: await runOwner() })}) RETURNING id`;
  let created = 0;
  try {
    const identified = admitListing(await read(sourceId), source).map(item => ({ ...item,
      identityKey: identityKeyFor({ ...item, sourceId, via: "robotics-sources" }) }));
    const items = [...new Map(identified.map(item => [item.identityKey, item])).values()];
    const first = !source.cursor?.initializedAt;
    items.sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
    // Apply the engine's archive boundary; later runs still admit corrections to stored material.
    let admitted = items;
    if (first) {
      const cutoff = Date.now() - Number(source.config._aihot?.initialBackfillMonths ?? 12) * 30 * 86400000;
      admitted = items.filter(item => !item.publishedAt || item.publishedAt.getTime() >= cutoff)
        .slice(0, Number(source.config._aihot?.initialBackfillLimit ?? 8));
    } else if (items.length) {
      const known = await sql<{ identity_key: string }[]>`SELECT identity_key FROM articles
        WHERE identity_key IN ${sql(items.map(item => item.identityKey))}`;
      const identities = new Set(known.map(row => row.identity_key));
      const floor = Date.parse(String(source.cursor!.initializedAt)) - STALE_ON_DISCOVERY_MS;
      admitted = items.filter(item => identities.has(item.identityKey) || !item.publishedAt || item.publishedAt.getTime() >= floor);
    }
    for (const item of admitted) {
      const result = await upsertMaterial({ ...item, sourceId, via: "robotics-sources", backfill: first ? "first-import" : null });
      if (result.created) created += 1;
      if (result.created || result.revised || result.processingNeeded) await queueProcessing(result.articleId);
    }
    const cursor = { initializedAt: typeof source.cursor?.initializedAt === "string" ? source.cursor.initializedAt : new Date().toISOString() };
    await sql`UPDATE sources SET cursor = ${sql.json(cursor)}, last_fetch_at = now(), last_ok_at = now(),
      health = 'ok', fail_count = 0, last_error = NULL, next_fetch_at = now() + make_interval(mins => interval_minutes), updated_at = now()
      WHERE id = ${sourceId}`;
    await sql`UPDATE fetch_runs SET status = 'ok', finished_at = now(), found_count = ${items.length}, new_count = ${created} WHERE id = ${run!.id}`;
    return { sourceId, status: "ok", found: items.length, created };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await sql`UPDATE sources SET last_fetch_at = now(), last_error = ${message}, fail_count = fail_count + 1,
      health = CASE WHEN fail_count + 1 >= 5 THEN 'failing' ELSE 'degraded' END,
      next_fetch_at = now() + make_interval(mins => interval_minutes), updated_at = now() WHERE id = ${sourceId}`;
    await sql`UPDATE fetch_runs SET status = 'failed', finished_at = now(), error = ${message}, new_count = ${created} WHERE id = ${run!.id}`;
    return { sourceId, status: "failed", error: message, created };
  }
}

export async function collectDueConnectors(read: typeof readConnector = readConnector) {
  if (process.env.COLLECT_ENABLED !== "true") return { checked: 0 };
  const rows = await sql<{ id: string }[]>`SELECT id FROM sources WHERE id IN ${sql([...CONNECTORS])}
    AND kind = 'external' AND enabled AND (next_fetch_at IS NULL OR next_fetch_at <= now()) ORDER BY next_fetch_at NULLS FIRST`;
  const results = [];
  for (const row of rows) results.push(await collectConnector(row.id, read));
  return { checked: rows.length, results };
}
