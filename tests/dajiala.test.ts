// WeChat accounts through Dajiala: a body that failed for a passing reason is fetched again on the
// next check and the article goes back to analysis; a body already stored is not bought again; the key
// the requests carry in their query never follows a redirect to another origin.
import { Reply, stub, tag } from "./setup.ts";
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, test } from "node:test";
import { config } from "@aihot/backend/config";
import { closeDb, sql } from "@aihot/backend/db";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { mpArticle, mpHistory, mpPrincipal, mpSearch } from "@aihot/backend/providers/dajiala";
import { identityKeyForUrl } from "@aihot/backend/lib/url";
import { checkMpAccount } from "@aihot/backend/sources/mp";

const T = tag();
const MP_SOURCE = `test-mp-${T}`;
const MP_LOOKUP_SOURCE = `test-mp-lookup-${T}`;
const MP_MISMATCH_SOURCE = `test-mp-mismatch-${T}`;
const MP_ERROR_SUBJECT = `test-mp-error-${T}`;
const MP_ARTICLE_ERROR_SUBJECT = `test-mp-article-error-${T}`;

// Dajiala: one new post whose body answers 503 the first time.
const MP_URL = `https://mp.weixin.qq.com/s/test-${T}`;
let bodyCalls = 0;
let principalCode = 0;
let billedIdentityError = false;
let billedArticleError = false;
let mismatchedLookupName = false;
const dajiala = await stub((_hit, req) => {
  if (req.url.startsWith("/fbmain/monitor/v3/post_history")) {
    const input = JSON.parse(req.body) as { ghid?: string; nickname?: string };
    if (billedIdentityError) return { code: 104, msg: "原始id不存在", cost_money: 0.14, remain_money: 99.86 };
    if (input.nickname) return { code: 0, ghid: `gh_resolved_${T}`, nickname: mismatchedLookupName ? `${input.nickname}其他主体` : input.nickname, data: [], remain_money: 99.72 };
    return { code: 0, ghid: input.ghid, nickname: `公众号 ${T}`, data: [{ position: 1, url: MP_URL, title: `公众号文章 ${T}`, post_time: Math.floor(Date.now() / 1000) - 3600, digest: "摘要", sn: `sn-${T}` }], remain_money: 100 };
  }
  if (req.url.startsWith("/fbmain/monitor/v3/principal_info")) return { code: principalCode, cost_money: 0.03, msg: principalCode ? "请求频繁" : "success", data: { gh_id: "gh_principal", wx_id: "principal", company_name: "主体公司", nick_name: "测试账号", verify_status: "已认证", gender: "irrelevant" } };
  if (req.url.startsWith("/fbmain/monitor/v3/wx_account/search")) return { code: 0, cost_money: 0.2, data: [{ name: "同名号", ghid: "gh_database", owner_name: "旧主体" }] };
  if (req.url.startsWith("/fbmain/monitor/v3/web_search")) return { code: 0, cost_money: 0.3, data: [{ subBoxes: [{ items: [{ jumpInfo: { userName: "gh_live", nickName: "当前账号", aliasName: "live_account", externalInfo: "certified" }, source: { title: "当前主体" }, desc: "介绍" }] }] }] };
  if (billedArticleError) return { code: 101, msg: "原始链接不存在", cost_money: 0.08, remain_money: 99.64 };
  bodyCalls += 1;
  if (bodyCalls === 1) return new Reply(503, { error: "busy" });
  return { code: 0, title: `公众号文章 ${T}`, content: `<p>正文第一段 ${T}</p><p>正文第二段</p>`, author: "作者", desc: "描述" };
});

process.env.DAJIALA_BASE_URL = dajiala.url;
process.env.DAJIALA_KEY = "test-key";
config.allowPrivateNetworkFetch = true;

before(async () => {
  await sql`UPDATE budgets SET per_minute = 1000, per_hour = 10000, per_day = 100000 WHERE service = 'dajiala'`;
  await sql`INSERT INTO sources (id, name, kind, config, tier, participation_mode, cursor, next_fetch_at)
            VALUES (${MP_SOURCE}, 'Test mp', 'mp_account', ${sql.json({ ghid: `gh_${T}` })}, 'T1', 'editorial',
                    ${sql.json({ lastCheckedAt: new Date().toISOString() })}, '2100-01-01')`;
  await sql`INSERT INTO sources (id, name, kind, config, tier, participation_mode, cursor, next_fetch_at)
            VALUES (${MP_LOOKUP_SOURCE}, 'Test lookup', 'mp_account', ${sql.json({ nickname: `Lookup ${T}` })}, 'T1', 'editorial',
                    ${sql.json({ lastCheckedAt: new Date().toISOString() })}, '2100-01-01')`;
  await sql`INSERT INTO sources (id, name, kind, config, tier, participation_mode, enabled, cursor, next_fetch_at)
            VALUES (${MP_MISMATCH_SOURCE}, 'Test mismatch', 'mp_account', ${sql.json({ nickname: `Mismatch ${T}` })}, 'T1', 'editorial', true,
                    ${sql.json({ lastCheckedAt: new Date().toISOString() })}, '2100-01-01')`;
});
after(async () => {
  await dajiala.close();
  await stopBoss();
  await closeDb();
});

