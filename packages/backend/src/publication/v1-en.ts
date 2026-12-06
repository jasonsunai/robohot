// English selected sync has its own cursor namespace and ledger. No Chinese payload is substituted.
import { sql } from "../db.ts";
import { decodeCursor, encodeCursor, InvalidCursorError } from "../lib/cursor.ts";
import { newShortId } from "../lib/ids.ts";
import { seatedCondition } from "./scope.ts";
import { englishItemStates } from "./localizations.ts";
import type { V1ItemPayload } from "./publish.ts";
import { SnapshotRequiredError, type SnapshotQuery } from "./v1.ts";

const PREFIX = "ae1";
let cachedEpoch: string | null = null;

async function epoch(): Promise<string> {
  if (cachedEpoch) return cachedEpoch;
  const [existing] = await sql<{ value: { epoch: string } }[]>`
    SELECT value FROM settings WHERE key = 'selected_ledger_en_epoch'`;
  if (existing) return (cachedEpoch = existing.value.epoch);
  await sql`INSERT INTO settings (key, value) VALUES ('selected_ledger_en_epoch', ${sql.json({ epoch: newShortId(6) })})
    ON CONFLICT (key) DO NOTHING`;
  const [saved] = await sql<{ value: { epoch: string } }[]>`
    SELECT value FROM settings WHERE key = 'selected_ledger_en_epoch'`;
  return (cachedEpoch = saved!.value.epoch);
}

async function watermark(): Promise<number> {
  const [row] = await sql<{ w: number }[]>`SELECT coalesce(max(seq), 0) AS w FROM selected_ledger_en`;
  return Number(row?.w ?? 0);
}

const minimal = (item: V1ItemPayload) => ({
  id: item.id, title: item.title, source: item.source, publishedAt: item.publishedAt,
  discoveredAt: item.discoveredAt, category: item.category, score: item.score,
  selected: item.selected, links: { aihot: item.links.aihot },
});

const payload = (fields: "default" | "minimal", column: ReturnType<typeof sql>) =>
  fields === "minimal" ? sql`(${column} - ARRAY['originalTitle', 'summary', 'reason', 'attribution']::text[]) #- '{links,original}'` : column;

export async function selectedSnapshotEn(q: SnapshotQuery, now = new Date()) {
  const e = await epoch();
  let fields = q.fields ?? "default";
  let w: number;
  let after = "";
  let asOf: string;
  if (q.page !== null) {
    let page: { k: string; e: string; w: number; f: "default" | "minimal"; a: string; t: string };
    try { page = decodeCursor(PREFIX, q.page); } catch { throw new SnapshotRequiredError("unreadable English page token"); }
    if (page.k !== "page" || page.e !== e || !Number.isSafeInteger(page.w) || page.w < 0
      || !["default", "minimal"].includes(page.f) || !/^[a-zA-Z0-9_-]{1,80}$/.test(page.a)
      || !Number.isFinite(Date.parse(page.t)) || page.w > await watermark()) {
      throw new SnapshotRequiredError("English page token does not match this ledger");
    }
    if (q.fields !== undefined && q.fields !== page.f) throw new InvalidCursorError("page token belongs to another projection");
    fields = page.f; w = page.w; after = page.a; asOf = page.t;
  } else {
    w = await watermark(); asOf = now.toISOString();
  }
  const ready: Array<{ article_id: string; data: V1ItemPayload }> = [];
  let scannedAfter = after;
  while (ready.length <= q.limit) {
    const rows = await sql<{ article_id: string; data: V1ItemPayload }[]>`
      SELECT latest.article_id, ${payload(fields, sql`CASE WHEN EXISTS (SELECT 1 FROM selected_ledger_en removed WHERE removed.article_id = latest.article_id AND removed.seq > latest.seq AND removed.op = 'remove') THEN cur.payload ELSE latest.payload END`)} AS data FROM (
        SELECT DISTINCT ON (article_id) article_id, seq, op, payload FROM selected_ledger_en
        WHERE seq <= ${w} AND article_id > ${scannedAfter} ORDER BY article_id, seq DESC
      ) latest
      JOIN selected_state_en st ON st.article_id = latest.article_id AND st.in_set
      JOIN selected_ledger_en cur ON cur.seq = st.last_seq AND cur.op = 'upsert'
      JOIN publications p ON p.article_id = latest.article_id AND ${seatedCondition(now)}
      WHERE latest.op = 'upsert' ORDER BY latest.article_id LIMIT 200`;
    if (!rows.length) break;
    const states = await englishItemStates(rows.map((row) => row.article_id), now);
    for (const row of rows) {
      if (states.get(row.article_id)?.status === "ready") ready.push(row);
      if (ready.length > q.limit) break;
    }
    scannedAfter = rows.at(-1)!.article_id;
    if (rows.length < 200) break;
  }
  const entries = ready.slice(0, q.limit);
  const more = ready.length > q.limit;
  return {
    schemaVersion: 1 as const, asOf, fields,
    cursor: encodeCursor(PREFIX, { k: "sync", e, w, f: fields }),
    count: entries.length, hasMore: more,
    nextPage: more ? encodeCursor(PREFIX, { k: "page", e, w, f: fields, a: entries.at(-1)!.article_id, t: asOf }) : null,
    items: entries.map((r) => fields === "minimal" ? minimal(r.data) : r.data),
  };
}

