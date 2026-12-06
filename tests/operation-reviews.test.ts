import "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { sql, closeDb } from "@aihot/backend/db";
import { getBoss, stopBoss } from "@aihot/backend/jobs/queue";
import { reviewOperation } from "@aihot/backend/operations/reviews";
import { autoReleaseUnknownReceipts } from "@aihot/backend/operations/recover";
import { navCounts } from "@aihot/backend/admin/navigation";
import { runsOverview } from "@aihot/backend/admin/runs";
import { Conflict } from "@aihot/backend/audit";

after(async () => { await stopBoss(); await closeDb(); });

test("reviewing an unknown receipt clears attention without releasing it; a changed result needs a new review", async () => {
  await getBoss();
  const [r] = await sql<{ id: number }[]>`INSERT INTO receipts (logical_key, service, purpose, status, updated_at)
    VALUES ('review-unknown', 'llm', 'score_article', 'unknown', now() - interval '2 hours') RETURNING id`;
  const before = (await navCounts()).runs!;
  const issue = (await runsOverview()).receipts.issues.find((x) => x.id === r!.id)!;
  assert.equal(issue.review.completed, null);
  const input = { ...issue.review, note: "已检查，保留未知结果，不重试" };
  await assert.rejects(reviewOperation({ ...input, note: " " }, "reviewer"));
  assert.equal((await navCounts()).runs, before);
  await reviewOperation(input, "reviewer");
  assert.equal((await navCounts()).runs, before - 1);
  const checked = (await runsOverview()).receipts.issues.find((x) => x.id === r!.id)!;
  assert.equal(checked.status, "unknown");
  assert.equal(checked.review.completed?.actor, "reviewer");
  assert.equal(checked.review.completed?.note, input.note);
  assert.deepEqual(await autoReleaseUnknownReceipts(), { released: 0, requeued: 0 });
  const [unchanged] = await sql`SELECT status, attempts FROM receipts WHERE id = ${r!.id}`;
  assert.equal(unchanged!.status, "unknown");
  assert.equal(unchanged!.attempts, 0);
  await sql`UPDATE receipts SET updated_at = updated_at + interval '0.000001 seconds' WHERE id = ${r!.id}`;
  assert.equal((await navCounts()).runs, before, "even a sub-millisecond version change invalidates the acknowledgement");
  await assert.rejects(reviewOperation(input, "reviewer"), Conflict);
  await sql`UPDATE receipts SET status = 'completed', updated_at = now() WHERE id = ${r!.id}`;
  const changed = { ...input, version: `completed:wrong` };
  await assert.rejects(reviewOperation(changed, "reviewer"), Conflict);
});

test("failed receipts, deliveries, scheduled runs and queue failures support durable reviews without changing their outcomes", async () => {
  const boss = await getBoss();
  await boss.createQueue("cron.review.fixture");
  await boss.schedule("cron.review.fixture", "0 0 1 1 *");
  const queueId = await boss.send("cron.review.fixture", {}, { startAfter: "2099-01-01" });
  await sql`UPDATE pgboss.job SET state = 'failed', completed_on = now(), output = '{"message":"complete queue error"}'::jsonb WHERE id = ${queueId}`;
  const [job] = await sql<{ id: number }[]>`INSERT INTO job_runs (job, status, finished_at, error)
    VALUES ('review.fixture', 'failed', now(), 'complete scheduled error') RETURNING id`;
  const [receipt] = await sql<{ id: number }[]>`INSERT INTO receipts (logical_key, service, purpose, status, error)
    VALUES ('review-failed', 'llm', 'score_article', 'failed', 'complete receipt error') RETURNING id`;
  await sql`INSERT INTO notify_targets (key, purpose, kind, enabled) VALUES ('review.fixture', 'content', 'log', false)`;
  const [delivery] = await sql<{ id: number }[]>`INSERT INTO deliveries (target_key, subject_kind, subject_id, dedupe_key, status)
    VALUES ('review.fixture', 'selected', 'fixture', 'review-fixture', 'failed') RETURNING id`;
  const overview = await runsOverview();
  const reviews = [
    overview.jobs.find((x) => x.job === 'review.fixture')!.review,
    overview.failedJobs.find((x) => x.name === 'cron.review.fixture')!.review,
    overview.receipts.issues.find((x) => x.id === receipt!.id)!.review,
    overview.deliveries.find((x) => x.id === delivery!.id)!.review,
  ];
  for (const review of reviews) await reviewOperation({ ...review, note: "已查看，等待修复" }, "reviewer");
  const checked = await runsOverview();
  assert.equal(checked.jobs.find((x) => x.job === 'review.fixture')!.status, 'failed');
  assert.equal(checked.jobs.find((x) => x.job === 'review.fixture')!.review.completed?.note, "已查看，等待修复");
  assert.equal(checked.failedJobs.find((x) => x.name === 'cron.review.fixture')!.review.completed?.actor, "reviewer");
  assert.equal(checked.receipts.issues.find((x) => x.id === receipt!.id)!.review.completed?.actor, "reviewer");
  assert.equal(checked.deliveries.find((x) => x.id === delivery!.id)!.status, 'failed');
  await sql`INSERT INTO job_runs (job, status, finished_at, error) VALUES ('review.fixture', 'failed', now(), 'new failure')`;
  assert.equal((await runsOverview()).jobs.find((x) => x.job === 'review.fixture')!.review.completed, null);
  const audits = await sql`SELECT * FROM audit_log WHERE action = 'operation.review' AND subject = ${`operation:job:${job!.id}`}`;
  assert.equal(audits.length, 1, "the old run retains its review");
});
