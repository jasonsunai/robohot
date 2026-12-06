import type { PgBoss } from "pg-boss";
import { config } from "../config.ts";
import { sql } from "../db.ts";
import { localizePublication, reusableEnglishCopy } from "../editorial/localize.ts";
import { ALTERNATE_FRAGMENT_REPAIR_EXHAUSTED, ALTERNATE_REPAIR_REASONS, FRAGMENT_RECOVERY_EXHAUSTED, LEGACY_FRAGMENT_EXHAUSTION, SINGLE_FRAGMENT_REPAIR_EXHAUSTED, translateArticle, TranslationEligibilityChangedError, type BodyLocale } from "../editorial/translate.ts";
import { englishCopyState, publicationTranslationHash, readEnglishCopyRecord } from "../publication/localizations.ts";
import { BudgetExceededError, ProviderRejectedError, ReceiptBusyError, ReceiptUnknownError } from "../providers/receipts.ts";
import { enqueue, ensureQueue, QUEUES, recordRun, work, type JobData } from "./queue.ts";

type Task = JobData["translation.body"];
type Kind = "copy" | "body";
const finalFragmentFailure = (reason?: string) => reason === FRAGMENT_RECOVERY_EXHAUSTED
  || reason === SINGLE_FRAGMENT_REPAIR_EXHAUSTED || reason === ALTERNATE_FRAGMENT_REPAIR_EXHAUSTED;

