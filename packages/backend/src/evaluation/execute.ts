import { chatJson } from "../providers/llm.ts";
import { PAIR_SYSTEM, PairSchema, pairUser, RELATE_PROMPT_VERSION, type ReportView } from "../events/relate.ts";
import {
  judgeScores,
  runSelectionPrefilter,
  runSelectionScores,
  tierThreshold,
  type AnalysisRun,
  type AnalyzeInputArticle,
  type ExperimentCall,
  type StepOpts,
} from "../editorial/analyze.ts";
import { missingEvidence } from "../editorial/writing.ts";
import { originalPostCopy } from "../content/posts.ts";

export const EVALUATOR_VERSION = "selection-calibration@1";
export function scoreEligible(a: AnalyzeInputArticle) {
  return !missingEvidence(a) || !!originalPostCopy(a.xPost, a.url);
}
export function normalizeSelectionEvaluation(run: Pick<AnalysisRun, "prefilter" | "scores">, a: AnalyzeInputArticle) {
  const threshold = tierThreshold(a.source.tier);
  const judged = judgeScores(
    run.scores && !run.scores.refused ? run.scores.values : null,
    run.scores?.threshold ?? threshold,
  );
  const complete =
    run.prefilter.label === "BLOCK" ||
    threshold === null ||
    (scoreEligible(a) && judged.score !== null && !run.scores?.refused);
  return {
    selected: complete && run.prefilter.label !== "BLOCK" && judged.selected,
    score: judged.score,
    mean: judged.mean,
    relevance: run.prefilter.label === "BLOCK" ? "block" : complete ? "pass" : "unknown",
    category: null,
    reasonZh: run.prefilter.reason,
    decision: complete ? (run.prefilter.label !== "BLOCK" && judged.selected ? "select" : "reject") : null,
  } as const;
}
export async function evaluateSelection(
  a: AnalyzeInputArticle,
  task: "prefilter" | "score" | "selection",
  opts: StepOpts,
  onReceipt?: (id: number) => void,
  steps?: { prefilter: typeof runSelectionPrefilter; scores: typeof runSelectionScores },
) {
  const prefilter = task === "score" ? null : await (steps?.prefilter ?? runSelectionPrefilter)(a, opts, onReceipt);
  if (task === "prefilter")
    return { prefilter, scores: null, decision: null, score: null, mean: null, policyExcluded: false };
  const threshold = opts.threshold ?? tierThreshold(a.source.tier);
  const policyExcluded = threshold === null;
  if (prefilter?.label === "BLOCK" || policyExcluded)
    return { prefilter, scores: null, decision: "reject" as const, score: null, mean: null, policyExcluded };
  if (!scoreEligible(a))
    return { prefilter, scores: null, decision: null, score: null, mean: null, policyExcluded, error: "材料不足" };
  const scores = await (steps?.scores ?? runSelectionScores)(a, opts, onReceipt);
  const judged = judgeScores(scores && !scores.refused ? scores.values : null, threshold);
  return {
    prefilter,
    scores,
    ...judged,
    decision: judged.score === null ? null : judged.selected ? ("select" as const) : ("reject" as const),
    policyExcluded,
    ...(scores?.refused ? { error: "内容过滤拒答" } : {}),
  };
}
export async function evaluatePair(a: ReportView, b: ReportView, call: ExperimentCall, subject: string) {
  return chatJson({
    model: call.model,
    purpose: call.purpose,
    subject,
    promptVersion: call.version,
    system: call.system,
    user: pairUser(a, b),
    schema: PairSchema,
    temperature: 0,
    maxTokens: 400,
    attemptTag: call.identity,
  });
}
export async function evaluateDefaultPair(a: ReportView, b: ReportView, model: string, subject: string) {
  return evaluatePair(
    a,
    b,
    { model, system: PAIR_SYSTEM, version: RELATE_PROMPT_VERSION, purpose: "eval_relation_pair" },
    subject,
  );
}
