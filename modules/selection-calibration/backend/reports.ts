import { invalid } from "./schema.ts";
import { comparable, getRun } from "./runs.ts";
import type { Run } from "../contracts.ts";
export function selectBenchReport(run: Run) {
  if (run.task !== "selection" && run.task !== "score") invalid("只有精选任务可导出 SelectBench 报告");
  return {
    meta: {
      split: run.snapshot.split,
      n: run.snapshot.cases.length,
      seed: run.snapshot.seed,
      evaluatorVersion: run.snapshot.evaluatorVersion,
      promptVersion: "多个实验配置；详见变体阶段配置",
      createdAt: run.created_at,
      calibrationRunId: run.id,
    },
    models: Object.fromEntries(
      run.snapshot.variants.map((v) => [
        v.name,
        {
          summary: { ...run.summary[v.id], model: v.name },
          sweep: run.summary[v.id]?.sweep ?? [],
          cases: run.snapshot.cases.map((c) => {
            const r = run.results?.find((r) => r.case_id === c.caseId && r.variant_id === v.id);
            return {
              caseId: c.caseId,
              title: c.material.title,
              stratum: c.stratum,
              gold: c.gold?.decision,
              decision: r?.status === "completed" ? r.output.decision : null,
              score: r?.output.score ?? null,
              relevance:
                r?.output.prefilter?.label === "BLOCK" ? "block" : r?.status === "completed" ? "pass" : "unknown",
              category: null,
              reason: r?.output.prefilter?.reason ?? null,
              receiptId: r?.receipt_ids[0] ?? null,
              error: r?.error ?? null,
            };
          }),
        },
      ]),
    ),
  };
}
export async function compareRuns(aId: string, bId: string) {
  const a = await getRun(aId),
    b = await getRun(bId);
  return {
    a,
    b,
    comparable: comparable(a, b),
    reason: comparable(a, b) ? null : "任务、材料、金标、门槛或评测器不同，仅可并排查看",
  };
}
export function promptExport(run: Run) {
  return {
    format: "calibration-prompts@1",
    instructions: "对照基线哈希检查文件变化；通过现有代码发布流程采用。导出不代表线上已应用。",
    variants: run.snapshot.variants.map((v) => ({
      name: v.name,
      calls: Object.fromEntries(
        Object.entries(v.calls).map(([stage, c]) => [
          stage,
          {
            model: c!.model,
            parameters: c!.parameters,
            effectiveModel: c!.effectiveModel,
            version: c!.version,
            baseHashes: c!.baseHashes,
            files: Object.fromEntries(Object.entries(c!.bundle).map(([f, t]) => [`industry/prompts/${f}.md`, t])),
          },
        ]),
      ),
    })),
  };
}
