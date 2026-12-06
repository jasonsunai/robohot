// Dajiala (极致了) WeChat official-account data. Paid per request (post_history ¥0.14, article_detail
// ¥0.03); every call goes through receipts and the budget, and the provider's own cost_money is kept
// as the actual cost. Docs: https://s.apifox.cn/410674f9-f451-4b4f-957a-5f54f243bc83
import { sql } from "../db.ts";
import { identityKeyForUrl } from "../lib/url.ts";
import { credential } from "../config.ts";
import { guardedFetch } from "../lib/http-fetch.ts";
import { assertAccepted, paidRequest, logicalKeyFor, ProviderRejectedError, rejectReceivedResponse, type CallOutcome } from "./receipts.ts";

export interface MpPost {
  position: number;
  url: string;
  title: string;
  post_time: number;
  digest?: string;
  sn?: string;
  cover_url?: string;
  original?: number;
  item_show_type?: number;
}

export interface MpHistory {
  posts: MpPost[];
  nickname: string | null;
  ghid: string | null;
  remainMoney: number | null;
  receiptId: number;
  reused: boolean;
}

export type MpAccountIdentity = { ghid: string } | { wxid: string } | { nickname: string } | { url: string };

export class DajialaAccountError extends ProviderRejectedError {
  constructor(message: string, code: number) {
    super(message, code, false);
    this.name = "DajialaAccountError";
  }
}

export interface MpArticle {
  title: string;
  content: string;
  author: string | null;
  desc: string | null;
  pubtime: string | null;
  receiptId: number;
}

/**
 * Whether WeChat accounts are checked through Dajiala: only with DAJIALA_KEY. The scheduled checks and
 * their queue run only then.
 */
export function dajialaConfigured(): boolean {
  return credential("collectors", "DAJIALA_KEY") !== null;
}

function base(): { url: string; key: string } {
  const key = credential("collectors", "DAJIALA_KEY");
  if (!key) throw new Error("DAJIALA_KEY is not configured");
  return { url: (credential("collectors", "DAJIALA_BASE_URL") ?? "https://www.dajiala.com").replace(/\/$/, ""), key };
}

/** Provider codes: -1 rate limit (retry later); 20001 balance; 101/104/107 account gone; others rejected. */
function costOf(json: { cost_money?: number }): CallOutcome["cost"] {
  return typeof json.cost_money === "number" ? { amount: json.cost_money, currency: "CNY", basis: "actual" } : null;
}

/** Raise an API error only after saving its response and any reported charge to the receipt. */
async function assertProviderResult(
  receiptId: number,
  json: { code?: number; msg?: string },
  label: string,
): Promise<void> {
  const code = Number(json.code ?? 0);
  if (code === 0) return;
  const error = code === -1
    ? new ProviderRejectedError(`dajiala ${label}: rate limited`, 429, true)
    : label === "post_history" && [101, 104, 107].includes(code)
      ? new DajialaAccountError(`dajiala ${label} code ${code}: ${json.msg ?? ""}`.trim(), code)
      : new ProviderRejectedError(`dajiala ${label} code ${code}: ${json.msg ?? ""}`.trim(), code,
        code === 2003 || code === 2005 || (label === "principal_info" && [103, 104].includes(code)));
  error.receiptId = receiptId;
  await rejectReceivedResponse(receiptId, error.message);
  throw error;
}

/** Latest posts of one account (first page, newest first); an account can also be resolved by name or article URL. */
export async function mpHistory(identity: MpAccountIdentity | string, opts: { subject: string; window: string }): Promise<MpHistory> {
  const { url, key } = base();
  const input = typeof identity === "string" ? { ghid: identity } : identity;
  const account = "wxid" in input ? { ghid: input.wxid } : input;
  // Keep existing ghid/wxid receipt keys compatible with deployed collectors.
  const requestIdentity = "ghid" in account ? { ghid: account.ghid, window: opts.window } : { account, window: opts.window };
  const summary = "ghid" in account ? account.ghid : "nickname" in account ? account.nickname : account.url;
  const receipt = await paidRequest(
    { service: "dajiala", purpose: "mp_history", subject: opts.subject, identity: requestIdentity, requestSummary: { account: summary } },
    async () => {
      const res = await guardedFetch(`${url}/fbmain/monitor/v3/post_history`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ ...account, key, verifycode: "" }),
        timeoutMs: 30_000,
        route: "egress",
        redirectPolicy: "same-origin",
      });
      const text = res.text();
      assertAccepted("dajiala", res.status, text);
      const json = JSON.parse(text) as { code?: number; msg?: string; cost_money?: number };
      const cost = costOf(json);
      return { response: json, cost, usage: { posts: Array.isArray((json as { data?: unknown[] }).data) ? (json as { data: unknown[] }).data.length : 0 } };
    },
  );
  const json = receipt.response as { code?: number; msg?: string; data?: MpPost[]; nickname?: string; ghid?: string; remain_money?: number };
  await assertProviderResult(receipt.receiptId, json, "post_history");
  return { posts: json.data ?? [], nickname: json.nickname ?? null, ghid: json.ghid ?? null, remainMoney: json.remain_money ?? null, receiptId: receipt.receiptId, reused: receipt.reused };
}

