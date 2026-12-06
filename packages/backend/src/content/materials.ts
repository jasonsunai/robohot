// The single entrance for new material from every channel (collectors, external reports, imports).
// It owns identity, revisions and the timeline rule, so no entrance can bypass them.
import { sql, type Db, type Tx } from "../db.ts";
import { newArticleId, sha256, stableJson } from "../lib/ids.ts";
import { identityKeyForUrl } from "../lib/url.ts";
import { collapseWhitespace } from "../lib/text.ts";
import { decodeHTMLStrict } from "entities";
import { rebaseTranslation } from "./presentation.ts";
import { publishArticleTx } from "../publication/publish.ts";
import { syncEnglishLedger, syncEnglishQuoteCitations } from "../publication/english-ledger.ts";
import { groupingReset, reconcileMaterialSource } from "./provenance.ts";
import { emit } from "../modules.ts";
import { enqueueArticleTranslations } from "../jobs/translation-enqueue.ts";

export interface MediaItem {
  kind: "image" | "video";
  url: string;
  width?: number | null;
  height?: number | null;
  alt?: string | null;
  poster?: string | null;
}

export interface XPostData {
  tweetId: string;
  authorName: string;
  handle: string;
  avatarUrl?: string | null;
  text: string;
  quoted?: { authorName: string; handle: string; text: string; url: string; lang?: string | null; media?: MediaItem[] } | null;
  media?: MediaItem[];
  lang?: string | null;
  replyTo?: string | null;
}

export interface MaterialInput {
  sourceId: string;
  url: string;
  title: string;
  identityKey?: string;
  author?: string | null;
  language?: string | null;
  publishedAt?: Date | null;
  /** Source precision: YYYY-MM-DD, an ISO timestamp, or null when unknown. */
  publicationTime?: string | null;
  sourceUpdatedAt?: Date | null;
  excerpt?: string | null;
  bodyHtml?: string | null;
  bodyText?: string | null;
  bodyStatus?: "pending" | "ok" | "unconfirmed" | "none";
  media?: MediaItem[];
  xPost?: XPostData | null;
  raw?: unknown;
  /** How it arrived: the engine's collection, the ingest API or an import, or the module that brought it (its name). */
  via: "fetch" | "ingest" | "import" | (string & {});
  discoveredAt?: Date;
  /** Explicit backfill: first import of a new source, or a report flagged as backfill. */
  backfill?: string | null;
  /** Keep an existing id when importing history. */
  id?: string;
}

export interface MaterialResult {
  articleId: string;
  created: boolean;
  revised: boolean;
  backfill: boolean;
  /** Provenance moved an unanalysed signal into editorial processing, without a material revision. */
  processingNeeded?: boolean;
}

// Material first discovered more than this long after its source time is archived by source time,
// stays out of "today" and is never pushed. Must not be wider than the 72 h the v1 contract states.
export const STALE_ON_DISCOVERY_MS = 48 * 3600 * 1000;
// Source times more than an hour in the future are not trusted.
export const FUTURE_TOLERANCE_MS = 3600 * 1000;
const SCHEDULED_AHEAD_MS = 24 * 3600 * 1000;

export interface TimelineDecision {
  publishedAt: Date | null;
  timelineAt: Date;
  backfill: boolean;
  backfillReason: string | null;
}

/** The one timeline rule shared by every entrance. */
export function decideTimeline(claimed: Date | null | undefined, discoveredAt: Date, explicitBackfill?: string | null, aheadMs = FUTURE_TOLERANCE_MS): TimelineDecision {
  let publishedAt: Date | null = claimed && Number.isFinite(claimed.getTime()) ? claimed : null;
  if (publishedAt && publishedAt.getTime() > discoveredAt.getTime() + aheadMs) publishedAt = null;
  let backfillReason: string | null = null;
  if (explicitBackfill) backfillReason = explicitBackfill;
  else if (!publishedAt) backfillReason = "unknown-publication-time";
  else if (publishedAt && discoveredAt.getTime() - publishedAt.getTime() > STALE_ON_DISCOVERY_MS) backfillReason = "stale-on-discovery";
  const backfill = backfillReason !== null;
  const timelineAt = backfill && publishedAt ? publishedAt : discoveredAt;
  return { publishedAt, timelineAt, backfill, backfillReason };
}

