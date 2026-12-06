import { stub, pointModels, tag, Reply } from "../../../tests/setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import Fastify from "fastify";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { sql, closeDb } from "@aihot/backend/db";
import { config } from "@aihot/backend/config";
import { stopBoss, getBoss, retryReleasedReceiptJobs } from "@aihot/backend/jobs/queue";
import { judgeScores, normalizeAnalysis } from "@aihot/backend/editorial/analyze";
import { evaluateSelection, normalizeSelectionEvaluation } from "@aihot/backend/evaluation/execute";
import { completeReceipt, ReceiptUnknownError } from "@aihot/backend/providers/receipts";
import { releaseReceipt } from "@aihot/backend/operations/recover";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { promptText, promptBundle } from "@aihot/backend/editorial/prompts";
import module from "../server.ts";
import {
  saveDataset,
  saveCase,
  cases,
  parseImport,
  importCases,
  exportCases,
  material,
  deleteCase,
} from "../backend/samples.ts";
import { savePrompt, freezeCall, roots, hash } from "../backend/prompts.ts";
import { submitRun, getRun, comparable, continueRun, previewSamples } from "../backend/runs.ts";
import { executeRun, calibrationQueue } from "../backend/worker.ts";
import { executionSeconds, MAX_QUEUE_SECONDS, type Case, type Task, type Run } from "../contracts.ts";
const T = tag();
let responseMode = "normal";
let active = 0,
  maxActive = 0;
const bodies: any[] = [];
const provider = await stub(async (_hit, req) => {
  active++;
  maxActive = Math.max(active, maxActive);
  try {
    const body = JSON.parse(req.body);
    bodies.push(body);
    const system = body.messages[0].content;
    const user = body.messages.at(-1).content;
    if (responseMode === "refused") return new Reply(400, { error: { code: "1301", message: "contentFilter" } });
    if (responseMode === "invalid") return { choices: [{ message: { content: "not json" } }] };
    if (responseMode === "delay") await new Promise((resolve) => setTimeout(resolve, 30));
    const data = system.includes("attentionScore")
      ? { attentionScore: 80 }
      : system.includes("SAME_OCCURRENCE")
        ? { a: "A", b: "B", relation: "SAME_STORY", difference: "test", confidence: 0.9 }
        : { label: String(user).includes("BLOCK_FIXTURE") ? "BLOCK" : "PASS", reason: "test" };
    return {
      id: "fake",
      choices: [{ message: { content: JSON.stringify(data) } }],
      usage: { prompt_tokens: 10, completion_tokens: 4 },
    };
  } finally {
    active--;
  }
});
pointModels(provider.url, ["deepseek-flash"]);
const app = Fastify();
module.http!(app);
await app.ready();
after(async () => {
  await app.close();
  await provider.close();
  await stopBoss();
  await closeDb();
});
function single(caseId = tag(), tier = "T1", body = "足够的原文材料，发布模型新能力，提供可核查指标。"): Case {
  return {
    caseId,
    material: {
      id: `gold-${caseId}`,
      revision: 1,
      title: `Calibration ${caseId}`,
      url: "https://example.invalid/" + caseId,
      author: null,
      publishedAt: "2026-10-12T01:00:00Z",
      bodyText: body,
      excerpt: null,
      xPost: null,
      media: [],
      bodyStatus: "ok",
      source: { name: "Fixture", kind: "rss", tier, firstParty: tier === "T1" },
    },
    gold: { decision: "select" },
    provenance: [],
    notes: "SECRET_GOLD_NOTES",
    split: "development",
    stratum: "hard-case",
    eventGroup: "",
    version: 1,
  };
}
async function create(kind: "prefilter" | "selection" | "relation_pair" = "selection", sample?: Case[]) {
  const d = await saveDataset({ name: `Test ${tag()}`, kind, description: "regression" }, "test");
  for (const c of sample ?? [single()]) await saveCase(d.id, c, "test");
  return d;
}
function choice(promptId?: string) {
  return { model: "deepseek-flash", ...(promptId ? { promptId } : {}) };
}
function variants(n = 1) {
  return Array.from({ length: n }, (_, i) => ({
    name: "v" + i,
    prefilter: choice(),
    score: choice(),
    relation_pair: choice(),
  }));
}
async function submit(task: Task = "selection", samples?: Case[], n = 1) {
  const rows = samples ?? [single()];
  if (task === "prefilter") for (const c of rows) c.gold = { label: "PASS" };
  const d = await create(task === "score" ? "selection" : task, rows);
  const r = await submitRun({ name: "test", datasetId: d.id, task, variants: variants(n) }, "test", tag());
  return { d, r };
}
async function done(id: string) {
  await executeRun(id);
  return getRun(id);
}