/** Identity evidence for ambiguous name matches. Uses the provider's certified account subject. */
export async function mpPrincipal(articleUrl: string, subject: string): Promise<{ data: Record<string, unknown>; receiptId: number }> {
  const { url, key } = base();
  const biz = new URL(articleUrl).searchParams.get("__biz");
  const receipt = await paidRequest(
    { service: "dajiala", purpose: "mp_principal", subject, identity: biz ? { biz } : { url: identityKeyForUrl(articleUrl) }, requestSummary: { url: articleUrl } },
    async () => {
      const response = await guardedFetch(`${url}/fbmain/monitor/v3/principal_info`, {
        method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ url: articleUrl, key, verifycode: "" }), route: "egress", timeoutMs: 30_000, redirectPolicy: "same-origin",
      });
      const text = response.text();
      assertAccepted("dajiala", response.status, text);
      const json = JSON.parse(text);
      return { response: json, cost: costOf(json) };
    },
  );
  const json = receipt.response as { code?: number; msg?: string; data?: Record<string, unknown> };
  await assertProviderResult(receipt.receiptId, json, "principal_info");
  const data = Object.fromEntries(["gh_id", "wx_id", "company_name", "owner_name", "nick_name", "verify_status", "customer_type", "desc", "change_info_list"]
    .filter((field) => json.data?.[field] !== undefined).map((field) => [field, json.data![field]]));
  return { data, receiptId: receipt.receiptId };
}

/** Only for names the history lookup could not locate; returned matches still require identity review. */
export async function mpSearch(keyword: string, live = false): Promise<{ accounts: Record<string, unknown>[]; receiptId: number }> {
  const { url, key } = base();
  const request = live ? { mode: 2, keyword, BusinessType: 1, Sub_search_type: 1, offset: 0, currentPage: 1, cookies_buffer: "" }
    : { keyword, page: "1", size: "5", mode: 1 };
  const receipt = await paidRequest(
    { service: "dajiala", purpose: live ? "mp_account_search_live" : "mp_account_search", subject: keyword,
      identity: live ? request : { keyword, page: 1, size: 5, mode: 1 }, requestSummary: { keyword, live, ...(!live ? { size: 5 } : {}) } },
    async () => {
      const response = await guardedFetch(`${url}/fbmain/monitor/v3/${live ? "web_search" : "wx_account/search"}`, {
        method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ ...request, key, verifycode: "" }),
        route: "egress", redirectPolicy: "same-origin", timeoutMs: 30_000,
      });
      const text = response.text(); assertAccepted("dajiala", response.status, text);
      const json = JSON.parse(text); return { response: json, cost: costOf(json) };
    },
  );
  const json = receipt.response as { code?: number; msg?: string; data?: Record<string, any>[] };
  await assertProviderResult(receipt.receiptId, json, "wx_account_search");
  const accounts = live ? (json.data ?? []).flatMap((box) => (box.subBoxes ?? []).flatMap((sub: any) => (sub.items ?? [])
    .filter((item: any) => item.jumpInfo?.userName).map((item: any) => ({
      name: item.jumpInfo.nickName, ghid: item.jumpInfo.userName, wxid: item.jumpInfo.aliasName,
      owner_name: item.source?.title ?? null, desc: item.desc, externalInfo: item.jumpInfo.externalInfo ?? null,
    })))) : json.data ?? [];
  return { accounts, receiptId: receipt.receiptId };
}

/** Plain-text body of one article (mode 1: text with image markers). */
export async function mpArticle(articleUrl: string, opts: { subject: string; identity: string }): Promise<MpArticle> {
  const { url, key } = base();
  const request = { service: "dajiala", purpose: "mp_article", subject: opts.subject, identity: { article: opts.identity }, requestSummary: { url: articleUrl } };
  // Acceptance uses canonical URLs; reuse its purchased body when collection supplies the legacy sn.
  const canonical = identityKeyForUrl(articleUrl);
  if (canonical && canonical !== opts.identity) {
    const [saved] = await sql`SELECT id FROM receipts WHERE logical_key = ${logicalKeyFor({ ...request, identity: { article: canonical } })}`;
    if (saved) request.identity = { article: canonical };
  }
  const receipt = await paidRequest(
    request,
    async () => {
      const res = await guardedFetch(`${url}/fbmain/monitor/v3/article_detail?${new URLSearchParams({ url: articleUrl, key, mode: "1", verifycode: "" })}`, {
        redirectPolicy: "same-origin",
        headers: { accept: "application/json" },
        timeoutMs: 30_000,
        maxBytes: 8 * 1024 * 1024,
        route: "egress",
      });
      const text = res.text();
      assertAccepted("dajiala", res.status, text);
      const json = JSON.parse(text) as { code?: number; msg?: string; cost_money?: number };
      const cost = costOf(json);
      return { response: json, cost, usage: { chars: String((json as { content?: string }).content ?? "").length } };
    },
  );
  const j = receipt.response as { code?: number; msg?: string; title?: string; content?: string; author?: string; desc?: string; pubtime?: string };
  await assertProviderResult(receipt.receiptId, j, "article_detail");
  return { title: j.title ?? "", content: j.content ?? "", author: j.author || null, desc: j.desc || null, pubtime: j.pubtime ?? null, receiptId: receipt.receiptId };
}