/**
 * Fill a missing publication date from the original listing or page, against the first discovery
 * time. Explicit imports stay backfills. The caller holds the article lock and revises the material
 * with this change, so analysis and grouping cannot retain a decision made on an undated input.
 */
export async function fillPublicationTime(db: Db, articleId: string, claimed: Date | null | undefined, publicationTime?: string | null, aheadMs = FUTURE_TOLERANCE_MS): Promise<TimelineDecision | null> {
  if (!claimed || !Number.isFinite(claimed.getTime())) return null;
  const [a] = await db<{ published_at: Date | null; discovered_at: Date; backfill_reason: string | null }[]>`
    SELECT published_at, discovered_at, backfill_reason FROM articles WHERE id = ${articleId}`;
  if (!a || a.published_at) return null;
  const explicit = a.backfill_reason === "unknown-publication-time" || a.backfill_reason === "stale-on-discovery" ? null : a.backfill_reason;
  const next = decideTimeline(claimed, a.discovered_at, explicit, aheadMs);
  if (!next.publishedAt) {
    await db`UPDATE articles SET published_at_claim = ${claimed},
      publication_time = CASE WHEN published_at_claim IS DISTINCT FROM ${claimed} THEN ${publicationTime ?? null}
        ELSE coalesce(${publicationTime ?? null}, publication_time) END
      WHERE id = ${articleId} AND (published_at_claim IS DISTINCT FROM ${claimed}
        OR (${publicationTime ?? null}::text IS NOT NULL AND publication_time IS DISTINCT FROM ${publicationTime ?? null}))`;
    return null;
  }
  await db`UPDATE articles SET published_at = ${next.publishedAt}, published_at_claim = ${claimed}, publication_time = ${publicationTime ?? null},
    timeline_at = ${next.timelineAt}, backfill = ${next.backfill}, backfill_reason = ${next.backfillReason} WHERE id = ${articleId}`;
  return next;
}

/** Fill a plausible scheduled publication once its claimed time approaches. */
export async function fillScheduledPublications(sourceId: string): Promise<string[]> {
  const due = await sql<{ id: string }[]>`SELECT id FROM articles WHERE source_id = ${sourceId} AND published_at IS NULL
    AND published_at_claim > discovered_at + ${FUTURE_TOLERANCE_MS / 1000} * interval '1 second'
    AND published_at_claim <= discovered_at + ${SCHEDULED_AHEAD_MS / 1000} * interval '1 second'
    AND published_at_claim <= now() + ${FUTURE_TOLERANCE_MS / 1000} * interval '1 second'`;
  const filled: string[] = [];
  for (const { id } of due) {
    await sql.begin(async (tx) => {
      const [a] = await tx<{ title: string; body_text: string | null; excerpt: string | null; published_at_claim: Date | null; publication_time: string | null }[]>`
        SELECT title, body_text, excerpt, published_at_claim, publication_time FROM articles WHERE id = ${id} AND published_at IS NULL FOR UPDATE`;
      if (!a?.published_at_claim || a.published_at_claim.getTime() > Date.now() + FUTURE_TOLERANCE_MS) return;
      if (!(await fillPublicationTime(tx, id, a.published_at_claim, a.publication_time, SCHEDULED_AHEAD_MS))) return;
      await reviseMaterial(tx, id, { set: sql`title = title`, hash: contentHash({ title: a.title, bodyText: a.body_text, excerpt: a.excerpt }), title: a.title, bodyText: a.body_text });
      filled.push(id);
    });
  }
  return filled;
}

/**
 * History rather than news: a backfill (a new source's first import, stale on discovery, flagged by
 * a report) whose source time is unknown or was already past the stale threshold when found. It is
 * archived and analysed like anything else, but waits behind live work and founds no event and adds
 * no heat (it stays out of the event graph). A new source's post from this morning is news.
 */
