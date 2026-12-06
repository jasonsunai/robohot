// Samples two private WeRSS feeds and the existing production records. No site writes or paid calls.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { collapseWhitespace } from "@aihot/backend/lib/text";
import { identityKeyForUrl } from "@aihot/backend/lib/url";
import { WEMPRSS_ACCOUNTS, readWeRss } from "../backend/wemprss.ts";

const directory = process.env.WEMPRSS_PILOT_DIR ?? ".data/wemprss-pilot";
const baseUrl = process.env.WEMPRSS_BASE_URL ?? "http://127.0.0.1:8101";
type SourceId = keyof typeof WEMPRSS_ACCOUNTS;
type Reference = { title: string; url: string; publishedAt: string; textLength?: number; imageCount?: number };
type Baseline = {
  capturedAt: string;
  sources: Array<{ id: SourceId; kind: string; health: string }>;
  articles: Partial<Record<SourceId, Array<{ title: string; url: string; published_at: string; text_length: number; image_count: number }>>>;
  lists: Partial<Record<SourceId, { latest: string; rows: Array<{ title: string; url: string; post_time: number }> }>>;
  spend: unknown[];
  polls: unknown[];
};

async function api(path: string, { token, form }: { token?: string; form?: URLSearchParams } = {}) {
  const response = await fetch(new URL(path, baseUrl), {
    redirect: "error", signal: AbortSignal.timeout(90_000), method: form ? "POST" : "GET", body: form,
    ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
  });
  if (!response.ok) throw new Error(`WeRSS API returned HTTP ${response.status}`);
  const envelope = await response.json();
  if (!envelope || typeof envelope !== "object" || !("code" in envelope) || typeof envelope.code !== "number") {
    throw new Error("WeRSS API returned an invalid response");
  }
  return { code: envelope.code, data: "data" in envelope ? envelope.data : null };
}

async function login(): Promise<string> {
  const env = parseEnv(readFileSync(join(directory, "container.env"), "utf8"));
  if (!env.USERNAME || !env.PASSWORD) throw new Error("WeRSS admin credentials are missing");
  const response = await api("/api/v1/wx/auth/login", { form: new URLSearchParams({ username: env.USERNAME, password: env.PASSWORD }) });
  const data = response.data;
  const token = data && typeof data === "object" && "access_token" in data ? data.access_token : null;
  if (typeof token !== "string" || !token) throw new Error("WeRSS admin login failed");
  return token;
}

function references(baseline: Baseline, id: SourceId): Map<string, Reference> {
  const rows = new Map<string, Reference>();
  for (const row of baseline.lists[id]?.rows ?? []) {
    const key = typeof row.url === "string" && identityKeyForUrl(row.url);
    if (!key || !row.title || typeof row.post_time !== "number" || row.post_time <= 0) continue;
    rows.set(key, { title: row.title, url: row.url, publishedAt: new Date(row.post_time * 1000).toISOString() });
  }
  for (const row of baseline.articles[id] ?? []) {
    const key = identityKeyForUrl(row.url);
    if (!key) continue;
    rows.set(key, { title: row.title, url: row.url, publishedAt: row.published_at, textLength: row.text_length, imageCount: row.image_count });
  }
  return rows;
}

