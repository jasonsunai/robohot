import { useState } from "react";
import { useAdminAction } from "@aihot/web/features/admin/action";
import { Badge, Button, Card, Field, Input, Json, Select, Textarea } from "@aihot/web/features/admin/ui";
import type { Workspace, Stage } from "../contracts.ts";
import { API, download } from "./helpers.ts";
const stageLabel: Record<Stage, string> = { prefilter: "预筛", score: "评分", relation_pair: "成对关系" };
export default function Prompts({ ws }: { ws: Workspace }) {
  const { run, busy } = useAdminAction();
  const [stage, setStage] = useState<Stage>("score");
  const [name, setName] = useState("候选草稿");
  const [bundle, setBundle] = useState(ws.roots.score.bundle);
  const [file, setFile] = useState(ws.roots.score.root);
  const [preview, setPreview] = useState("");
  const [saved, setSaved] = useState("");
  const select = (s: Stage, b = ws.roots[s].bundle) => {
    setStage(s);
    setBundle(structuredClone(b));
    setFile(ws.roots[s].root);
    setPreview("");
    setSaved("");
  };
  const root = ws.roots[stage];
  const files = [root.root, ...Object.keys(bundle).filter((f) => f !== root.root)];
  const changed = files.filter((f) => bundle[f] !== root.bundle[f]);
  return (
    <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
      <Card title="阶段与版本">
        <div className="space-y-3">
          <Select aria-label="Prompt 阶段" value={stage} onChange={(e) => select(e.target.value as Stage)}>
            {Object.entries(stageLabel).map(([s, l]) => (
              <option key={s} value={s}>
                {l}
              </option>
            ))}
          </Select>
          <Button onClick={() => select(stage)}>从当前线上复制</Button>
          {ws.prompts
            .filter((p) => p.stage === stage)
            .map((p) => (
              <button
                key={p.id}
                className="block w-full text-left text-sm text-accent"
                onClick={() => {
                  select(stage, p.bundle);
                  setName(`${p.name} 副本`);
                }}
              >
                {p.name}
                <span className="block text-xs text-ink-3">
                  {p.hash} · {p.created_at.slice(0, 10)}
                </span>
              </button>
            ))}
        </div>
      </Card>
      <Card title="实验 Prompt">
        <div className="space-y-3">
          <Field label="版本名称">
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div role="group" aria-label="Prompt 文件" className="flex flex-wrap gap-2">
            {files.map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={file === f}
                onClick={() => setFile(f)}
                className={`rounded-lg px-3 py-2 text-sm ring-1 ${file === f ? "bg-accent/10 text-accent ring-accent" : "text-ink-3 ring-line"}`}
              >
                {f}.md（{f === root.root ? "主文件" : "引用文件"}）{changed.includes(f) ? "（已改）" : ""}
              </button>
            ))}
          </div>
          <p className="text-xs text-ink-3">
            此文件涉及：{(root.affected[file] ?? []).join("、")}
            。保存草稿不会改变线上文件。输出 JSON 字段与既有评分、安全规则需保持契约。
          </p>
          <Textarea
            aria-label="Prompt 正文"
            rows={20}
            value={bundle[file] ?? ""}
            onChange={(e) => {
              setBundle({ ...bundle, [file]: e.target.value });
              setPreview("");
              setSaved("");
            }}
          />
          <details>
            <summary className="text-sm">差异核对 · {changed.length} 个修改文件</summary>
            {changed.map((f) => (
              <div key={f} className="mt-3">
                <h3 className="text-sm font-medium">{f}.md</h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  <pre className="max-h-60 overflow-auto whitespace-pre-wrap bg-hot-soft p-3 text-xs">
                    {root.bundle[f]}
                  </pre>
                  <pre className="max-h-60 overflow-auto whitespace-pre-wrap bg-ok/10 p-3 text-xs">{bundle[f]}</pre>
                </div>
              </div>
            ))}
          </details>
          <div className="flex flex-wrap gap-2">
            <Button
              busy={busy}
              onClick={async () => {
                const p = await run<{ system: string }>(
                  "POST",
                  API + "/prompts/preview",
                  { stage, bundle },
                  { revalidate: false },
                );
                if (p) setPreview(p.system);
              }}
            >
              验证并预览渲染
            </Button>
            <Button
              tone="primary"
              busy={busy}
              onClick={async () => {
                const p = await run<{ id: string; system: string }>(
                  "POST",
                  API + "/prompts",
                  { stage, name, bundle },
                  { success: "已保存不可变版本" },
                );
                if (p) {
                  setSaved(p.id);
                  setPreview(p.system);
                }
              }}
            >
              保存版本
            </Button>
            <Button onClick={() => download(`${file}.md`, bundle[file])}>导出当前文件</Button>
            <Button
              onClick={() =>
                download("prompt-draft.json", {
                  stage,
                  name,
                  bundle,
                  baseVersion: root.version,
                  baseHashes: root.baseHashes,
                  changed,
                  affected: root.affected,
                })
              }
            >
              导出完整草稿
            </Button>
          </div>
          {saved && <Badge tone="ok">已保存版本 {saved}</Badge>}
          {preview && <Json value={preview} label="实际系统 Prompt（变量与包含文件已展开）" collapsed={false} />}
          <p className="text-xs text-ink-3">
            模板验证检查依赖、变量和循环包含；行业含义和评分标准仍需人工核对。运行只能引用已保存版本。导出后对照基线版本，通过代码发布流程采用。
          </p>
        </div>
      </Card>
    </div>
  );
}
