import { useEffect, useState } from "react";
import { useAdminAction } from "@aihot/web/features/admin/action";
import {
  Badge,
  Button,
  Card,
  DataTable,
  Empty,
  Field,
  Input,
  Json,
  Select,
  Textarea,
} from "@aihot/web/features/admin/ui";
import type { Workspace, Dataset, Case } from "../contracts.ts";
import { Modal, CaseForm } from "./case-form.tsx";
import { API, read, showError } from "./helpers.ts";
const KIND_LABELS = {
  prefilter: "预筛样本",
  selection: "精选样本（评分 / SelectBench 共用）",
  relation_pair: "成对关系样本",
};
export default function Samples({ ws }: { ws: Workspace }) {
  const { run, busy } = useAdminAction();
  const [id, setId] = useState("");
  const d = ws.datasets.find((d) => d.id === id);
  const [rows, setRows] = useState<Case[]>([]);
  const [editing, setEditing] = useState<Case | null>(null);
  const [creating, setCreating] = useState(false);
  const [datasetDraft, setDatasetDraft] = useState({ name: "", description: "", kind: "selection" as Dataset["kind"] });
  const [datasetEdit, setDatasetEdit] = useState(false);
  const [importing, setImporting] = useState(false);
  const [format, setFormat] = useState<"json" | "jsonl">("jsonl");
  const [text, setText] = useState("");
  const [filter, setFilter] = useState("");
  useEffect(() => {
    let active = true;
    if (id)
      read<Case[]>(`${API}/datasets/${id}/cases`)
        .then((r) => {
          if (active) setRows(r);
        })
        .catch(showError);
    else setRows([]);
    return () => {
      active = false;
    };
  }, [id, ws.datasets]);
  const refresh = async () => {
    setRows(await read<Case[]>(`${API}/datasets/${id}/cases`));
  };
  const displayed = rows.filter((c) =>
    filter === "unlabelled" ? !c.gold : filter === "holdout" ? c.split === "holdout" : true,
  );
  const counts = (field: string) =>
    Object.entries(
      rows.reduce(
        (acc, c) => {
          const k =
            field === "gold"
              ? (Object.values(c.gold ?? {})[0] ?? "待标注")
              : field === "tier"
                ? (c.material.source?.tier ?? "报道对")
                : String((c as any)[field] || "未分层");
          acc[k] = (acc[k] ?? 0) + 1;
          return acc;
        },
        {} as Record<string, number>,
      ),
    )
      .map(([k, n]) => `${k} ${n}`)
      .join(" · ");
  return (
    <div className="space-y-4">
      <Card
        title="样本集"
        right={
          <Button
            onClick={() => {
              setDatasetEdit(false);
              setDatasetDraft({ name: "", description: "", kind: "selection" });
              setCreating(true);
            }}
          >
            新建样本集
          </Button>
        }
      >
        <Select aria-label="选择样本集" value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">选择样本集</option>
          {ws.datasets.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name} · {KIND_LABELS[d.kind]} · {d.count ?? 0} 条 / {d.labelled ?? 0} 已标注
            </option>
          ))}
        </Select>
        {d && (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-ink-3">
              {d.description || "未填写说明"} · {KIND_LABELS[d.kind]}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => {
                  setDatasetEdit(true);
                  setDatasetDraft({ name: d.name, description: d.description, kind: d.kind });
                  setCreating(true);
                }}
              >
                编辑集合
              </Button>
              <Button
                onClick={() => {
                  setText("");
                  setImporting(true);
                }}
              >
                导入
              </Button>
              <a className="text-accent text-sm p-2" href={`${API}/datasets/${id}/export?format=json`}>
                完整 JSON 导出
              </a>
              <a className="text-accent text-sm p-2" href={`${API}/datasets/${id}/export?format=jsonl`}>
                兼容 JSONL 导出
              </a>
              <Button
                tone="danger"
                onClick={async () => {
                  if (window.confirm("删除当前集合及其样本？已有运行快照会保留。")) {
                    const ok = await run("DELETE", `${API}/datasets/${id}`, undefined, { success: "样本集已删除" });
                    if (ok) setId("");
                  }
                }}
              >
                删除集合
              </Button>
            </div>
            <p className="text-xs text-ink-3">
              JSONL 是原有 gold 格式，无法保留全部引用、材料细节和备注；完整 JSON
              可以无损恢复。线上错例集用于回归检查，其 F1 不代表全站质量。
            </p>
            <p className="text-xs">
              金标：{counts("gold")}
              <br />
              来源分级：{counts("tier")}
              <br />
              分层：{counts("stratum")}
            </p>
            <div className="flex items-center gap-3">
              <Select aria-label="样本筛选" value={filter} onChange={(e) => setFilter(e.target.value)}>
                <option value="">全部样本</option>
                <option value="unlabelled">待标注</option>
                <option value="holdout">留出集</option>
              </Select>
              <span className="text-sm whitespace-nowrap">共 {rows.length} 条</span>
            </div>
            <DataTable
              rows={displayed}
              rowKey={(c) => c.caseId}
              columns={[
                {
                  key: "title",
                  label: "材料",
                  render: (c) => (
                    <>
                      <button className="text-accent text-left" onClick={() => setEditing(structuredClone(c))}>
                        {c.material.title ?? `${c.material.a?.title} ↔ ${c.material.b?.title}`}
                      </button>
                      <div className="text-xs text-ink-3">
                        {c.caseId} · v{c.version}
                      </div>
                    </>
                  ),
                },
                {
                  key: "gold",
                  label: "金标 / 用途",
                  render: (c) => (
                    <>
                      {Object.values(c.gold ?? {})[0] ?? "待标注"}
                      <div>
                        {c.split === "holdout" ? "留出集" : "开发集"} · {c.stratum}
                      </div>
                    </>
                  ),
                },
                {
                  key: "notes",
                  label: "备注 / 分组",
                  render: (c) => (
                    <>
                      {c.notes}
                      <div className="text-xs">{c.eventGroup}</div>
                    </>
                  ),
                },
                {
                  key: "delete",
                  label: "操作",
                  render: (c) => (
                    <Button
                      size="sm"
                      tone="danger"
                      onClick={async () => {
                        if (window.confirm("从集合移除此案例？")) {
                          const ok = await run("DELETE", `${API}/datasets/${id}/cases/${encodeURIComponent(c.caseId)}`);
                          if (ok) await refresh();
                        }
                      }}
                    >
                      移除
                    </Button>
                  ),
                },
              ]}
            />
          </div>
        )}
        {!d && <Empty>选择或新建集合，在内容诊断添加材料，也可以导入已有人工 gold。</Empty>}
      </Card>
      {creating && (
        <Modal title={datasetEdit ? "编辑样本集" : "新建样本集"} onClose={() => setCreating(false)}>
          <div className="space-y-3">
            <Field label="名称">
              <Input
                value={datasetDraft.name}
                onChange={(e) => setDatasetDraft({ ...datasetDraft, name: e.target.value })}
              />
            </Field>
            <Field label="类型">
              <Select
                disabled={datasetEdit}
                value={datasetDraft.kind}
                onChange={(e) => setDatasetDraft({ ...datasetDraft, kind: e.target.value as Dataset["kind"] })}
              >
                {Object.entries(KIND_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="集合说明 / 采样目标">
              <Textarea
                value={datasetDraft.description}
                onChange={(e) => setDatasetDraft({ ...datasetDraft, description: e.target.value })}
              />
            </Field>
            <Button
              busy={busy}
              tone="primary"
              onClick={async () => {
                const saved = await run<Dataset>(
                  datasetEdit ? "PATCH" : "POST",
                  datasetEdit ? `${API}/datasets/${id}` : `${API}/datasets`,
                  datasetDraft,
                  { success: "样本集已保存" },
                );
                if (saved) {
                  setId(saved.id);
                  setCreating(false);
                }
              }}
            >
              保存
            </Button>
          </div>
        </Modal>
      )}
      {editing && d && (
        <Modal title="编辑与标注样本" onClose={() => setEditing(null)}>
          <CaseForm fixedId value={editing} kind={d.kind} onChange={setEditing} />
          <Button
            className="mt-4"
            busy={busy}
            tone="primary"
            onClick={async () => {
              const saved = await run(
                "PUT",
                `${API}/datasets/${id}/cases/${encodeURIComponent(editing.caseId)}`,
                editing,
                { success: "样本已保存" },
              );
              if (saved) {
                setEditing(null);
                await refresh();
              }
            }}
          >
            保存
          </Button>
        </Modal>
      )}
      {importing && (
        <Modal title="导入样本" onClose={() => setImporting(false)}>
          <div className="space-y-3">
            <Field label="格式">
              <Select value={format} onChange={(e) => setFormat(e.target.value as any)}>
                <option value="jsonl">原有 gold JSONL</option>
                <option value="json">完整模块 JSON</option>
              </Select>
            </Field>
            <Input
              type="file"
              accept=".json,.jsonl"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setText(await f.text());
              }}
            />
            <Textarea rows={12} value={text} onChange={(e) => setText(e.target.value)} placeholder="粘贴文件内容" />
            <p className="text-xs">整批验证后写入。caseId 必须唯一，日期必须含时区；同名案例不会被覆盖。</p>
            <Button
              tone="primary"
              busy={busy}
              onClick={async () => {
                const ok = await run("POST", `${API}/datasets/${id}/import`, { text, format }, { success: "导入成功" });
                if (ok) {
                  setImporting(false);
                  await refresh();
                }
              }}
            >
              导入
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
