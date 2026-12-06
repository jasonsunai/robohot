// Reads configured public sources through the application's real parsers. Does not seed, publish,
// enqueue jobs or call paid X/Jina collectors or models. Run in Node 24 with npm dependencies installed:
// node --env-file-if-exists=.env scripts/check-robotics-sources.ts [--all] [--id source-id]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fetchRss } from "../packages/backend/src/sources/rss.ts";
import { fetchWebList, fetchDetail, needsTitle, isCallToActionTitle } from "../packages/backend/src/sources/web-list.ts";
import { fetchJsonList } from "../packages/backend/src/sources/json-list.ts";
import { assertSupportedConfig } from "../packages/backend/src/sources/config-keys.ts";
import type { SourceRow } from "../packages/backend/src/sources/types.ts";
import { CONNECTORS, readConnector } from "../modules/robotics-sources/backend/read.ts";
import { admitListing } from "../packages/backend/src/sources/filters.ts";
import { identityKeyForUrl } from "../packages/backend/src/lib/url.ts";

const sources = JSON.parse(readFileSync("industry/sources.json", "utf8")).sources as SourceRow[];
const idAt = process.argv.indexOf("--id");
const id = idAt < 0 ? null : process.argv[idAt + 1];
if (idAt >= 0 && (!id || !sources.some((s) => s.id === id))) throw new Error("--id requires a configured source id");
const selected = sources.filter((s) => id ? s.id === id : process.argv.includes("--all") || s.enabled);
const results: Array<Record<string, unknown>> = [];
let next = 0;

async function check(s: SourceRow) {
  const url = String(s.config.feedUrl ?? s.config.url ?? "");
  const connector = s.kind === "external" && CONNECTORS.includes(s.id as typeof CONNECTORS[number]);
  if ((!connector && !["rss", "web_list", "json_list"].includes(s.kind)) || url.startsWith("https://r.jina.ai/")) {
    return { id: s.id, status: "skipped", reason: s.kind === "external" ? "Needs a concrete connector" : "Paid or unsupported collector; verify separately" };
  }
  try {
    assertSupportedConfig(s.kind, s.config);
    const source = { ...s, first_party: s.tier === "T1", cursor: null, fail_count: 0 };
    const listed = connector ? await readConnector(s.id) : s.kind === "rss" ? (await fetchRss(source, { force: true })).candidates
      : s.kind === "json_list" ? await fetchJsonList(source) : await fetchWebList(source);
    const items = [...new Map(admitListing(listed, source).map((item) => [identityKeyForUrl(item.url), item])).values()];
    if (source.config.sortByPublishedAt) items.sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
    // RSS validates its document root; JSON validates its items path. Their empty lists are real,
    // unlike a web selector matching no cards after the publisher changes its layout.
    if (!items.length) return { id: s.id, url, status: connector || ["rss", "json_list"].includes(s.kind) ? "no_updates" : "empty", count: 0 };
    // Check several actual articles, including the same metadata/body fallback used by collection.
    const samples = [];
    for (const item of items.slice(0, 3)) {
      let date = source.config.detail?.publishedAtAuthoritative === true ? null : item.publishedAt;
      let title = item.title;
      const d = source.config.detail;
      const titleNeeded = !!(d?.titleSelector || d?.titleRegex) && (d.titleAuthoritative === true || needsTitle(title));
      if (d && (!date || titleNeeded)) {
        const got = await fetchDetail(item.url, source, { date: !date, title: titleNeeded, summary: false, body: true });
        title = got.title ?? title;
        date ??= got.publishedAt ?? (d.publishedAtAuthoritative ? null : got.body?.publishedAt) ?? null;
      }
      samples.push({ title, url: item.url, publishedAt: date?.toISOString() ?? null });
    }
    const status = samples.some((sample) => !sample.publishedAt) ? "missing_date"
      : samples.some((sample) => !sample.title || isCallToActionTitle(sample.title)) ? "invalid_title" : "ok";
    return { id: s.id, url, status, count: items.length, sample: samples[0], samples };
  } catch (error) {
    return { id: s.id, url, status: "failed", error: error instanceof Error ? error.message : String(error),
      ...(error instanceof Error && error.cause ? { cause: String(error.cause) } : {}) };
  }
}

await Promise.all(Array.from({ length: Math.min(3, selected.length) }, async () => {
  while (next < selected.length) {
    const result = await check(selected[next++]!);
    results.push(result);
    console.log(`${result.status}: ${result.id}`);
  }
}));
results.sort((a, b) => String(a.id).localeCompare(String(b.id)));
mkdirSync(".data", { recursive: true });
const reportPath = id ? `.data/robotics-source-check-${id}.json` : ".data/robotics-source-check.json";
writeFileSync(reportPath, JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2) + "\n");
const failed = results.filter((r) => !["ok", "skipped", "no_updates"].includes(String(r.status))).length;
console.log(`Checked ${results.length}; ${failed} need attention. Report: ${reportPath}`);
process.exitCode = failed ? 1 : 0;
