import assert from "node:assert/strict";
import test from "node:test";
import { aimagicNews, aimagicHeaders, AIMAGIC_LIST_URL, AIMAGIC_LIST_BODY } from "../backend/aimagic-news.ts";
import { readConnector } from "../backend/read.ts";

const item = { id: "159", title: "征程要闻｜九月高光时刻", createTime: "2026-09-30 15:14:38", updateTime: "2026-10-01 18:00:00" };
const response = (list: unknown[]) => ({ code: 200, data: { list } });
test("AIMagic retains the official publication display field and stable article link", () => {
  const [article] = aimagicNews(response([item]));
  assert.equal(article!.publishedAt!.toISOString(), "2026-09-30T07:14:38.000Z");
  assert.equal(article!.url, "https://www.aimagicrobot.com/aboutUs/newsCenter/159");
  assert.equal(article!.title, item.title);
  assert.equal((article!.raw as { dateText: string }).dateText, item.createTime);
});
test("AIMagic distinguishes public API errors, changed schema and a real empty list", () => {
  assert.deepEqual(aimagicNews(response([])), []);
  for (const value of [null, {code: 500,data:null}, {code:200,data:{items:[]}}, {code:200,data:{list:{}}}]) assert.throws(() => aimagicNews(value), /error|structure/);
});
test("AIMagic rejects undated and malformed records and removes duplicate IDs", () => {
  for (const value of [null,{...item,createTime:"2026-09"},{...item,id:"../159"},{...item,title:""}]) assert.throws(() => aimagicNews(response([item,value])), /Invalid/);
  assert.equal(aimagicNews(response([item,item])).length, 1);
});
test("AIMagic registered reader sends only the public frontend request and propagates failures", async () => {
  const now = 1792067530000;
  const articles = await readConnector("aimagicrobot", {now,read:async(url,headers,body) => {
    assert.equal(url,AIMAGIC_LIST_URL); assert.equal(body,AIMAGIC_LIST_BODY);
    assert.equal(headers?.requestTime,String(now)); assert.equal(headers?.sign,aimagicHeaders(now).sign);
    assert.match(headers!.sign!,/^[a-f0-9]{32}$/); return response([item]);
  }});
  assert.equal(articles.length,1);
  await assert.rejects(()=>readConnector("aimagicrobot",{read:async()=>{throw new Error("HTTP 503");}}),/HTTP 503/);
});
