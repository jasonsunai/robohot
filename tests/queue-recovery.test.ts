import "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { config } from "@aihot/backend/config";
import { getBoss, enqueue, QUEUES, stopBoss } from "@aihot/backend/jobs/queue";

after(async () => { await stopBoss(); const { closeDb } = await import("@aihot/backend/db"); await closeDb(); });

test("a failed first database connection does not poison all later queue requests", async () => {
  const original = config.databaseUrl;
  const missing = new URL(original);
  missing.pathname = "/aihot_missing_queue_recovery_test";
  config.databaseUrl = missing.toString();
  try {
    await assert.rejects(getBoss(), /does not exist/);
  } finally {
    config.databaseUrl = original;
  }
  const boss = await getBoss();
  const id = await enqueue(QUEUES.analyze, { articleId: "recovered" });
  assert.ok(id);
  assert.equal((await boss.getJobById<{ articleId: string }>(QUEUES.analyze, id))?.data.articleId, "recovered");
});

test("a budget pause is recorded as skipped and preserves the thrown error", async () => {
  const { recordRun } = await import("@aihot/backend/jobs/queue");
  const { BudgetExceededError } = await import("@aihot/backend/providers/receipts");
  const { sql } = await import("@aihot/backend/db");
  const error = new BudgetExceededError("test", "day", 60);
  await assert.rejects(recordRun("budget-fixture", async () => { throw error; }), value => value === error);
  const [row] = await sql`SELECT status FROM job_runs WHERE job='budget-fixture' ORDER BY id DESC LIMIT 1`;
  assert.equal(row!.status, "skipped");
});
