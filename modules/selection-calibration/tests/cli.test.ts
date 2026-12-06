import { stub, pointModels, tag } from "../../../tests/setup.ts";
import assert from "node:assert/strict";
import { test, after } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, writeFileSync, readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { closeDb } from "@aihot/backend/db";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { REPO_ROOT } from "@aihot/backend/config";
import { saveDataset, saveCase, parseImport } from "../backend/samples.ts";
import { submitRun, getRun } from "../backend/runs.ts";
import { executeRun } from "../backend/worker.ts";
const provider = await stub((_hit, req) => {
  const body = JSON.parse(req.body);
  const data = body.messages[0].content.includes("attentionScore")
    ? { attentionScore: 80 }
    : { label: "PASS", reason: "fixture" };
  return {
    choices: [{ message: { content: JSON.stringify(data) } }],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  };
});
pointModels(provider.url, ["deepseek-flash"]);
after(async () => {
  await provider.close();
  await stopBoss();
  await closeDb();
});
test("real selection CLI and worker return the same corrected decisions and quality metrics on the local provider", async () => {
  const caseId = "cli-" + tag();
  const text =
    JSON.stringify({
      caseId,
      material: {
        title: "机器人评测 " + caseId,
        originalTitle: null,
        publishedAt: "2026-10-12T08:00:00Z",
        sourceName: "Fixture",
        bodyZh: null,
        bodyOriginal: "机器人新能力的完整材料，公布可核验测试结果。",
      },
      sourceFacts: { sourceKind: "rss", sourceTier: "T1", firstParty: true },
      gold: { decision: "select" },
      samplingContext: { benchmarkSplit: "development" },
    }) + "\n";
  const dir = mkdtempSync(path.join(tmpdir(), "calibration-cli-"));
  const gold = path.join(dir, "gold.jsonl");
  writeFileSync(gold, text);
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "scripts/eval-selection.ts",
      "--gold",
      gold,
      "--models",
      "deepseek-flash",
      "--split",
      "development",
      "--n",
      "1",
      "--no-import",
    ],
    { cwd: REPO_ROOT, env: { ...process.env, PREFILTER_MODEL: "deepseek-flash" }, timeout: 30000 },
  );
  const reportPath = /^report: (.+)$/m.exec(stdout)?.[1];
  assert.ok(reportPath);
  const cli = JSON.parse(readFileSync(reportPath, "utf8"));
  unlinkSync(reportPath);
  const d = await saveDataset({ name: "CLI parity", kind: "selection" }, "test");
  await saveCase(d.id, parseImport("selection", text, "jsonl")[0], "test");
  const choice = { model: "deepseek-flash" };
  const r = await submitRun(
    {
      name: "CLI parity",
      datasetId: d.id,
      task: "selection",
      variants: [{ name: "baseline", prefilter: choice, score: choice }],
    },
    "test",
    tag(),
  );
  await executeRun(r.id);
  const out = await getRun(r.id);
  assert.equal(cli.models["deepseek-flash"].cases[0].decision, "select");
  assert.equal(out.results![0]!.output.decision, "select");
  for (const key of [
    "n",
    "decisive",
    "decisiveGold",
    "tp",
    "fp",
    "fn",
    "tn",
    "coverage",
    "accuracy",
    "completeAccuracy",
    "precision",
    "recall",
    "f1",
  ])
    assert.equal(out.summary.v1[key], cli.models["deepseek-flash"].summary[key], key);
  assert.equal(cli.meta.evaluatorVersion, out.snapshot.evaluatorVersion);
  assert.equal(provider.hits(), 6);
});
