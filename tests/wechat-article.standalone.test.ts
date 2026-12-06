import assert from "node:assert/strict";
import test from "node:test";
import { wechatArticle } from "../packages/backend/src/content/wechat.ts";
import { readable } from "../packages/backend/src/content/extract.ts";

const url = "https://mp.weixin.qq.com/s/public-article";
const html = `<html><body><h1 id="activity-name">Official robot update</h1><div id="js_content" style="visibility:hidden"><p>${"Published article text about a new robot. ".repeat(30)}</p><script>alert(1)</script></div><script>
var ct = "1787467632";
</script></body></html>`;

test("a public WeChat article yields its original publication time and hidden article text", () => {
  const article = wechatArticle(html, url)!;
  assert.equal(article.publishedAt.toISOString(), "2026-08-23T06:47:12.000Z");
  assert.ok(article.html.includes("Published article text"));
  assert.ok(!article.html.includes("<script"));
  const body = readable(html, url)!;
  assert.ok(body.text.startsWith("Published article text"));
  assert.equal(body.publishedAt?.toISOString(), article.publishedAt.toISOString());
});

test("WeChat challenges, short notes and foreign pages cannot supply article metadata", () => {
  assert.equal(wechatArticle('<html>环境异常<script>var ct = "1787467632";</script></html>', url), null);
  assert.equal(wechatArticle('<h1 id="activity-name">Title</h1><div id="js_content">Text</div>', url), null);
  assert.equal(readable("<p>" + "微信扫一扫可打开此内容，使用完整服务。".repeat(30) + "</p>", url), null);
  assert.equal(wechatArticle("create_timestamp: '1747045127' * 1", url), null);
  assert.equal(wechatArticle(html, "https://other.example/s/article"), null);
});