async function execute(kind: Kind, task: Task, priority: number) {
  const { articleId, lang, repairRevision, repairMode } = task;
  if (!config.modelCallsEnabled && kind === "body") return { status: "skipped" };
  if (lang === "en" && process.env.ENGLISH_PUBLIC_ENABLED !== "true") return { status: "skipped" };
  await sql`UPDATE translation_attempts SET retry_at = NULL WHERE task_kind = ${kind} AND article_id = ${articleId}
    AND lang = ${lang} AND retry_at <= now()`;
  if (kind === "copy") {
    const record = await readEnglishCopyRecord(articleId);
    if (!record) return { status: "skipped" };
    if (!config.modelCallsEnabled && !reusableEnglishCopy(record.input)) return { status: "skipped" };
    const current = englishCopyState(record.input, record.saved);
    if (current.status === "ready" || current.status === "needs_human_review") return { status: current.status };
    const hash = publicationTranslationHash(record.input);
    const [attempt] = await sql<{ correction_count: number; error_count: number; receipt_id: number | null }[]>`
      SELECT correction_count, error_count, receipt_id FROM translation_attempts
      WHERE task_kind = 'copy' AND article_id = ${articleId} AND lang = ${lang} AND input_hash = ${hash}`;
    if ((attempt?.correction_count ?? 0) >= 2 || (attempt?.error_count ?? 0) >= 3) return { status: "blocked" };
    const correctionReceiptId = attempt?.correction_count === 1 ? attempt.receipt_id ?? undefined : undefined;
    const status = await localizePublication(articleId);
    if (status === "invalid" && !correctionReceiptId) {
      await enqueue(QUEUES.translateCopy, { articleId, lang: "en" }, { singletonKey: `${articleId}:en`, startAfter: 1 });
    }
    return { status: status === "invalid" && correctionReceiptId ? "blocked" : status };
  }
  const [state] = await sql<{ revision: number; complete: boolean | null; origin: string | null; outcome: string | null; attempts: number | null; error_count: number | null; reason: string | null }[]>`
    SELECT a.revision, tr.complete, tr.origin, attempt.outcome, attempt.attempts, attempt.error_count, attempt.reason
    FROM articles a LEFT JOIN translations tr ON tr.article_id = a.id AND tr.lang = ${lang} AND tr.revision = a.revision
    LEFT JOIN translation_attempts attempt ON attempt.article_id = a.id AND attempt.task_kind = 'body'
      AND attempt.lang = ${lang} AND attempt.revision = a.revision
    WHERE a.id = ${articleId}`;
  if (!state || state.complete || state.origin === "source") return { status: "skipped" };
  const singleRepair = repairRevision !== undefined;
  const alternate = singleRepair && repairMode === "alternate";
  const validRepair = alternate ? lang === "en" && ALTERNATE_REPAIR_REASONS.includes(state.reason ?? "")
    : state.reason === FRAGMENT_RECOVERY_EXHAUSTED;
  if (singleRepair && (repairRevision !== state.revision || !validRepair)) return { status: "stale" };
  if (state.outcome === "failed" && ((state.error_count ?? 0) >= 3
    || ((state.attempts ?? 0) >= 3 && state.reason !== LEGACY_FRAGMENT_EXHAUSTION && !singleRepair))) return { status: "blocked" };
  if (!alternate && state.outcome === "skipped" && ["no body to translate", "no text to translate", "no translatable text"].includes(state.reason ?? "")) return { status: "skipped" };
  let result: Awaited<ReturnType<typeof translateArticle>>;
  try { result = await translateArticle(articleId, lang, { incremental: true, repairRevision, repairMode }); }
  catch (error) {
    if (error instanceof TranslationEligibilityChangedError) return { status: "stale" };
    throw error;
  }
  if (result.status === "partial" && !finalFragmentFailure(result.reason)) {
    await enqueue(QUEUES.translateBody, task, { singletonKey: `${articleId}:${lang}`, startAfter: 1,
      priority: singleRepair || result.recoveryPending ? Math.min(0, priority) : priority });
  } else if ((result.status === "failed" || finalFragmentFailure(result.reason) ||
    (result.status === "skipped" && ["no body to translate", "no text to translate", "no translatable text"].includes(result.reason ?? ""))) && result.revision !== undefined) {
    const skipped = result.status === "skipped";
    await sql`INSERT INTO translation_attempts (task_kind, article_id, lang, revision, attempts, outcome, reason, correction_count)
      SELECT 'body', a.id, ${lang}, ${result.revision}, ${skipped ? 0 : 3 + Number(singleRepair) + Number(alternate)},
        ${skipped ? "skipped" : "failed"}, ${result.reason ?? FRAGMENT_RECOVERY_EXHAUSTED}, ${skipped ? 0 : 2 + Number(singleRepair) + Number(alternate)}
      FROM articles a WHERE a.id = ${articleId} AND a.revision = ${result.revision}
      ON CONFLICT (task_kind, article_id, lang) DO UPDATE SET revision = EXCLUDED.revision,
        attempts = EXCLUDED.attempts, outcome = EXCLUDED.outcome, reason = EXCLUDED.reason,
        correction_count = EXCLUDED.correction_count,
        error_count = CASE WHEN translation_attempts.revision <> EXCLUDED.revision THEN 0 ELSE translation_attempts.error_count END,
        retry_at = NULL, updated_at = now()
      WHERE translation_attempts.revision <= EXCLUDED.revision`;
  }
  if ((result.status === "translated" && singleRepair)
    || ((result.status === "translated" || (result.status === "partial" && !finalFragmentFailure(result.reason)))
      && state.reason === LEGACY_FRAGMENT_EXHAUSTION)) {
    await sql`UPDATE translation_attempts SET outcome = ${result.status}, updated_at = now()
      WHERE task_kind = 'body' AND article_id = ${articleId} AND lang = ${lang} AND revision = ${result.revision ?? state.revision}
        AND outcome <> ${result.status}
        AND reason = ${singleRepair ? state.reason : LEGACY_FRAGMENT_EXHAUSTION} AND error_count < 3`;
  }
  return result;
}

