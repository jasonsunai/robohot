import { useState } from "react";
import { SITE } from "@aihot/site";
import { Link, useRevalidator, useRouteLoaderData } from "react-router";
import { useEffect } from "react";
import type { Route } from "./+types/runs";
import type { AdminDeliveryIssue, AdminNavCounts, AdminOperationReview, AdminReceiptIssue, AdminRuns } from "@aihot/contracts/admin";
import { adminGet } from "../../lib/admin.server";
import { useAdminAction } from "../../features/admin/action";
import { ago, bj, duration, num } from "../../features/admin/format";
import { AdminPage, Badge, Button, Card, DataTable, Dot, Empty, Field, Json, ReasonDialog, Select, Stat, Time } from "../../features/admin/ui";
import { loadParts } from "../../site-modules";


export async function loader({ request }: Route.LoaderArgs) {
  return adminGet<AdminRuns>(request, "/api/admin/runs");
}

export const meta: Route.MetaFunction = () => [{ title: `运行 · ${SITE.name} 后台` }];

const STATE_LABEL: Record<string, string> = { created: "排队", retry: "等待重试", active: "执行中" };

const PARTS = await loadParts((m) => m.admin?.runs);

const receiptArticleId = (x: AdminReceiptIssue) => /^article:([\w-]+)@\d+$/.exec(x.subject ?? "")?.[1];

