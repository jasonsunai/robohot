import { gate, stub, tag } from "./setup.ts";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { after, before, test } from "node:test";
import { config } from "@aihot/backend/config";
import { closeDb, sql } from "@aihot/backend/db";
import { getBoss, QUEUES, stopBoss } from "@aihot/backend/jobs/queue";
import { BudgetExceededError } from "@aihot/backend/providers/receipts";
import type { MpPost } from "@aihot/backend/providers/dajiala";
import { checkMpAccount, scheduleMpReconcile } from "@aihot/backend/sources/mp";

const T = tag();
const lists = new Map<string, MpPost[]>();
let listCalls = 0;
let bodyCalls = 0;
let listError = false;
let listGate: ReturnType<typeof gate> | null = null;
let listStarted: ReturnType<typeof gate> | null = null;
const provider = await stub(async (_hit, req) => {
  if (req.url.startsWith("/fbmain/monitor/v3/post_history")) {
    listCalls += 1;
    listStarted?.open(undefined);
    await listGate?.promise;
    if (listError) return { code: 20001, msg: "余额不足" };
    const { ghid } = JSON.parse(req.body) as { ghid: string };
    return { code: 0, data: lists.get(ghid) ?? [], cost_money: 0.14, remain_money: 100 };
  }
  bodyCalls += 1;
  return { code: 0, content: "<p>测试正文</p>", cost_money: 0.03 };
});
process.env.DAJIALA_BASE_URL = provider.url;
process.env.DAJIALA_KEY = "test-key";
config.allowPrivateNetworkFetch = true;

async function source(label: string, count: number) {
  const id = `mp-progress-${T}-${label}`;
  const posts = Array.from({ length: count }, (_, i): MpPost => ({
    position: i + 1, url: `https://mp.weixin.qq.com/s/${id}-${i}`, title: `${id} article ${i}`,
    post_time: Math.floor(Date.now() / 1000) - 3600 - i, sn: `${id}-${i}`, digest: "摘要",
  }));
  lists.set(id, posts);
  await sql`INSERT INTO sources (id, name, kind, config, tier, participation_mode, interval_minutes)
    VALUES (${id}, ${id}, 'mp_account', ${sql.json({ ghid: id })}, 'T1', 'editorial', 720)`;
  return { id, posts };
}

async function state(id: string) {
  const [row] = await sql<{ cursor: { lastCheckedAt?: string; pendingPosts?: { post: MpPost; firstCheck: boolean; discoveredAt: string }[]; pendingBodyRetryAt?: string }; next_fetch_at: Date }[]>`
    SELECT cursor, next_fetch_at FROM sources WHERE id = ${id}`;
  return row!;
}

async function budget() {
  await sql`UPDATE budgets SET per_minute=10000, per_hour=100000, per_day=1000000 WHERE service='dajiala'`;
}

before(budget);
after(async () => { await provider.close(); await stopBoss(); await closeDb(); });

for (const window of ["minute", "hour", "day"] as const) test(`a ${window} body budget interruption resumes without another paid list`, async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { id } = await source(`budget-${window}`, 3);
  const [used] = await sql`SELECT count(*)::int AS n FROM receipt_attempts WHERE service='dajiala' AND origin='live' AND started_at>now()-${`1 ${window}`}::interval`;
  await sql`UPDATE budgets SET ${sql(`per_${window}`)}=${used!.n + 2} WHERE service='dajiala'`;
  const initialLists = listCalls;
  const initialBodies = bodyCalls;
  try {
    await assert.rejects(checkMpAccount(id, "schedule"), BudgetExceededError);
    const saved = await state(id);
    assert.ok(saved.cursor.lastCheckedAt, "the successful list advances independently of bodies");
    assert.equal(saved.cursor.pendingPosts?.length, 2, "only the unfinished links remain");
    assert.ok(saved.cursor.pendingBodyRetryAt);
    assert.equal(listCalls - initialLists, 1);
    assert.equal(bodyCalls - initialBodies, 1);
    assert.equal((await checkMpAccount(id, "schedule")).status, "not_due", "queue retries respect the body budget wait");
    assert.equal((await scheduleMpReconcile()).enqueued, 0, "the scheduler also respects the body budget wait");
    assert.equal(listCalls - initialLists, 1);

    await budget();
    t.mock.timers.tick((window === "day" ? 61 : 11) * 60_000); // Cross the paid list's 10-minute receipt window.
    await scheduleMpReconcile();
    const boss = await getBoss();
    const [job] = await boss.fetch<{ sourceId: string; reason: "schedule" }>(QUEUES.mpCheck);
    assert.equal(job?.data.sourceId, id, "the scheduler finds pending bodies before the next list is due");
    assert.equal((await checkMpAccount(id, "schedule")).status, "ok");
    const completed = await state(id);
    assert.equal(completed.cursor.lastCheckedAt, saved.cursor.lastCheckedAt);
    assert.equal(completed.next_fetch_at.getTime(), saved.next_fetch_at.getTime());
    assert.equal(completed.cursor.pendingPosts, undefined);
    assert.equal(completed.cursor.pendingBodyRetryAt, undefined);
    assert.equal(listCalls - initialLists, 1);
    assert.equal(bodyCalls - initialBodies, 3, "completed bodies are not bought again");
    assert.equal((await checkMpAccount(id, "schedule")).status, "not_due", "a stale scheduled job cannot buy another list");
    if (job) await boss.complete(QUEUES.mpCheck, job.id);
  } finally { await budget(); }
});