test("two scores use their sum and evaluation keeps publication writing requirements", () => {
  assert.deepEqual(judgeScores([59, 61], 60), { score: 60, mean: 60, selected: true });
  assert.equal(judgeScores([59, 60], 60).selected, false);
  assert.equal(judgeScores([60, 61], 60).score, 60);
  const run: any = {
    prefilter: { label: "PASS", reason: "ok" },
    scores: { values: [80, 80], threshold: 60 },
    writing: null,
    structure: null,
  };
  assert.equal(normalizeAnalysis(run).selected, false);
  assert.equal(normalizeSelectionEvaluation(run, single().material as any).decision, "select");
});
test("Prompt versions render closed dependency bundles and do not mutate cached live files", async () => {
  const stages = roots();
  for (const root of Object.values(stages)) {
    assert.ok(root.system.length > 0);
    assert.ok(root.root in root.bundle);
  }
  assert.equal(stages.score.root, "selection-score");
  assert.ok(stages.score.bundle["selection-score"].includes("{{> item-types}}"));
  assert.equal(stages.score.bundle["item-types"], promptBundle("selection-score")["item-types"]);
  assert.ok(stages.score.system.includes(stages.score.bundle["item-types"]));
  const before = promptText("selection-score");
  const bundle = { ...promptBundle("selection-score"), "selection-score": before + "\n实验草稿 " + T };
  const p = await savePrompt({ stage: "score", name: "draft", bundle }, "test");
  assert.ok(p.system.includes("实验草稿"));
  assert.equal(promptText("selection-score"), before);
  await assert.rejects(
    savePrompt({ stage: "score", name: "bad", bundle: { ...bundle, "../escape": "x" } }, "test"),
    /允许编辑/,
  );
  await assert.rejects(
    savePrompt({ stage: "score", name: "bad", bundle: { "selection-score": "{{missing}}" } }, "test"),
    /no value/,
  );
  await assert.rejects(
    savePrompt({ stage: "score", name: "bad", bundle: { "selection-score": "{{> selection-score}}" } }, "test"),
    /cycle/,
  );
});
test("all-or-nothing imports, unique ids, timezone validation and lossless module roundtrip", async () => {
  const d = await create();
  const exported = await exportCases(d.id, "json");
  const parsed = parseImport("selection", JSON.stringify(exported), "json");
  assert.deepEqual(parsed, await cases(d.id));
  const newD = await saveDataset({ name: "import", kind: "selection" }, "test");
  await importCases(newD.id, JSON.stringify(exported), "json", "test");
  assert.deepEqual(await cases(newD.id), parsed);
  const text = (await exportCases(d.id, "jsonl")) as string;
  assert.equal(parseImport("selection", text, "jsonl")[0]!.gold?.decision, "select");
  await assert.rejects(importCases(newD.id, text + "{bad\n", "jsonl", "test"), /第 2 行/);
  assert.equal((await cases(newD.id)).length, 1);
  assert.throws(() => parseImport("selection", text + text, "jsonl"), /重复/);
  const raw = JSON.parse(text);
  raw.material.publishedAt = "2026-10-12T10:00:00";
  assert.throws(() => parseImport("selection", JSON.stringify(raw), "jsonl"), /时区/);
});
test("unlabelled and incompatible cases cannot enqueue paid evaluations", async () => {
  const c = single();
  c.gold = null;
  const d = await create("selection", [c]);
  const count = provider.hits();
  await assert.rejects(
    submitRun({ name: "x", datasetId: d.id, task: "selection", variants: variants() }, "test", tag()),
    /没有已标注/,
  );
  await assert.rejects(
    submitRun({ name: "x", datasetId: d.id, task: "prefilter", variants: variants() }, "test", tag()),
    /不兼容/,
  );
  assert.equal(provider.hits(), count);
});
test("same event cannot cross development and holdout; updates reject stale case versions", async () => {
  const a = single(),
    b = single();
  a.eventGroup = b.eventGroup = "same-story";
  b.split = "holdout";
  const d = await create("selection", [a]);
  await assert.rejects(saveCase(d.id, b, "test"), /横跨/);
  const changed = await saveCase(d.id, { ...a, notes: "changed" }, "test", true);
  assert.equal(changed.version, 2);
  await assert.rejects(saveCase(d.id, a, "test", true), /已被编辑/);
});
test("combined variants share prefilter and scoring, two scores stay independent; reruns reuse receipts", async () => {
  const { d, r } = await submit("selection", undefined, 2);
  const before = provider.hits();
  const originalModel = config.modelCallsEnabled;
  const out = await done(r.id);
  assert.equal(out.status, "completed");
  assert.equal(provider.hits() - before, 3);
  assert.equal(out.results!.length, 2);
  assert.ok(out.results!.every((x) => x.output.decision === "select"));
  const ids = out.results![0]!.receipt_ids;
  assert.equal(ids.length, 3);
  assert.notEqual(ids[1], ids[2]);
  assert.equal(out.summary.v1.newCalls + out.summary.v2.newCalls, 3);
  for (const body of bodies.slice(-3)) assert.ok(!JSON.stringify(body).includes("SECRET_GOLD_NOTES"));
  const next = await submitRun(
    { name: "reuse", datasetId: d.id, task: "selection", variants: variants() },
    "test",
    tag(),
  );
  await done(next.id);
  assert.equal(provider.hits() - before, 3);
  assert.equal(config.modelCallsEnabled, originalModel);
  const edited = { ...(await cases(d.id))[0]!, gold: { decision: "reject" }, notes: "later" };
  await saveCase(d.id, edited, "test", true);
  await deleteCase(d.id, edited.caseId, "test");
  assert.equal((await getRun(r.id)).snapshot.cases[0]!.gold?.decision, "select");
  await executeRun(r.id);
  assert.equal(provider.hits() - before, 3);
});
test("submission identity atomically returns the same run and job", async () => {
  const d = await create();
  const key = tag();
  const args = { name: "atomic", datasetId: d.id, task: "selection", variants: variants() };
  const [a, b] = await Promise.all([submitRun(args, "test", key), submitRun(args, "test", key)]);
  assert.equal(a.id, b.id);
  assert.equal(a.job_id, b.job_id);
  assert.equal((await sql`SELECT * FROM calibration_results WHERE run_id=${a.id}`).length, 1);
});
test("prefilter and independent score run the actual model path", async () => {
  const a = await submit("prefilter");
  const out = await done(a.r.id);
  assert.equal(out.results![0]!.output.prefilter.label, "PASS");
  assert.equal(out.summary.v1.coverage, 1);
  const b = await submit("score");
  const before = provider.hits();
  const score = await done(b.r.id);
  assert.equal(provider.hits() - before, 2);
  assert.equal(score.results![0]!.output.prefilter, null);
  assert.equal(score.results![0]!.output.decision, "select");
});
test("BLOCK is a completed rejection; absent material and refusal remain incomplete", async () => {
  const c = single();
  c.material.bodyText = "BLOCK_FIXTURE";
  c.gold = { decision: "reject" };
  const block = await submit("selection", [c]);
  const before = provider.hits();
  const out = await done(block.r.id);
  assert.equal(provider.hits() - before, 1);
  assert.equal(out.results![0]!.output.decision, "reject");
  const missing = single();
  missing.material.bodyText = null;
  const m = await submit("selection", [missing]);
  const incomplete = await done(m.r.id);
  assert.equal(incomplete.status, "completed_with_errors");
  assert.equal(incomplete.summary.v1.coverage, 0);
  const refuse = await submit("score");
  responseMode = "refused";
  try {
    const r = await done(refuse.r.id);
    assert.equal(r.status, "completed_with_errors");
    assert.equal(r.results![0]!.output.decision, null);
    assert.ok(r.results![0]!.receipt_ids.length);
  } finally {
    responseMode = "normal";
  }
});
test("relation pairs use confirmed snapshots and report confusion and per-class quality", async () => {
  const c = single();
  const report = {
    title: "Report " + tag(),
    source: "A",
    firstParty: true,
    at: null,
    summary: "Same story evidence",
    frame: null,
  };
  c.material = { a: report, b: { ...report, title: "Second " + tag() } };
  c.gold = { relation: "SAME_STORY" };
  const { r } = await submit("relation_pair", [c]);
  const out = await done(r.id);
  assert.equal(out.results![0]!.output.pair.relation, "SAME_STORY");
  assert.equal(out.summary.v1.confusionMatrix.SAME_STORY.SAME_STORY, 1);
  assert.equal(out.summary.v1.coverage, 1);
});
test("one failed shared request is durable across cases and retries", async () => {
  const a = single(),
    b = single();
  b.material = { ...a.material, id: "different" };
  const { r } = await submit("score", [a, b]);
  responseMode = "invalid";
  const before = provider.hits();
  try {
    const out = await done(r.id);
    assert.equal(out.status, "completed_with_errors");
    assert.equal(provider.hits() - before, 1);
    assert.equal(out.summary.v1.decisiveErrors, 2);
    await executeRun(r.id);
    assert.equal(provider.hits() - before, 1);
  } finally {
    responseMode = "normal";
  }
});
test("bounded concurrency drains in-flight requests on budget stop, then resumes only pending cases", async () => {
  const rows = Array.from({ length: 5 }, () => single());
  const { r } = await submit("score", rows);
  const [usage] =
    await sql`SELECT count(*)::int AS n FROM receipt_attempts WHERE service='deepseek' AND started_at>now()-interval '1 minute'`;
  const [budget] = await sql`SELECT * FROM budgets WHERE service='deepseek'`;
  await sql`UPDATE budgets SET per_minute=${usage.n + 1} WHERE service='deepseek'`;
  responseMode = "delay";
  maxActive = 0;
  try {
    await assert.rejects(executeRun(r.id), /Budget/);
    assert.equal(active, 0);
    assert.ok(maxActive <= 3);
    const waiting = await getRun(r.id);
    assert.equal(waiting.status, "waiting");
    assert.ok(waiting.results!.some((r) => r.status === "pending"));
  } finally {
    await sql`UPDATE budgets SET per_minute=${budget.per_minute} WHERE service='deepseek'`;
    responseMode = "normal";
  }
  await done(r.id);
  assert.equal((await getRun(r.id)).status, "completed");
});
test("config drift stops dispatch, differing materials or gold prevent overall comparison", async () => {
  const { r } = await submit("score");
  const saved = process.env.DEEPSEEK_BASE_URL;
  process.env.DEEPSEEK_BASE_URL = "http://127.0.0.1:1/v1";
  const before = provider.hits();
  try {
    await executeRun(r.id);
    assert.equal((await getRun(r.id)).status, "failed");
    assert.equal(provider.hits(), before);
  } finally {
    process.env.DEEPSEEK_BASE_URL = saved;
  }
  const other = await submit("score");
  assert.equal(comparable(await getRun(r.id), await getRun(other.r.id)), false);
});
test("content capture rejects stale material revisions without changing production content", async () => {
  const source = "calibration-" + T;
  await sql`INSERT INTO sources (id,name,kind,tier,participation_mode,next_fetch_at) VALUES (${source},'Calibration','rss','T1','editorial','2100-01-01')`;
  const { articleId } = await upsertMaterial({
    sourceId: source,
    url: "https://example.invalid/" + T,
    title: "Article " + T,
    bodyText: "body",
    bodyHtml: "<p>body</p>",
    bodyStatus: "ok",
    via: "fetch",
    publishedAt: new Date(),
  });
  const m = await material(articleId, 1);
  assert.equal(m.article.bodyText, "body");
  await assert.rejects(material(articleId, 2), /修订/);
  const d = await create();
  await saveCase(d.id, { ...single(), material: m.article, provenance: [m.provenance] }, "test");
  const [before] = await sql`SELECT count(*)::int AS n FROM analyses WHERE article_id=${articleId}`;
  const rr = await submitRun(
    { name: "isolation", datasetId: d.id, task: "selection", variants: variants() },
    "test",
    tag(),
  );
  await done(rr.id);
  const [after] = await sql`SELECT count(*)::int AS n FROM analyses WHERE article_id=${articleId}`;
  assert.equal(before.n, after.n);
});
test("all module endpoints enforce admin session and CSRF; read and editing never call a model", async () => {
  const old = config.devAdmin;
  const before = provider.hits();
  config.devAdmin = null;
  try {
    const denied = await app.inject({ url: "/api/admin/calibration" });
    assert.equal(denied.statusCode, 401);
  } finally {
    config.devAdmin = old;
  }
  config.devAdmin = { displayName: "test" } as any;
  try {
    const denied = await app.inject({
      method: "POST",
      url: "/api/admin/calibration/datasets",
      payload: { name: "api", kind: "selection" },
    });
    assert.equal(denied.statusCode, 403);
    const created = await app.inject({
      method: "POST",
      url: "/api/admin/calibration/datasets",
      headers: { "x-csrf-token": "dev" },
      payload: { name: "api", kind: "selection" },
    });
    assert.equal(created.statusCode, 200);
    const ws = await app.inject({ url: "/api/admin/calibration" });
    assert.equal(ws.statusCode, 200);
    assert.ok(!ws.body.includes("test-key"));
    assert.equal(provider.hits(), before);
  } finally {
    config.devAdmin = old;
  }
});