export function isHistorical(a: { backfill: boolean; published_at: Date | null; discovered_at: Date }): boolean {
  return a.backfill && (!a.published_at || a.discovered_at.getTime() - a.published_at.getTime() > STALE_ON_DISCOVERY_MS);
}

/** Identity of stored content: the revision changes exactly when this does. */
export function contentHash(c: { title: string; bodyText?: string | null; excerpt?: string | null }): string {
  return sha256([collapseWhitespace(c.title), collapseWhitespace(c.bodyText ?? ""), collapseWhitespace(c.excerpt ?? "")].join("\u0001"));
}

const LOST = "\uFFFD";

/**
 * Whether two renderings of a text differ only where a character was lost in transit: a U+FFFD (a run
 * of them, from an older decode) on either side stands for any one character. Some feeds garble a
 * few characters at random on every load, so no two loads of its articles are the same text.
 */
function sameBarringLoss(a: string | null | undefined, b: string | null | undefined): boolean {
  const chars = (s: string | null | undefined) => Array.from(collapseWhitespace(decodeHTMLStrict((s ?? "").replace(/&amp;/g, "&"))).replace(/\uFFFD+/g, LOST));
  const x = chars(a);
  const y = chars(b);
  return x.length === y.length && x.every((c, i) => c === y[i] || c === LOST || y[i] === LOST);
}

/** Listing counters can change without changing the underlying report. */
const maskTrailingCounts = (s: string | null | undefined) => s?.replace(/(?:\s*\p{L}+[:：]\s*\d[\d,]*){2,}\s*$/u, (run) => run.replace(/\d[\d,]*/g, "#"));

export function identityKeyFor(m: MaterialInput): string {
  if (m.identityKey) return m.identityKey;
  if (m.xPost?.tweetId) return `x:${m.xPost.tweetId}`;
  const fromUrl = identityKeyForUrl(m.url);
  if (fromUrl) return fromUrl;
  return `src:${m.sourceId}:${sha256(m.url + "\u0001" + m.title).slice(0, 32)}`;
}

/**
 * Stores material. Existing identities get a discovery record, and a new revision only when the
 * stored content really changes. Concurrent reports of the same material are serialised on the row,
 * so every change gets its own revision number. Returns whether processing is needed.
 */
export async function upsertMaterial(m: MaterialInput, db: Db = sql): Promise<MaterialResult> {
  const run = (tx: Db) => upsertIn(tx, m);
  return "begin" in db ? (db as typeof sql).begin(run) : run(db);
}

async function lockMaterial(db: Db, identityKey: string) {
  const [existing] = await db<{ id: string; source_id: string; revision: number; content_hash: string | null; backfill: boolean; published_at: Date | null; publication_time: string | null; title: string; body_text: string | null; excerpt: string | null; x_post: XPostData | null; participation_mode: string }[]>`
    SELECT a.id, a.source_id, a.revision, a.content_hash, a.backfill, a.published_at, a.publication_time, a.title, a.body_text, a.excerpt, a.x_post, s.participation_mode
    FROM articles a JOIN sources s ON s.id = a.source_id WHERE a.identity_key = ${identityKey} FOR UPDATE OF a`;
  return existing;
}

