import type { ReactNode } from "react";
import { Button, Field, Input, Select, Textarea, Json } from "@aihot/web/features/admin/ui";
import { GOLD_OPTIONS, type Case, type DatasetKind } from "../contracts.ts";
export function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-ink/30 p-4" onClick={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="max-h-[90vh] w-full max-w-3xl overflow-auto rounded-panel bg-surface p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex justify-between">
          <h2 className="font-semibold">{title}</h2>
          <Button onClick={onClose}>关闭</Button>
        </div>
        {children}
      </section>
    </div>
  );
}
export function CaseForm({
  value,
  onChange,
  kind,
  fixedId = false,
}: {
  value: Case;
  onChange: (c: Case) => void;
  kind: DatasetKind;
  fixedId?: boolean;
}) {
  const field = kind === "prefilter" ? "label" : kind === "selection" ? "decision" : "relation";
  const patch = (p: Partial<Case>) => onChange({ ...value, ...p });
  const updateMaterial = (key: string, v: any) => patch({ material: { ...value.material, [key]: v } });
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="案例 ID">
          <Input disabled={fixedId} value={value.caseId} onChange={(e) => patch({ caseId: e.target.value })} />
        </Field>
        <Field label="人工标注">
          <Select
            value={value.gold?.[field] ?? ""}
            onChange={(e) => patch({ gold: e.target.value ? { [field]: e.target.value } : null })}
          >
            <option value="">待标注</option>
            {GOLD_OPTIONS[kind].map((g) => (
              <option key={g}>{g}</option>
            ))}
          </Select>
        </Field>
        <Field label="用途">
          <Select value={value.split} onChange={(e) => patch({ split: e.target.value })}>
            <option value="development">开发集</option>
            <option value="holdout">留出集</option>
          </Select>
        </Field>
        <Field label="分层">
          <Input value={value.stratum} onChange={(e) => patch({ stratum: e.target.value })} />
        </Field>
        <Field label="事件分组（同组不能跨用途）">
          <Input value={value.eventGroup} onChange={(e) => patch({ eventGroup: e.target.value })} />
        </Field>
      </div>
      <Field label="人工备注">
        <Textarea value={value.notes} onChange={(e) => patch({ notes: e.target.value })} />
      </Field>
      {kind === "relation_pair" ? (
        (["a", "b"] as const).map((key) => {
          const r = value.material[key];
          if (!r) return null;
          const set = (k: string, v: any) => updateMaterial(key, { ...r, [k]: v });
          return (
            <div key={key} className="space-y-3 rounded-control bg-bg-sunk p-3">
              <h3 className="font-medium">
                报道 {key.toUpperCase()} ·{" "}
                {value.provenance[key === "a" ? 0 : 1]?.analysisId
                  ? `分析 #${value.provenance[key === "a" ? 0 : 1]!.analysisId}`
                  : "导入或原始快照"}{" "}
                · 修订 {value.provenance[key === "a" ? 0 : 1]?.revision ?? "—"} · 标注针对下列材料
              </h3>
              <Field label="标题">
                <Input value={r.title} onChange={(e) => set("title", e.target.value)} />
              </Field>
              <Field label="摘要（可修正）">
                <Textarea rows={4} value={r.summary ?? ""} onChange={(e) => set("summary", e.target.value || null)} />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="来源">
                  <Input value={r.source} onChange={(e) => set("source", e.target.value)} />
                </Field>
                <Field label="发布时间（含时区，可空）">
                  <Input value={r.at ?? ""} onChange={(e) => set("at", e.target.value || null)} />
                </Field>
              </div>
              <Json value={r.frame ?? null} label="事实框架" />
              <details>
                <summary className="text-sm">编辑事实框架 JSON</summary>
                <Textarea
                  defaultValue={JSON.stringify(r.frame ?? null, null, 2)}
                  onBlur={(e) => {
                    try {
                      set("frame", JSON.parse(e.target.value));
                    } catch {
                      e.target.setCustomValidity("JSON 无效");
                      e.target.reportValidity();
                    }
                  }}
                />
              </details>
            </div>
          );
        })
      ) : (
        <div className="space-y-3">
          <Field label="原始标题">
            <Input value={value.material.title} onChange={(e) => updateMaterial("title", e.target.value)} />
          </Field>
          <Field label="正文 / 帖子">
            <Textarea
              rows={8}
              value={value.material.xPost?.text ?? value.material.bodyText ?? ""}
              onChange={(e) =>
                value.material.xPost
                  ? updateMaterial("xPost", { ...value.material.xPost, text: e.target.value })
                  : updateMaterial("bodyText", e.target.value || null)
              }
            />
          </Field>
          <Field label="摘要 / 订阅摘要">
            <Textarea
              value={value.material.excerpt ?? ""}
              onChange={(e) => updateMaterial("excerpt", e.target.value || null)}
            />
          </Field>
          <Field label="发布时间（含时区，可空）">
            <Input
              value={value.material.publishedAt ?? ""}
              onChange={(e) => updateMaterial("publishedAt", e.target.value || null)}
            />
          </Field>
          <Json
            value={{
              source: value.material.source,
              quoted: value.material.xPost?.quoted,
              provenance: value.provenance,
            }}
            label="来源、引用与材料版本"
          />
        </div>
      )}
      <details>
        <summary className="text-sm">完整材料（高级编辑）</summary>
        <Textarea
          key={value.caseId + value.version}
          rows={10}
          defaultValue={JSON.stringify(value.material, null, 2)}
          onBlur={(e) => {
            try {
              patch({ material: JSON.parse(e.target.value) });
              e.target.setCustomValidity("");
            } catch {
              e.target.setCustomValidity("JSON 无效");
              e.target.reportValidity();
            }
          }}
        />
      </details>
      <p className="text-xs text-ink-3">
        备注、金标、用途、分层和事件分组不会发送给模型。来源与输入变更会形成新的运行快照。
      </p>
    </div>
  );
}
