import { randomUUID } from "node:crypto";
import { z } from "zod";
import { sql } from "@aihot/backend/db";
import { loadAnalyzeInput } from "@aihot/backend/editorial/input";
import { audit } from "@aihot/backend/audit";
import { validateCase, datasetSchema, invalid, conflict } from "./schema.ts";
import type { Case, Dataset, DatasetKind } from "../contracts.ts";

export async function dataset(id: string): Promise<Dataset> {
  z.uuid().parse(id);
  const [row] = await sql<Dataset[]>`SELECT * FROM calibration_datasets WHERE id=${id}`;
  if (!row) invalid("样本集不存在");
  return row;
}
export async function listDatasets() {
  return sql<
    Dataset[]
  >`SELECT d.*, count(c.case_id)::int AS count, count(c.case_id) FILTER (WHERE c.data->'gold' <> 'null'::jsonb)::int AS labelled FROM calibration_datasets d LEFT JOIN calibration_cases c ON c.dataset_id=d.id GROUP BY d.id ORDER BY d.created_at DESC`;
}
export async function saveDataset(value: unknown, actor: string, id?: string) {
  const b = datasetSchema.parse(value);
  if (id) {
    const old = await dataset(id);
    if (old.kind !== b.kind) invalid("样本集类型不可修改");
    await sql`UPDATE calibration_datasets SET name=${b.name},description=${b.description} WHERE id=${id}`;
  } else {
    id = randomUUID();
    await sql`INSERT INTO calibration_datasets (id,name,kind,description,created_by) VALUES (${id},${b.name},${b.kind},${b.description},${actor})`;
  }
  await audit(actor, "calibration.dataset.save", `calibration-dataset:${id}`, b.description, null, b);
  return dataset(id);
}
export async function deleteDataset(id: string, actor: string) {
  await dataset(id);
  await sql`DELETE FROM calibration_datasets WHERE id=${id}`;
  await audit(actor, "calibration.dataset.delete", `calibration-dataset:${id}`, "删除样本集", null, null);
  return { ok: true };
}
export async function cases(id: string): Promise<Case[]> {
  await dataset(id);
  const rows = await sql`SELECT data FROM calibration_cases WHERE dataset_id=${id} ORDER BY case_id`;
  return rows.map((r) => r.data);
}
export async function material(id: string, revision?: number) {
  const a = await loadAnalyzeInput(id);
  if (!a) invalid("文章不存在");
  if (revision !== undefined && a.revision !== revision) conflict("材料修订已变化，请刷新确认");
  const [analysis] =
    await sql`SELECT id,input_revision,title_zh,summary_zh,output FROM analyses WHERE article_id=${id} AND input_revision=${a.revision} ORDER BY id DESC LIMIT 1`;
  const report = analysis?.output
    ? { frame: analysis.output.fact ?? null, scope: analysis.output.scope ?? "unknown" }
    : null;
  return {
    article: JSON.parse(JSON.stringify(a)),
    report: {
      title: analysis?.title_zh ?? a.title,
      source: a.source.name,
      firstParty: a.source.firstParty,
      at: a.publishedAt?.toISOString() ?? null,
      summary: analysis?.summary_zh ?? null,
      frame: report?.frame ?? null,
      scope: report?.scope ?? "unknown",
    },
    provenance: { id: a.id, revision: a.revision, analysisId: analysis?.id ?? null },
  };
}
export async function searchArticles(q: string) {
  if (!q.trim()) return [];
  return sql`SELECT a.id,a.revision,a.title,s.name AS source_name FROM articles a JOIN sources s ON s.id=a.source_id WHERE a.id=${q} OR a.title ILIKE ${"%" + q.slice(0, 120) + "%"} ORDER BY a.discovered_at DESC LIMIT 20`;
}
export async function saveCase(id: string, value: unknown, actor: string, updating = false) {
  const d = await dataset(id);
  const b = validateCase(d.kind, value);
  // Content diagnostics supplies provenance. Check both articles rather than silently saving stale inputs.
  if (!updating)
    for (const p of b.provenance) {
      const a = await loadAnalyzeInput(p.id);
      if (!a || a.revision !== p.revision) conflict("材料修订已变化，请刷新确认");
    }
  await sql.begin(async (tx) => {
    await tx`SELECT id FROM calibration_datasets WHERE id=${id} FOR UPDATE`;
    const [old] =
      await tx`SELECT data FROM calibration_cases WHERE dataset_id=${id} AND case_id=${b.caseId} FOR UPDATE`;
    if (updating) {
      if (!old) invalid("案例不存在");
      if (old.data.version !== b.version) conflict("案例已被编辑，请刷新");
      b.version++;
    } else {
      if (old) conflict("同名案例已存在");
      if (b.provenance.length) {
        const others = await tx`SELECT data FROM calibration_cases WHERE dataset_id=${id}`;
        if (
          others.some(
            (r) =>
              JSON.stringify(r.data.provenance.map((p: any) => [p.id, p.revision])) ===
              JSON.stringify(b.provenance.map((p) => [p.id, p.revision])),
          )
        )
          conflict("该材料修订已加入此集合");
      }
    }
    if (b.eventGroup) {
      const other =
        await tx`SELECT data FROM calibration_cases WHERE dataset_id=${id} AND case_id<>${b.caseId} AND data->>'eventGroup'=${b.eventGroup} AND data->>'split'<>${b.split}`;
      if (other.length) conflict("同一事件分组不能横跨开发集与留出集");
    }
    await tx`INSERT INTO calibration_cases (dataset_id,case_id,data) VALUES (${id},${b.caseId},${tx.json(b as any)}) ON CONFLICT (dataset_id,case_id) DO UPDATE SET data=EXCLUDED.data`;
  });
  await audit(actor, "calibration.case.save", `calibration-dataset:${id}`, b.notes, null, {
    caseId: b.caseId,
    version: b.version,
  });
  return b;
}
export async function deleteCase(id: string, caseId: string, actor: string) {
  await dataset(id);
  await sql`DELETE FROM calibration_cases WHERE dataset_id=${id} AND case_id=${caseId}`;
  await audit(actor, "calibration.case.delete", `calibration-dataset:${id}`, caseId, null, null);
  return { ok: true };
}
function fromLegacy(kind: DatasetKind, row: any): unknown {
  const common = {
    caseId: row.caseId,
    gold: row.gold,
    notes: row.notes ?? "",
    split: row.samplingContext?.benchmarkSplit ?? "development",
    stratum: row.samplingContext?.samplingStratum ?? "",
    eventGroup: row.eventGroup ?? "",
    provenance: [],
  };
  if (kind === "relation_pair")
    return {
      ...common,
      material: {
        a: {
          ...row.a,
          at: row.a?.publishedAt ?? null,
          firstParty: row.a?.firstParty ?? false,
          summary: row.a?.summary ?? null,
        },
        b: {
          ...row.b,
          at: row.b?.publishedAt ?? null,
          firstParty: row.b?.firstParty ?? false,
          summary: row.b?.summary ?? null,
        },
      },
    };
  const m = row.material ?? {};
  const facts = row.sourceFacts ?? {};
  const body = m.bodyOriginal || m.bodyZh || null;
  const isX = facts.sourceKind === "x_search";
  return {
    ...common,
    material: {
      id: `gold-${row.caseId}`,
      revision: 1,
      title: m.originalTitle || m.title,
      url: `https://example.invalid/${encodeURIComponent(row.caseId ?? "")}`,
      author: null,
      publishedAt: m.publishedAt ?? null,
      bodyText: isX ? null : body,
      excerpt: null,
      bodyStatus: "ok",
      xPost: isX ? { authorName: m.sourceName, handle: "", text: body ?? m.title } : null,
      media: [],
      source: {
        name: m.sourceName,
        kind: facts.sourceKind,
        tier: facts.sourceTier ?? "T2",
        firstParty: facts.firstParty ?? false,
      },
    },
  };
}
export function parseImport(kind: DatasetKind, text: string, format: "json" | "jsonl"): Case[] {
  let values: unknown[];
  if (format === "json") {
    let v: any;
    try {
      v = JSON.parse(text);
    } catch {
      invalid("无效 JSON");
    }
    if (v.format !== "calibration-dataset@1" || v.dataset?.kind !== kind || !Array.isArray(v.cases))
      invalid("模块 JSON 类型或格式不匹配");
    values = v.cases;
  } else {
    values = [];
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      if (!line.trim() || line.trim().startsWith("//")) continue;
      try {
        values.push(validateCase(kind, fromLegacy(kind, JSON.parse(line))));
      } catch (e) {
        invalid(`第 ${index + 1} 行：${(e as Error).message}`);
      }
    }
  }
  const parsed = values.map((v) => validateCase(kind, v));
  const ids = new Set<string>();
  const groups = new Map<string, string>();
  for (const c of parsed) {
    if (ids.has(c.caseId)) invalid(`重复 caseId：${c.caseId}`);
    ids.add(c.caseId);
    if (c.eventGroup) {
      if (groups.has(c.eventGroup) && groups.get(c.eventGroup) !== c.split) invalid("同事件分组跨 split");
      groups.set(c.eventGroup, c.split);
    }
  }
  if (!parsed.length) invalid("导入没有案例");
  return parsed;
}
export async function importCases(id: string, text: string, format: "json" | "jsonl", actor: string) {
  const d = await dataset(id);
  const parsed = parseImport(d.kind, text, format);
  await sql.begin(async (tx) => {
    await tx`SELECT id FROM calibration_datasets WHERE id=${id} FOR UPDATE`;
    const existing = await tx`SELECT data FROM calibration_cases WHERE dataset_id=${id}`;
    for (const c of parsed) {
      if (existing.some((r) => r.data.caseId === c.caseId)) conflict(`已有 caseId：${c.caseId}`);
      if (c.eventGroup && existing.some((r) => r.data.eventGroup === c.eventGroup && r.data.split !== c.split))
        conflict("事件分组跨 split");
    }
    for (const c of parsed)
      await tx`INSERT INTO calibration_cases (dataset_id,case_id,data) VALUES (${id},${c.caseId},${tx.json(c as any)})`;
  });
  await audit(actor, "calibration.import", `calibration-dataset:${id}`, `${parsed.length} 条`, null, null);
  return { count: parsed.length };
}
export async function exportCases(id: string, format: string) {
  const d = await dataset(id);
  const rows = await cases(id);
  if (format === "json") return { format: "calibration-dataset@1", dataset: d, cases: rows };
  return (
    rows
      .map((c) => {
        const samplingContext = { benchmarkSplit: c.split, samplingStratum: c.stratum };
        if (d.kind === "relation_pair") {
          const convert = (r: any) => ({
            title: r.title,
            source: r.source,
            firstParty: r.firstParty,
            publishedAt: r.at,
            summary: r.summary,
            frame: r.frame ?? null,
          });
          return JSON.stringify({
            caseId: c.caseId,
            a: convert(c.material.a),
            b: convert(c.material.b),
            gold: c.gold,
            samplingContext,
          });
        }
        const a = c.material;
        return JSON.stringify({
          caseId: c.caseId,
          material: {
            title: a.title,
            originalTitle: a.title,
            publishedAt: a.publishedAt,
            sourceName: a.source.name,
            bodyZh: a.translationZh ?? null,
            bodyOriginal: a.xPost?.text ?? a.bodyText ?? a.excerpt,
          },
          sourceFacts: { sourceKind: a.source.kind, sourceTier: a.source.tier, firstParty: a.source.firstParty },
          gold: c.gold,
          samplingContext,
        });
      })
      .join("\n") + "\n"
  );
}