export async function runTranslationTask(kind: Kind, task: Task, priority = 0) {
  const [initial] = await sql<{ revision: number }[]>`SELECT revision FROM articles WHERE id = ${task.articleId}`;
  const copy = kind === "copy" ? await readEnglishCopyRecord(task.articleId) : null;
  const inputHash = copy ? publicationTranslationHash(copy.input) : null;
  try {
    return await recordRun(`translation.${kind}`, async () => ({ ...await execute(kind, task, priority), articleId: task.articleId, lang: task.lang }), (result) => {
      const reason = "reason" in result && result.reason ? result.reason : undefined;
      if (result.status === "blocked" || result.status === "failed" || result.status === "needs_human_review" || finalFragmentFailure(reason)) {
        return { status: "failed", error: `文章 ${task.articleId}（${task.lang}）翻译待处理：${reason ?? result.status}` };
      }
      if (["skipped", "stale", "invalid"].includes(result.status)) return { status: "skipped", error: `文章 ${task.articleId}（${task.lang}）：${reason ?? result.status}` };
      return { status: "ok" };
    }, `文章 ${task.articleId}（${task.lang}）`);
  } catch (error) {
    if (error instanceof BudgetExceededError || error instanceof ReceiptBusyError) {
      const seconds = error instanceof BudgetExceededError ? error.retryAfterSeconds : 60;
      const retryAt = new Date(Date.now() + seconds * 1000);
      await sql.begin(async (tx) => {
        await tx`INSERT INTO translation_attempts (task_kind, article_id, lang, revision, attempts, outcome, reason, retry_at)
          SELECT ${kind}, a.id, ${task.lang}, a.revision, 0, 'skipped', ${error instanceof BudgetExceededError ? "budget-wait" : "receipt-busy"}, ${retryAt}
          FROM articles a WHERE a.id = ${task.articleId}
          ON CONFLICT (task_kind, article_id, lang) DO UPDATE SET retry_at = EXCLUDED.retry_at, updated_at = now()`;
        if (kind === "copy") await enqueue(QUEUES.translateCopy, { articleId: task.articleId, lang: "en" }, { singletonKey: `${task.articleId}:en`, startAfter: retryAt }, tx);
        else await enqueue(QUEUES.translateBody, task, { singletonKey: `${task.articleId}:${task.lang}`, startAfter: retryAt, priority }, tx);
      });
      return { status: "waiting" };
    }
    if (error instanceof ReceiptUnknownError) return { status: "unknown", receiptId: error.receiptId };
    if (error instanceof ProviderRejectedError && initial && (kind !== "copy" || inputHash)) {
      const failures = await sql.begin(async (tx) => {
        const [current] = await tx<{ revision: number }[]>`SELECT revision FROM articles WHERE id = ${task.articleId} FOR UPDATE`;
        if (!current || current.revision !== initial.revision) return null;
        if (kind === "copy") {
          const record = await readEnglishCopyRecord(task.articleId, new Date(), tx);
          if (!record || publicationTranslationHash(record.input) !== inputHash) return null;
        }
        const [saved] = await tx<{ error_count: number }[]>`
          INSERT INTO translation_attempts (task_kind, article_id, lang, revision, attempts, outcome, reason, input_hash, error_count)
          VALUES (${kind}, ${task.articleId}, ${task.lang}, ${current.revision}, 0, 'failed', ${error.message.slice(0, 300)}, ${inputHash}, ${error.retryable ? 1 : 3})
          ON CONFLICT (task_kind, article_id, lang) DO UPDATE SET
            error_count = CASE WHEN (EXCLUDED.task_kind = 'body' AND translation_attempts.revision <> EXCLUDED.revision) OR
              (EXCLUDED.task_kind = 'copy' AND translation_attempts.input_hash IS DISTINCT FROM EXCLUDED.input_hash)
              THEN EXCLUDED.error_count ELSE least(3, translation_attempts.error_count + EXCLUDED.error_count) END,
            attempts = CASE WHEN (EXCLUDED.task_kind = 'body' AND translation_attempts.revision <> EXCLUDED.revision) OR
              (EXCLUDED.task_kind = 'copy' AND translation_attempts.input_hash IS DISTINCT FROM EXCLUDED.input_hash)
              THEN 0 ELSE translation_attempts.attempts END,
            correction_count = CASE WHEN (EXCLUDED.task_kind = 'body' AND translation_attempts.revision <> EXCLUDED.revision) OR
              (EXCLUDED.task_kind = 'copy' AND translation_attempts.input_hash IS DISTINCT FROM EXCLUDED.input_hash)
              THEN 0 ELSE translation_attempts.correction_count END,
            receipt_id = CASE WHEN (EXCLUDED.task_kind = 'body' AND translation_attempts.revision <> EXCLUDED.revision) OR
              (EXCLUDED.task_kind = 'copy' AND translation_attempts.input_hash IS DISTINCT FROM EXCLUDED.input_hash)
              THEN NULL ELSE translation_attempts.receipt_id END,
            first_receipt_id = CASE WHEN (EXCLUDED.task_kind = 'body' AND translation_attempts.revision <> EXCLUDED.revision) OR
              (EXCLUDED.task_kind = 'copy' AND translation_attempts.input_hash IS DISTINCT FROM EXCLUDED.input_hash)
              THEN NULL ELSE translation_attempts.first_receipt_id END,
            revision = EXCLUDED.revision, outcome = 'failed',
            reason = CASE WHEN EXCLUDED.task_kind = 'body' AND translation_attempts.revision = EXCLUDED.revision
              AND (translation_attempts.reason = ${LEGACY_FRAGMENT_EXHAUSTION}
                OR (${task.repairRevision !== undefined} AND translation_attempts.reason = ANY(
                  ${task.repairMode === "alternate" ? ALTERNATE_REPAIR_REASONS : [FRAGMENT_RECOVERY_EXHAUSTED]}::text[])))
              AND translation_attempts.error_count + EXCLUDED.error_count < 3
              THEN translation_attempts.reason ELSE EXCLUDED.reason END,
            input_hash = EXCLUDED.input_hash, updated_at = now()
          RETURNING error_count`;
        return saved!.error_count;
      });
      if (failures === null) return { status: "stale" };
      if (failures >= 3) return { status: "blocked" };
    }
    throw error;
  }
}