async function upsertIn(db: Db, m: MaterialInput): Promise<MaterialResult> {
  m = { ...m,
    publishedAt: m.publishedAt && Number.isFinite(m.publishedAt.getTime()) ? m.publishedAt : null,
    sourceUpdatedAt: m.sourceUpdatedAt && Number.isFinite(m.sourceUpdatedAt.getTime()) ? m.sourceUpdatedAt : null,
  };
  const identityKey = identityKeyFor(m);
  const discoveredAt = m.discoveredAt ?? new Date();
  const title = collapseWhitespace(m.title).slice(0, 1000) || m.url;

  const t = decideTimeline(m.publishedAt, discoveredAt, m.backfill);
  // Most listing entries are already stored. Lock and reuse those rows without attempting an
  // insert of their body and raw payload on every collection. The unique key still arbitrates
  // concurrent first discoveries; after losing that insert, read and lock its winner.
  let existing = await lockMaterial(db, identityKey);
  if (!existing) {
    const newId = m.id ?? newArticleId();
    const hash = contentHash({ title, bodyText: m.bodyText, excerpt: m.excerpt });
    const [inserted] = await db<{ id: string }[]>`
      INSERT INTO articles (id, source_id, identity_key, url, title, author, language, published_at, published_at_claim, publication_time,
        discovered_at, source_updated_at, timeline_at, backfill, backfill_reason, revision, content_hash, excerpt,
        body_text, body_html, body_status, media, x_post, raw)
      VALUES (${newId}, ${m.sourceId}, ${identityKey}, ${m.url}, ${title}, ${m.author ?? null}, ${m.language ?? null},
        ${t.publishedAt}, ${m.publishedAt ?? null}, ${m.publishedAt ? m.publicationTime ?? null : null}, ${discoveredAt}, ${m.sourceUpdatedAt ?? null}, ${t.timelineAt},
        ${t.backfill}, ${t.backfillReason}, 1, ${hash}, ${m.excerpt ?? null}, ${m.bodyText ?? null}, ${m.bodyHtml ?? null},
        ${m.bodyStatus ?? (m.bodyText ? "ok" : "pending")}, ${db.json((m.media ?? []) as never)},
        ${m.xPost ? db.json(m.xPost as never) : null}, ${m.raw === undefined ? null : db.json(m.raw as never)})
      ON CONFLICT (identity_key) DO NOTHING RETURNING id`;
    if (inserted) {
      await db`INSERT INTO article_revisions (article_id, revision, content_hash, title, body_text)
               VALUES (${newId}, 1, ${hash}, ${title}, ${m.bodyText ?? null})`;
      await db`INSERT INTO article_discoveries (article_id, source_id, via, discovered_at)
               VALUES (${newId}, ${m.sourceId}, ${m.via}, ${discoveredAt}) ON CONFLICT DO NOTHING`;
      await reconcileMaterialSource(db, newId, { sourceId: m.sourceId, author: m.author });
      return { articleId: newId, created: true, revised: false, backfill: t.backfill };
    }
    existing = await lockMaterial(db, identityKey);
  }
  await db`INSERT INTO article_discoveries (article_id, source_id, via, discovered_at)
           VALUES (${existing!.id}, ${m.sourceId}, ${m.via}, ${discoveredAt}) ON CONFLICT DO NOTHING`;
  const unchanged: MaterialResult = { articleId: existing!.id, created: false, revised: false, backfill: existing!.backfill };
  // Configuration may have gained a verified publisher since this same discovery channel last
  // saw the URL. Reconcile before accepting any of that channel's material changes.
  if (await reconcileMaterialSource(db, existing!.id, { sourceId: m.sourceId, author: m.author })) {
    if (existing!.participation_mode !== "editorial") {
      const [pending] = await db`SELECT 1 FROM articles a JOIN sources s ON s.id = a.source_id
        WHERE a.id = ${existing!.id} AND s.participation_mode = 'editorial'
          AND NOT EXISTS (SELECT 1 FROM analyses an WHERE an.article_id = a.id AND an.input_revision = a.revision AND an.relevance IS NOT NULL)`;
      if (pending) unchanged.processingNeeded = true;
    }
    return unchanged;
  }
  // Another source listing the same material (an aggregator, a translated mirror, a hot signal) is a
  // discovery only: its title and summary are its own rendering, and taking them made the article flip
  // between the two sources' versions on every fetch. Only the article's own source revises it.
  if (existing!.source_id !== m.sourceId) {
    return unchanged;
  }
  if (m.publicationTime && m.publishedAt && existing!.published_at?.getTime() === m.publishedAt.getTime()
      && (!existing!.publication_time || (existing!.publication_time.length === 10 && m.publicationTime.length > 10))) {
    await db`UPDATE articles SET publication_time = ${m.publicationTime} WHERE id = ${existing!.id}`;
  }
  const time = existing!.published_at ? null : await fillPublicationTime(db, existing!.id, m.publishedAt, m.publicationTime);
  // What the row will hold after this report: a listing without body keeps the stored (extracted) body.
  const bodyText = m.bodyText ?? existing!.body_text;
  const excerpt = m.excerpt ?? existing!.excerpt;
  const next = contentHash({ title, bodyText, excerpt });
  const oldQuote = existing!.x_post?.quoted ?? null;
  const newQuote = m.xPost?.quoted ?? null;
  const quoteChanged = !!m.xPost && JSON.stringify([oldQuote?.url, oldQuote?.text, oldQuote?.lang])
    !== JSON.stringify([newQuote?.url, newQuote?.text, newQuote?.lang]);
  const syncQuoteRefs = async () => {
    const seen = new Set<string>();
    for (const quote of [oldQuote, newQuote]) {
      const tweetId = quote && /\/status\/(\d+)/.exec(quote.url)?.[1];
      if (!tweetId || !quote?.text) continue;
      const key = `${tweetId}\u0001${quote.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      await syncEnglishQuoteCitations(db as Tx, tweetId, quote.text, existing!.id);
    }
  };
  const updateQuoteOnly = async () => {
    if (!quoteChanged) return;
    await db`UPDATE articles SET x_post = ${db.json(m.xPost as never)}, updated_at = now() WHERE id = ${existing!.id}`;
    if ((await db`SELECT 1 FROM publications WHERE article_id = ${existing!.id}`).length) {
      await syncEnglishLedger(db as Tx, existing!.id);
      await syncQuoteRefs();
      await emit("articleChanged", { id: existing!.id, kind: "body", reason: "quoted post changed" }, db);
    }
  };
  if (!time && existing!.content_hash === next) {
    await updateQuoteOnly();
    await updatePresentation(db, existing!.id, { html: m.bodyHtml, media: m.media });
    return unchanged;
  }
  if (!time && existing!.content_hash === null) {
    // Imported history carries no hash of this form (its collectors normalised differently): the
    // first report here records the baseline instead of a revision, so an import does not send
    // every article a source still lists back to paid analysis. The baseline joins the history, so
    // a later return to it is recognised as a version seen before.
    await db`UPDATE articles SET content_hash = ${next}, excerpt = coalesce(excerpt, ${m.excerpt ?? null}) WHERE id = ${existing!.id}`;
    await db`INSERT INTO article_revisions (article_id, revision, content_hash, title, body_text)
             VALUES (${existing!.id}, ${existing!.revision}, ${next}, ${title}, ${bodyText}) ON CONFLICT DO NOTHING`;
    await updateQuoteOnly();
    return unchanged;
  }
  // A version this article already had is no new material (listings that alternate between two
  // renderings, pages that rotate promotions): the current revision was analysed and published once
  // already. Any earlier version counts, however long ago: a rotation with many variants would
  // otherwise start over, and a real edit reverted later is rare and loses nothing.
  const [seen] = await db`SELECT 1 FROM article_revisions WHERE article_id = ${existing!.id} AND content_hash = ${next} LIMIT 1`;
  if (!time && seen) {
    await updateQuoteOnly();
    return unchanged;
  }
  // Nor is the stored version with other characters lost in transit, or with them restored.
  if (!time && sameBarringLoss(existing!.title, title) && sameBarringLoss(existing!.body_text, bodyText)
    && (sameBarringLoss(existing!.excerpt, excerpt) || sameBarringLoss(maskTrailingCounts(existing!.excerpt), maskTrailingCounts(excerpt)))) {
    await updateQuoteOnly();
    return unchanged;
  }

  const media = m.media ? sql.json(m.media as never) : null;
  await reviseMaterial(db, existing!.id, {
    set: sql`title = ${title}, author = coalesce(${m.author ?? null}, author), language = coalesce(${m.language ?? null}, language),
      source_updated_at = ${m.sourceUpdatedAt ?? null}, excerpt = coalesce(${m.excerpt ?? null}, excerpt),
      body_text = coalesce(${m.bodyText ?? null}, body_text), body_html = coalesce(${m.bodyHtml ?? null}, body_html),
      body_status = CASE WHEN ${m.bodyText ?? null}::text IS NULL THEN body_status ELSE ${m.bodyStatus ?? "ok"} END,
      media = CASE WHEN ${media}::jsonb IS NULL THEN media ELSE ${media}::jsonb END,
      x_post = coalesce(${m.xPost ? sql.json(m.xPost as never) : null}, x_post)`,
    hash: next, title, bodyText,
  });
  if (quoteChanged) await syncQuoteRefs();
  return { articleId: existing!.id, created: false, revised: true, backfill: time?.backfill ?? existing!.backfill };
}

/** Update display-only changes under the material lock without buying a new semantic revision. */
export async function updatePresentation(db: Db, articleId: string, next: { html?: string | null; media?: MediaItem[]; bodyTranslationPriority?: number }): Promise<boolean> {
  const [a] = await db<{ revision: number; body_html: string | null; media: MediaItem[] }[]>`
    SELECT revision, body_html, media FROM articles WHERE id = ${articleId} FOR UPDATE`;
  if (!a) return false;
  const html = next.html ?? a.body_html;
  const media = next.media ?? a.media;
  if (html === a.body_html && stableJson(media) === stableJson(a.media)) return false;
  if (html !== a.body_html) {
    const translations = await db<{ lang: string; body_html: string }[]>`
      SELECT lang, body_html FROM translations WHERE article_id = ${articleId} AND revision = ${a.revision}
        AND origin = 'model' AND body_html IS NOT NULL FOR UPDATE`;
    for (const tr of translations) {
      const rebased = rebaseTranslation(a.body_html ?? "", html ?? "", tr.body_html);
      await db`UPDATE translations SET body_html = ${rebased} WHERE article_id = ${articleId} AND lang = ${tr.lang}`;
    }
  }
  await db`UPDATE articles SET body_html = ${html}, media = ${db.json(media as never)}, updated_at = now() WHERE id = ${articleId}`;
  if ((await db`SELECT 1 FROM publications WHERE article_id = ${articleId}`).length) {
    await syncEnglishLedger(db as Tx, articleId);
    if (!a.body_html && html) {
      await db`UPDATE translation_attempts SET outcome = 'partial', reason = NULL, attempts = 0, updated_at = now()
        WHERE article_id = ${articleId} AND task_kind = 'body' AND revision = ${a.revision} AND outcome = 'skipped'
          AND reason IN ('no body to translate', 'no text to translate', 'no translatable text')`;
      await enqueueArticleTranslations(db as Tx, articleId, true, next.bodyTranslationPriority);
    }
    await emit("articleChanged", { id: articleId, kind: "body", reason: "body presentation" }, db);
  }
  return true;
}

/**
 * A new revision of stored material, from a report or from body extraction: `set` writes the new
 * content, and everything decided on the old content starts over (analysis and its retry count,
 * grouping, the "adds value" check). The caller holds the row lock and has found the content changed.
 */
export async function reviseMaterial(db: Db, articleId: string, revision: { set: ReturnType<typeof sql>; hash: string; title: string; bodyText: string | null }): Promise<void> {
  const [row] = await db<{ revision: number }[]>`
    UPDATE articles SET ${revision.set}, revision = revision + 1, content_hash = ${revision.hash}, ${groupingReset()},
      processing_state = 'new', processing_attempts = 0, processing_retry_at = NULL, processing_error = NULL, processing_queued_at = NULL,
      updated_at = now()
    WHERE id = ${articleId}
    RETURNING revision`;
  await db`INSERT INTO article_revisions (article_id, revision, content_hash, title, body_text)
           VALUES (${articleId}, ${row!.revision}, ${revision.hash}, ${revision.title}, ${revision.bodyText})`;
  // Only withdraw an existing projection; the first publication still belongs to completed analysis.
  if ((await db`SELECT 1 FROM publications WHERE article_id = ${articleId}`).length) {
    const published = await publishArticleTx(db as Tx, articleId);
    await emit("articleChanged", { id: articleId, kind: "content", reduced: published?.reduced, reason: "material revision" }, db);
  }
}
