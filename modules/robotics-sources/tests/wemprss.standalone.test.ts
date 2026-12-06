import assert from "node:assert/strict";
import { test } from "node:test";
import { WEMPRSS_ACCOUNTS, readWeRss } from "../backend/wemprss.ts";

const sourceId = "robotics-v2-092-wechat";
const account = WEMPRSS_ACCOUNTS[sourceId];
const baseUrl = "http://127.0.0.1:8101";
const now = Date.parse("2026-11-29T12:00:00Z");
const article = {
  id: "a123", title: " 公众号 文章 ", updated: "2026-11-29T09:15:00+08:00",
  link: "https://mp.weixin.qq.com/s/long~short?scene=2", feed: { id: account.feedId },
  content: '<p>正文</p><script>忽略</script><img data-src="https://mmbiz.qpic.cn/mmbiz_png/abc/640">',
};

test("WeRSS export keeps the original link, source timestamp and sanitized body across feed pages", async () => {
  const offsets: number[] = [];
  const items = await readWeRss(sourceId, { baseUrl, now, fetch: async (input, request) => {
    const url = new URL(String(input));
    assert.equal(url.origin, baseUrl);
    assert.equal(url.pathname, `/feed/${account.feedId}.json`);
    assert.equal(url.searchParams.get("is_update"), "true");
    assert.equal(request?.redirect, "error");
    const off = Number(url.searchParams.get("offset"));
    offsets.push(off);
    const rows = off === 0 ? Array.from({ length: 20 }, (_, i) => ({ ...article, link: `${article.link.split("?")[0]}${i}` })) : [article];
    return Response.json({ name: account.name, items: rows });
  } });
  assert.deepEqual(offsets, [0, 20]);
  const last = items.at(-1)!;
  assert.equal(items.length, 21);
  assert.equal(last.url, "https://mp.weixin.qq.com/s/long_short");
  assert.equal(last.publishedAt?.toISOString(), "2026-11-29T01:15:00.000Z");
  assert.equal(last.title, "公众号 文章");
  assert.equal(last.bodyText, "正文");
  assert.deepEqual(last.media, [{ kind: "image", url: "https://mmbiz.qpic.cn/mmbiz_png/abc/640" }]);
});

test("WeRSS export rejects a mismatched account, unrelated external link or ambiguous timestamp", async () => {
  for (const row of [
    { ...article, link: "https://example.com/s/unrelated" },
    { ...article, link: "https://mp.weixin.qq.com/s?__biz=unrelated&mid=42&idx=1&sn=abc" },
    { ...article, feed: { id: "wrong" } },
    { ...article, updated: "2026-11-29T09:15:00" },
  ]) {
    await assert.rejects(readWeRss(sourceId, { baseUrl, now, fetch: async () => Response.json({ name: account.name, items: [row] }) }), /invalid article/);
  }
});
