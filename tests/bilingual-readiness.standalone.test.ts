import assert from "node:assert/strict";
import { test } from "node:test";
import { bilingualInventoryErrors } from "../scripts/bilingual-readiness.ts";

const now = new Date("2026-11-03T09:00:00Z");
const counts = (ready: number, pending = 0) => ({ ready, pending, stale: 0, needs_human_review: 0, not_found: 0 });
const inventory = () => ({
  t0: "2026-11-03T08:30:00.000Z",
  databaseName: "robohot_production",
  scope: "released public and summary-only article pages from editorial sources; publicly reported unmerged stories; all retained reports",
  articles: [{ count: 2 }], stories: { count: 1 }, reports: [{ count: 1 }],
  quotedPosts: { variants: 2, sourceEnglish: 1, savedReady: 1, structuralEmpty: 0, pending: 0 },
  readiness: {
    articles: { counts: counts(2), blockers: [] as unknown[] },
    stories: { counts: counts(1), blockers: [] as unknown[] },
    reports: { counts: counts(1), blockers: [] as unknown[] },
  },
});

test("a fresh, complete inventory passes only the content coverage gate", () => {
  assert.deepEqual(bilingualInventoryErrors(inventory(), now), []);
});

test("missing copy, quoted text, and an inconsistent blocker list each stop the gate", () => {
  const missing = inventory();
  missing.readiness.articles.counts = counts(1, 1);
  missing.readiness.articles.blockers = [{ id: "article-1", status: "pending" }];
  missing.quotedPosts = { ...missing.quotedPosts, savedReady: 0, pending: 1 };
  const errors = bilingualInventoryErrors(missing, now);
  assert.ok(errors.some((error) => error.includes("articles 仍有 1")));
  assert.ok(errors.some((error) => error.includes("X 引用帖仍有 1")));
  missing.readiness.articles.blockers = [];
  assert.ok(bilingualInventoryErrors(missing, now).some((error) => error.includes("总数或阻塞清单")));
  missing.readiness.articles.blockers = [{ id: "article-1", status: "stale" }];
  assert.ok(bilingualInventoryErrors(missing, now).some((error) => error.includes("总数或阻塞清单")));
});

test("an empty, stale, or wrong-scope inventory cannot approve a deployment", () => {
  const empty = inventory();
  empty.articles = [];
  empty.readiness.articles.counts = counts(0);
  assert.ok(bilingualInventoryErrors(empty, now).some((error) => error.includes("公开文章总数为空")));
  const stale = inventory();
  stale.t0 = "2026-11-02T08:30:00.000Z";
  assert.ok(bilingualInventoryErrors(stale, now).some((error) => error.includes("最近两小时")));
  const wrongScope = inventory();
  wrongScope.scope = "last 7 days";
  assert.ok(bilingualInventoryErrors(wrongScope, now).some((error) => error.includes("盘点范围")));
  const testDatabase = inventory();
  testDatabase.databaseName = "robohot_test";
  assert.ok(bilingualInventoryErrors(testDatabase, now).some((error) => error.includes("非测试库")));
});
