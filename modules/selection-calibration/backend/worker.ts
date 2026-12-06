import { sql } from "@aihot/backend/db";
import { defineQueue } from "@aihot/backend/modules";
import { shutdownSignal } from "@aihot/backend/jobs/queue";
import {
  completeReceipt,
  BudgetExceededError,
  ReceiptBusyError,
  ReceiptUnknownError,
} from "@aihot/backend/providers/receipts";
import {
  AnalysisInterruptedError,
  runSelectionPrefilter,
  runSelectionScores,
  scoreCall,
} from "@aihot/backend/editorial/analyze";
import { missingEvidence } from "@aihot/backend/editorial/writing";
import { evaluateSelection, evaluatePair, EVALUATOR_VERSION } from "@aihot/backend/evaluation/execute";
import { selectionMetrics, selectionThresholdMetrics } from "@aihot/backend/evaluation/selection-metrics";
import {
  relationMetrics,
  storyTieMetrics,
  DEFAULT_RELATION_THRESHOLDS,
} from "@aihot/backend/evaluation/relation-metrics";
import { usageFor } from "@aihot/backend/evaluation/tools";
import { type Relation } from "@aihot/backend/events/relate";
import { hash, modelFingerprint } from "./prompts.ts";
import { hydrate, reportView, renderInputs } from "./runs.ts";
import { CASE_CONCURRENCY, type Run, type Result, type Stage } from "../contracts.ts";

