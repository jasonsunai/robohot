import { useEffect, useState } from "react";
import { useAdminAction } from "@aihot/web/features/admin/action";
import { Button, Card, Field, Input, Select } from "@aihot/web/features/admin/ui";
import {
  TASK_KIND,
  TASK_LABELS,
  executionSeconds,
  MAX_QUEUE_SECONDS,
  type Workspace,
  type Task,
  type Stage,
} from "../contracts.ts";
import { API, read, showError } from "./helpers.ts";
const stageLabel: Record<Stage, string> = { prefilter: "预筛", score: "评分", relation_pair: "成对关系" };
type Choice = { model: string; promptId?: string };
type DraftVariant = { name: string; prefilter: Choice; score: Choice; relation_pair: Choice };
export default function RunForm({ ws, onSubmitted }: { ws: Workspace; onSubmitted: (id: string) => void }) {
  const { run, busy } = useAdminAction();
  const [task, setTask] = useState<Task>("selection");
  const [datasetId, setDatasetId] = useState("");
  const [split, setSplit] = useState("development");
  const [n, setN] = useState(200);
  const [seed, setSeed] = useState(7);
  const [name, setName] = useState("基线与候选");
  const base = (): DraftVariant => ({
    name: "",
    prefilter: { model: ws.defaults.prefilter },
    score: { model: ws.defaults.score },
    relation_pair: { model: ws.defaults.relation_pair },
  });
  const [variants, setVariants] = useState<DraftVariant[]>([
    { ...base(), name: "当前基线" },
    { ...base(), name: "候选" },
  ]);
  const [preview, setPreview] = useState<{
    scoped: number;
    labelled: number;
    either: number;
    unlabelled: number;
    ineligible: number;
    qualified: number;
  } | null>(null);
  useEffect(() => {
    let active = true;
    setPreview(null);
    if (datasetId && n > 0 && Number.isInteger(seed))
      read<typeof preview>(
        `${API}/datasets/${datasetId}/preview?${new URLSearchParams({ task, split, n: String(n), seed: String(seed) })}`,
      )
        .then((p) => {
          if (active) setPreview(p);
        })
        .catch(showError);
    return () => {
      active = false;
    };
  }, [datasetId, task, split, n, seed]);
  const tooLarge = executionSeconds(task, preview?.qualified ?? 0, variants.length) > MAX_QUEUE_SECONDS;
  const calls = (preview?.qualified ?? 0) * variants.length * (task === "selection" ? 3 : task === "score" ? 2 : 1);
  const stages: Stage[] = task === "selection" ? ["prefilter", "score"] : [task];
  const update = (i: number, stage: Stage, c: Choice) =>
    setVariants(variants.map((v, j) => (j === i ? { ...v, [stage]: c } : v)));
  return (
    <Card title="固定样本上的实验">
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="任务">
            <Select
              value={task}
              onChange={(e) => {
                setTask(e.target.value as Task);
                setDatasetId("");
              }}
            >
              {Object.entries(TASK_LABELS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="样本集">
            <Select value={datasetId} onChange={(e) => setDatasetId(e.target.value)}>
              <option value="">请选择兼容样本集</option>
              {ws.datasets
                .filter((d) => d.kind === TASK_KIND[task])
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} · {d.count} 条
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="实验名称">
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="用途">
            <Select value={split} onChange={(e) => setSplit(e.target.value)}>
              <option value="development">开发集</option>
              <option value="holdout">留出集</option>
              <option value="all">全部</option>
            </Select>
          </Field>
          <Field label="最多样本数（1–2000）">
            <Input type="number" min={1} max={2000} value={n} onChange={(e) => setN(Number(e.target.value))} />
          </Field>
          <Field label="抽样 Seed">
            <Input type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value))} />
          </Field>
        </div>
        {task === "selection" && (
          <p className="rounded-control bg-accent-soft p-3 text-sm">
            全流程评测（SelectBench）：预筛＋两次评分＋门槛判断。每个变体分别固定预筛与评分配置，默认保持预筛不变以比较评分。
          </p>
        )}
        {task === "score" && (
          <p className="text-sm text-ink-3">独立评分跳过预筛；材料不足、无评分资格的样本会在提交时排除。</p>
        )}
        {task === "relation_pair" && (
          <p className="text-sm text-ink-3">对已确认的两篇报道快照判断关系，覆盖归组复核的成对子任务。</p>
        )}
        {variants.map((v, i) => (
          <div key={i} className="space-y-3 rounded-control bg-bg-sunk p-4">
            <div className="flex items-center gap-3">
              <Input
                aria-label={`变体 ${i + 1} 名称`}
                value={v.name}
                onChange={(e) => setVariants(variants.map((v, j) => (j === i ? { ...v, name: e.target.value } : v)))}
              />
              {variants.length > 1 && (
                <Button onClick={() => setVariants(variants.filter((_, j) => j !== i))}>移除</Button>
              )}
            </div>
            {stages.map((stage) => (
              <div key={stage} className="grid gap-3 sm:grid-cols-2">
                <Field label={`${stageLabel[stage]}模型`}>
                  <Select
                    value={v[stage].model}
                    onChange={(e) => update(i, stage, { ...v[stage], model: e.target.value })}
                  >
                    {ws.models.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </Select>
                </Field>
                <Field label={`${stageLabel[stage]} Prompt`}>
                  <Select
                    value={v[stage].promptId ?? ""}
                    onChange={(e) => update(i, stage, { ...v[stage], promptId: e.target.value || undefined })}
                  >
                    <option value="">当前线上版本（提交时冻结）</option>
                    {ws.prompts
                      .filter((p) => p.stage === stage)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} · {p.hash}
                        </option>
                      ))}
                  </Select>
                </Field>
              </div>
            ))}
          </div>
        ))}
        <Button
          disabled={variants.length >= 8}
          onClick={() => setVariants([...variants, { ...base(), name: `候选 ${variants.length}` }])}
        >
          添加变体
        </Button>
        <p className="text-sm">
          范围 {preview?.scoped ?? 0} 条 · 已标注 {preview?.labelled ?? 0} · 两可 {preview?.either ?? 0} · 未标注{" "}
          {preview?.unlabelled ?? 0} · 材料或资格排除 {preview?.ineligible ?? 0} · 本次纳入 {preview?.qualified ?? 0} ·
          逻辑调用上界 {calls} 次。共享请求和回执复用可减少新增调用；重试另计，实际调用仍受现有服务预算约束。
        </p>
        <p className="text-xs text-ink-3">
          提交后冻结材料、人工答案、Prompt、模型参数和门槛。模型输出有随机性，相同配置可能复用已有回执。本次不会改动线上模型、Prompt
          或文章。
        </p>
        {tooLarge && <p className="text-hot text-sm">本次规模超过单次 24 小时运行范围，请减少样本或变体。</p>}
        <Button
          tone="primary"
          busy={busy}
          disabled={!datasetId || !preview?.qualified || tooLarge}
          onClick={async () => {
            const r = await run<{ id: string }>(
              "POST",
              API + "/runs",
              { name, datasetId, task, split, n, seed, variants },
              { success: "实验已入队" },
            );
            if (r) onSubmitted(r.id);
          }}
        >
          固定配置并运行
        </Button>
      </div>
    </Card>
  );
}