test("unknown receipt id survives queue failure, existing release wakes the same job and resumes without new identity", async () => {
  let disconnected = false;
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      if (!disconnected) {
        disconnected = true;
        res.socket!.destroy();
        return;
      }
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          choices: [{ message: { content: '{"attentionScore":80}' } }],
          usage: { prompt_tokens: 3, completion_tokens: 2 },
        }),
      );
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const saved = process.env.DEEPSEEK_BASE_URL;
  process.env.DEEPSEEK_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  try {
    const { r } = await submit("score");
    const boss = await getBoss();
    await boss.fetch(calibrationQueue.name, { batchSize: 100 });
    let unknown: ReceiptUnknownError | null = null;
    try {
      await executeRun(r.id);
    } catch (e) {
      assert.ok(e instanceof ReceiptUnknownError);
      unknown = e;
    }
    assert.ok(unknown);
    await sql`UPDATE pgboss.job SET retry_limit=0 WHERE id=${r.job_id!}`;
    await boss.fail(calibrationQueue.name, r.job_id!, unknown);
    const job = await boss.getJobById(calibrationQueue.name, r.job_id!);
    assert.equal(job!.state, "failed");
    assert.equal((job!.output as any).receiptId, unknown.receiptId);
    const partial = await getRun(r.id);
    assert.equal(partial.status, "waiting");
    assert.ok(partial.results![0]!.receipt_ids.includes(unknown.receiptId));
    assert.equal(partial.summary.v1?.newCalls ?? partial.results![0]!.new_calls, 1);
    await releaseReceipt(unknown.receiptId, { billed: false, note: "test release" }, "test");
    assert.ok((await retryReleasedReceiptJobs()) >= 1);
    await boss.fetch(calibrationQueue.name, { batchSize: 100 });
    await executeRun(r.id);
    await boss.complete(calibrationQueue.name, r.job_id!);
    const complete = await getRun(r.id);
    assert.equal(complete.status, "completed");
    assert.equal(complete.results![0]!.receipt_ids.length, 2);
    assert.equal(complete.summary.v1.newCalls, 3);
    assert.equal(complete.summary.v1.receiptAttempts, 3);
  } finally {
    process.env.DEEPSEEK_BASE_URL = saved;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("preview excludes unlabelled and unscorable samples before calls; default combined run fits queue platform limits", async () => {
  const missing = single(),
    pending = single(),
    valid = single();
  missing.material.bodyText = null;
  pending.gold = null;
  const d = await create("selection", [missing, pending, valid]);
  const before = provider.hits();
  const p = await previewSamples(d.id, { task: "score", split: "development", n: 200, seed: 7 });
  assert.equal(p.qualified, 1);
  assert.equal(p.ineligible, 1);
  assert.equal(p.unlabelled, 1);
  assert.equal(provider.hits(), before);
  assert.ok(executionSeconds("selection", 200, 2) < MAX_QUEUE_SECONDS);
  assert.ok(executionSeconds("selection", 2000, 8) > MAX_QUEUE_SECONDS);
});
test("same scoring input uses each source tier threshold independently", async () => {
  const a = single(),
    b = single();
  b.material = { ...a.material, source: { ...a.material.source, tier: "T2" } };
  const d = await create("selection", [a, b]);
  const r = await submitRun({ name: "tiers", datasetId: d.id, task: "score", variants: variants() }, "test", tag());
  await sql`UPDATE calibration_runs SET snapshot=jsonb_set(snapshot,'{thresholds,T2}','90') WHERE id=${r.id}`;
  const before = provider.hits();
  const out = await done(r.id);
  assert.equal(provider.hits() - before, 2);
  assert.equal(out.results!.find((r) => r.case_id === a.caseId)!.output.decision, "select");
  assert.equal(out.results!.find((r) => r.case_id === b.caseId)!.output.decision, "reject");
});
test("duplicate worker delivery preserves terminal results and paid identities", async () => {
  const { r } = await submit("score");
  const before = provider.hits();
  responseMode = "delay";
  try {
    await Promise.allSettled([executeRun(r.id), executeRun(r.id)]);
    const final = await getRun(r.id);
    assert.equal(final.status, "completed");
    assert.equal(provider.hits() - before, 2);
    assert.equal(final.results![0]!.status, "completed");
  } finally {
    responseMode = "normal";
  }
});