export async function selectedChangesEn(q: { cursor: string; limit: number }, now = new Date()) {
  const e = await epoch();
  let c: { k: string; e: string; w: number; f: "default" | "minimal" };
  try { c = decodeCursor(PREFIX, q.cursor); } catch { throw new SnapshotRequiredError("unknown English watermark"); }
  if (c.k !== "sync" || c.e !== e || !Number.isSafeInteger(c.w) || c.w < 0 || !["default", "minimal"].includes(c.f)) {
    throw new SnapshotRequiredError("watermark from another English ledger");
  }
  const w = await watermark();
  if (c.w > w) throw new SnapshotRequiredError("watermark is ahead of this ledger");
  const rows = await sql<{ seq: number; article_id: string; op: "upsert" | "remove"; changed_at: Date; data: V1ItemPayload | null }[]>`
    SELECT l.seq, l.article_id,
      CASE WHEN p.article_id IS NULL OR NOT coalesce(st.in_set, false) OR cur.seq IS NULL THEN 'remove' ELSE l.op END AS op,
      l.changed_at,
      CASE WHEN p.article_id IS NOT NULL AND st.in_set AND l.op = 'upsert' THEN ${payload(c.f, sql`cur.payload`)} END AS data
    FROM selected_ledger_en l
    LEFT JOIN publications p ON p.article_id = l.article_id AND ${seatedCondition(now)}
    LEFT JOIN selected_state_en st ON st.article_id = l.article_id
    LEFT JOIN selected_ledger_en cur ON cur.seq = st.last_seq AND cur.op = 'upsert'
    WHERE l.seq > ${c.w} AND l.seq <= ${w} ORDER BY l.seq LIMIT ${q.limit + 1}`;
  const entries = rows.slice(0, q.limit);
  const states = await englishItemStates(entries.filter((row) => row.op === "upsert").map((row) => row.article_id), now);
  const next = entries.at(-1)?.seq ?? c.w;
  return {
    schemaVersion: 1 as const, fields: c.f,
    cursor: encodeCursor(PREFIX, { k: "sync", e, w: next, f: c.f }),
    count: entries.length, hasMore: rows.length > q.limit,
    changes: entries.map((r) => r.op === "remove" || states.get(r.article_id)?.status !== "ready"
      ? { op: "remove" as const, changedAt: r.changed_at.toISOString(), id: r.article_id }
      : { op: "upsert" as const, changedAt: r.changed_at.toISOString(), item: c.f === "minimal" ? minimal(r.data!) : r.data! }),
  };
}