test("links beyond the eight-body batch survive a process restart even if the live list changes", async () => {
  const { id } = await source("restart", 10);
  const initialLists = listCalls;
  const initialBodies = bodyCalls;
  const first = await checkMpAccount(id, "schedule");
  assert.equal(first.status, "ok");
  const saved = await state(id);
  assert.equal(saved.cursor.pendingPosts?.length, 2);
  lists.set(id, []);
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", `
    import { config } from '@aihot/backend/config';
    import { checkMpAccount } from '@aihot/backend/sources/mp';
    import { stopBoss } from '@aihot/backend/jobs/queue';
    import { closeDb } from '@aihot/backend/db';
    config.allowPrivateNetworkFetch = true;
    try { console.log(JSON.stringify(await checkMpAccount(${JSON.stringify(id)}, 'schedule'))); }
    finally { await stopBoss(); await closeDb(); }
  `], { env: process.env });
  assert.equal(JSON.parse(stdout.trim().split("\n")[0]!).status, "ok");
  assert.equal(listCalls - initialLists, 1);
  assert.equal(bodyCalls - initialBodies, 10);
  assert.equal((await state(id)).cursor.pendingPosts, undefined);
  const rows = await sql`SELECT backfill_reason, discovered_at FROM articles WHERE source_id=${id}`;
  assert.equal(rows.length, 10);
  assert.ok(rows.every(row => row.backfill_reason === "first-import"), "first-import semantics survive the split");
  assert.ok(rows.every(row => row.discovered_at.toISOString() === saved.cursor.lastCheckedAt), "discovery time remains the list time");
});

test("a newly due list merges with pending bodies without dropping or duplicating links", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { id, posts } = await source("merge", 9);
  const initialLists = listCalls;
  const initialBodies = bodyCalls;
  await checkMpAccount(id, "schedule");
  t.mock.timers.tick(12 * 3600_000);
  const fresh = { ...posts[0]!, url: `https://mp.weixin.qq.com/s/${id}-new`, sn: `${id}-new`, title: "新文章", post_time: Math.floor(Date.now() / 1000) };
  lists.set(id, [fresh, posts[8]!]);
  await checkMpAccount(id, "schedule");
  assert.equal(listCalls - initialLists, 2);
  assert.equal(bodyCalls - initialBodies, 10);
  assert.equal((await state(id)).cursor.pendingPosts, undefined);
  const rows = await sql`SELECT url, backfill_reason FROM articles WHERE source_id=${id}`;
  assert.equal(rows.length, 10);
  assert.equal(rows.find(row => row.url === fresh.url)?.backfill_reason, null);
  assert.equal(rows.find(row => row.url === posts[8]!.url)?.backfill_reason, "first-import");
});

