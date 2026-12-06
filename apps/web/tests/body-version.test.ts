import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { chromium, expect } from "@playwright/test";
import { startWebServer, type WebServer } from "./web-server.ts";

let web: WebServer;
const api = createServer((req, res) => {
  const url = new URL(req.url!, "http://api.local");
  res.setHeader("Content-Type", "application/json");
  if (url.pathname === "/api/site/meta") return res.end(JSON.stringify({ changelogVersion: "body-versions" }));
  if (url.pathname === "/api/health") return res.end("{}");
  if (url.pathname === "/api/site/track") { res.statusCode = 204; return res.end(); }
  if (url.pathname === "/api/site/items/availability") return res.end(JSON.stringify({ "body-choice": { status: "public" } }));
  if (url.pathname.startsWith("/api/site/items/")) {
    const english = url.searchParams.get("lang") === "en";
    const original = url.pathname.endsWith("/original") || (!english && url.searchParams.get("body") !== "translation");
    const failed = url.pathname.includes("body-failed");
    const html = original ? "<p>来源正文保持中文。</p>" : failed ? null : "<p>The translated body stays English.</p>";
    const base = { id: failed ? "body-failed" : "body-choice", channel: "news", title: english ? "English article heading" : "中文文章标题",
      summary: english ? "English guide." : "中文导读。", reason: null, source: { name: "Fixture" },
      links: { original: "https://example.org/source" }, publishedAt: "2026-11-01T00:00:00Z", discoveredAt: "2026-11-01T00:00:00Z",
      timelineAt: "2026-11-01T00:00:00Z", selected: true, readingMode: "full", indexable: true, x: null,
      story: null, relatedStories: [], topics: [], category: null, tags: [], score: 90, author: null,
      outline: [], group: null, markdownAvailable: true, hasTranslation: true,
      bodyVersion: original ? "original" : "translation", bodyTranslation: { language: "en", status: failed ? "failed" : "ready" } };
    return res.end(JSON.stringify({ ...base, bodyLanguage: original ? "original" : "en", body: english
      ? { html, kind: original ? "original" : "translation", complete: true }
      : { zh: original ? null : html, original: original ? html : null, zhKind: "translation", complete: true } }));
  }
  res.statusCode = 404;
  res.end("{}");
});
before(async () => { web = await startWebServer(api, { ENGLISH_PUBLIC_ENABLED: "true" }); });
after(async () => { await web?.stop(); });

test("original/translation switches preserve desktop and phone site language and article copy", async () => {
  const browser = await chromium.launch({ channel: "chromium" });
  try {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      for (const prefix of ["", "/en"]) {
        const english = !!prefix;
        await page.goto(`${web.origin}${prefix}/items/body-choice`);
        const tabs = page.getByRole("navigation", { name: english ? "Text version" : "正文版本" });
        const title = english ? "English article heading" : "中文文章标题";
        await tabs.getByRole("link", { name: english ? "Original" : "原文", exact: true }).click();
        await expect(page.locator(".prose")).toHaveText("来源正文保持中文。");
        await expect(page).toHaveURL(`${web.origin}${prefix}/items/body-choice/original`);
        await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
        await tabs.getByRole("link", { name: english ? "Translation" : "译文", exact: true }).click();
        await expect(page.locator(".prose")).toHaveText("The translated body stays English.");
        await expect(page).toHaveURL(`${web.origin}${prefix}/items/body-choice?body=translation`);
        assert.equal(new URL(page.url()).searchParams.get("body"), "translation");
        await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
        const links = await tabs.locator("a").evaluateAll(nodes => nodes.map(node => node.getAttribute("href")));
        assert.ok(links.every(link => link?.startsWith(`${prefix}/items/body-choice`)));
        assert.equal(links.length, 2);
      }
      await page.goto(`${web.origin}/en/items/body-failed?body=translation`);
      await expect(page.getByRole("status")).toContainText("Translation could not be completed");
      await page.getByRole("navigation", { name: "Text version" }).getByRole("link", { name: "Original", exact: true }).click();
      await expect(page.locator(".prose")).toHaveText("来源正文保持中文。");
      await page.close();
    }
  } finally { await browser.close(); }
});
