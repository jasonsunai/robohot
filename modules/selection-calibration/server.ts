import { z } from "zod";
import { sql } from "@aihot/backend/db";
import { defineServerModule } from "@aihot/backend/modules";
import { MODELS } from "@aihot/backend/providers/llm";
import { modelFor } from "@aihot/backend/editorial/models";
import { adminHandler } from "../../apps/api/src/routes/admin-auth.ts";
import {
  listDatasets,
  cases,
  saveDataset,
  deleteDataset,
  saveCase,
  deleteCase,
  importCases,
  exportCases,
  material,
  searchArticles,
} from "./backend/samples.ts";
import { roots, savePrompt, validateBundle } from "./backend/prompts.ts";
import { submitRun, getRun, continueRun, previewSamples } from "./backend/runs.ts";
import { calibrationQueue, summarize } from "./backend/worker.ts";
import { compareRuns, selectBenchReport, promptExport } from "./backend/reports.ts";
import type { Workspace, PromptVersion, RunListItem } from "./contracts.ts";

const base = "/api/admin/calibration";
const param = (req: any, k: string) => String(req.params[k]);
const query = (req: any) => req.query as Record<string, string>;
export default defineServerModule({
  name: "selection-calibration",
  queues: [calibrationQueue],
  http(app) {
    app.get(
      base,
      adminHandler(async (): Promise<Workspace> => {
        const prompts = await sql<
          PromptVersion[]
        >`SELECT id,stage,name,bundle,base_hashes AS "baseHashes",hash,system,created_by,created_at FROM calibration_prompt_versions ORDER BY created_at DESC`;
        const runs = await sql<
          RunListItem[]
        >`SELECT id,name,task,status,summary,error,created_by,created_at,jsonb_array_length(snapshot->'cases')::int AS "caseCount",jsonb_array_length(snapshot->'variants')::int AS "variantCount" FROM calibration_runs ORDER BY created_at DESC LIMIT 100`;
        const defaults = {
          prefilter: await modelFor("prefilter"),
          score: await modelFor("score"),
          relation_pair: await modelFor("groupReview"),
        };
        return { datasets: await listDatasets(), prompts, runs, models: Object.keys(MODELS), defaults, roots: roots() };
      }),
    );
    app.get(
      base + "/datasets/:id/preview",
      adminHandler(async (req) => {
        const q = query(req);
        return previewSamples(param(req, "id"), { task: q.task, split: q.split, n: Number(q.n), seed: Number(q.seed) });
      }),
    );
    app.post(
      base + "/datasets",
      adminHandler(async (req, _reply, a) => saveDataset(req.body, a.name)),
    );
    app.patch(
      base + "/datasets/:id",
      adminHandler(async (req, _reply, a) => saveDataset(req.body, a.name, param(req, "id"))),
    );
    app.delete(
      base + "/datasets/:id",
      adminHandler(async (req, _reply, a) => deleteDataset(param(req, "id"), a.name)),
    );
    app.get(
      base + "/datasets/:id/cases",
      adminHandler(async (req) => cases(param(req, "id"))),
    );
    app.post(
      base + "/datasets/:id/cases",
      adminHandler(async (req, _reply, a) => saveCase(param(req, "id"), req.body, a.name)),
    );
    app.put(
      base + "/datasets/:id/cases/:caseId",
      adminHandler(async (req, _reply, a) => {
        const body = z.object({ caseId: z.string() }).passthrough().parse(req.body);
        if (body.caseId !== param(req, "caseId"))
          throw Object.assign(new Error("案例 ID 不可更改"), { statusCode: 400 });
        return saveCase(param(req, "id"), req.body, a.name, true);
      }),
    );
    app.delete(
      base + "/datasets/:id/cases/:caseId",
      adminHandler(async (req, _reply, a) => deleteCase(param(req, "id"), param(req, "caseId"), a.name)),
    );
    app.post(
      base + "/datasets/:id/import",
      { bodyLimit: 20 * 1024 * 1024 },
      adminHandler(async (req, _reply, a) => {
        const b = z
          .object({ text: z.string().max(20 * 1024 * 1024), format: z.enum(["json", "jsonl"]) })
          .parse(req.body);
        return importCases(param(req, "id"), b.text, b.format, a.name);
      }),
    );
    app.get(
      base + "/datasets/:id/export",
      adminHandler(async (req, reply) => {
        const format = z.enum(["json", "jsonl"]).parse(query(req).format ?? "json");
        reply.header("Content-Disposition", `attachment; filename="calibration-${param(req, "id")}.${format}"`);
        if (format === "jsonl") reply.type("application/x-ndjson");
        return exportCases(param(req, "id"), format);
      }),
    );
    app.get(
      base + "/material/:id",
      adminHandler(async (req) =>
        material(
          param(req, "id"),
          query(req).revision ? z.coerce.number().int().positive().parse(query(req).revision) : undefined,
        ),
      ),
    );
    app.get(
      base + "/articles",
      adminHandler(async (req) => searchArticles(query(req).q ?? "")),
    );
    app.post(
      base + "/prompts/preview",
      adminHandler(async (req) => {
        const b = z
          .object({ stage: z.enum(["prefilter", "score", "relation_pair"]), bundle: z.record(z.string(), z.string()) })
          .parse(req.body);
        return validateBundle(b.stage, b.bundle);
      }),
    );
    app.post(
      base + "/prompts",
      adminHandler(async (req, _reply, a) => savePrompt(req.body, a.name)),
    );
    app.post(
      base + "/runs",
      adminHandler(async (req, _reply, a) =>
        submitRun(req.body, a.name, z.string().min(1).max(200).parse(req.headers["idempotency-key"])),
      ),
    );
    app.get(
      base + "/runs/:id",
      adminHandler(async (req) => {
        const r = await getRun(param(req, "id"));
        if (["queued", "running", "waiting"].includes(r.status)) r.summary = await summarize(r, r.results!);
        return r;
      }),
    );
    app.post(
      base + "/runs/:id/continue",
      adminHandler(async (req, _reply, a) => continueRun(param(req, "id"), a.name)),
    );
    app.get(
      base + "/runs/:id/export",
      adminHandler(async (req, reply) => {
        const format = z.enum(["snapshot", "selectbench", "prompts"]).parse(query(req).format ?? "snapshot");
        const r = await getRun(param(req, "id"));
        reply.header("Content-Disposition", `attachment; filename="calibration-${r.id}-${format}.json"`);
        return format === "selectbench" ? selectBenchReport(r) : format === "prompts" ? promptExport(r) : r;
      }),
    );
    app.get(
      base + "/receipts/:id",
      adminHandler(async (req) => {
        const id = z.coerce.number().int().positive().parse(param(req, "id"));
        const [receipt] =
          await sql`SELECT id,status,service,model,purpose,subject,request,usage,cost,currency,attempts,error,created_at,received_at,completed_at FROM receipts WHERE id=${id}`;
        if (!receipt) return { receipt: null, attempts: [] };
        const attempts =
          await sql`SELECT id,attempt,status,origin,usage,cost,currency,latency_ms,error,started_at,finished_at FROM receipt_attempts WHERE receipt_id=${id} ORDER BY attempt`;
        return { receipt, attempts };
      }),
    );
    app.get(
      base + "/compare",
      adminHandler(async (req) => compareRuns(z.uuid().parse(query(req).a), z.uuid().parse(query(req).b))),
    );
  },
});