async function compare(id: SourceId, baseline: Baseline, token?: string) {
  const account = WEMPRSS_ACCOUNTS[id];
  let refresh: { code?: number; error?: string } | null = null;
  if (token) {
    try {
      const response = await api(`/api/v1/wx/mps/update/${account.feedId}`, { token });
      refresh = { code: response.code };
    } catch (error) {
      refresh = { error: String(error) };
    }
  }
  const legacy = references(baseline, id);
  const legacyWeek = [...legacy.values()].filter(row => Date.parse(row.publishedAt) >= Date.parse(baseline.capturedAt) - 7 * 86400000).length;
  const source = baseline.sources.find(row => row.id === id);
  try {
    const items = await readWeRss(id, { baseUrl });
    const rows = items.map(item => {
      const match = legacy.get(identityKeyForUrl(item.url)!);
      const titleMatches = match ? [] : [...legacy.values()].filter(row => collapseWhitespace(row.title) === item.title);
      const reference = match ?? (titleMatches.length === 1 ? titleMatches[0] : undefined);
      return { title: item.title, url: item.url, feedReportedAt: item.publishedAt!.toISOString(),
        textLength: item.bodyText?.length ?? 0, imageCount: (item.bodyHtml?.match(/<img\s/gi) ?? []).length,
        matchedBy: match ? "original-url" : titleMatches.length === 1 ? "title-only" : titleMatches.length > 1 ? "ambiguous-title" : null,
        reference: reference ?? null,
        timeDeltaSeconds: reference ? (item.publishedAt!.getTime() - Date.parse(reference.publishedAt)) / 1000 : null };
    });
    return { id, name: account.name, source, refresh, legacyWeek, count: rows.length, rows };
  } catch (error) {
    return { id, name: account.name, source, refresh, legacyWeek, error: String(error) };
  }
}

const observedAt = new Date();
const deadline = process.env.WEMPRSS_PILOT_UNTIL ? Date.parse(process.env.WEMPRSS_PILOT_UNTIL) : null;
if (deadline !== null && !Number.isFinite(deadline)) throw new Error("Invalid pilot end time");
const finished = join(directory, "observation-ended.json");
if (deadline !== null && existsSync(finished)) process.exit(0);
const baseline = JSON.parse(execFileSync("/usr/bin/sudo", ["-n", "/usr/bin/docker", "compose", "exec", "-T", "db", "psql",
  "-U", "aihot", "-d", "aihot", "-X", "-qAt", "-v", "ON_ERROR_STOP=1"], {
  input: readFileSync(new URL("./wemprss-baseline.sql", import.meta.url)), encoding: "utf8", timeout: 35_000,
})) as Baseline;
let token: string | undefined;
let loginError: string | undefined;
if (process.argv.includes("--refresh")) {
  try { token = await login(); }
  catch (error) { loginError = String(error); }
}
const sources = [];
for (const id of Object.keys(WEMPRSS_ACCOUNTS) as SourceId[]) sources.push(await compare(id, baseline, token));
const report = { observedAt: observedAt.toISOString(), dbSnapshotAt: baseline.capturedAt, loginError, sources,
  dajialaSpend: baseline.spend, productionPolls: baseline.polls };
const serialized = JSON.stringify(report);
const observationPath = join(directory, "observations.ndjson");
appendFileSync(observationPath, serialized + "\n", { mode: 0o600 });
if (deadline !== null && observedAt.getTime() >= deadline) {
  const samples = readFileSync(observationPath, "utf8").trim().split("\n").map(line => JSON.parse(line) as typeof report);
  const perSource = sources.map(({ id, name }) => {
    const checks = samples.flatMap(sample => sample.sources.filter(source => source.id === id));
    const rows = [...new Map(checks.flatMap(check => check.rows ?? []).map(row => [row.url, row])).values()];
    return { id, name, samples: checks.length, feedErrors: checks.filter(check => check.error).length,
      refreshErrors: checks.filter(check => check.refresh && (check.refresh.error || check.refresh.code !== 0)).length,
      articles: rows.length, withText: rows.filter(row => row.textLength > 0).length, withImages: rows.filter(row => row.imageCount > 0).length,
      matchedByOriginalUrl: rows.filter(row => row.matchedBy === "original-url").length,
      titleOnlyMatches: rows.filter(row => row.matchedBy === "title-only").length,
      productionKind: checks.at(-1)?.source?.kind ?? null };
  });
  const summary = { firstSampleAt: samples[0]!.observedAt, lastSampleAt: report.observedAt, samples: samples.length,
    sources: perSource, dajialaSpend: report.dajialaSpend, productionPolls: report.productionPolls };
  writeFileSync(finished, JSON.stringify(summary, null, 2) + "\n", { mode: 0o600 });
}
console.log(JSON.stringify({ observedAt: report.observedAt, sources: sources.map(({ rows, ...row }) => row) }));