test("a WeChat body that failed for a passing reason is fetched on the next check and analysed again", async () => {
  const article = async () =>
    (await sql<{ body_status: string; revision: number; retry: { attempts: number } | null }[]>`
      SELECT body_status, revision, raw->'dajiala'->'bodyRetry' AS retry FROM articles WHERE source_id = ${MP_SOURCE}`)[0]!;

  const first = await checkMpAccount(MP_SOURCE, "manual");
  assert.equal(first.status, "ok");
  assert.deepEqual({ ...(await article()) }, { body_status: "none", revision: 1, retry: { attempts: 1, error: 'dajiala HTTP 503: {"error":"busy"}' } });

  const second = await checkMpAccount(MP_SOURCE, "manual");
  assert.equal(second.status, "ok");
  assert.equal(bodyCalls, 2, "the body is asked for once more");
  const now = await article();
  assert.deepEqual([now.body_status, now.revision, now.retry], ["ok", 2, null], "the body arrives as a new revision and retrying stops");
  const [queued] = await sql<{ processing_state: string }[]>`SELECT processing_state FROM articles WHERE source_id = ${MP_SOURCE}`;
  assert.equal(queued!.processing_state, "new", "the article goes back to analysis");

  await checkMpAccount(MP_SOURCE, "manual");
  assert.equal(bodyCalls, 2, "a body already stored is not bought again");
});

