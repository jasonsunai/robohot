import assert from "node:assert/strict";
import { createServer } from "node:http";
import { before, after, test } from "node:test";
import { chromium, expect, type Browser } from "@playwright/test";
import { startWebServer, type WebServer } from "./web-server.ts";
import type { Workspace, Case, Run } from "../../../modules/selection-calibration/contracts.ts";
const id = "a0000000-0000-4000-8000-000000000001",
  runId = "b0000000-0000-4000-8000-000000000001";
const material = {
  id: "article-fixture",
  revision: 1,
  title: "校准测试材料",
  url: "https://example.invalid",
  author: null,
  publishedAt: null,
  bodyText: "固定原文材料",
  excerpt: null,
  xPost: null,
  media: [],
  source: { name: "Fixture", kind: "rss", tier: "T1", firstParty: true },
};
let cases: Case[] = [];
let sent: any = null;
let promptSaved = 0;
const writes: any[] = [];
const root = {
  system: "system",
  version: "v1",
  baseHashes: {},
  affected: {},
};
const ws: Workspace = {
  datasets: [
    {
      id,
      name: "回归样本",
      kind: "selection",
      description: "人工回归检查",
      created_by: "fixture",
      created_at: "2026-10-12",
      count: 0,
      labelled: 0,
    },
  ],
  prompts: [],
  runs: [],
  models: ["default", "candidate"],
  defaults: { prefilter: "default", score: "default", relation_pair: "default" },
  roots: {
    prefilter: { ...root, root: "prefilter", bundle: { prefilter: "prefilter template" } },
    score: {
      ...root,
      root: "selection-score",
      bundle: { "item-types": "type definitions", "selection-score": "score template\n{{> item-types}}" },
    },
    relation_pair: { ...root, root: "group-pair", bundle: { "group-pair": "pair template" } },
  },
};
const result = (body: any): Run => ({
  id: runId,
  name: body.name,
  task: body.task,
  status: "completed",
  job_id: null,
  snapshot: {
    cases: structuredClone(cases),
    variants: body.variants.map((v: any, i: number) => ({ id: "v" + (i + 1), name: v.name, calls: {} })),
    thresholds: { T1: 60 },
    seed: 7,
    evaluatorVersion: "selection-calibration@1",
    comparisonHash: "same",
    excluded: 0,
    split: "development",
  },
  summary: Object.fromEntries(
    body.variants.map((v: any, i: number) => [
      "v" + (i + 1),
      {
        name: v.name,
        n: 1,
        decisive: 1,
        decisiveGold: 1,
        coverage: 1,
        accuracy: 1,
        completeAccuracy: 1,
        f1: 1,
        tp: 1,
        fp: 0,
        fn: 0,
        tn: 0,
        completed: 1,
        total: 1,
        newCalls: 3,
        reused: 0,
      },
    ]),
  ),
  created_by: "fixture",
  created_at: "2026-10-12T08:00:00Z",
  error: null,
  results: body.variants.map((v: any, i: number) => ({
    run_id: runId,
    variant_id: "v" + (i + 1),
    case_id: cases[0].caseId,
    status: "completed",
    input: { score: { system: "score", user: "material only", hash: "x" } },
    output: { decision: "select", scores: { values: [80, 80] }, mean: 80, score: 80 },
    receipt_ids: [1, 2, 3],
    reused: 0,
    new_calls: 3,
    error: null,
  })),
});
let record: Run | null = null;
const api = createServer((req, res) => {
  const url = new URL(req.url!, "http://local");
  const path = url.pathname;
  res.setHeader("content-type", "application/json");
  const send = (v: unknown) => res.end(JSON.stringify(v));
  if (req.method === "GET") {
    if (path === "/api/health") return send({});
    if (path === "/api/site/meta") return send({});
    if (path === "/api/admin/me") return send({ name: "Fixture", csrf: "fixture-csrf", dev: true });
    if (path === "/api/admin/nav-counts") return send({});
    if (path === "/api/admin/calibration") return send(ws);
    if (path.endsWith("/preview"))
      return send({
        scoped: cases.length,
        labelled: cases.filter((c) => c.gold).length,
        either: 0,
        unlabelled: cases.filter((c) => !c.gold).length,
        ineligible: 0,
        qualified: cases.filter((c) => c.gold).length,
      });
    if (path.endsWith("/cases")) return send(cases);
    if (path.includes("/material/"))
      return send({
        article: material,
        report: { title: material.title, summary: "固定摘要", source: "Fixture", firstParty: true, at: null },
        provenance: { id: material.id, revision: 1, analysisId: 4 },
      });
    if (path === "/api/admin/content/article-fixture")
      return send({
        article: {
          id: material.id,
          title: material.title,
          url: material.url,
          source_id: "source",
          source_name: "Fixture",
          source_kind: "rss",
          tier: "T1",
          revision: 1,
          body_status: "ok",
          processing_state: "complete",
          grouping_status: "pending",
          discovered_at: "2026-10-12",
          timeline_at: "2026-10-12",
        },
        publication: null,
        override: null,
        membership: [],
        discoveries: [],
        revisions: [],
        analyses: [],
        receipts: [],
        translations: [],
        grouping: [],
        seo: null,
        deliveries: [],
        audit: [],
        facts: [],
        ledger: [],
        decisions: [],
        history: [],
      });
    if (path.includes("/runs/")) return send({ ...record, jobState: "completed" });
    res.statusCode = 404;
    return send({ detail: "missing " + path });
  }
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    assert.equal(req.headers["x-csrf-token"], "fixture-csrf");
    const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
    writes.push({ path, body });
    if (path.endsWith("/cases")) {
      cases.push(body);
      ws.datasets[0].count = cases.length;
      return send(body);
    }
    if (path.includes("/cases/")) {
      cases = cases.map((c) => (c.caseId === body.caseId ? { ...body, version: c.version + 1 } : c));
      ws.datasets[0].labelled = cases.filter((c) => c.gold).length;
      return send(body);
    }
    if (path.endsWith("/prompts/preview")) return send({ system: "Rendered draft" });
    if (path.endsWith("/prompts")) {
      promptSaved++;
      const p = {
        id: "c0000000-0000-4000-8000-000000000001",
        ...body,
        system: "Rendered draft",
        hash: "draft@1",
        created_by: "fixture",
        created_at: "2026-10-12",
      };
      ws.prompts.push(p);
      return send(p);
    }
    if (path.endsWith("/runs")) {
      sent = body;
      record = result(body);
      ws.runs.push({ ...record, caseCount: cases.length, variantCount: record.snapshot.variants.length });
      return send(record);
    }
    res.statusCode = 404;
    send({ detail: "missing" });
  });
});
let web: WebServer, browser: Browser;
before(async () => {
  web = await startWebServer(api);
  browser = await chromium.launch({ headless: true });
});
after(async () => {
  await browser?.close();
  await web?.stop();
});
test("administrator collects and labels a sample, saves a prompt draft, runs explicit variants and reads frozen history", async () => {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto(web.origin + "/admin/content/article-fixture");
    await page.getByRole("button", { name: "添加到样本集", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "添加到样本集" });
    await expect(dialog).toBeVisible();
    await dialog.locator("select").first().selectOption(id);
    await expect(dialog.locator('input[value="校准测试材料"]')).toBeVisible();
    await dialog.getByRole("button", { name: "添加", exact: true }).click();
    await expect(dialog).toBeHidden();
    assert.equal(cases.length, 1);
    assert.equal(cases[0].gold, null);
    await page.goto(web.origin + "/admin/calibration");
    await page.getByLabel("选择样本集").selectOption(id);
    await page.getByRole("button", { name: "校准测试材料", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "编辑与标注样本" });
    await edit.locator("select").first().selectOption("select");
    await edit.getByRole("button", { name: "保存", exact: true }).click();
    await expect(edit).toBeHidden();
    assert.equal((cases[0] as Case).gold?.decision, "select");
    await page.getByRole("button", { name: "Prompt", exact: true }).click();
    const mainFile = page.getByRole("button", { name: "selection-score.md（主文件）", exact: true });
    const includedFile = page.getByRole("button", { name: "item-types.md（引用文件）", exact: true });
    await expect(mainFile).toBeVisible();
    await expect(includedFile).toBeVisible();
    await expect(mainFile).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Prompt 正文")).toHaveValue("score template\n{{> item-types}}");
    await includedFile.click();
    await expect(page.getByLabel("Prompt 正文")).toHaveValue("type definitions");
    await page.getByLabel("Prompt 正文").fill("candidate type definitions");
    await mainFile.click();
    await page.getByLabel("Prompt 正文").fill("candidate prompt\n{{> item-types}}");
    await page.getByRole("button", { name: "保存版本", exact: true }).click();
    await expect(page.getByText(/已保存版本/).first()).toBeVisible();
    assert.equal(promptSaved, 1);
    assert.equal(ws.roots.score.bundle["selection-score"], "score template\n{{> item-types}}");
    assert.equal(ws.roots.score.bundle["item-types"], "type definitions");
    assert.deepEqual(ws.prompts[0].bundle, {
      "item-types": "candidate type definitions",
      "selection-score": "candidate prompt\n{{> item-types}}",
    });
    await page.getByRole("button", { name: /候选草稿.*draft@1/ }).click();
    await expect(page.getByRole("button", { name: "selection-score.md（主文件）（已改）", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Prompt 正文")).toHaveValue("candidate prompt\n{{> item-types}}");
    for (const [stage, file, body] of [
      ["prefilter", "prefilter.md（主文件）", "prefilter template"],
      ["relation_pair", "group-pair.md（主文件）", "pair template"],
      ["score", "selection-score.md（主文件）", "score template\n{{> item-types}}"],
    ]) {
      await page.getByLabel("Prompt 阶段").selectOption(stage);
      await expect(page.getByRole("button", { name: file, exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByLabel("Prompt 正文")).toHaveValue(body);
    }
    await page.getByRole("button", { name: "运行", exact: true }).click();
    await page.locator("select").nth(1).selectOption(id);
    await expect(page.getByRole("button", { name: "固定配置并运行" })).toBeEnabled();
    await page.getByRole("button", { name: "固定配置并运行" }).click();
    await expect(page.getByText("基线与候选 · 已完成", { exact: true })).toBeVisible();
    assert.equal(sent.task, "selection");
    assert.ok(sent.variants[0].prefilter && sent.variants[0].score);
    await page
      .getByRole("button", { name: /校准测试材料/ })
      .last()
      .click();
    await expect(page.getByText("实际模型输入与哈希").first()).toBeVisible();
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});
