import { randomUUID } from "node:crypto";
import { z } from "zod";
import { sql } from "@aihot/backend/db";
import { audit } from "@aihot/backend/audit";
import { enqueueOn, getBoss } from "@aihot/backend/jobs/queue";
import { SELECTION } from "@aihot/industry/selection";
import { buildScoreInput, tierThreshold } from "@aihot/backend/editorial/analyze";
import { prefilterUser } from "@aihot/backend/editorial/writing";
import { pairUser, type ReportView } from "@aihot/backend/events/relate";
import { scoreEligible, EVALUATOR_VERSION } from "@aihot/backend/evaluation/execute";
import { dataset, cases } from "./samples.ts";
import { freezeCall, hash } from "./prompts.ts";
import { invalid, conflict, taskSchema } from "./schema.ts";
import {
  TASK_KIND,
  executionSeconds,
  MAX_QUEUE_SECONDS,
  type Task,
  type Run,
  type Variant,
  type Case,
  type Result,
} from "../contracts.ts";
import { calibrationQueue } from "./worker.ts";

export function hydrate(a: any) {
  return {
    ...a,
    publishedAt: a.publishedAt ? new Date(a.publishedAt) : null,
    discoveredAt: a.discoveredAt ? new Date(a.discoveredAt) : null,
  };
}
export function reportView(a: any): ReportView {
  return { ...a, at: a.at ? new Date(a.at) : null };
}
export function renderInputs(c: Case, v: Variant) {
  const entries = Object.entries(v.calls).map(([stage, call]) => {
    const user =
      stage === "relation_pair"
        ? pairUser(reportView(c.material.a), reportView(c.material.b))
        : stage === "prefilter"
          ? prefilterUser(hydrate(c.material))
          : buildScoreInput(hydrate(c.material));
    return [
      stage,
      {
        system: call!.system,
        user,
        hash: hash({
          model: call!.model,
          version: call!.version,
          purpose: call!.purpose,
          parameters: call!.parameters,
          system: call!.system,
          user,
        }),
      },
    ];
  });
  return Object.fromEntries(entries) as Result["input"];
}
const choice = z.object({ model: z.string(), promptId: z.uuid().optional() });
export const submissionSchema = z.object({
  name: z.string().trim().min(1).max(120),
  datasetId: z.uuid(),
  task: taskSchema,
  split: z.enum(["all", "development", "holdout"]).default("development"),
  seed: z.number().int().default(7),
  n: z.number().int().positive().max(2000).default(200),
  variants: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        prefilter: choice.optional(),
        score: choice.optional(),
        relation_pair: choice.optional(),
      }),
    )
    .min(1)
    .max(8),
});
export function selectCases(all: Case[], task: Task, split: string, n: number, seed: number) {
  const scoped = all.filter((c) => split === "all" || c.split === split);
  const labelled = scoped.filter((c) => c.gold);
  const eligible = labelled.filter(
    (c) => task !== "score" || (scoreEligible(hydrate(c.material)) && tierThreshold(c.material.source.tier) !== null),
  );
  let state = seed >>> 0;
  const sample = eligible
    .map((c) => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return { c, k: state / 2 ** 32 };
    })
    .sort((a, b) => a.k - b.k)
    .slice(0, n)
    .map((x) => x.c);
  return {
    sample,
    total: all.length,
    scoped: scoped.length,
    labelled: labelled.length,
    either: labelled.filter((c) => c.gold?.decision === "either").length,
    unlabelled: scoped.length - labelled.length,
    ineligible: labelled.length - eligible.length,
    qualified: sample.length,
  };
}
export async function previewSamples(id: string, options: unknown) {
  const b = submissionSchema.pick({ task: true, split: true, n: true, seed: true }).parse(options);
  const d = await dataset(id);
  if (TASK_KIND[b.task] !== d.kind) invalid("任务和样本集不兼容");
  const { sample, ...counts } = selectCases(await cases(id), b.task, b.split, b.n, b.seed);
  return counts;
}
export async function submitRun(value: unknown, actor: string, submissionId: string) {
  z.string().min(1).max(200).parse(submissionId);
  const b = submissionSchema.parse(value);
  const [old] = await sql<
    Run[]
  >`SELECT * FROM calibration_runs WHERE created_by=${actor} AND submission_id=${submissionId}`;
  if (old) return old;
  const d = await dataset(b.datasetId);
  if (TASK_KIND[b.task] !== d.kind) invalid("任务和样本集不兼容");
  const all = await cases(d.id);
  const { sample } = selectCases(all, b.task, b.split, b.n, b.seed);
  if (!sample.length) invalid("没有已标注且可评的样本，不会发起调用");
  if (new Set(b.variants.map((v) => v.name)).size !== b.variants.length) invalid("变体名称不能重复");
  const stages = b.task === "selection" ? (["prefilter", "score"] as const) : ([b.task] as const);
  const variants: Variant[] = [];
  for (const [i, v] of b.variants.entries()) {
    const calls: Variant["calls"] = {};
    for (const stage of stages) {
      const ch = v[stage];
      if (!ch) invalid(`缺少 ${stage} 配置`);
      calls[stage] = await freezeCall(stage, ch.model, ch.promptId);
    }
    variants.push({ id: `v${i + 1}`, name: v.name, calls });
  }
  const thresholds = { ...SELECTION.thresholds };
  const snapshot = {
    cases: sample,
    variants,
    thresholds,
    seed: b.seed,
    evaluatorVersion: EVALUATOR_VERSION,
    comparisonHash: hash({
      task: b.task,
      cases: sample.map((c) => ({ caseId: c.caseId, material: c.material, gold: c.gold })),
      thresholds,
      evaluatorVersion: EVALUATOR_VERSION,
    }),
    excluded: all.length - sample.length,
    split: b.split,
  };
  const expiry = executionSeconds(b.task, sample.length, variants.length);
  if (expiry > MAX_QUEUE_SECONDS) invalid("实验规模超过单次 24 小时范围，请减少样本数或变体数");
  const id = randomUUID();
  return sql.begin(async (tx) => {
    const [run] = await tx<
      Run[]
    >`INSERT INTO calibration_runs (id,name,task,status,submission_id,snapshot,created_by) VALUES (${id},${b.name},${b.task},'queued',${submissionId},${tx.json(snapshot as any)},${actor}) ON CONFLICT (created_by,submission_id) DO NOTHING RETURNING *`;
    if (!run) {
      const [duplicate] = await tx<
        Run[]
      >`SELECT * FROM calibration_runs WHERE created_by=${actor} AND submission_id=${submissionId}`;
      return duplicate;
    }
    for (const v of variants)
      for (const c of sample)
        await tx`INSERT INTO calibration_results (run_id,variant_id,case_id,input) VALUES (${id},${v.id},${c.caseId},${tx.json(renderInputs(c, v) as any)})`;
    const jobId = await enqueueOn(calibrationQueue, { runId: id }, { expireInSeconds: expiry }, tx);
    if (!jobId) throw new Error("评测队列提交失败");
    await tx`UPDATE calibration_runs SET job_id=${jobId} WHERE id=${id}`;
    await audit(
      actor,
      "calibration.run.submit",
      `calibration-run:${id}`,
      b.name,
      null,
      { task: b.task, n: sample.length, variants: variants.length },
      { db: tx },
    );
    return { ...run, job_id: jobId };
  });
}
export async function getRun(id: string): Promise<Run> {
  z.uuid().parse(id);
  const [run] = await sql<Run[]>`SELECT * FROM calibration_runs WHERE id=${id}`;
  if (!run) invalid("运行不存在");
  run.results = await sql<Result[]>`SELECT * FROM calibration_results WHERE run_id=${id} ORDER BY variant_id,case_id`;
  const [job] = run.job_id ? await sql`SELECT state,output FROM pgboss.job WHERE id=${run.job_id}` : [];
  run.jobState = job?.state ?? null;
  if (["queued", "running"].includes(run.status) && (!job || ["failed", "cancelled"].includes(job.state))) {
    run.status = "waiting";
    run.error = job?.output?.message ?? "队列任务已结束或过期，可继续未完成案例";
    await sql`UPDATE calibration_runs SET status='waiting',error=${run.error} WHERE id=${id} AND status IN ('queued','running')`;
  }
  return run;
}
export async function continueRun(id: string, actor: string) {
  await getRun(id);
  return sql.begin(async (tx) => {
    const [r] = await tx<Run[]>`SELECT * FROM calibration_runs WHERE id=${id} FOR UPDATE`;
    if (r.status !== "waiting") conflict("只能继续等待中的未完成任务");
    const [job] = r.job_id ? await tx`SELECT state FROM pgboss.job WHERE id=${r.job_id}` : [];
    if (job && ["created", "retry", "active"].includes(job.state)) conflict("队列仍在处理或等待自动重试");
    let jobId = r.job_id;
    if (job && job.state === "failed" && jobId) {
      const boss = await getBoss();
      await boss.retry(calibrationQueue.name, jobId, {
        db: {
          executeSql: async (text: string, values?: unknown[]) => ({
            rows: await tx.unsafe(text, (values ?? []) as never[]),
          }),
        },
      });
    } else {
      const expiry = executionSeconds(r.task, r.snapshot.cases.length, r.snapshot.variants.length);
      jobId = await enqueueOn(calibrationQueue, { runId: id }, { expireInSeconds: expiry }, tx);
    }
    await tx`UPDATE calibration_runs SET status='queued',error=NULL,job_id=${jobId} WHERE id=${id}`;
    await audit(actor, "calibration.run.continue", `calibration-run:${id}`, "继续未完成", null, null, { db: tx });
    return { id };
  });
}
export function comparable(a: Run, b: Run) {
  return (
    a.task === b.task &&
    a.snapshot.comparisonHash === b.snapshot.comparisonHash &&
    a.snapshot.evaluatorVersion === b.snapshot.evaluatorVersion
  );
}
