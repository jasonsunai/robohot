import assert from "node:assert/strict";
import test from "node:test";
import { bearNews } from "../backend/bear-news.ts";
import { readConnector } from "../backend/read.ts";

const card = { date: "September 28, 2026", text: "SoftBank Robotics Launches Next-Generation Serving Robot Servi Q", href: "https://www.softbankrobotics.com/news/20260928/" };
function page(cards: typeof card[]) {
  const literal = cards.map(c => `{date:${JSON.stringify(c.date)},text:${JSON.stringify(c.text)},href:${JSON.stringify(c.href)},}`).join(",");
  return `<div id="en-news-root"></div><script>drawNewsTable(document.getElementById("en-news-root"),[${literal}]);</script>`;
}
test("Bear reads official literal cards without executing JavaScript and retains their original links", () => {
  const [item] = bearNews(page([card]));
  assert.equal(item!.title, card.text);
  assert.equal(item!.url, card.href);
  assert.equal(item!.publishedAt!.toISOString(), "2026-09-27T16:00:00.000Z");
  assert.equal((item!.raw as { dateText: string }).dateText, card.date);
});
test("Bear distinguishes an explicit empty list from a missing or changed table", () => {
  assert.deepEqual(bearNews(page([])), []);
  assert.throws(() => bearNews("<script>unrelated()</script>"), /missing/);
  assert.throws(() => bearNews('<script>drawNewsTable(document.getElementById("en-news-root"), [{renamed:1}]);</script>'), /structure changed/);
});
test("Bear refuses undated, malformed and non-HTTP cards and deduplicates original URLs", () => {
  assert.throws(() => bearNews(page([{ ...card, date: "September 2026" }])), /invalid/);
  assert.throws(() => bearNews(page([{ ...card, href: "javascript:alert(1)" }])), /invalid/);
  assert.equal(bearNews(page([card, card])).length, 1);
  assert.throws(() => bearNews(page([card]).replace("}]);", "},{renamed:1}]);")), /structure changed/);
});
test("Bear connector propagates a failed response rather than reporting an empty successful source", async () => {
  await assert.rejects(() => readConnector("bearrobotics", { readText: async () => { throw new Error("HTTP 403"); } }), /HTTP 403/);
});
