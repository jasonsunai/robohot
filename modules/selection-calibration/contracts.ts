export type DatasetKind = "prefilter" | "selection" | "relation_pair";
export type Task = "prefilter" | "score" | "selection" | "relation_pair";
export type Stage = "prefilter" | "score" | "relation_pair";
export const TASK_LABELS: Record<Task, string> = {
  prefilter: "精选预筛",
  score: "精选评分",
  selection: "全流程评测（SelectBench）",
  relation_pair: "成对关系评测",
};
export const GOLD_OPTIONS: Record<DatasetKind, string[]> = {
  prefilter: ["PASS", "BLOCK", "UNKNOWN"],
  selection: ["select", "reject", "either"],
  relation_pair: ["SAME_OCCURRENCE", "SAME_STORY", "ROUNDUP", "UNRELATED"],
};
export const TASK_KIND: Record<Task, DatasetKind> = {
  prefilter: "prefilter",
  score: "selection",
  selection: "selection",
  relation_pair: "relation_pair",
};
export interface Case {
  caseId: string;
  material: Record<string, any>;
  gold: { label?: string; decision?: string; relation?: string } | null;
  provenance: Array<{ id: string; revision: number; analysisId?: number | null }>;
  notes: string;
  split: string;
  stratum: string;
  eventGroup: string;
  version: number;
}
export interface Dataset {
  id: string;
  name: string;
  kind: DatasetKind;
  description: string;
  created_by: string;
  created_at: string;
  count?: number;
  labelled?: number;
}
export interface PromptVersion {
  id: string;
  stage: Stage;
  name: string;
  bundle: Record<string, string>;
  baseHashes: Record<string, string>;
  hash: string;
  system: string;
  created_by: string;
  created_at: string;
}
export interface CallConfig {
  model: string;
  system: string;
  version: string;
  purpose: string;
  bundle: Record<string, string>;
  baseHashes: Record<string, string>;
  fingerprint: string;
  identity: string;
  effectiveModel: Record<string, unknown>;
  parameters: { temperature: number; maxTokens: number; timeoutMs: number };
}
export interface Variant {
  id: string;
  name: string;
  calls: Partial<Record<Stage, CallConfig>>;
}
export interface Result {
  run_id: string;
  variant_id: string;
  case_id: string;
  status: "pending" | "completed" | "failed";
  input: Partial<Record<Stage, { system: string; user: string; hash: string }>>;
  output: Record<string, any>;
  receipt_ids: number[];
  reused: number;
  new_calls: number;
  error: string | null;
}
export interface Run {
  id: string;
  name: string;
  task: Task;
  status: "queued" | "running" | "waiting" | "completed" | "completed_with_errors" | "failed";
  job_id: string | null;
  snapshot: {
    cases: Case[];
    variants: Variant[];
    thresholds: Record<string, number>;
    seed: number;
    evaluatorVersion: string;
    comparisonHash: string;
    excluded: number;
    split: string;
  };
  summary: Record<string, any>;
  error: string | null;
  created_by: string;
  created_at: string;
  results?: Result[];
  jobState?: string | null;
}
export type RunListItem = Pick<
  Run,
  "id" | "name" | "task" | "status" | "summary" | "error" | "created_by" | "created_at"
> & { caseCount: number; variantCount: number };
export interface Workspace {
  datasets: Dataset[];
  prompts: PromptVersion[];
  runs: RunListItem[];
  models: string[];
  defaults: Record<Stage, string>;
  roots: Record<
    Stage,
    {
      root: string;
      bundle: Record<string, string>;
      system: string;
      version: string;
      baseHashes: Record<string, string>;
      affected: Record<string, string[]>;
    }
  >;
}

/** pg-boss allows at most 24 hours; bound a whole run using the actual case concurrency. */
export const CASE_CONCURRENCY = 3;
export const MAX_QUEUE_SECONDS = 24 * 3600;
export function executionSeconds(task: Task, cases: number, variants: number) {
  return Math.max(
    600,
    Math.ceil((cases * variants) / CASE_CONCURRENCY) * (task === "selection" ? 3 : task === "score" ? 2 : 1) * 185 +
      300,
  );
}
