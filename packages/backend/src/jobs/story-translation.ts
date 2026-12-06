import type { PgBoss } from "pg-boss";
import { sql, type Db } from "../db.ts";
import { config } from "../config.ts";
import { localizeStory } from "../editorial/localize-story.ts";
import { storyEnglishHash, storyEnglishInput, validEnglishStoryCopy, type StoryEnglishCopy } from "../publication/story-localizations.ts";
import { BudgetExceededError, ReceiptBusyError } from "../providers/receipts.ts";
import { enqueue, ensureQueue, promoteQueued, QUEUES, recordRun, shutdownSignal, work, type JobData } from "./queue.ts";

export const STORY_VALIDATION_VERSION = "english-only-v1";

/** The input identity deduplicates one revision, while allowing a successor during an active call. */
export async function enqueueStoryTranslation(db: Db, storyId: number, priority = 5): Promise<string> {
  if (process.env.ENGLISH_PUBLIC_ENABLED !== "true") return "disabled";
  const input = await storyEnglishInput(storyId, new Date(), db);
  if (!input) return "not_found";
  const inputHash = storyEnglishHash(input);
  const [saved] = await db<(StoryEnglishCopy & { display_hash: string; origin: string })[]>`
    SELECT title, summary, digest, display_hash, origin FROM story_localizations WHERE story_id = ${storyId} AND lang = 'en'`;
  if (saved?.display_hash === inputHash && validEnglishStoryCopy(input, saved)) return "ready";
  if (saved?.origin === "manual") return "needs_human_review";
  await ensureQueue(QUEUES.translateStory);
  const [hot] = await db`SELECT 1 FROM (SELECT entries FROM hot_rankings WHERE published ORDER BY computed_at DESC, id DESC LIMIT 1) r,
    jsonb_array_elements(r.entries) e WHERE (e->>'storyId')::bigint = ${storyId}`;
  const effectivePriority = hot ? 10 : priority;
  const singletonKey = `${storyId}:${inputHash}`;
  const [pending] = await db`SELECT 1 FROM pgboss.job WHERE name = ${QUEUES.translateStory}
    AND singleton_key = ${singletonKey} AND state IN ('created', 'retry', 'active') LIMIT 1`;
  if (pending) {
    if (effectivePriority > 0) await promoteQueued(QUEUES.translateStory, singletonKey, effectivePriority, db);
    return "pending";
  }
  // Do not revive exhausted requests on every ranking/history pass. A changed input has a new key.
  const [blocked] = await db`SELECT 1 FROM pgboss.job WHERE name = ${QUEUES.translateStory} AND singleton_key = ${singletonKey}
    AND (state = 'failed' OR state = 'completed' AND output->>'status' = 'invalid' AND output->>'validationVersion' = ${STORY_VALIDATION_VERSION}) LIMIT 1`;
  if (blocked) return "blocked";
  return await enqueue(QUEUES.translateStory, { storyId, inputHash }, { singletonKey, priority: effectivePriority }, db) ? "queued" : "pending";
}

export async function enqueueHotStoryTranslations(db: Db = sql) {
  if (process.env.ENGLISH_PUBLIC_ENABLED !== "true") return [];
  const rows = await db<{ story_id: number }[]>`SELECT (e->>'storyId')::bigint AS story_id
    FROM (SELECT entries FROM hot_rankings WHERE published ORDER BY computed_at DESC, id DESC LIMIT 1) r,
    jsonb_array_elements(r.entries) e ORDER BY (e->>'rank')::int`;
  const outcomes = [];
  for (const row of rows) outcomes.push({ id: Number(row.story_id), status: await enqueueStoryTranslation(db, Number(row.story_id), 10) });
  return outcomes;
}

export async function runStoryTranslation(data: JobData["translation.story"]) {
  const task = { ...data, validationVersion: STORY_VALIDATION_VERSION };
  return recordRun(QUEUES.translateStory, async () => {
    if (process.env.ENGLISH_PUBLIC_ENABLED !== "true") return { ...task, status: "disabled" };
    const current = await storyEnglishInput(data.storyId);
    if (!current) return { ...task, status: "not_found" };
    if (storyEnglishHash(current) !== data.inputHash) {
      await sql.begin(tx => enqueueStoryTranslation(tx, data.storyId));
      return { ...task, status: "superseded" };
    }
    if (!config.modelCallsEnabled && [current.title, current.summary, current.digest].some(text => text && /[一-鿿ぁ-ゟ゠-ヿ가-힣]/u.test(text))) {
      return { ...task, status: "disabled" };
    }
    try {
      const status = await localizeStory(data.storyId);
      if (status === "stale") await sql.begin(tx => enqueueStoryTranslation(tx, data.storyId));
      return { ...task, status };
    } catch (error) {
      if (!(error instanceof BudgetExceededError || error instanceof ReceiptBusyError)) throw error;
      const wait = error instanceof BudgetExceededError ? error.retryAfterSeconds : 60;
      // The active job's singleton permits one delayed successor. Promotion preserves its time.
      const singletonKey = `${data.storyId}:${data.inputHash}`;
      const [job] = await sql<{ priority: number }[]>`SELECT priority FROM pgboss.job
        WHERE name = ${QUEUES.translateStory} AND singleton_key = ${singletonKey} AND state = 'active' LIMIT 1`;
      await enqueue(QUEUES.translateStory, data, { singletonKey, startAfter: wait, priority: job?.priority ?? 5 });
      return { ...task, status: "waiting", retryAfterSeconds: wait };
    }
  }, result => ({ status: result.status === "invalid" || result.status === "needs_human_review" ? "failed"
    : result.status === "waiting" || result.status === "disabled" ? "skipped" : "ok",
    error: result.status === "invalid" || result.status === "needs_human_review" ? `story:${data.storyId}: ${result.status}` : undefined }), `story:${data.storyId}`);
}

export async function registerStoryTranslationJobs(boss: PgBoss) {
  await work(boss, QUEUES.translateStory, { localConcurrency: 1, pollingIntervalSeconds: 1 }, runStoryTranslation);
}

/** Hot entries first; the old cursor only repairs historical gaps and never calls a model. */
export async function localizeStoriesScheduled(limit = 30) {
  const hot = await enqueueHotStoryTranslations();
  const [setting] = await sql<{ after: number | null }[]>`
    SELECT (value->>'after')::bigint AS after FROM settings WHERE key = 'localize_story_en_cursor'`;
  const rows = await sql<{ id: number }[]>`
    SELECT id FROM stories WHERE id > ${setting?.after ?? 0} AND merged_into IS NULL ORDER BY id LIMIT ${limit}`;
  let after = setting?.after ?? 0;
  const outcomes = [];
  for (const row of rows) {
    if (shutdownSignal.signal.aborted) break;
    outcomes.push({ id: row.id, status: await sql.begin(tx => enqueueStoryTranslation(tx, Number(row.id), 0)) });
    after = row.id;
  }
  if (rows.length < limit && after === (rows.at(-1)?.id ?? after)) after = 0;
  await sql`INSERT INTO settings (key, value) VALUES ('localize_story_en_cursor', ${sql.json({ after })})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  return { after, hot, outcomes };
}
