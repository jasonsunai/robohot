// WeChat official accounts. Dajiala (极致了, a paid service) supplies each account's latest posts and
// article bodies; every enabled account is checked once per source interval.
import { sql, type Db } from "../db.ts";
import { upsertMaterial } from "../content/materials.ts";
import { enqueue, QUEUES, shutdownSignal } from "../jobs/queue.ts";
import { runOwner } from "../jobs/runs.ts";
import { queueProcessing } from "../jobs/content.ts";
import { stripTags } from "../lib/text.ts";
import { sanitizeBody } from "../content/sanitize.ts";
import { identityKeyForUrl } from "../lib/url.ts";
import { DajialaAccountError, dajialaConfigured, mpArticle, mpHistory, type MpArticle, type MpPost } from "../providers/dajiala.ts";
import { BudgetExceededError, ProviderRejectedError } from "../providers/receipts.ts";
import { sourceIntervalMinutes } from "./interval.ts";

const MAX_NEW_PER_CHECK = 8;
/** Posts older than this on the first check of an account are history, not news. */
const FIRST_CHECK_WINDOW_MS = 7 * 86400_000;
/** A body missing for a passing reason is fetched again on later checks: this often, while the post is this recent. */
const BODY_RETRIES = 3;
const BODY_RETRY_WINDOW_MS = 3 * 86400_000;

/** The article body, and when it is missing for a reason that may pass (rate limit, server error, lost answer), that reason. */
async function fetchBody(url: string, sourceId: string, identity: string): Promise<{ body: MpArticle | null; passing: string | null }> {
  try {
    return { body: await mpArticle(url, { subject: sourceId, identity }), passing: null };
  } catch (error) {
    if (shutdownSignal.signal.aborted) throw error;
    if (error instanceof BudgetExceededError) throw error;
    const final = error instanceof ProviderRejectedError && !error.retryable;
    return { body: null, passing: final ? null : String(error instanceof Error ? error.message : error).slice(0, 200) };
  }
}

interface MpSource {
  id: string;
  name: string;
  config: { wxid?: string; ghid?: string; nickname?: string };
  cursor: (Record<string, unknown> & { lastCheckedAt?: string; pendingPosts?: PendingPost[]; pendingBodyRetryAt?: string }) | null;
  interval_minutes: number;
  enabled: boolean;
  participation_mode: string;
}

interface PendingPost {
  post: MpPost;
  firstCheck: boolean;
  discoveredAt: string;
}

async function savePending(sourceId: string, pending: PendingPost[], db: Db = sql) {
  await db`UPDATE sources SET cursor = CASE WHEN ${pending.length} = 0
    THEN cursor - 'pendingPosts' - 'pendingBodyRetryAt'
    ELSE jsonb_set(cursor - 'pendingBodyRetryAt', '{pendingPosts}', ${db.json(pending as never)}) END,
    updated_at = now() WHERE id = ${sourceId}`;
}

export async function checkMpAccount(sourceId: string, reason: "schedule" | "manual") {
  // pg-boss's short policy only deduplicates waiting jobs; an active check can overlap a new one.
  const connection = await sql.reserve();
  try {
    const [lock] = await connection`SELECT pg_try_advisory_lock(hashtext('mp-account'), hashtext(${sourceId})) AS acquired`;
    if (!lock!.acquired) return { sourceId, status: "busy" as const };
    try {
      return await checkAccount(sourceId, reason);
    } finally {
      await connection`SELECT pg_advisory_unlock(hashtext('mp-account'), hashtext(${sourceId}))`;
    }
  } finally {
    connection.release();
  }
}

