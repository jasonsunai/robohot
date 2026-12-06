import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { chromium } from "@playwright/test";
import * as cheerio from "cheerio";
import type { ReportDetail } from "@aihot/contracts/site";
import { startWebServer, type WebServer } from "./web-server.ts";

let web: WebServer;
const keys = { daily: "2026-11-10", weekly: "2026-W45", monthly: "2026-10" };
const api = createServer((req, res) => {
  const url = new URL(req.url!, "http://api.local");
  const english = url.searchParams.get("lang") === "en";
  res.setHeader("Content-Type", "application/json");
  const send = (body: unknown) => res.end(JSON.stringify(body));
  if (url.pathname === "/api/site/meta") return send({ changelogVersion: "layout-fixture" });
  if (url.pathname === "/api/health") return send({ ok: true });
  if (url.pathname === "/api/v1/selected/snapshot") return send({ items: [], nextPage: null });
  if (url.pathname === "/api/site/timeline") return send({ filters: { channel: "all", category: null, tag: null },
    cards: [{ key: "a-layout", anchorAt: "2026-11-10T06:00:00Z", group: null, item: { id: "layout", title: english ? "A robot learns a new skill" : "机器人学会新技能",
      summary: english ? "The robotics team released a new learning system." : "机器人团队发布新的学习系统。", reason: null,
      source: { name: "Robot Lab" }, publishedAt: "2026-11-10T06:00:00Z", timelineAt: "2026-11-10T06:00:00Z", category: "robo-models", tags: [], score: 90, selected: true, channel: "news", x: null } }],
    nextCursor: null, hot: null, dayCounts: { "2026-11-10": 1 } });
  const match = /^\/api\/site\/reports\/(daily|weekly|monthly)(?:\/(latest-page|[^/]+))?$/.exec(url.pathname);
  if (match) {
    const kind = match[1] as keyof typeof keys;
    const title = english ? `${kind} English lead` : `${kind} 中文头条`;
    const citation = { itemId: "layout", title, summary: english ? `${kind} full English report content.` : `${kind} 完整的中文报告内容。`,
      sourceName: "Robot Lab", sourceIconUrl: null, publishedAt: "2026-11-10T06:00:00Z", sourceUrl: "https://example.test/source", firstParty: true, available: true, otherSources: 0 };
    const report: ReportDetail = { kind, key: keys[kind], issueNumber: 1, title,
      generatedAt: "2026-11-10T06:00:00Z", lead: { title, leadParagraph: citation.summary }, leadItemId: "layout", overview: citation.summary,
      highlights: [citation], sections: [{ label: english ? "Products" : "产品", summary: citation.summary, items: [citation] }], flashes: [],
      cover: null, metrics: { totalEvents: 1 }, readingMinutes: 1, prev: null, next: null };
    const index = [{ key: report.key, issueNumber: 1, title, count: 1 }];
    return send(match[2] === "latest-page" ? { index, report } : match[2] ? report : { kind, items: index });
  }
  res.statusCode = 404;
  return send({ code: "not_found" });
});
before(async () => { web = await startWebServer(api, { ENGLISH_PUBLIC_ENABLED: "true" }); });
after(async () => { await web?.stop(); });

test("Chinese and English featured pages and editions use the same layout structures", async () => {
  for (const page of ["", "daily", "weekly", "monthly"]) {
    const pages = await Promise.all([`/${page}`, `/en${page ? `/${page}` : ""}`].map(async path => {
      const response = await fetch(web.origin + path, { headers: { "user-agent": "Googlebot" } });
      assert.equal(response.status, 200, `${path}: ${web.logs()}`);
      return cheerio.load(await response.text());
    }));
    if (!page) {
      for (const $ of pages) assert.equal($("article[data-item-id='layout']").length, 1);
      assert.equal(pages[0]!("article[data-item-id]").attr("class"), pages[1]!("article[data-item-id]").attr("class"));
    } else {
      for (const $ of pages) {
        assert.equal($(".report-shell").length, 1);
        assert.equal($("#report-start").length, 1);
      }
      assert.equal(pages[0]!(".report-shell").attr("class"), pages[1]!(".report-shell").attr("class"));
      assert.ok(pages[1]!("main").text().includes(`${page} full English report content.`));
      assert.doesNotMatch(pages[1]!("main").text(), /中文头条|完整的中文报告/);
    }
  }
});

test("English edition navigation keeps its content and switch buttons fit desktop and phone widths", { timeout: 90_000 }, async () => {
  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${web.origin}/en/daily`);
    await page.locator(".report-shell").waitFor();
    for (const kind of ["weekly", "monthly", "daily"] as const) {
      await page.locator(`.report-shell aside a[href='/en/${kind}']`).first().click();
      await page.waitForURL(`**/en/${kind}`);
      await page.getByText(`${kind} full English report content.`, { exact: true }).first().waitFor({ timeout: 5000 });
    }
    const wordmarkFits = await page.locator("#report-start svg").evaluate(svg => {
      const box = (svg as SVGSVGElement).viewBox.baseVal;
      const text = svg.querySelector("text")!.getBBox();
      return text.y >= box.y && text.y + text.height <= box.y + box.height;
    });
    assert.equal(wordmarkFits, true, "English nameplate must fit its SVG viewBox");
    for (const width of [1440, 1024]) {
      await page.setViewportSize({ width, height: 1000 });
      const bounds = await page.locator("aside [role='group'][aria-label='Language']").evaluate(group => {
        const outer = group.getBoundingClientRect();
        return [...group.querySelectorAll("a")].map(link => { const box = link.getBoundingClientRect(); return {
          fits: box.left >= outer.left && box.right <= outer.right, height: box.height,
          nowrap: getComputedStyle(link).whiteSpace === "nowrap",
        }; });
      });
      assert.equal(bounds.length, 2);
      assert.ok(bounds.every(button => button.fits && button.nowrap && button.height < 40), JSON.stringify(bounds));
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".report-shell a[href='/en/weekly']").filter({ visible: true }).first().click();
    await page.waitForURL("**/en/weekly");
    await page.getByText("weekly full English report content.", { exact: true }).first().waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