/** A plain HTTP origin for redirect answers; `hits` records every request it receives. */
async function origin(answer: (url: URL, res: http.ServerResponse) => void) {
  const hits: string[] = [];
  const server = http.createServer((req, res) => { hits.push(req.url!); answer(new URL(req.url!, "http://origin"), res); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { hits, url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

test("the Dajiala key never follows a redirect to another origin; a same-origin redirect still works", async () => {
  const json = (res: http.ServerResponse) => { res.writeHead(200, { "content-type": "application/json" }); res.end('{"code":0,"title":"fixture","content":"fixture"}'); };
  const elsewhere = await origin((_url, res) => json(res));
  let cross = true;
  const provider = await origin((url, res) => {
    if (url.pathname !== "/fbmain/monitor/v3/article_detail") return json(res);
    res.writeHead(302, { location: cross ? `${elsewhere.url}/provider${url.search}` : `/provider-final${url.search}` });
    res.end();
  });
  const saved = process.env.DAJIALA_BASE_URL;
  process.env.DAJIALA_BASE_URL = provider.url;
  try {
    await assert.rejects(mpArticle("https://example.org/cross", { subject: `${T}-cross`, identity: `${T}-cross` }), /redirect/i);
    assert.equal(elsewhere.hits.length, 0, "the key never reaches another origin");
    cross = false;
    assert.equal((await mpArticle("https://example.org/same", { subject: `${T}-same`, identity: `${T}-same` })).content, "fixture");
    assert.equal(new URL(provider.hits.at(-1)!, provider.url).searchParams.get("key"), "test-key");
  } finally {
    process.env.DAJIALA_BASE_URL = saved;
    await provider.close();
    await elsewhere.close();
  }
});

test("name lookup returns a candidate without promoting a name-only source", async () => {
  const resolved = await mpHistory({ nickname: `Lookup ${T}` }, { subject: MP_LOOKUP_SOURCE, window: `lookup-${T}` });
  assert.equal(resolved.ghid, `gh_resolved_${T}`);
  const result = await checkMpAccount(MP_LOOKUP_SOURCE, "manual");
  assert.equal(result.status, "unconfigured");
  const [source] = await sql`SELECT config FROM sources WHERE id = ${MP_LOOKUP_SOURCE}`;
  assert.deepEqual(source!.config, { nickname: `Lookup ${T}` });
});

test("a paused source does not make a scheduled paid request", async () => {
  await sql`UPDATE sources SET enabled=false WHERE id=${MP_MISMATCH_SOURCE}`;
  assert.equal((await checkMpAccount(MP_MISMATCH_SOURCE, "schedule")).status, "paused");
  const [count] = await sql`SELECT count(*)::int AS n FROM receipts WHERE subject=${MP_MISMATCH_SOURCE}`;
  assert.equal(count!.n, 0);
});

test("a billed Dajiala account error retains its raw response and reported cost", async () => {
  billedIdentityError = true;
  try {
    await assert.rejects(mpHistory({ ghid: `gh_missing_${T}` }, { subject: MP_ERROR_SUBJECT, window: `error-${T}` }),
      (error: unknown) => error instanceof Error && error.message.includes("code 104"));
  } finally {
    billedIdentityError = false;
  }
  const [receipt] = await sql<{ status: string; error: string; code: number; cost: number; currency: string }[]>`
    SELECT r.status, r.error, (r.response->>'code')::int AS code, r.cost, r.currency
    FROM receipts r WHERE r.subject = ${MP_ERROR_SUBJECT}`;
  const [attempt] = await sql<{ status: string; cost: number }[]>`
    SELECT status, cost FROM receipt_attempts WHERE receipt_id = (SELECT id FROM receipts WHERE subject = ${MP_ERROR_SUBJECT})`;
  assert.deepEqual({ ...receipt }, { status: "failed", error: "dajiala post_history code 104: 原始id不存在", code: 104, cost: 0.14, currency: "CNY" });
  assert.deepEqual({ ...attempt }, { status: "failed", cost: 0.14 });
});

test("a billed Dajiala article error retains its raw response and reported cost", async () => {
  billedArticleError = true;
  try {
    await assert.rejects(mpArticle(MP_URL, { subject: MP_ARTICLE_ERROR_SUBJECT, identity: `article-error-${T}` }),
      (error: unknown) => error instanceof Error && error.message.includes("code 101"));
  } finally {
    billedArticleError = false;
  }
  const [receipt] = await sql<{ status: string; error: string; code: number; cost: number; currency: string }[]>`
    SELECT r.status, r.error, (r.response->>'code')::int AS code, r.cost, r.currency
    FROM receipts r WHERE r.subject = ${MP_ARTICLE_ERROR_SUBJECT}`;
  const [attempt] = await sql<{ status: string; cost: number }[]>`
    SELECT status, cost FROM receipt_attempts WHERE receipt_id = (SELECT id FROM receipts WHERE subject = ${MP_ARTICLE_ERROR_SUBJECT})`;
  assert.deepEqual({ ...receipt }, { status: "failed", error: "dajiala article_detail code 101: 原始链接不存在", code: 101, cost: 0.08, currency: "CNY" });
  assert.deepEqual({ ...attempt }, { status: "failed", cost: 0.08 });
});


test("collection reuses a body purchased during acceptance under its canonical URL", async () => {
  const url = `https://mp.weixin.qq.com/s?__biz=test${T}&mid=1&idx=1&sn=canonical-${T}`;
  const canonical = identityKeyForUrl(url);
  assert.ok(canonical);
  const first = await mpArticle(url, { subject: MP_SOURCE, identity: canonical });
  const calls = bodyCalls;
  const second = await mpArticle(url, { subject: MP_SOURCE, identity: `canonical-${T}` });
  assert.equal(second.receiptId, first.receiptId);
  assert.equal(bodyCalls, calls);
});

test("legacy wxid uses the documented ghid field and shares a string identity receipt", async () => {
  const opts = { subject: `wxid-${T}`, window: `wxid-${T}` };
  const first = await mpHistory({ wxid: `wx_${T}` }, opts);
  const second = await mpHistory(`wx_${T}`, opts);
  assert.equal(first.ghid, `wx_${T}`);
  assert.equal(second.receiptId, first.receiptId);
  assert.equal(second.reused, true);
});

test("Dajiala budget stop prevents an external request and a new receipt", async () => {
  const subject = `budget-stop-${T}`;
  await sql`UPDATE budgets SET per_minute=0 WHERE service='dajiala'`;
  try {
    await assert.rejects(mpHistory(`gh_budget_${T}`, { subject, window: subject }), /budget/i);
    const [count] = await sql`SELECT count(*)::int AS n FROM receipts WHERE subject=${subject}`;
    assert.equal(count!.n, 0);
  } finally {
    await sql`UPDATE budgets SET per_minute=1000 WHERE service='dajiala'`;
  }
});


test("account subject lookup reuses account biz and keeps only identity fields in its result", async () => {
  const first = await mpPrincipal(`https://mp.weixin.qq.com/s?__biz=principal-${T}&mid=1&idx=1&sn=a`, `principal-${T}`);
  const second = await mpPrincipal(`https://mp.weixin.qq.com/s?__biz=principal-${T}&mid=2&idx=1&sn=b`, `principal-${T}`);
  assert.equal(second.receiptId, first.receiptId);
  assert.equal(first.data.gh_id, "gh_principal");
  assert.equal(first.data.company_name, "主体公司");
  assert.equal(first.data.gender, undefined);
});

test("subject lookup rate errors retain fees and remain retryable", async () => {
  principalCode = 104;
  try {
    await assert.rejects(mpPrincipal(`https://mp.weixin.qq.com/s?__biz=principal-error-${T}&mid=1`, `principal-error-${T}`),
      (e: any) => e.status === 104 && e.retryable === true);
    const [receipt] = await sql`SELECT status,cost,response->>'code' AS code FROM receipts WHERE subject=${`principal-error-${T}`}`;
    assert.deepEqual({ ...receipt }, { status: "failed", cost: 0.03, code: "104" });
  } finally { principalCode = 0; }
});


test("account search keeps cached database and live candidates separate and preserves certified subjects", async () => {
  const keyword = `search-${T}`;
  const database = await mpSearch(keyword);
  const live = await mpSearch(keyword, true);
  assert.equal(database.accounts[0]!.ghid, "gh_database");
  assert.equal(live.accounts[0]!.ghid, "gh_live");
  assert.equal(live.accounts[0]!.owner_name, "当前主体");
  assert.notEqual(live.receiptId, database.receiptId);
  assert.equal((await mpSearch(keyword, true)).receiptId, live.receiptId);
});
