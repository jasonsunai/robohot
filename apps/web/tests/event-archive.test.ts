import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import * as cheerio from "cheerio";
import { startWebServer, type WebServer } from "./web-server.ts";

let web: WebServer;
const api = createServer((req, res) => {
  res.setHeader("Content-Type", "application/json");
  if (req.url === "/api/health") return res.end(JSON.stringify({ ok: true }));
  if (req.url === "/api/site/meta") return res.end(JSON.stringify({ changelogVersion: "2026-11-14" }));
  if (/^\/api\/growth\/events\?page=[12](&lang=en)?$/.test(req.url ?? "")) {
    const page = req.url!.includes("page=2") ? 2 : 1;
    const english = req.url!.includes("lang=en");
    return res.end(JSON.stringify({ page, pageCount: 2, total: 41,
      stories: [{ publicId: `event-${page}`, title: english ? `Event ${page}` : `历史事件 ${page}`, at: "2026-10-01T00:00:00Z" }] }));
  }
  res.statusCode = 404;
  res.end(JSON.stringify({ code: "not_found" }));
});
before(async () => { web = await startWebServer(api, { ENGLISH_PUBLIC_ENABLED: "true" }); });
after(() => web.stop());

test("event archive SSR exposes historical event links, canonical URLs and crawlable pagination", async () => {
  for (const page of [1, 2]) {
    const path = page === 1 ? "/events" : "/events/page/2";
    const response = await fetch(web.origin + path);
    assert.equal(response.status, 200, web.logs());
    assert.match(response.headers.get("cache-control")!, /no-store/);
    const $ = cheerio.load(await response.text());
    assert.equal($("main a[href='/story/event-" + page + "']").text(), `历史事件 ${page}`);
    assert.equal($("link[rel='canonical']").attr("href"), web.origin + path);
    if (page === 1) assert.equal($("[aria-label='语言'] a[lang='en']").attr('href'), '/en/events');
    assert.ok($("nav[aria-label='分页'] a[href='/events']").length > 0);
    assert.ok($("nav[aria-label='分页'] a[href='/events/page/2']").length > 0);
  }
  const first = await fetch(web.origin + "/events/page/1", { redirect: "manual" });
  assert.equal(first.status, 308);
  assert.equal(first.headers.get("location"), "/events");
  for (const path of ["/events/page/0", "/events/page/3"]) assert.equal((await fetch(web.origin + path)).status, 404);
});
test("English archive retains English titles and event destinations", async () => {
  const response = await fetch(web.origin + "/en/events");
  assert.equal(response.status, 200, web.logs());
  const $ = cheerio.load(await response.text());
  assert.equal($("main h1").text(), "Robot event archive");
  assert.equal($("main a[href='/en/story/event-1']").text(), "Event 1");
  assert.equal($("link[rel='canonical']").attr("href"), web.origin + "/en/events");
  assert.ok($("nav[aria-label='Pages'] a[href='/en/events/page/2']").length > 0);
});
