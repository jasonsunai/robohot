// Independent English selected set. A source revision, withdrawal, or lost full-text licence removes
// its English payload until the current translation is ready; Chinese selection is never changed.
import { toPublicApiCategory } from "@aihot/contracts/taxonomy";
import { SITE } from "@aihot/site";
import { one, type Tx } from "../db.ts";
import { sha256, stableJson } from "../lib/ids.ts";
import { siteUrl } from "./links.ts";
import { englishItemState } from "./localizations.ts";
import type { V1ItemPayload } from "./publish.ts";

type Row = {
  selected: boolean; seat: boolean; visibility: string;
  source_name: string; url: string; published_at: Date | null; discovered_at: Date;
  category: string | null; score: number | null;
};

function englishPayload(articleId: string, row: Row, copy: { title: string; summary: string | null; reason: string | null }): V1ItemPayload {
  const url = siteUrl(`/en/items/${articleId}`);
  return {
    id: articleId, title: copy.title, originalTitle: null, summary: copy.summary,
    source: { name: row.source_name }, links: { aihot: url, original: row.url },
    publishedAt: row.published_at?.toISOString() ?? null, discoveredAt: row.discovered_at.toISOString(),
    category: toPublicApiCategory(row.category), score: row.score === null ? null : Math.round(Number(row.score)),
    selected: true, reason: copy.reason, attribution: { name: SITE.name, url },
  };
}

/** Reconcile one English seat in the caller's publication/translation transaction. */
export async function syncEnglishLedger(tx: Tx, articleId: string, now = new Date()): Promise<"upsert" | "remove" | null> {
  await tx`SELECT pg_advisory_xact_lock(hashtext('selected_ledger_en'))`;
  const [row] = await tx<Row[]>`
    SELECT p.selected, p.seat, p.visibility,
      s.name AS source_name, p.url, p.published_at, p.discovered_at, p.category, p.score
    FROM publications p JOIN sources s ON s.id = p.source_id
    WHERE p.article_id = ${articleId}`;
  const state = row ? await englishItemState(articleId, now, tx) : null;
  const ready = row && row.selected && row.seat && row.visibility === "public"
    && state?.status === "ready";
  const payload = ready ? englishPayload(articleId, row, state.copy) : null;
  const payloadHash = payload ? sha256(stableJson(payload)) : null;
  const [previous] = await tx<{ in_set: boolean; payload_hash: string | null }[]>`
    SELECT in_set, payload_hash FROM selected_state_en WHERE article_id = ${articleId}`;
  if (payload && previous?.in_set && previous.payload_hash === payloadHash) return null;
  if (!payload && !previous?.in_set) return null;

  const { next } = one(await tx<{ next: number }[]>`SELECT coalesce(max(seq), 0) + 1 AS next FROM selected_ledger_en`);
  const op = payload ? "upsert" : "remove";
  await tx`INSERT INTO selected_ledger_en (seq, article_id, op, changed_at, visible_at, payload)
    VALUES (${next}, ${articleId}, ${op}, ${now}, ${now}, ${payload ? tx.json(payload as never) : null})`;
  await tx`INSERT INTO selected_state_en (article_id, in_set, payload_hash, last_seq)
    VALUES (${articleId}, ${!!payload}, ${payloadHash}, ${next})
    ON CONFLICT (article_id) DO UPDATE SET in_set = EXCLUDED.in_set,
      payload_hash = EXCLUDED.payload_hash, last_seq = EXCLUDED.last_seq`;
  return op;
}

/** A changed citation can invalidate or restore another article's English selected seat. */
export async function syncEnglishQuoteCitations(tx: Tx, tweetId: string, sourceText: string, exceptId: string | null = null, now = new Date()): Promise<void> {
  if (!/^\d+$/.test(tweetId) || !sourceText) return;
  const cited = await tx<{ id: string }[]>`
    SELECT a.id FROM articles a JOIN publications p ON p.article_id = a.id
      JOIN sources s ON s.id = p.source_id
    WHERE p.channel = 'x' AND p.selected AND p.visibility = 'public' AND p.body_mode = 'full'
      AND s.site_fulltext AND s.participation_mode = 'editorial'
      AND a.id <> coalesce(${exceptId}, '')
      AND substring(a.x_post->'quoted'->>'url' from '/status/([0-9]+)') = ${tweetId}
      AND a.x_post->'quoted'->>'text' = ${sourceText}
    ORDER BY a.id`;
  for (const { id } of cited) await syncEnglishLedger(tx, id, now);
}

/** Source restrictions remove affected English seats before the admin edit commits. */
export async function revokeEnglishSourceSeats(tx: Tx, sourceId: string): Promise<number> {
  await tx`SELECT pg_advisory_xact_lock(hashtext('selected_ledger_en'))`;
  const removed = await tx<{ article_id: string }[]>`
    WITH affected AS MATERIALIZED (
      SELECT st.article_id FROM selected_state_en st
      JOIN publications p ON p.article_id = st.article_id
      WHERE st.in_set AND p.source_id = ${sourceId}
    ), numbered AS (
      SELECT article_id, row_number() OVER (ORDER BY article_id) AS n FROM affected
    ), base AS (
      SELECT coalesce(max(seq), 0) AS last_seq FROM selected_ledger_en
    ), appended AS (
      INSERT INTO selected_ledger_en (seq, article_id, op, changed_at, visible_at, payload)
      SELECT base.last_seq + numbered.n, numbered.article_id, 'remove', now(), now(), NULL
      FROM numbered CROSS JOIN base RETURNING seq, article_id
    )
    UPDATE selected_state_en st SET in_set = false, payload_hash = NULL, last_seq = appended.seq
    FROM appended WHERE st.article_id = appended.article_id RETURNING st.article_id`;
  return removed.length;
}
