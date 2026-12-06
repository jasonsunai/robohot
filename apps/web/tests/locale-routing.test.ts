import assert from "node:assert/strict";
import { test } from "node:test";
import { isAdminPath, localeFromPath, localizedPath } from "../app/lib/locale.ts";
import { isApiOwned } from "@aihot/contracts/http-policy";
import routes from "../app/routes.ts";

test("language paths preserve the object and reading mode", () => {
  assert.equal(localeFromPath("/"), "zh-CN");
  assert.equal(localeFromPath("/english"), "zh-CN");
  assert.equal(localeFromPath("/en/items/abc/original"), "en");
  assert.equal(localizedPath("/items/abc/original", "en"), "/en/items/abc/original");
  assert.equal(localizedPath("/en/items/abc/original", "zh-CN"), "/items/abc/original");
  assert.equal(localizedPath("/", "en"), "/en");
  assert.equal(localizedPath("/en", "zh-CN"), "/");
});

test("only the Chinese admin path is classified as admin", () => {
  assert.equal(isAdminPath("/admin"), true);
  assert.equal(isAdminPath("/admin/content/abc"), true);
  assert.equal(isAdminPath("/en/admin"), false);
  assert.equal(isAdminPath("/en/admin/content/abc"), false);
  assert.equal(isAdminPath("/en/administrator"), false);
});

test("every public Chinese page has a separate English route ID", () => {
  const path = (entry: (typeof routes)[number]) => "index" in entry && entry.index
    ? "" : "path" in entry && typeof entry.path === "string" ? entry.path : null;
  const adminStart = routes.findIndex((entry) => path(entry) === "admin/login");
  const chinese = routes.slice(0, adminStart).map(path).filter((value): value is string => value !== null && value !== "en" && !value.startsWith("en/"));
  const english = routes.filter((entry) => path(entry) === "en" || path(entry)?.startsWith("en/"));
  const englishPaths = new Set(english.map(path));
  assert.deepEqual(chinese.filter((value) => !englishPaths.has(value ? `en/${value}` : "en")), []);
  assert.equal(english.length, chinese.length);
  const ids = english.map((entry) => "id" in entry ? entry.id : null);
  assert.ok(ids.every((id) => typeof id === "string" && id.length > 0));
  assert.equal(new Set(ids).size, ids.length);
});

test("English feeds and Markdown downloads reach the API through the Web proxy", () => {
  assert.equal(isApiOwned("/en/feed.xml"), true);
  assert.equal(isApiOwned("/en/feed/all.xml"), true);
  assert.equal(isApiOwned("/en/llms.txt"), true);
  assert.equal(isApiOwned("/en/feed/full.xml"), true);
  assert.equal(isApiOwned("/en/feed/daily.xml"), true);
  assert.equal(isApiOwned("/en/items/article-1/markdown"), true);
  assert.equal(isApiOwned("/en/items/article-1"), false);
  assert.equal(isApiOwned("/sitemaps/en-1.xml"), true);
  assert.equal(isApiOwned("/sitemap-en-1.xml"), true);
  assert.equal(isApiOwned("/sitemap-zh-2.xml"), true);
});