export default function RunsAdmin({ loaderData }: Route.ComponentProps) {
  const refresh = useRevalidator();
  const r = loaderData;
  const { counts } = useRouteLoaderData("admin-layout") as { counts: AdminNavCounts };
  const { run, pending } = useAdminAction();
  const [receipt, setReceipt] = useState<AdminReceiptIssue | null>(null);
  const [billed, setBilled] = useState("false");
  const [delivery, setDelivery] = useState<AdminDeliveryIssue | null>(null);
  const [outcome, setOutcome] = useState<"sent" | "drop" | "resend">("sent");
  // Failure group to put back into processing ("" = every failure of the last 30 days).
  const [requeue, setRequeue] = useState<string | null>(null);
  const [issue, setIssue] = useState<{ review: AdminOperationReview; title: string; detail: string; status: string; receipt?: AdminReceiptIssue; delivery?: AdminDeliveryIssue } | null>(null);
  const inspect = (review: AdminOperationReview, title: string, detail: string, status: string, receipt?: AdminReceiptIssue, delivery?: AdminDeliveryIssue) => (
    <Button size="sm" onClick={() => setIssue({ review, title, detail, status, receipt, delivery })}>{review.completed ? "查看核对记录" : "查看 / 核对"}</Button>
  );
  const unknownReceipts = r.receipts.issues.filter((x) => x.status === "unknown" && !x.review.completed);
  const unknownDeliveries = r.deliveries.filter((x) => x.status === "unknown" && !x.review.completed);

  // Live view: refresh every 20 s while visible.
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && refresh.state === "idle" && refresh.revalidate(), 20_000);
    return () => clearInterval(t);
  }, [refresh]);

  const backlog = new Map<string, Record<string, { n: number; oldest: string }>>();
  for (const q of r.queues) backlog.set(q.name, { ...(backlog.get(q.name) ?? {}), [q.state]: { n: q.n, oldest: q.oldest } });
  const queued = r.queues.filter((q) => q.state !== "active").reduce((a, q) => a + q.n, 0);
  const worker = r.processes.find((p) => p.role === "worker");
  const failing = r.jobs.filter((j) => j.status === "failed");

  return (
    <AdminPage title="运行" subtitle={<>任务、队列、信源延迟与需要人工核对的回执和投递。每 20 秒自动刷新 · 最近检查 {bj(r.checkedAt)}</>}>
      <Card className="mb-5" title={`运行红点：${num(counts.runs ?? 0)} 项待核对`} right={<Button size="sm" disabled={refresh.state !== "idle"} onClick={() => refresh.revalidate()}>刷新状态</Button>}>
        <p className="text-[13px] text-ink-2">红点统计尚未核对的未知付费回执与投递。点击各行左侧「查看 / 核对」，填写备注并标记核对完成后减少；仅查看不会清除。核对记录不会改变实际失败结果，也不会触发重试。</p>
        <div className="mt-3 flex flex-wrap gap-4 text-[13px] text-accent">
          <a href="#receipt-issues">查看付费回执（本页待核对 {num(unknownReceipts.length)} 项）</a>
          <a href="#delivery-issues">查看投递（本页待核对 {num(unknownDeliveries.length)} 项）</a>
          {failing.length > 0 && <a href="#scheduled-jobs">查看失败的定时任务（{num(failing.length)} 项）</a>}
        </div>
      </Card>
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat
          label="worker"
          value={<span className="inline-flex items-center gap-2 text-[18px]"><Dot tone={worker?.alive ? "ok" : "bad"} />{worker ? (worker.alive ? "运行中" : "心跳中断") : "无心跳"}</span>}
          hint={worker ? `${worker.host} · 心跳 ${ago(worker.at)}` : "worker 未上报心跳"}
        />
        <Stat label="队列积压" value={num(queued)} tone={queued > 500 ? "warn" : undefined} hint="排队与等待重试" />
        <Stat label="失败的定时任务" value={num(failing.length)} tone={failing.length ? "bad" : "ok"} hint="最近一次运行失败；核对不改变执行结果" />
        <Stat label="未知回执待核对" value={num(unknownReceipts.length)} tone={unknownReceipts.length ? "bad" : "ok"} hint={`7 天 ${num(Object.values(r.receipts.counts).reduce((a, b) => a + b, 0))} 次付费请求`} />
        <Stat label="投递待核实" value={num(unknownDeliveries.length)} tone={unknownDeliveries.length ? "bad" : "ok"} />
      </div>

      {r.grouping.waiting > 0 && (
        <Card className="mb-5" title="等待去重确认的精选" right={<span>{num(r.grouping.waiting)} 条等待 · {num(r.grouping.needsAttention)} 条超过 10 分钟</span>} pad={false} scrollable>
          <p className="px-4 py-3 text-[13px] text-ink-3">这些新闻已达到精选条件，确认是否重复后才会进入精选。最多展示等待最久的 30 条。</p>
          <DataTable scrollable dense rows={r.grouping.items} rowKey={(item) => item.articleId} columns={[
            { key: "title", label: "新闻", render: (item) => <Link className="text-accent" to={`/admin/content/${item.articleId}`}>{item.title}</Link> },
            { key: "since", label: "开始等待", render: (item) => <Time at={item.since} /> },
            { key: "recovery", label: "下一步", render: (item) => <Badge tone={item.recovery === "manual" ? "bad" : "warn"}>{item.recovery === "manual" ? "需处理后恢复" : item.recovery === "receipt" ? "等待付费结果自动恢复" : "自动处理中"}</Badge> },
            { key: "error", label: "原因", render: (item) => <span className="line-clamp-2 text-[12px] text-ink-3">{item.receiptId ? `回执 #${item.receiptId} · ` : ""}{item.error ?? "等待身份确认"}</span> },
          ]} />
        </Card>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        <Card title="队列" pad={false} scrollable>
          <DataTable scrollable
            dense
            rows={[...backlog.entries()]}
            rowKey={([name]) => name}
            empty="队列是空的"
            columns={[
              { key: "n", label: "队列", render: ([name]) => <span className="font-mono text-[12.5px]">{name}</span> },
              ...(["created", "retry", "active"] as const).map((st) => ({
                key: st,
                label: STATE_LABEL[st],
                align: "right" as const,
                render: ([, v]: [string, Record<string, { n: number; oldest: string }>]) => (v[st] ? <span title={`最早 ${bj(v[st]!.oldest, true)}`}>{num(v[st]!.n)}</span> : <span className="text-ink-4">0</span>),
              })),
              { key: "old", label: "最早排队", render: ([, v]) => <Time at={v.created?.oldest ?? v.retry?.oldest ?? null} /> },
            ]}
          />
        </Card>
        <Card id="scheduled-jobs" title="定时任务" pad={false} scrollable>
          <DataTable scrollable
            dense
            rows={r.jobs}
            rowKey={(j) => j.job}
            columns={[
              { key: "a", label: "操作", render: (j) => inspect(j.review, `定时任务 ${j.job}`, `${j.job}\n开始：${bj(j.started_at, true)}\n${j.error ?? "无错误"}`, j.status) },
              { key: "j", label: "任务", render: (j) => <span className="font-mono text-[12.5px]">{j.job}</span> },
              { key: "s", label: "上次", render: (j) => <Badge tone={j.status === "ok" ? "ok" : j.status === "failed" ? "bad" : "muted"} title={j.error ?? undefined}>{j.status ?? "运行中"}</Badge> },
              { key: "review", label: "核对", render: (j) => j.review.completed ? <Badge tone="ok">已核对</Badge> : j.status === "failed" ? "待核对" : "—" },
              { key: "e", label: "错误", render: (j) => <span className="line-clamp-2 text-[12px] text-hot">{j.error}</span> },
              { key: "at", label: "时间", render: (j) => <Time at={j.started_at} /> },
              { key: "d", label: "耗时", align: "right", render: (j) => duration(j.started_at, j.finished_at) },
              { key: "f", label: "24h 失败", align: "right", render: (j) => (j.failed_24h ? <span className="text-hot">{j.failed_24h}/{j.runs_24h}</span> : `0/${j.runs_24h}`) },
            ]}
          />
        </Card>
      </div>

      {r.failedJobs.length > 0 && (
        <Card className="mt-5" title="24 小时内失败的队列任务" pad={false} scrollable>
          <DataTable scrollable
            dense
            rows={r.failedJobs}
            rowKey={(j) => j.name}
            columns={[
              { key: "a", label: "操作", render: (j) => inspect(j.review, `队列 ${j.name}`, `24 小时失败：${j.failed}\n最近错误：${j.last_output ?? "无详情"}`, "failed") },
              { key: "n", label: "队列", render: (j) => <span className="font-mono text-[12.5px]">{j.name}</span> },
              { key: "review", label: "核对", render: (j) => j.review.completed ? <Badge tone="ok">已核对</Badge> : "待核对" },
              { key: "c", label: "失败", align: "right", render: (j) => num(j.failed) },
              { key: "l", label: "最近", render: (j) => <Time at={j.last} /> },
              { key: "o", label: "最近错误", render: (j) => <span className="line-clamp-2 font-mono text-[11.5px] text-ink-3">{j.last_output}</span> },
            ]}
          />
        </Card>
      )}

      <div className="mt-5 grid gap-5">
        <Card id="receipt-issues" title="需要核对的付费回执" right={<span>{Object.entries(r.receipts.counts).map(([k, v]) => `${k} ${v}`).join(" · ")}</span>} pad={false} scrollable>
          <p className="px-4 py-3 text-[13px] text-ink-3">点击左侧「查看 / 核对」查看完整错误并记录核对结果，failed 也可核对。标记完成不会重新请求；需要恢复处理时，另选「核对并放行重试」，可能产生新的费用。最多展示 40 条。</p>
          <DataTable scrollable
            dense
            rows={r.receipts.issues}
            rowKey={(x) => x.id}
            empty="没有待处理的回执"
            columns={[
              { key: "a", label: "操作", render: (x) => inspect(x.review, `回执 #${x.id}`, `服务：${x.service} ${x.model ?? ""}\n用途：${x.purpose}\n对象：${x.subject ?? "—"}\n状态：${x.status}\n尝试：${x.attempts} 次\n最后变化：${bj(x.updated_at, true)}\n\n${x.error ?? "无错误详情"}`, x.status, x) },
              { key: "id", label: "回执", render: (x) => <span className="num">#{x.id}</span> },
              { key: "s", label: "请求结果", render: (x) => <Badge tone={x.status === "unknown" ? "bad" : "warn"}>{x.status === "unknown" ? "结果未知" : x.status}</Badge> },
              { key: "review", label: "核对", render: (x) => x.review.completed ? <Badge tone="ok">已核对</Badge> : "待核对" },
              { key: "w", label: "服务", render: (x) => <span className="whitespace-nowrap">{x.service}{x.model ? ` · ${x.model}` : ""}</span> },
              { key: "p", label: "用途 / 文章", render: (x) => {
                const articleId = receiptArticleId(x);
                return articleId ? <Link className="text-accent" to={`/admin/content/${articleId}`}>{x.purpose} · 查看文章</Link> : x.purpose;
              } },
              { key: "at", label: "最后变化", render: (x) => <Time at={x.updated_at} /> },
              { key: "e", label: "错误", render: (x) => <span className="line-clamp-2 text-[12px] text-ink-3" title={x.error ?? ""}>{x.error}</span> },
            ]}
          />
        </Card>
        <Card id="delivery-issues" title="需要核实的投递" pad={false} scrollable>
          <DataTable scrollable
            dense
            rows={r.deliveries}
            rowKey={(d) => d.id}
            empty="没有待核实的投递"
            columns={[
              { key: "a", label: "操作", render: (d) => inspect(d.review, `投递 #${d.id}`, `目标：${d.target_key}\n内容：${d.subject_kind} ${d.subject_id}\n状态：${d.status}\n\n${d.response ?? "无响应详情"}`, d.status, undefined, d) },
              { key: "t", label: "目标", render: (d) => d.target_key },
              { key: "s", label: "状态", render: (d) => <Badge tone={d.status === "unknown" ? "bad" : "warn"}>{d.status === "unknown" ? "结果未知" : d.status}</Badge> },
              { key: "review", label: "核对", render: (d) => d.review.completed ? <Badge tone="ok">已核对</Badge> : "待核对" },
              { key: "sub", label: "内容", render: (d) => (d.subject_kind === "selected" ? <Link className="text-accent" to={`/admin/content/${d.subject_id}`}>{d.subject_id}</Link> : `${d.subject_kind} ${d.subject_id}`) },
              { key: "at", label: "时间", render: (d) => <Time at={d.updated_at} /> },
            ]}
          />
        </Card>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <Card title="延迟或失败的信源" right={<Link className="text-accent" to="/admin/sources?health=failing">全部失败信源</Link>} pad={false} scrollable>
          <DataTable scrollable
            dense
            rows={r.lagging}
            rowKey={(s) => s.id}
            empty="信源都按时采集"
            columns={[
              { key: "n", label: "信源", render: (s) => <Link className="text-ink hover:text-accent" to={`/admin/sources/${encodeURIComponent(s.id)}`}>{s.name}</Link> },
              { key: "h", label: "健康", render: (s) => <Badge tone={s.health === "failing" ? "bad" : s.health === "degraded" ? "warn" : "muted"}>{s.health}</Badge> },
              { key: "ok", label: "上次成功", render: (s) => <Time at={s.last_ok_at} /> },
              { key: "nx", label: "应抓", render: (s) => <Time at={s.next_fetch_at} /> },
              { key: "e", label: "错误", render: (s) => <span className="line-clamp-1 text-[12px] text-ink-3" title={s.last_error ?? ""}>{s.last_error}</span> },
            ]}
          />
        </Card>
        <Card
          title="处理失败（30 天，按错误归类）"
          right={
            <span className="flex items-center gap-3">
              {r.retrying.count > 0 && <span>等待重试 {num(r.retrying.count)} 条 · 下一次 <Time at={r.retrying.next} /></span>}
              {r.errors.length > 0 && <Button size="sm" onClick={() => setRequeue("")}>全部重新处理</Button>}
            </span>
          }
          pad={false} scrollable
        >
          <DataTable scrollable
            dense
            rows={r.errors}
            rowKey={(e) => e.error}
            empty="没有处理失败"
            columns={[
              { key: "e", label: "错误", render: (e) => <span className="font-mono text-[11.5px] text-ink-2">{e.error}</span> },
              { key: "n", label: "条数", align: "right", render: (e) => num(e.n) },
              { key: "x", label: "示例", render: (e) => <Link className="text-accent" to={`/admin/content/${e.example}`}>查看</Link> },
              { key: "l", label: "最近", render: (e) => <Time at={e.last} /> },
              { key: "a", label: "", align: "right", render: (e) => <Button size="sm" onClick={() => setRequeue(e.error)}>重新处理</Button> },
            ]}
          />
        </Card>
      </div>

      {PARTS.map(({ name, part: Part }) => (r.modules[name] != null ? <Part key={name} data={r.modules[name]} /> : null))}

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <Card title="任务时间线" pad={false} scrollable>
          <DataTable scrollable
            dense
            rows={r.timeline}
            rowKey={(t) => t.id}
            columns={[
              { key: "a", label: "操作", render: (t) => inspect(t.review, `任务记录 #${t.id} · ${t.job}`, `${t.job}\n开始：${bj(t.started_at, true)}\n${t.error ?? "无错误"}`, t.status) },
              { key: "at", label: "开始", render: (t) => <span className="num whitespace-nowrap">{bj(t.started_at)}</span> },
              { key: "j", label: "任务", render: (t) => <span className="font-mono text-[12px]">{t.job}</span> },
              { key: "s", label: "结果", render: (t) => <Badge tone={t.status === "ok" ? "ok" : t.status === "failed" ? "bad" : "muted"} title={t.error ?? undefined}>{t.status ?? "运行中"}</Badge> },
              { key: "review", label: "核对", render: (t) => t.review.completed ? <Badge tone="ok">已核对</Badge> : t.status === "failed" ? "待核对" : "—" },
              { key: "d", label: "耗时", align: "right", render: (t) => duration(t.started_at, t.finished_at) },
            ]}
          />
        </Card>
        <Card title="外部上报" pad={false} scrollable>
          {r.ingest.length ? (
            <DataTable scrollable
              dense
              rows={r.ingest}
              rowKey={(e) => `${e.client}-${e.created_at}`}
              columns={[
                { key: "at", label: "时间", render: (e) => <Time at={e.created_at} /> },
                { key: "c", label: "客户端", render: (e) => e.client },
                { key: "k", label: "类型", render: (e) => e.kind },
                { key: "s", label: "结果", render: (e) => <Badge tone={e.status === "ok" ? "ok" : e.status === "error" ? "bad" : "muted"} title={e.error ?? undefined}>{e.status}</Badge> },
                { key: "x", label: "摘要", render: (e) => <Json value={e.summary} label="摘要" /> },
              ]}
            />
          ) : (
            <Empty>还没有外部上报（采集脚本）</Empty>
          )}
        </Card>
      </div>

      {r.processes.length > 0 && (
        <Card className="mt-5" title="进程">
          <ul className="grid gap-2 text-[13px] sm:grid-cols-2 lg:grid-cols-3">
            {r.processes.map((p) => (
              <li key={p.role} className="flex items-center gap-2">
                <Dot tone={p.alive ? "ok" : "bad"} />
                <span className="font-medium">{p.role}</span>
                <span className="text-ink-3">{p.host} · pid {p.pid} · {p.release} · 启动于 {bj(p.startedAt)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <ReasonDialog
        open={!!issue}
        title={`查看 / 核对：${issue?.title ?? ""}`}
        description="标记核对完成只记录你的确认，不修改任务结果、不调用模型、不重新发送。新请求或新一轮失败需要重新核对。"
        confirmLabel={issue?.review.completed || !["unknown", "failed"].includes(issue?.status ?? "") ? "关闭" : "标记核对完成"}
        requireReason={!issue?.review.completed && ["unknown", "failed"].includes(issue?.status ?? "")}
        showReason={!issue?.review.completed && ["unknown", "failed"].includes(issue?.status ?? "")}
        busy={pending?.startsWith("review:")}
        onClose={() => setIssue(null)}
        onSubmit={async (note) => issue?.review.completed || !["unknown", "failed"].includes(issue?.status ?? "") ? true : (await run("POST", "/api/admin/runs/review", { kind: issue!.review.kind, id: issue!.review.id, version: issue!.review.version, note }, { label: `review:${issue!.review.kind}:${issue!.review.id}:${issue!.review.version}`, success: "已标记核对完成，未触发重试" })) !== null}
      >
        <pre className="max-h-[35vh] overflow-auto whitespace-pre-wrap break-words rounded-control bg-bg-sunk p-3 text-[12px]">{issue?.detail}</pre>
        {issue?.review.completed && <p className="text-[13px] text-ok">已核对 · {bj(issue.review.completed.at, true)} · {issue.review.completed.actor}<br />{issue.review.completed.note}</p>}
        {issue?.receipt && receiptArticleId(issue.receipt) && <Link className="block text-[13px] text-accent" to={`/admin/content/${receiptArticleId(issue.receipt)}`}>打开对应文章诊断</Link>}
        {issue?.receipt?.status === "unknown" && <Button size="sm" onClick={() => { setReceipt(issue.receipt!); setBilled("false"); setIssue(null); }}>核对并放行重试</Button>}
        {issue?.delivery && ["unknown", "failed"].includes(issue.status) && <Button size="sm" onClick={() => { setDelivery(issue.delivery!); setOutcome("sent"); setIssue(null); }}>处理投递结果</Button>}
      </ReasonDialog>
      <ReasonDialog
        open={!!receipt}
        title={`核对回执 #${receipt?.id ?? ""}`}
        description="结果未知的请求不会自动重发。先到供应商控制台确认这次请求有没有计费，再放行：放行后下一次处理会重新发起调用。"
        confirmLabel="记录并放行"
        busy={pending === "release"}
        onClose={() => setReceipt(null)}
        onSubmit={async (note) => (await run("POST", `/api/admin/receipts/${receipt!.id}/release`, { billed: billed === "true", note }, { label: "release", success: "已放行" })) !== null}
      >
        <Field label="供应商是否计费">
          <Select value={billed} onChange={(e) => setBilled(e.target.value)}>
            <option value="false">未计费（请求没有被接受）</option>
            <option value="true">已计费（结果没有取回）</option>
          </Select>
        </Field>
      </ReasonDialog>
      <ReasonDialog
        open={requeue !== null}
        title={requeue ? "重新处理这一类失败" : "重新处理全部失败"}
        description="这些文章会重新进入处理队列（正文、判断、发布）。模型调用会重新计费；供应商拒绝的内容可能再次失败。"
        confirmLabel="重新处理"
        busy={pending === "requeue"}
        onClose={() => setRequeue(null)}
        onSubmit={async (reason) => (await run("POST", "/api/admin/processing/requeue", { group: requeue || null, reason }, { label: "requeue", success: "已重新排队" })) !== null}
      />
      <ReasonDialog
        open={!!delivery}
        title="处理投递"
        description="先到对应飞书群确认有没有收到。确认没收到再重发；开发环境不会真的发出。"
        confirmLabel="确认"
        danger={outcome === "resend"}
        busy={pending === "delivery"}
        onClose={() => setDelivery(null)}
        onSubmit={async (note) => (await run("POST", `/api/admin/deliveries/${delivery!.id}/resolve`, { outcome, note }, { label: "delivery", success: "已处理" })) !== null}
      >
        <Field label="结果">
          <Select value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)}>
            <option value="sent">群里已收到，标记为已送达</option>
            <option value="drop">不再发送</option>
            <option value="resend">群里没有，重新发送</option>
          </Select>
        </Field>
      </ReasonDialog>
    </AdminPage>
  );
}
