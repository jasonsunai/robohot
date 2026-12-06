import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import * as cheerio from "cheerio";
import { chromium } from "@playwright/test";
import type { HotStripEntry } from "@aihot/contracts/site";
import { startWebServer, type WebServer } from "./web-server.ts";

let web: WebServer;
let allPending = false;
const api = createServer((req, res) => {
  const url = new URL(req.url!, "http://api.local");
  res.setHeader("Content-Type", "application/json");
  if (url.pathname === "/api/site/meta") return res.end(JSON.stringify({ changelogVersion: "hot-strip" }));
  if (url.pathname === "/api/v1/selected/snapshot") return res.end(JSON.stringify({ items: [], nextPage: null }));
  if (url.pathname === "/api/site/timeline") {
    const english = url.searchParams.get("lang") === "en";
    const hot: HotStripEntry[] = Array.from({ length: 5 }, (_, index) => {
      const rank = index + 1;
      const pending = english && (allPending || rank < 5);
      return { rank, title: english ? pending ? "English translation pending" : `Event ${rank}` : `热点 ${rank}`,
        ...(english ? { translationPending: pending } : {}), heat: 100 - rank, trend: "flat",
        storyPublicId: `story-${rank}`, itemId: null, participants: [], participantCount: 0 };
    });
    return res.end(JSON.stringify({ filters: { channel: "all", category: null, tag: null }, cards: [],
      nextCursor: null, dayCounts: {}, hot }));
  }
  res.statusCode = 404;
  return res.end(JSON.stringify({ code: "not_found" }));
});
before(async () => { web = await startWebServer(api, { ENGLISH_PUBLIC_ENABLED: "true" }); });
after(async () => { await web?.stop(); });
const rowSelector = "section[aria-labelledby='hot-topics'] > ol > li";

test("SSR keeps identical hotspot places, English placeholders and only ready detail links", async () => {
  const pages = await Promise.all(["/", "/en"].map(async path => {
    const response = await fetch(web.origin + path, { headers: { "user-agent": "Googlebot" } });
    assert.equal(response.status, 200, web.logs());
    return cheerio.load(await response.text());
  }));
  const ids = pages.map($ => $(rowSelector).map((_, row) => $(row).attr("data-story-id")).get());
  assert.deepEqual(ids[0], ["story-1", "story-2", "story-3", "story-4", "story-5"]);
  assert.deepEqual(ids[1], ids[0]);
  const english = pages[1]!;
  assert.equal(english(`${rowSelector} [aria-disabled='true']`).length, 4);
  assert.match(english(`${rowSelector} [aria-disabled='true']`).first().text(), /Translation pending/);
  assert.equal(english(`${rowSelector} a`).length, 1);
  assert.equal(english(`${rowSelector} a`).attr("href"), "/en/story/story-5");
  assert.doesNotMatch(english(rowSelector).text(), /热点/);
  allPending = true;
  try {
    const response = await fetch(web.origin + "/en", { headers: { "user-agent": "Googlebot" } });
    const $ = cheerio.load(await response.text());
    assert.equal($(rowSelector).length, 5);
    assert.equal($(`${rowSelector} a`).length, 0);
  } finally { allPending = false; }
});

test("desktop and phone preserve matching ranks while pending hotspots remain noninteractive", async () => {
  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const page = await browser.newPage();
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const ids: string[][] = [];
      for (const path of ["/", "/en"]) {
        await page.goto(web.origin + path);
        const rows = page.locator(rowSelector).filter({ visible: true });
        ids.push(await rows.evaluateAll(elements => elements.map(element => element.getAttribute("data-story-id")!)));
        if (path === "/en") {
          assert.equal(await rows.locator("a").count(), width === 1440 ? 1 : 0);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        }
      }
      assert.deepEqual(ids[0], width === 1440 ? ["story-1", "story-2", "story-3", "story-4", "story-5"] : ["story-1", "story-2", "story-3"]);
      assert.deepEqual(ids[1], ids[0]);
    }
  } finally { await browser.close(); }
});
