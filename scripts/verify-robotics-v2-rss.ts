// Two independent application-parser passes for the five public feeds added from attachment v2.
// Read-only: no database, models, paid providers, writes to source configuration, or job enqueueing.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fetchRss } from "../packages/backend/src/sources/rss.ts";
import { fetchDetail, needsTitle } from "../packages/backend/src/sources/web-list.ts";
import { admitListing } from "../packages/backend/src/sources/filters.ts";
import { identityKeyForUrl } from "../packages/backend/src/lib/url.ts";
import { guardedFetch } from "../packages/backend/src/lib/http-fetch.ts";
import { readable } from "../packages/backend/src/content/extract.ts";
import { articleUtcOffset } from "../packages/backend/src/sources/dates.ts";
import type { SourceRow } from "../packages/backend/src/sources/types.ts";

const ids = [
  "robotics-v2-002-source", "robotics-v2-004-source", "robotics-v2-005-source",
  "robotics-v2-012-source", "robotics-v2-013-source",
];
const sources = JSON.parse(readFileSync("industry/sources.json", "utf8")).sources as SourceRow[];
const selected = ids.map((id) => {
  const source = sources.find((candidate) => candidate.id === id);
  if (!source || source.kind !== "rss") throw new Error(`Missing RSS source: ${id}`);
  return source;
});
if (["COLLECT_ENABLED", "MODEL_CALLS_ENABLED", "FEISHU_INTERNAL_ENABLED", "FEISHU_CONTENT_PUSH_ENABLED", "INDEXNOW_SUBMIT_ENABLED"].some((key) => process.env[key] === "true")) {
  throw new Error("Valves must be off");
}

const checkedAt = new Date().toISOString();
const rounds: Array<{ round: number; checkedAt: string; results: Array<Record<string, unknown>> }> = [];
for (const round of [1, 2]) {
  const results: Array<Record<string, unknown>> = [];
  for (const source of selected) {
    const configHash = createHash("sha256").update(JSON.stringify({ kind: source.kind, config: source.config })).digest("hex");
    try {
      const raw = (await fetchRss(source, { force: true })).candidates;
      const unique = new Map<string, typeof raw[number]>();
      for (const candidate of admitListing(raw, source)) {
        const key = identityKeyForUrl(candidate.url);
        if (key && !unique.has(key)) unique.set(key, candidate);
      }
      const items = [...unique.values()].sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
      const samples: Array<Record<string, unknown>> = [];
      for (const item of items.slice(0, 3)) {
        const detail = source.config.detail;
        const titleNeeded = !!(detail?.titleSelector || detail?.titleRegex) && (detail.titleAuthoritative === true || needsTitle(item.title));
        const got = await fetchDetail(item.url, source, { date: !item.publishedAt, title: titleNeeded, summary: false, body: false });
        const title = got.title ?? item.title;
        const publishedAt = item.publishedAt ?? got.publishedAt;
        const original = await guardedFetch(item.url, { timeoutMs: 16000, maxBytes: 6 * 1024 * 1024 });
        const body = original.status === 200 ? readable(await original.text(), original.url, articleUtcOffset(source.config)) : null;
        const bodyChars = body?.text.length ?? 0;
        samples.push({ title, url: item.url, publishedAt: publishedAt?.toISOString() ?? null, bodyChars,
          originalStatus: original.status, finalUrl: original.url,
          identityKey: identityKeyForUrl(item.url) });
      }
      const status = items.length === 0 ? "empty" : samples.length < Math.min(3, items.length) ? "sample_read_failed"
        : samples.some((sample) => !sample.title || !sample.url || !sample.publishedAt || Number(sample.bodyChars) < 100) ? "sample_incomplete" : "ok";
      results.push({ id: source.id, name: source.name, feedUrl: source.config.feedUrl, configHash, status, count: items.length, samples });
    } catch (error) {
      results.push({ id: source.id, name: source.name, feedUrl: source.config.feedUrl, configHash, status: "failed",
        error: error instanceof Error ? error.message : String(error) });
    }
  }
  rounds.push({ round, checkedAt: new Date().toISOString(), results });
}

mkdirSync(".data", { recursive: true });
const report = { checkedAt, scope: ids, applicationCollector: "fetchRss + fetchDetail + admitListing",
  paidProviderCalls: false, databaseWrites: false, rounds,
  accepted: ids.filter((id) => rounds.every((pass) => pass.results.find((result) => result.id === id)?.status === "ok")) };
writeFileSync(".data/robotics-source-v2-rss-verification.json", JSON.stringify(report, null, 2) + "\n");
for (const pass of rounds) for (const result of pass.results) console.log(`round ${pass.round}: ${result.status}: ${result.id}`);
console.log(`Accepted ${report.accepted.length}/${ids.length}; report .data/robotics-source-v2-rss-verification.json`);
if (report.accepted.length !== ids.length) process.exitCode = 1;
