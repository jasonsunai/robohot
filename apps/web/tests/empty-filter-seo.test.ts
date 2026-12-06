// Read the production SSR response: empty filters must not become indexable landing pages.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import type { FeedItemSummary } from "@aihot/contracts/site";
import { startWebServer, type WebServer } from "./web-server.ts";

const at = "2026-10-27T08:00:00.000Z";
const item: FeedItemSummary = {
  id: "seo-fixture", title: "筛选结果文章", summary: "固定摘要", reason: "固定理由",
  source: { name: "Fixture" }, publishedAt: at, timelineAt: at, category: "paper",
  tags: [], score: 80, selected: true, channel: "news", x: null,
};
let web: WebServer;
let populated = false;
const api = createServer((req, res) => {
  const url = new URL(req.url!, "http://api.local");
  res.setHeader("Content-Type", "application/json");
  if (url.pathname === "/api/site/meta") return res.end(JSON.stringify({ changelogVersion: "fixture" }));
  const filters = {
    channel: url.searchParams.get("channel") ?? "all",
    category: url.searchParams.get("category"), tag: url.searchParams.get("tag"),
    q: url.searchParams.get("q"), tab: "time",
  };
  const items = populated ? [item] : [];
  if (url.pathname === "/api/site/timeline") return res.end(JSON.stringify({
    filters, cards: items.map((i) => ({ key: i.id, anchorAt: at, item: i, group: null })),
    nextCursor: null, dayCounts: populated ? { "2026-10-27": 1 } : {}, hot: null,
  }));
  if (url.pathname === "/api/site/pool") return res.end(JSON.stringify({
    filters, items, page: 1, pageCount: 1, total: items.length, todayCount: 0, freshness: at,
  }));
  res.statusCode = 404;
  res.end(JSON.stringify({ code: "not_found" }));
});

before(async () => { web = await startWebServer(api); });
after(async () => { await web?.stop(); });

async function html(path: string) {
  const res = await fetch(web.origin + path, { headers: { "user-agent": "Googlebot" } });
  assert.equal(res.status, 200, path);
  return res.text();
}

test("empty filter results are noindex, retain their canonical and remain followable", async () => {
  for (const base of ["/", "/all"]) {
    for (const query of ["?category=paper", "?channel=firstParty", "?tag=missing", "?category=opinion&tag=missing"]) {
      const body = await html(base + query);
      assert.match(body, /name="robots" content="noindex, follow"/, base + query);
      assert.match(body, /rel="canonical"/, base + query);
      assert.ok(body.includes((web.origin + base + query).replaceAll("&", "&amp;")), base + query);
    }
  }
});

test("empty unfiltered entry pages remain indexable, including tracking-only addresses", async () => {
  for (const path of ["/", "/all", "/?utm_source=fixture", "/all?utm_source=fixture"]) {
    assert.doesNotMatch(await html(path), /name="robots" content="noindex/, path);
  }
});

test("the same filter becomes indexable once matching content is returned", async () => {
  populated = true;
  try {
    for (const path of ["/?tag=missing", "/all?tag=missing"]) {
      const body = await html(path);
      assert.match(body, /筛选结果文章/);
      assert.doesNotMatch(body, /name="robots" content="noindex/, path);
    }
    assert.match(await html("/all?q=fixture"), /name="robots" content="noindex, follow"/);
  } finally { populated = false; }
});

test("populated filter pages describe their category and tag without tracking parameters", async () => {
  populated = true;
  try {
    for (const base of ["/", "/all"]) {
      const body = await html(`${base}?category=paper&tag=${encodeURIComponent("抓取与操作")}&utm_source=github`);
      assert.match(body, /<title>[^<]*论文[^<]*抓取与操作/);
      assert.doesNotMatch(body.match(/<link rel="canonical"[^>]+>/)?.[0] ?? "", /utm_source/);
    }
  } finally { populated = false; }
});