export async function registerTranslationJobs(boss: PgBoss) {
  await work(boss, QUEUES.translateCopy, { localConcurrency: 1, pollingIntervalSeconds: 1 }, (task) => runTranslationTask("copy", task));
  await ensureQueue(QUEUES.translateBody);
  const bodyOptions = { localConcurrency: 1, pollingIntervalSeconds: 1, includeMetadata: true } as const;
  await boss.work<JobData["translation.body"], unknown, typeof bodyOptions>(QUEUES.translateBody, bodyOptions,
    async ([job]) => job ? runTranslationTask("body", job.data, job.priority) : undefined);
}

/** The cursors make a bounded sweep cover history without holding up newly published work. */
async function cursor(key: string): Promise<string> {
  const [row] = await sql<{ value: { after?: string; cursor?: string } }[]>`SELECT value FROM settings WHERE key = ${key}`;
  return row?.value.after ?? row?.value.cursor ?? "";
}

async function saveCursor(key: string, after: string) {
  const value = key === "translate_en_cursor" ? { after, cursor: after } : { after };
  await sql`INSERT INTO settings (key, value) VALUES (${key}, ${sql.json(value)})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
}

export async function sweepTranslationCopy() {
  const key = "localize_en_cursor";
  const after = await cursor(key);
  const rows = await sql<{ article_id: string }[]>`
    SELECT p.article_id FROM publications p JOIN sources s ON s.id = p.source_id
    WHERE p.article_id > ${after} AND p.visibility IN ('public', 'summary-only')
      AND s.participation_mode = 'editorial' AND (NOT p.selected OR p.visible_after <= now())
    ORDER BY p.article_id LIMIT 100`;
  let queued = 0;
  for (const row of rows) {
    const record = await readEnglishCopyRecord(row.article_id);
    if (!record || record.saved?.origin === "manual" || englishCopyState(record.input, record.saved).status === "ready") continue;
    const hash = publicationTranslationHash(record.input);
    const [blocked] = await sql`SELECT 1 FROM translation_attempts WHERE task_kind = 'copy' AND lang = 'en'
      AND article_id = ${row.article_id} AND ((input_hash = ${hash} AND (correction_count >= 2 OR error_count >= 3)) OR retry_at > now())`;
    if (blocked) continue;
    const [active] = await sql`SELECT 1 FROM pgboss.job WHERE name = ${QUEUES.translateCopy}
      AND data->>'articleId' = ${row.article_id} AND state IN ('created', 'retry', 'active') LIMIT 1`;
    if (!active && await enqueue(QUEUES.translateCopy, { articleId: row.article_id, lang: "en" }, { singletonKey: `${row.article_id}:en` })) queued++;
  }
  await saveCursor(key, rows.length < 100 ? "" : rows.at(-1)!.article_id);
  return { scanned: rows.length, queued };
}

export async function sweepTranslationBodies(lang: BodyLocale) {
  const key = lang === "en" ? "translate_en_cursor" : "translate_zh_cursor";
  const after = await cursor(key);
  const limit = lang === "en" ? 20 : 30;
  const rows = await sql<{ article_id: string }[]>`
    SELECT p.article_id FROM publications p JOIN articles a ON a.id = p.article_id JOIN sources s ON s.id = p.source_id
    LEFT JOIN translations tr ON tr.article_id = p.article_id AND tr.lang = ${lang}
    LEFT JOIN translation_attempts attempt ON attempt.article_id = p.article_id AND attempt.task_kind = 'body'
      AND attempt.lang = ${lang} AND attempt.revision = a.revision
    WHERE p.article_id > ${after} AND p.selected AND p.visibility = 'public' AND p.visible_after <= now()
      AND p.body_mode = 'full' AND s.site_fulltext AND s.participation_mode = 'editorial'
      AND (a.body_html IS NOT NULL OR (p.channel = 'x' AND a.x_post IS NOT NULL))
      AND (${lang} = 'zh' AND coalesce(a.language, '') <> 'zh' OR ${lang} = 'en' AND
        (coalesce(a.language, '') <> 'en' OR coalesce(a.body_text, '') ~ '[一-鿿ぁ-ゟ゠-ヿ가-힣]'
          OR coalesce(a.x_post->>'text', '') ~ '[一-鿿ぁ-ゟ゠-ヿ가-힣]' OR coalesce(a.body_html, '') ~ '[一-鿿ぁ-ゟ゠-ヿ가-힣]'))
      AND (tr.article_id IS NULL OR (tr.origin <> 'source' AND (tr.revision < a.revision OR NOT tr.complete)))
      AND (attempt.article_id IS NULL OR NOT (attempt.outcome = 'failed' AND attempt.attempts >= 3
        AND attempt.reason IS DISTINCT FROM ${LEGACY_FRAGMENT_EXHAUSTION}))
      AND (attempt.error_count IS NULL OR attempt.error_count < 3)
      AND (attempt.article_id IS NULL OR NOT (attempt.outcome = 'skipped' AND coalesce(attempt.reason, '') IN ('no body to translate', 'no text to translate', 'no translatable text')))
      AND (attempt.retry_at IS NULL OR attempt.retry_at <= now())
      AND NOT EXISTS (SELECT 1 FROM pgboss.job j WHERE j.name = ${QUEUES.translateBody}
        AND j.data->>'articleId' = p.article_id AND j.data->>'lang' = ${lang} AND j.state IN ('created', 'retry', 'active'))
    ORDER BY p.article_id LIMIT ${limit}`;
  let queued = 0;
  for (const row of rows) {
    if (await enqueue(QUEUES.translateBody, { articleId: row.article_id, lang }, { singletonKey: `${row.article_id}:${lang}` })) queued++;
  }
  await saveCursor(key, rows.length < limit ? "" : rows.at(-1)!.article_id);
  return { scanned: rows.length, queued };
}