test("a failed material write keeps pending work and reuses the purchased body", async () => {
  const { id } = await source("write-failure", 1);
  const initialLists = listCalls;
  const initialBodies = bodyCalls;
  await sql`ALTER TABLE articles ADD CONSTRAINT mp_progress_write_failure CHECK (false) NOT VALID`;
  try {
    assert.equal((await checkMpAccount(id, "schedule")).status, "failed");
    assert.equal((await state(id)).cursor.pendingPosts?.length, 1);
    const [row] = await sql`SELECT count(*)::int AS n FROM articles WHERE source_id=${id}`;
    assert.equal(row!.n, 0);
  } finally {
    await sql`ALTER TABLE articles DROP CONSTRAINT mp_progress_write_failure`;
  }
  assert.equal((await checkMpAccount(id, "schedule")).status, "ok");
  assert.equal(listCalls - initialLists, 1);
  assert.equal(bodyCalls - initialBodies, 1);
  assert.equal((await state(id)).cursor.pendingPosts, undefined);
});

test("paused accounts retain pending bodies without scheduled paid requests", async () => {
  const { id } = await source("paused", 9);
  await checkMpAccount(id, "schedule");
  await sql`UPDATE sources SET enabled=false WHERE id=${id}`;
  const initialCalls = provider.hits();
  await scheduleMpReconcile();
  assert.equal((await checkMpAccount(id, "schedule")).status, "paused");
  assert.equal(provider.hits(), initialCalls);
  assert.equal((await state(id)).cursor.pendingPosts?.length, 1);
});

test("overlapping checks of one account cannot overwrite pending work or buy a second list", async () => {
  const { id } = await source("overlap", 1);
  const initialLists = listCalls;
  listGate = gate();
  listStarted = gate();
  const running = checkMpAccount(id, "schedule");
  try {
    await listStarted.promise;
    assert.equal((await checkMpAccount(id, "manual")).status, "busy");
  } finally {
    listGate.open(undefined);
    listGate = null;
    listStarted = null;
    assert.equal((await running).status, "ok");
  }
  assert.equal(listCalls - initialLists, 1);
  assert.equal((await state(id)).cursor.pendingPosts, undefined);
});

test("a rejected list does not advance the list clock or create pending bodies", async () => {
  const { id } = await source("list-error", 1);
  const initialBodies = bodyCalls;
  listError = true;
  try {
    assert.equal((await checkMpAccount(id, "schedule")).status, "failed");
  } finally { listError = false; }
  const saved = await state(id);
  assert.equal(saved.cursor?.lastCheckedAt, undefined);
  assert.equal(saved.cursor?.pendingPosts, undefined);
  assert.equal(bodyCalls, initialBodies);
});

test("company list checks wait seven days even when an old stored interval is shorter", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { id } = await source("company-boundary", 0);
  const weekMs = 7 * 24 * 3600_000;
  const checkedAt = new Date(Date.now() - weekMs + 1000).toISOString();
  await sql`UPDATE sources SET config=config || '{"publisherRole":"company"}'::jsonb,
    interval_minutes=1440,cursor=${sql.json({ lastCheckedAt: checkedAt })} WHERE id=${id}`;
  const initialLists = listCalls;
  await scheduleMpReconcile();
  const [waiting] = await sql`SELECT count(*)::int AS n FROM pgboss.job WHERE singleton_key=${`mp:${id}`}`;
  assert.equal(waiting!.n, 0);
  assert.equal((await checkMpAccount(id, "schedule")).status, "not_due");
  assert.equal(listCalls, initialLists);
  t.mock.timers.tick(1000);
  await scheduleMpReconcile();
  const [due] = await sql`SELECT count(*)::int AS n FROM pgboss.job WHERE singleton_key=${`mp:${id}`}`;
  assert.equal(due!.n, 1);
  assert.equal((await checkMpAccount(id, "schedule")).status, "ok");
  assert.equal(listCalls - initialLists, 1);
  assert.ok(Math.abs((await state(id)).next_fetch_at.getTime() - Date.now() - weekMs) < 5000);
});

test("company pending bodies resume before the next list without another list purchase", async () => {
  const { id } = await source("company-bodies", 9);
  await sql`UPDATE sources SET config=config || '{"publisherRole":"company"}'::jsonb,interval_minutes=4320 WHERE id=${id}`;
  await checkMpAccount(id, "schedule");
  assert.equal((await state(id)).cursor.pendingPosts?.length, 1);
  const initialLists = listCalls;
  await checkMpAccount(id, "schedule");
  assert.equal((await state(id)).cursor.pendingPosts, undefined);
  assert.equal(listCalls, initialLists);
});