function waiting(e: unknown) {
  return (
    e instanceof BudgetExceededError ||
    e instanceof ReceiptUnknownError ||
    e instanceof ReceiptBusyError ||
    e instanceof AnalysisInterruptedError
  );
}
type Evidence = {
  value?: any;
  error?: string;
  receiptIds: number[];
  reused: number;
  newCalls: number;
  newAttemptIds?: number[];
};
class ConfigurationDriftError extends Error {}
export function configurationMatches(run: Run) {
  return (
    run.snapshot.evaluatorVersion === EVALUATOR_VERSION &&
    run.snapshot.variants.every((v) =>
      Object.entries(v.calls).every(
        ([stage, c]) =>
          c!.fingerprint === modelFingerprint(c!.model) &&
          hash(c!.parameters) ===
            hash(
              stage === "score"
                ? scoreCall(c!.model)
                : { temperature: 0, maxTokens: stage === "prefilter" ? 512 : 400, timeoutMs: 120000 },
            ),
      ),
    )
  );
}
export async function summarize(run: Run, results: Result[]) {
  const summary: Record<string, any> = {};
  for (const v of run.snapshot.variants) {
    const rows = results.filter((r) => r.variant_id === v.id);
    const completed = rows.filter((r) => r.status !== "pending");
    const paired = run.snapshot.cases.map((c) => ({ c, r: rows.find((r) => r.case_id === c.caseId)! }));
    let metrics: any;
    if (run.task === "score" || run.task === "selection") {
      metrics = selectionMetrics(
        paired.map(({ c, r }) => ({
          gold: c.gold!.decision as "select" | "reject" | "either",
          decision: r.status === "completed" ? r.output.decision : null,
        })),
      );
      metrics.sweep = Array.from({ length: 26 }, (_, i) =>
        selectionThresholdMetrics(
          paired.map(({ c, r }) => ({
            gold: c.gold!.decision as "select" | "reject" | "either",
            available: r.status === "completed" && r.output.decision !== null,
            relevance: r.output.prefilter?.label === "BLOCK" ? "block" : "pass",
            score: r.output.score ?? null,
          })),
          40 + i * 2,
        ),
      );
      metrics.policyExcluded = paired.filter((x) => x.r.output.policyExcluded).length;
    } else if (run.task === "relation_pair") {
      const predictions = paired.flatMap(({ c, r }) =>
        r.status === "completed"
          ? [
              {
                caseId: c.caseId,
                gold: c.gold!.relation as Relation,
                relation: r.output.pair.relation,
                confidence: r.output.pair.confidence,
              },
            ]
          : [],
      );
      metrics = relationMetrics(predictions, paired.length);
      metrics.storyThresholds = DEFAULT_RELATION_THRESHOLDS.map((t) => storyTieMetrics(predictions, t, paired.length));
    } else {
      const labels = ["PASS", "BLOCK", "UNKNOWN"];
      const matrix = Object.fromEntries(labels.map((l) => [l, Object.fromEntries(labels.map((k) => [k, 0]))]));
      let valid = 0,
        correct = 0,
        falseBlocking = 0;
      for (const { c, r } of paired) {
        if (r.status === "completed") {
          const label = r.output.prefilter.label;
          matrix[c.gold!.label!]![label]++;
          valid++;
          if (label === c.gold!.label) correct++;
          if (label === "BLOCK" && c.gold!.label !== "BLOCK") falseBlocking++;
        }
      }
      metrics = {
        n: paired.length,
        evaluated: valid,
        errors: completed.filter((r) => r.status === "failed").length,
        coverage: valid / paired.length,
        accuracy: valid ? correct / valid : null,
        completeAccuracy: correct / paired.length,
        falseBlocking,
        confusionMatrix: matrix,
      };
    }
    const ids = [...new Set(rows.flatMap((r) => r.receipt_ids))];
    const usage = await usageFor(ids);
    const [attempts] = ids.length
      ? await sql`SELECT count(*)::int AS count FROM receipt_attempts WHERE receipt_id IN ${sql(ids)}`
      : [{ count: 0 }];
    summary[v.id] = {
      name: v.name,
      ...metrics,
      ...usage,
      receiptAttempts: attempts.count,
      newCalls: new Set(rows.flatMap((r) => r.output.newAttemptIds ?? [])).size,
      reused: rows.reduce((a, r) => a + r.reused, 0),
      completed: completed.length,
      failed: completed.filter((r) => r.status === "failed").length,
      total: rows.length,
      pending: rows.length - completed.length,
      provisional: rows.some((r) => r.status === "pending"),
    };
  }
  return summary;
}
export async function executeRun(id: string) {
  const [run] = await sql<Run[]>`SELECT * FROM calibration_runs WHERE id=${id}`;
  if (!run || ["completed", "completed_with_errors", "failed"].includes(run.status)) return;
  if (!configurationMatches(run)) {
    await sql`UPDATE calibration_runs SET status='failed',error='评测器或模型配置已变化，请新建实验' WHERE id=${id}`;
    return;
  }
  const results = await sql<Result[]>`SELECT * FROM calibration_results WHERE run_id=${id}`;
  const requests = new Map<string, Promise<Evidence>>();
  // Durable request evidence prevents repeating a terminal failed shared call after worker restart.
  for (const r of results)
    for (const [key, e] of Object.entries(r.output.requests ?? {})) requests.set(key, Promise.resolve(e as Evidence));
  await sql`UPDATE calibration_runs SET status='running',error=NULL WHERE id=${id}`;
  let stopped: unknown = null;
  let next = 0;
  const todo = results.filter((r) => r.status === "pending");
  const checkpoint = async (r: Result) =>
    sql.begin(async (tx) => {
      await tx`UPDATE calibration_results SET output=${tx.json(r.output)},receipt_ids=${r.receipt_ids},reused=${r.reused},new_calls=${r.new_calls},error=${r.error} WHERE run_id=${id} AND variant_id=${r.variant_id} AND case_id=${r.case_id} AND status='pending'`;
      const received = r.receipt_ids.length
        ? await tx`SELECT id FROM receipts WHERE id IN ${tx(r.receipt_ids)} AND status='received'`
        : [];
      for (const receipt of received) await completeReceipt(tx, Number(receipt.id));
    });

  async function process(r: Result) {
    const c = run.snapshot.cases.find((c) => c.caseId === r.case_id)!;
    const v = run.snapshot.variants.find((v) => v.id === r.variant_id)!;
    if (hash(renderInputs(c, v)) !== hash(r.input)) throw new Error("已冻结输入校验失败");
    let pendingError: unknown = null;
    const shared = async (stage: Stage, fn: (ids: number[]) => Promise<any>) => {
      const input = r.input[stage]!;
      const key = input.hash;
      if (!configurationMatches(run)) throw new ConfigurationDriftError("评测器或模型配置已变化，请新建实验");
      r.output.requests ??= {};
      let promise = requests.get(key);
      const alreadyShared = !!promise;
      if (!promise && stopped) throw new AnalysisInterruptedError("其他案例等待处理，停止发起新阶段");
      if (!promise) {
        promise = (async () => {
          const ids: number[] = [];
          const [time] = await sql`SELECT clock_timestamp() AS at`;
          const attempts = async () =>
            ids.length
              ? (
                  await sql`SELECT id FROM receipt_attempts WHERE receipt_id IN ${sql(ids)} AND started_at>=${time.at}`
                ).map((r) => Number(r.id))
              : [];
          try {
            const value = await fn(ids);
            const newAttemptIds = await attempts();
            const reused = stage === "score" ? (value?.reusedCalls ?? 0) : value.reused ? 1 : 0;
            return { value, receiptIds: ids, reused, newCalls: newAttemptIds.length, newAttemptIds };
          } catch (e) {
            const receiptId = (e as any).receiptId;
            if (receiptId && !ids.includes(receiptId)) ids.push(receiptId);
            const newAttemptIds = await attempts();
            if (waiting(e)) {
              Object.assign(e as object, { calibrationReceiptIds: ids, calibrationNewAttemptIds: newAttemptIds });
              pendingError = e;
              throw e;
            }
            return {
              error: String(e).slice(0, 1000),
              receiptIds: ids,
              reused: Math.max(0, ids.length - newAttemptIds.length),
              newCalls: newAttemptIds.length,
              newAttemptIds,
            };
          }
        })();
        requests.set(key, promise);
      }
      let evidence: Evidence;
      try {
        evidence = await promise;
      } catch (e) {
        const ids = (e as any).calibrationReceiptIds ?? [(e as any).receiptId].filter(Boolean);
        r.receipt_ids = [...new Set([...r.receipt_ids, ...ids])];
        if (!alreadyShared)
          r.output.newAttemptIds = [
            ...new Set([...(r.output.newAttemptIds ?? []), ...((e as any).calibrationNewAttemptIds ?? [])]),
          ];
        r.new_calls = (r.output.newAttemptIds ?? []).length;
        pendingError = e;
        throw e;
      }
      if (!r.output.requests[key]) {
        r.receipt_ids = [...new Set([...r.receipt_ids, ...evidence.receiptIds])];
        r.reused += alreadyShared ? evidence.receiptIds.length : evidence.reused;
        if (!alreadyShared)
          r.output.newAttemptIds = [...new Set([...(r.output.newAttemptIds ?? []), ...(evidence.newAttemptIds ?? [])])];
        r.new_calls = (r.output.newAttemptIds ?? []).length;
        r.output.requests[key] = { ...evidence, reused: evidence.receiptIds.length, newCalls: 0, newAttemptIds: [] };
        await checkpoint(r);
      }
      if (evidence.error) throw new Error(evidence.error);
      return evidence.value;
    };
    try {
      if (shutdownSignal.signal.aborted) throw new AnalysisInterruptedError("worker 正在停止");
      if (run.task === "relation_pair") {
        const res = await shared("relation_pair", async (ids) => {
          const res = await evaluatePair(
            reportView(c.material.a),
            reportView(c.material.b),
            v.calls.relation_pair!,
            `calibration:${c.caseId}`,
          );
          ids.push(res.receiptId);
          return res;
        });
        r.output.pair = res.data;
      } else {
        const a = hydrate(c.material);
        const threshold = run.snapshot.thresholds[a.source.tier];
        const out = await evaluateSelection(
          a,
          run.task,
          { prefilterCall: v.calls.prefilter, scoreCall: v.calls.score, threshold },
          undefined,
          {
            prefilter: async (a, opts) => {
              const p = await shared("prefilter", (ids) => runSelectionPrefilter(a, opts, (id) => ids.push(id)));
              return {
                ...p,
                label: p.rawLabel === "BLOCK" && missingEvidence(a) ? "UNKNOWN" : (p.rawLabel ?? p.label),
              };
            },
            scores: async (a, opts) => {
              const s = await shared("score", (ids) => runSelectionScores(a, opts, (id) => ids.push(id)));
              return s ? { ...s, threshold: threshold ?? s.threshold } : s;
            },
          },
        );
        Object.assign(r.output, out);
        if (out.error) throw new Error(out.error);
      }
      r.status = "completed";
      r.error = null;
    } catch (e) {
      if (pendingError || waiting(e) || e instanceof ConfigurationDriftError) {
        stopped ??= e;
        r.error = String(e).slice(0, 1000);
        await checkpoint(r);
        return;
      }
      r.status = "failed";
      r.error = String(e).slice(0, 1000);
      r.output.decision = null;
    }
    await sql.begin(async (tx) => {
      await tx`UPDATE calibration_results SET status=${r.status},output=${tx.json(r.output)},receipt_ids=${r.receipt_ids},reused=${r.reused},new_calls=${r.new_calls},error=${r.error} WHERE run_id=${id} AND variant_id=${r.variant_id} AND case_id=${r.case_id} AND status='pending'`;
      // Failed/unusable receipts keep their failure state. Only validated stage answers complete.
      const valid = r.receipt_ids.length
        ? await tx`SELECT id FROM receipts WHERE id IN ${tx(r.receipt_ids)} AND status='received'`
        : [];
      for (const receipt of valid) await completeReceipt(tx, Number(receipt.id));
    });
  }
  const workers = Array.from({ length: CASE_CONCURRENCY }, async () => {
    while (!stopped && next < todo.length) {
      const r = todo[next++]!;
      try {
        await process(r);
      } catch (e) {
        stopped ??= e;
      }
    }
  });
  await Promise.allSettled(workers);
  const current = await sql<Result[]>`SELECT * FROM calibration_results WHERE run_id=${id}`;
  const summary = await summarize(run, current);
  if (stopped) {
    const status = waiting(stopped) ? "waiting" : "failed";
    await sql`UPDATE calibration_runs SET status=${status},error=${String(stopped).slice(0, 1000)},summary=${sql.json(summary)} WHERE id=${id} AND status NOT IN ('completed','completed_with_errors','failed')`;
    throw stopped;
  }
  const status = current.some((r) => r.status === "failed") ? "completed_with_errors" : "completed";
  await sql`UPDATE calibration_runs SET status=${status},summary=${sql.json(summary)},error=NULL WHERE id=${id}`;
}
export const calibrationQueue = defineQueue<{ runId: string }>({
  name: "selection-calibration.run",
  options: { retryLimit: 4, retryDelay: 60, retryBackoff: true, expireInSeconds: 3600 },
  worker: { batchSize: 1, localConcurrency: 1 },
  run: async (data) => {
    for (const { runId } of data) await executeRun(runId);
    return { ok: true };
  },
});
