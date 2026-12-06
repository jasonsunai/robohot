import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useAdminAction } from "@aihot/web/features/admin/action";
import { Badge, Button, Card, DataTable, Field, Json, Select } from "@aihot/web/features/admin/ui";
import { TASK_LABELS, type Workspace, type Run } from "../contracts.ts";
import { Modal } from "./case-form.tsx";
import { API, read, showError, pct } from "./helpers.ts";
const STATUSES: Record<string, string> = {
  queued: "已入队",
  running: "运行中",
  waiting: "等待继续",
  completed: "已完成",
  completed_with_errors: "已完成，含失败",
  failed: "运行失败",
};
export default function History({
  ws,
  runId,
  onSelect,
}: {
  ws: Workspace;
  runId: string;
  onSelect: (id: string) => void;
}) {
  const [detail, setDetail] = useState<Run | null>(null);
  const [pollVersion, setPollVersion] = useState(0);
  const [otherId, setOtherId] = useState("");
  const [comparison, setComparison] = useState<{ a: Run; b: Run; comparable: boolean; reason: string | null } | null>(
    null,
  );
  const { run, busy } = useAdminAction();
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    setDetail(null);
    setComparison(null);
    const poll = async () => {
      try {
        const r = await read<Run>(`${API}/runs/${runId}`);
        if (!active) return;
        setDetail(r);
        if (
          ["queued", "running"].includes(r.status) ||
          (r.status === "waiting" && ["retry", "active", "created"].includes(r.jobState ?? ""))
        )
          timer = setTimeout(poll, 3000);
      } catch (e) {
        if (active) showError(e);
      }
    };
    if (runId) void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [runId, pollVersion]);
  return (
    <div className="space-y-4">
      <Card title="运行记录">
        <DataTable
          rows={ws.runs}
          rowKey={(r) => r.id}
          columns={[
            {
              key: "name",
              label: "实验",
              render: (r) => (
                <button className="text-accent" onClick={() => onSelect(r.id)}>
                  {r.name}
                </button>
              ),
            },
            { key: "task", label: "任务", render: (r) => TASK_LABELS[r.task] },
            { key: "status", label: "状态", render: (r) => STATUSES[r.status] },
            {
              key: "n",
              label: "固定样本 / 变体",
              render: (r) => `${r.caseCount} / ${r.variantCount}`,
            },
            { key: "at", label: "提交时间", render: (r) => r.created_at.slice(0, 19).replace("T", " ") },
          ]}
        />
      </Card>
      {detail && (
        <>
          <Card
            title={`${detail.name} · ${STATUSES[detail.status]}`}
            right={<Badge>{detail.snapshot.evaluatorVersion}</Badge>}
          >
            <div className="space-y-3">
              <p className="text-sm">
                {TASK_LABELS[detail.task]}
                {detail.task === "selection" ? " · 预筛＋两次评分＋门槛判断" : ""} · 已纳入{" "}
                {detail.snapshot.cases.length} 条 · 排除 {detail.snapshot.excluded} 条 · 队列{" "}
                {detail.jobState ?? "已归档"}
              </p>
              {detail.error && <p className="text-hot text-sm">{detail.error}</p>}
              <div className="flex flex-wrap gap-2">
                {detail.status === "waiting" && (
                  <Button
                    busy={busy}
                    disabled={["created", "retry", "active"].includes(detail.jobState ?? "")}
                    onClick={async () => {
                      const r = await run("POST", `${API}/runs/${detail.id}/continue`, {}, { success: "已继续未完成" });
                      if (r) setPollVersion((v) => v + 1);
                    }}
                  >
                    继续未完成
                  </Button>
                )}
                <a className="text-accent text-sm" href={`${API}/runs/${detail.id}/export?format=snapshot`}>
                  导出完整记录
                </a>
                <a className="text-accent text-sm" href={`${API}/runs/${detail.id}/export?format=prompts`}>
                  导出 Prompt 与配置
                </a>
                {["selection", "score"].includes(detail.task) && (
                  <a className="text-accent text-sm" href={`${API}/runs/${detail.id}/export?format=selectbench`}>
                    导出 SelectBench 报告
                  </a>
                )}
              </div>
              <Field label="与另一运行并排查看">
                <Select
                  value={otherId}
                  onChange={async (e) => {
                    setOtherId(e.target.value);
                    if (!e.target.value) {
                      setComparison(null);
                      return;
                    }
                    try {
                      setComparison(await read(`${API}/compare?a=${detail.id}&b=${e.target.value}`));
                    } catch (e) {
                      showError(e);
                    }
                  }}
                >
                  <option value="">选择历史运行</option>
                  {ws.runs
                    .filter((r) => r.id !== detail.id)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                </Select>
              </Field>
              {comparison && (
                <p className="text-sm">
                  {comparison.comparable ? "样本、材料、金标、门槛与评测器一致，可比较整体指标。" : comparison.reason}
                </p>
              )}
            </div>
          </Card>
          <Results detail={detail} />
          {comparison && (
            <Card title={`对照：${comparison.b.name}`}>
              <Results detail={comparison.b} />
              {comparison.comparable && <MetricDelta a={detail} b={comparison.b} />}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
function MetricDelta({ a, b }: { a: Run; b: Run }) {
  if (![a, b].every((r) => ["completed", "completed_with_errors"].includes(r.status)))
    return <p className="text-sm">仍有运行未完成，暂不计算整体差值。</p>;
  return (
    <div className="mt-3 text-sm">
      <p>整体指标差值（对照－当前；不同配置仍需人工判断）</p>
      {b.snapshot.variants.map((v, i) => {
        const av = a.snapshot.variants[i];
        if (!av) return null;
        const am = a.summary[av.id],
          bm = b.summary[v.id];
        return (
          <p key={v.id}>
            {av.name} → {v.name}：准确率{" "}
            {typeof am?.accuracy === "number" && typeof bm?.accuracy === "number"
              ? `${((bm.accuracy - am.accuracy) * 100).toFixed(1)} 个百分点`
              : "—"}{" "}
            · 完整准确率{" "}
            {typeof am?.completeAccuracy === "number" && typeof bm?.completeAccuracy === "number"
              ? `${((bm.completeAccuracy - am.completeAccuracy) * 100).toFixed(1)} 个百分点`
              : "—"}
          </p>
        );
      })}
    </div>
  );
}
function Results({ detail }: { detail: Run }) {
  const [receipt, setReceipt] = useState<unknown | null>(null);
  const [variant, setVariant] = useState(detail.snapshot.variants[0]?.id ?? "");
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState("");
  const v = detail.snapshot.variants.find((v) => v.id === variant) ?? detail.snapshot.variants[0]!;
  const summary = detail.summary[v.id] ?? {};
  const results = detail.results ?? [];
  const rows = results
    .filter((r) => r.variant_id === v.id)
    .map((r) => ({ r, c: detail.snapshot.cases.find((c) => c.caseId === r.case_id)! }))
    .filter(({ r, c }) => {
      if (filter === "failed") return r.status === "failed";
      if (filter === "fp") return c.gold?.decision === "reject" && r.output.decision === "select";
      if (filter === "fn") return c.gold?.decision === "select" && r.output.decision === "reject";
      if (filter === "mismatch")
        return (
          r.status === "completed" &&
          (c.gold?.label
            ? r.output.prefilter?.label !== c.gold.label
            : c.gold?.relation
              ? r.output.pair?.relation !== c.gold.relation
              : c.gold?.decision !== "either" && r.output.decision !== c.gold?.decision)
        );
      if (filter === "disagreement") {
        const predictions = results
          .filter((x) => x.case_id === r.case_id && x.status === "completed")
          .map((x) => x.output.decision ?? x.output.pair?.relation ?? x.output.prefilter?.label);
        return new Set(predictions).size > 1;
      }
      return true;
    });
  const row = results.find((r) => r.variant_id === v.id && r.case_id === selected);
  const c = detail.snapshot.cases.find((c) => c.caseId === selected);
  const valid = summary.decisive ?? summary.evaluated ?? 0;
  const total = summary.decisiveGold ?? summary.n ?? summary.sampleSize ?? 0;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {detail.snapshot.variants.map((v) => {
          const s = detail.summary[v.id] ?? {};
          const valid = s.decisive ?? s.evaluated ?? 0,
            total = s.decisiveGold ?? s.n ?? s.sampleSize ?? 0;
          return (
            <button
              key={v.id}
              onClick={() => {
                setVariant(v.id);
                setSelected("");
              }}
              className={`rounded-panel bg-surface p-4 text-left ring-1 ${v.id === variant ? "ring-accent" : "ring-line"}`}
            >
              <strong className="text-sm">{v.name}</strong>
              <p className="text-sm mt-2">
                有效准确 {pct(s.accuracy, valid)} · F1 {pct(s.f1 ?? s.macroF1, valid)}
              </p>
              <p className="text-xs mt-1">
                覆盖 {pct(s.coverage, total)} · 完整准确 {pct(s.completeAccuracy, total)} · 有效 {valid} / 金标 {total}
              </p>
              <p className="text-xs mt-1">
                完成 {s.completed ?? 0}/{s.total ?? 0} · 失败 {s.failed ?? s.errors ?? 0} · 未完成 {s.pending ?? 0}
                {s.provisional ? " · 暂定" : ""}
              </p>
              <p className="text-xs mt-1">
                新增调用 {s.newCalls ?? 0} · 复用 {s.reused ?? 0} · 累计尝试 {s.receiptAttempts ?? 0} · token{" "}
                {s.tokensIn ?? 0} 入 / {s.tokensOut ?? 0} 出
              </p>
            </button>
          );
        })}
      </div>
      <Card title={`${v.name}：指标与错例`}>
        <div className="space-y-3">
          <p className="text-sm">
            {summary.tp !== undefined
              ? `误选 ${summary.fp} · 漏选 ${summary.fn} · 两可 ${summary.either} · 政策排除 ${summary.policyExcluded ?? 0}`
              : summary.falseBlocking !== undefined
                ? `误拦截 ${summary.falseBlocking}`
                : "四类关系与按置信度归组门槛"}{" "}
            · 精确 {pct(summary.precision, (summary.tp ?? 0) + (summary.fp ?? 0))} · 召回{" "}
            {pct(summary.recall, (summary.tp ?? 0) + (summary.fn ?? 0))}
          </p>
          <Json value={v.calls} label="固定的模型、参数与 Prompt 配置" />
          <Json
            value={summary.confusionMatrix ?? { tp: summary.tp, fp: summary.fp, fn: summary.fn, tn: summary.tn }}
            label="混淆矩阵"
          />
          {summary.perClass && <Json value={summary.perClass} label="各关系类别指标" />}
          {summary.storyThresholds && <Json value={summary.storyThresholds} label="归组置信度门槛指标" />}
          {summary.sweep && <Json value={summary.sweep} label="统一门槛探索（正式结果采用信源分级门槛）" />}
          <Select aria-label="结果筛选" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">全部结果</option>
            <option value="mismatch">与人工答案不符</option>
            <option value="fp">误选</option>
            <option value="fn">漏选</option>
            <option value="failed">失败</option>
            <option value="disagreement">变体分歧</option>
          </Select>
          <DataTable
            rows={rows}
            rowKey={(x) => x.c.caseId}
            columns={[
              {
                key: "case",
                label: "案例",
                render: ({ c }) => (
                  <button className="text-accent text-left" onClick={() => setSelected(c.caseId)}>
                    {c.material.title ?? `${c.material.a?.title} ↔ ${c.material.b?.title}`}
                    <span className="block text-xs text-ink-3">
                      {c.caseId} · {c.stratum}
                    </span>
                  </button>
                ),
              },
              { key: "gold", label: "金标", render: ({ c }) => Object.values(c.gold ?? {})[0] ?? "待标注" },
              {
                key: "out",
                label: "输出",
                render: ({ r }) => (
                  <>
                    {r.output.decision ?? r.output.pair?.relation ?? r.output.prefilter?.label ?? "—"}
                    {r.output.scores && (
                      <span className="block text-xs">
                        评分①② {r.output.scores.values.join(" / ")} · 平均 {r.output.mean} · 显示 {r.output.score}
                      </span>
                    )}
                  </>
                ),
              },
              {
                key: "status",
                label: "状态 / 回执",
                render: ({ r }) => (
                  <>
                    {r.status === "pending" ? "未完成" : r.status === "failed" ? "失败" : "完成"}
                    {r.error && <p className="text-hot text-xs">{r.error}</p>}
                    <p>
                      {r.receipt_ids.map((id) => (
                        <button
                          className="text-accent mr-2"
                          key={id}
                          onClick={async () => {
                            try {
                              setReceipt(await read(`${API}/receipts/${id}`));
                            } catch (e) {
                              showError(e);
                            }
                          }}
                        >
                          #{id}
                        </button>
                      ))}
                    </p>
                  </>
                ),
              },
            ]}
          />
        </div>
      </Card>
      {receipt !== null && (
        <Modal title="回执与付费尝试" onClose={() => setReceipt(null)}>
          <Json value={receipt} collapsed={false} label="回执状态与累计用量" />
          <Link className="mt-3 block text-accent text-sm" to="/admin/runs">
            前往运行页核对异常回执与放行
          </Link>
        </Modal>
      )}
      {row && c && (
        <Card title={`案例 ${c.caseId} 的逐变体输出`} right={<Button onClick={() => setSelected("")}>收起</Button>}>
          <div className="space-y-3">
            <Json value={c} label="当时材料与人工标注（不发送金标与备注）" />
            {detail.snapshot.variants.map((v) => {
              const r = results.find((r) => r.case_id === c.caseId && r.variant_id === v.id);
              return (
                r && (
                  <div key={v.id} className="space-y-2">
                    <h3 className="font-medium text-sm">
                      {v.name} · {r.status}
                    </h3>
                    <Json value={r.input} label="实际模型输入与哈希" />
                    <Json value={r.output} label="阶段输出 / 评分 / 共享请求证据" collapsed={false} />
                  </div>
                )
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