async function checkAccount(sourceId: string, reason: "schedule" | "manual") {
  const [source] = await sql<MpSource[]>`SELECT id, name, config, cursor, interval_minutes, enabled, participation_mode FROM sources WHERE id = ${sourceId} AND kind = 'mp_account'`;
  if (!source) return { sourceId, status: "missing" as const };
  if (!source.enabled && reason !== "manual") return { sourceId, status: "paused" as const };
  source.interval_minutes = sourceIntervalMinutes("mp_account", source.config, source.interval_minutes);
  const ghid = source.config.ghid ?? source.config.wxid;
  // Resolve names during acceptance; a name alone cannot prove publisher identity.
  if (!ghid) return { sourceId, status: "unconfigured" as const };
  let pending = source.cursor?.pendingPosts ?? [];
  const due = !source.cursor?.lastCheckedAt || Date.now() - Date.parse(source.cursor.lastCheckedAt) >= source.interval_minutes * 60_000;
  const checkList = due || (reason === "manual" && pending.length === 0);
  const bodyReady = !source.cursor?.pendingBodyRetryAt || Date.now() >= Date.parse(source.cursor.pendingBodyRetryAt);
  if (!checkList && (!pending.length || !bodyReady)) return { sourceId, status: "not_due" as const };
  const [run] = await sql<{ id: number }[]>`INSERT INTO fetch_runs (source_id, detail) VALUES (${sourceId}, ${sql.json({ reason, owner: await runOwner() })}) RETURNING id`;
  const firstCheck = !source.cursor?.lastCheckedAt;
  let created = 0;
  let found = pending.length;
  let reused = true;
  try {
    if (checkList) {
      const window = `${reason === "schedule" ? "s" : "m"}:${Math.floor(Date.now() / 600_000)}`;
      const history = await mpHistory(ghid, { subject: sourceId, window });
      const posts = [...history.posts].sort((a, b) => b.post_time - a.post_time);
      const checkedAt = new Date().toISOString();
      const saved = new Map(pending.map(item => [identityKeyForUrl(item.post.url) ?? item.post.url, item]));
      for (const post of posts) {
        if (!post.url || !post.title) continue;
        if (firstCheck && post.post_time && Date.now() - post.post_time * 1000 > FIRST_CHECK_WINDOW_MS) continue;
        const key = identityKeyForUrl(post.url) ?? post.url;
        if (!saved.has(key)) saved.set(key, { post, firstCheck, discoveredAt: checkedAt });
      }
      pending = [...saved.values()];
      // Persist every listed link and advance the list clock together, before buying any bodies.
      const cursor = { lastCheckedAt: checkedAt, lastPostTime: posts[0]?.post_time ?? source.cursor?.lastPostTime ?? null,
        remainMoney: history.remainMoney, pendingPosts: pending };
      await sql`UPDATE sources SET cursor = coalesce(cursor, '{}'::jsonb) || ${sql.json(cursor as never)},
        last_fetch_at = now(), last_ok_at = now(), fail_count = 0, last_error = NULL, health = 'ok',
        interval_minutes = ${source.interval_minutes},
        next_fetch_at = now() + make_interval(mins => ${source.interval_minutes}), updated_at = now() WHERE id = ${sourceId}`;
      found = posts.length;
      reused = history.reused;
    }
    let fetched = 0;
    while (bodyReady && pending.length && fetched < MAX_NEW_PER_CHECK) {
      const item = pending[0]!;
      const p = item.post;
      const publishedAt = p.post_time ? new Date(p.post_time * 1000) : null;
      // Same identity rule as every entrance: the long link without tracking parameters. A known post is
      // skipped, unless its body failed for a passing reason: then it is tried again a few times.
      const key = identityKeyForUrl(p.url);
      const [known] = key
        ? await sql<{ id: string; body_status: string; discovered_at: Date; retry: { attempts: number } | null }[]>`
            SELECT id, body_status, discovered_at, raw->'dajiala'->'bodyRetry' AS retry FROM articles WHERE identity_key = ${key} LIMIT 1`
        : [];
      const retryBody = !!known?.retry && known.body_status === "none" && known.retry.attempts < BODY_RETRIES && Date.now() - known.discovered_at.getTime() < BODY_RETRY_WINDOW_MS;
      if (known && !retryBody) {
        pending = pending.slice(1);
        await savePending(sourceId, pending);
        continue;
      }
      fetched += 1;
      // Without a body the post is listed anyway; analysis works from title and digest.
      const { body, passing } = await fetchBody(p.url, sourceId, p.sn ?? p.url);
      if (known && !body?.content) {
        const retry = passing ? sql`jsonb_set(raw, '{dajiala,bodyRetry}', ${sql.json({ attempts: known.retry!.attempts + 1, error: passing })})` : sql`raw #- '{dajiala,bodyRetry}'`;
        await sql.begin(async tx => {
          await tx`UPDATE articles SET raw = ${retry} WHERE id = ${known.id}`;
          await savePending(sourceId, pending.slice(1), tx);
        });
        pending = pending.slice(1);
        continue;
      }
      // Mode 1 bodies are light HTML (paragraphs and image tags).
      const html = body?.content ? sanitizeBody(body.content, p.url) : null;
      const text = body?.content ? stripTags(body.content.replace(/<\/p>|<br\s*\/?>/gi, "\n")).replace(/\n{3,}/g, "\n\n").trim() : null;
      const res = await sql.begin(async tx => {
        const res = await upsertMaterial({
          sourceId,
          url: p.url,
          title: p.title,
          author: body?.author ?? null,
          language: "zh",
          publishedAt,
          publicationTime: publishedAt && Number.isFinite(publishedAt.getTime()) ? publishedAt.toISOString() : null,
          excerpt: p.digest ?? body?.desc ?? null,
          bodyHtml: html,
          bodyText: text || null,
          bodyStatus: text ? "ok" : "none",
          via: "fetch",
          discoveredAt: new Date(item.discoveredAt),
          backfill: item.firstCheck ? "first-import" : null,
          raw: {
            dajiala: {
              position: p.position, sn: p.sn ?? null, original: p.original ?? null, itemShowType: p.item_show_type ?? null, cover: p.cover_url ?? null,
              ...(passing ? { bodyRetry: { attempts: 1, error: passing } } : {}),
            },
          },
        }, tx);
        // A body fetched again arrives as a new revision (analysed again); stop retrying it.
        if (known) await tx`UPDATE articles SET raw = raw #- '{dajiala,bodyRetry}' WHERE id = ${known.id}`;
        if (res.created || res.revised || res.processingNeeded) await queueProcessing(res.articleId, { db: tx });
        await savePending(sourceId, pending.slice(1), tx);
        return res;
      });
      pending = pending.slice(1);
      if (res.created) created += 1;
    }
    if (!pending.length) await savePending(sourceId, pending);
    if (bodyReady) await sql`UPDATE sources SET last_error = NULL, fail_count = 0, health = 'ok', updated_at = now() WHERE id = ${sourceId}`;
    await sql`UPDATE fetch_runs SET status = 'ok', finished_at = now(), found_count = ${found}, new_count = ${created} WHERE id = ${run!.id}`;
    return { sourceId, status: "ok" as const, found, created, reused, pending: pending.length };
  } catch (error) {
    if (shutdownSignal.signal.aborted) {
      await sql`UPDATE fetch_runs SET status = 'skipped', finished_at = now(), new_count = ${created},
        error = 'worker stopped before collection completed' WHERE id = ${run!.id} AND status = 'running'`;
      throw error;
    }
    if (error instanceof BudgetExceededError && pending.length) {
      const retryAt = new Date(Date.now() + error.retryAfterSeconds * 1000).toISOString();
      await sql`UPDATE sources SET cursor = jsonb_set(cursor, '{pendingBodyRetryAt}', ${sql.json(retryAt)}) WHERE id = ${sourceId}`;
    }
    const message = String(error instanceof Error ? error.message : error).slice(0, 500);
    const soft = error instanceof BudgetExceededError || (error instanceof ProviderRejectedError && error.retryable);
    const identityInvalid = error instanceof DajialaAccountError;
    await sql`
      UPDATE sources SET last_fetch_at = now(), last_error = ${message}, enabled = CASE WHEN ${identityInvalid} THEN false ELSE enabled END,
        fail_count = CASE WHEN ${soft} THEN fail_count ELSE fail_count + 1 END,
        health = CASE WHEN ${soft} THEN health WHEN fail_count + 1 >= 3 THEN 'failing' ELSE 'degraded' END, updated_at = now()
      WHERE id = ${sourceId}`;
    await sql`UPDATE fetch_runs SET status = 'failed', finished_at = now(), new_count = ${created}, error = ${message} WHERE id = ${run!.id}`;
    if (soft) throw error; // retried by the queue
    return { sourceId, status: "failed" as const, error: message };
  }
}

