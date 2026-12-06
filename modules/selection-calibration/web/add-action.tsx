import { useState } from "react";
import { Link } from "react-router";
import { useAdminAction } from "@aihot/web/features/admin/action";
import { Button, Field, Input, Select, Badge } from "@aihot/web/features/admin/ui";
import { Modal, CaseForm } from "./case-form.tsx";
import { API, read, showError } from "./helpers.ts";
import type { Case, Workspace, Dataset } from "../contracts.ts";
type Material = { article: Record<string, any>; report: Record<string, any>; provenance: Case["provenance"][number] };
export default function AddAction({ id, revision }: { id: string; revision: number }) {
  const { run, busy } = useAdminAction();
  const [open, setOpen] = useState(false);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [datasetId, setDatasetId] = useState("");
  const [first, setFirst] = useState<Material | null>(null);
  const [draft, setDraft] = useState<Case | null>(null);
  const [q, setQ] = useState("");
  const [articles, setArticles] = useState<any[]>([]);
  const d = datasets.find((d) => d.id === datasetId);
  function selectDataset(next: string, m = first) {
    setDatasetId(next);
    const d = datasets.find((d) => d.id === next);
    if (!d || !m) return;
    setDraft({
      caseId: `${id}@${revision}`,
      material: d.kind === "relation_pair" ? { a: m.report } : m.article,
      gold: null,
      provenance: [m.provenance],
      notes: "",
      split: "development",
      stratum: "",
      eventGroup: "",
      version: 1,
    });
  }
  async function load() {
    try {
      const [ws, m] = await Promise.all([
        read<Workspace>(API),
        read<Material>(`${API}/material/${encodeURIComponent(id)}?revision=${revision}`),
      ]);
      setDatasets(ws.datasets);
      setFirst(m);
      setDatasetId("");
      setDraft(null);
      setOpen(true);
    } catch (e) {
      showError(e);
    }
  }
  async function second(article: any) {
    try {
      const m = await read<Material>(`${API}/material/${encodeURIComponent(article.id)}?revision=${article.revision}`);
      if (!draft || article.id === id) {
        showError(new Error("请选择另一篇报道"));
        return;
      }
      setDraft({
        ...draft,
        caseId: `${id}@${revision}~${article.id}@${article.revision}`,
        material: { a: draft.material.a, b: m.report },
        provenance: [first!.provenance, m.provenance],
      });
    } catch (e) {
      showError(e);
    }
  }
  return (
    <>
      <Button onClick={load}>添加到样本集</Button>
      {open && (
        <Modal title="添加到样本集" onClose={() => setOpen(false)}>
          <div className="space-y-4">
            <Field label="样本集">
              <Select value={datasetId} onChange={(e) => selectDataset(e.target.value)}>
                <option value="">请选择</option>
                {datasets.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} · {d.kind}
                  </option>
                ))}
              </Select>
            </Field>
            <Link className="text-accent text-sm" to="/admin/calibration">
              管理 / 新建样本集
            </Link>
            {d?.kind === "relation_pair" && (
              <div className="space-y-2">
                <Field label="搜索另一篇报道（标题或 ID）">
                  <Input value={q} onChange={(e) => setQ(e.target.value)} />
                </Field>
                <Button
                  onClick={async () => {
                    try {
                      setArticles(await read<any[]>(`${API}/articles?q=${encodeURIComponent(q)}`));
                    } catch (e) {
                      showError(e);
                    }
                  }}
                >
                  搜索
                </Button>
                {articles.map((a) => (
                  <button className="block text-left text-sm text-accent" key={a.id} onClick={() => second(a)}>
                    {a.title} · {a.source_name}
                  </button>
                ))}
              </div>
            )}
            {draft && d && (
              <>
                <Badge>
                  已保存分析 {first?.provenance.analysisId ?? "无"} · 修订 {revision}
                </Badge>
                <CaseForm kind={d.kind} value={draft} onChange={setDraft} />
                <Button
                  tone="primary"
                  busy={busy}
                  disabled={d.kind === "relation_pair" && !draft.material.b}
                  onClick={async () => {
                    const saved = await run("POST", `${API}/datasets/${datasetId}/cases`, draft, {
                      success: "已加入样本集",
                    });
                    if (saved) setOpen(false);
                  }}
                >
                  添加
                </Button>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
