import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { bootScript } from "../tracker.ts";

function load(hostname: string) {
  const scripts: Array<Record<string, unknown>> = [];
  const window = { addEventListener() {}, localStorage: { getItem: () => null }, location: { hostname, origin: `https://${hostname}`, href: `https://${hostname}/` } } as {
    location: { hostname: string; origin: string; href: string };
    robohotUmamiBeforeSend?: (type: string, payload: { url?: string; referrer?: string; [key: string]: unknown }) => unknown;
  };
  runInNewContext(bootScript, {
    window, URL, URLSearchParams,
    document: {
      addEventListener() {},
      createElement: () => {
        const script: Record<string, unknown> = {};
        script.setAttribute = (name: string, value: string) => { script[name] = value; };
        return script;
      },
      head: { appendChild: (script: Record<string, unknown>) => scripts.push(script) },
    },
  });
  return { scripts, window };
}

test("only the site's public domains load the configured Umami cloud tracker", () => {
  for (const host of ["localhost", "127.0.0.1", "staging.robohot.news", "other.example"]) {
    assert.equal(load(host).scripts.length, 0);
  }
  for (const host of ["robohot.news", "www.robohot.news"]) {
    const { scripts } = load(host);
    assert.equal(scripts.length, 1);
    assert.equal(scripts[0].src, "https://cloud.umami.is/script.js");
    assert.equal(scripts[0]["data-website-id"], "3f3b2f0a-f89b-40ad-ae7b-651b950e1c17");
    assert.equal(scripts[0]["data-before-send"], "robohotUmamiBeforeSend");
  }
});

test("the send hook excludes admin visits, including SPA transitions, while keeping reader pages", () => {
  const { window } = load("robohot.news");
  const send = window.robohotUmamiBeforeSend!;
  for (const url of ["/admin", "/admin/login?return=/all", "https://robohot.news/admin/sources"]) {
    assert.equal(send("event", { url }), false);
  }
  for (const url of ["/", "/all", "/admin-guide", "/topics?q=robot"]) {
    const payload = { url };
    assert.equal((send("event", payload) as { url: string }).url, new URL(url, "https://robohot.news").pathname);
  }
  window.location.href = "https://robohot.news/admin";
  assert.equal(send("event", {}), false);
});

test("analytics retain safe campaign parameters and omit private search and referrer parameters", () => {
  const { window } = load("robohot.news");
  const payload = {
    url: "https://robohot.news/en/all?q=private-search&utm_source=mail#result",
    referrer: "https://example.test/article?email=private@example.test#section",
    name: "pageview", screen: "1280x720", language: "en-US",
  };
  const sent = window.robohotUmamiBeforeSend!("event", payload) as typeof payload;
  assert.equal(sent.url, "/en/all?utm_source=mail");
  assert.equal(sent.referrer, "https://example.test/article");
  assert.equal(sent.name, payload.name);
  assert.equal(sent.screen, payload.screen);
  assert.equal(sent.language, payload.language);
  assert.match(payload.url, /private-search/);
  assert.match(payload.referrer, /private@example/);
  assert.doesNotMatch(JSON.stringify(sent), /private-search|private@example|#result|#section/);
  window.location.href = "https://robohot.news/all?q=another-private-search#top";
  assert.equal((window.robohotUmamiBeforeSend!("event", {}) as { url: string }).url, "/all");
});

test("campaign values are allowlisted and cannot carry arbitrary search content", () => {
  const { window } = load("robohot.news");
  const sent = window.robohotUmamiBeforeSend!("event", {
    url: "/?utm_source=github&utm_campaign=weekly-2026-W46&utm_content=user%40example.com&utm_medium=community&token=secret&q=private",
  }) as { url: string };
  assert.equal(sent.url, "/?utm_source=github&utm_medium=community&utm_campaign=weekly-2026-W46");
});

test("local exclusion also suppresses SPA pageviews and actions", () => {
  const { window } = load("robohot.news");
  (window as unknown as { localStorage: { getItem: () => string } }).localStorage.getItem = () => "true";
  assert.equal(window.robohotUmamiBeforeSend!("event", { url: "/" }), false);
  assert.equal(window.robohotUmamiBeforeSend!("event", { url: "/topics/embodied", name: "rss_copy" }), false);
});

test("blocked storage suppresses analytics without throwing into the page", () => {
  const { window } = load("robohot.news");
  (window as unknown as { localStorage: { getItem: () => never } }).localStorage.getItem = () => { throw new Error("Storage access denied"); };
  assert.equal(window.robohotUmamiBeforeSend!("event", { url: "/" }), false);
});