/** Check due lists and resume saved bodies independently of the list interval. */
export async function scheduleMpReconcile(now = new Date()) {
  // Without Dajiala there is nothing to check the accounts with.
  if (!dajialaConfigured()) return { enqueued: 0 };
  const rows = await sql<{ id: string; config: Record<string, unknown>; last: string | null; interval_minutes: number; pending: boolean; retry_at: string | null }[]>`
    SELECT id, config, cursor->>'lastCheckedAt' AS last, interval_minutes,
      coalesce(jsonb_array_length(cursor->'pendingPosts'), 0) > 0 AS pending,
      cursor->>'pendingBodyRetryAt' AS retry_at FROM sources WHERE kind = 'mp_account' AND enabled`;
  let enqueued = 0;
  for (const s of rows) {
    const since = s.last ? now.getTime() - Date.parse(s.last) : Infinity;
    const bodyDue = s.pending && (!s.retry_at || now.getTime() >= Date.parse(s.retry_at));
    if (since < sourceIntervalMinutes("mp_account", s.config, s.interval_minutes) * 60_000 && !bodyDue) continue;
    await enqueue(QUEUES.mpCheck, { sourceId: s.id, reason: "schedule" }, { singletonKey: `mp:${s.id}` });
    enqueued += 1;
  }
  return { enqueued };
}
