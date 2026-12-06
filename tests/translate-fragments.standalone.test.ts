import "./setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import * as cheerio from "cheerio";
import { fragmentPlan, shield } from "@aihot/backend/editorial/translate";

test("one long paragraph stays whole after bounded translation fragments", () => {
  const original = "中文长文段落。".repeat(1100);
  const plan = fragmentPlan(shield(original));
  assert.ok(plan.parts.length > 1);
  assert.ok(plan.parts.every((part) => Array.from(part).length <= 3500));
  const result = plan.assemble(plan.parts.map(() => "An English sentence."));
  assert.equal((result?.match(/An English sentence\./g) ?? []).length, plan.parts.length);
});

test("long post fragments do not cut a source URL at the batch boundary", () => {
  const url = "https://example.com/report?one=1&two=2";
  const plan = fragmentPlan(shield(`${"机".repeat(3490)}${url}${"机器人".repeat(100)}`));
  assert.ok(plan.parts.length > 1);
  assert.ok(plan.parts.some((part) => part.includes(url)));
  assert.ok(plan.parts.every((part) => !part.includes("https://") || part.includes(url)));
});

test("long inline markup preserves links, code and images without sending them to the model", () => {
  const original = `${"中文长文段落。".repeat(600)}<a href="https://example.com/source">中文长文段落。</a><code>robot.start()</code><img src="https://example.com/photo.jpg" alt="photo">${"中文长文段落。".repeat(600)}`;
  const plan = fragmentPlan(shield(original));
  assert.ok(plan.parts.length > 2);
  assert.ok(plan.parts.every((part) => Array.from(part).length <= 3500 && !/<|⟦|robot\.start|photo\.jpg/.test(part)));
  const result = plan.assemble(plan.parts.map(() => "An English sentence."));
  assert.ok(result);
  const $ = cheerio.load(result, null, false);
  assert.equal($("a").attr("href"), "https://example.com/source");
  assert.equal($("a").text(), "An English sentence.");
  assert.equal($("code").text(), "robot.start()");
  assert.equal($("img").attr("src"), "https://example.com/photo.jpg");
  assert.equal($("img").length, 1);
  assert.equal($.root().text().match(/An English sentence\./g)?.length, plan.parts.length);
});
