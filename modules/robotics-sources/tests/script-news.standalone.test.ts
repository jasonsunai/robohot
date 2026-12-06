import assert from "node:assert/strict";
import test from "node:test";
import { lightwheelNews, spiritNews, haribitNews, readScriptNews } from "../backend/script-news.ts";
const light=(cards:string)=>`i.d(t,{D:()=>d,W:()=>h});let d=[${cards}],h=[];`;
const spirit=(cards:string)=>`const qi=[${cards}];function ga(l){return qi.find(t=>t.id===l)}`;
const lightCard='{url:"/media/egosuite-open100k",title:"EgoSuite-Open100K",desc:`brackets [] and {text}`,img:asset.A.src,time:"August 21, 2026"}';
const spiritCard='{id:"spirit-v1-5",title:"Spirit-v1.5",summary:`Not executable: ${globalThis.sideEffect=1}`,date:"2026-01-11",tags:["Robotics"]}';
for(const [name,parse,page,card,iso]of [["Lightwheel",lightwheelNews,light,lightCard,"2026-08-20T16:00:00.000Z"],["Spirit",spiritNews,spirit,spiritCard,"2026-01-11T00:00:00.000Z"]]as const){
 test(`${name}: reads literal publication fields, nested structures and duplicate links safely`,()=>{
  const rows=parse(page(`${card},${card}`));assert.equal(rows.length,1);assert.equal(rows[0]!.publishedAt!.toISOString(),iso);assert.match(rows[0]!.url,/^https:\/\//);
  assert.equal((globalThis as {sideEffect?:unknown}).sideEffect,undefined);
 });
 test(`${name}: distinguishes empty, malformed and changed structures`,()=>{
  assert.deepEqual(parse(page('')),[]);assert.throws(()=>parse('changed'),/changed/);assert.throws(()=>parse(page(card).replace('date:', 'renamed:').replace('time:','renamed:')),/field missing/);
  assert.throws(()=>parse(page(card).replace('2026-01-11','2026-01').replace('August 21, 2026','August 2026')),/Invalid/);
  assert.throws(()=>parse(page(card).replace(card+']',card)),/incomplete|changed|missing/);
 });
}
test("Lightwheel discovers the public data script and rejects missing scripts or failed reads",async()=>{
 const calls:string[]=[];const rows=await readScriptNews('lightwheel',async url=>{calls.push(url);return url.endsWith('/blogs')?'<script src="https://lw-cdn.lightwheel.net/build/lightwheel/_next/static/chunks/8333-abc123.js"></script>':light(lightCard);});
 assert.equal(rows.length,1);assert.equal(calls.length,2);
 const migrated = await readScriptNews('lightwheel', async url => url.endsWith('/blogs')
   ? '<script src="https://website-static.lightwheel.ai/_next/static/chunks/8333-abc123.js"></script>' : light(lightCard));
 assert.deepEqual(migrated, rows);
 await assert.rejects(()=>readScriptNews('lightwheel',async()=>'<script src="https://example.org/8333-abc.js"></script>'),/changed/);
 await assert.rejects(()=>readScriptNews('lightwheel',async()=>{throw new Error('HTTP 503');}),/HTTP 503/);
});
test("Spirit discovers its list module without executing either script",async()=>{
 const rows=await readScriptNews('spirit-ai',async url=>url.endsWith('/blog/')?'<script src="/blog/assets/index-abc.js"></script>':url.includes('index-')?'const deps=["assets/blogs-abc.js"]':spirit(spiritCard));
 assert.equal(rows.length,1);
 await assert.rejects(()=>readScriptNews('spirit-ai',async()=>'<html>login</html>'),/changed/);
});

const haribit = (cards: string) => 'let hero=[{title:`Product`,href:`/product/xr01`}],z=[' + cards + '];n(z,e=>i(`a`,{key:e.title,href:e.href,class:`latest-news-card`}))';
const haribitCard = '{title:`融资进展`,date:`2026年5月26日 北京`,datetime:`2026年5月26日`,summary:`真实公告`,image:`/image.webp`,href:`/news-detail/ha02if702f`}';
test("Haribit reads only independently linked news, preserves full dates and deduplicates", () => {
  const rows = haribitNews(haribit(`${haribitCard},${haribitCard}`));
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.url, "https://www.haribit.com/news-detail/ha02if702f");
  assert.equal(rows[0]!.publishedAt!.toISOString(), "2026-05-25T16:00:00.000Z");
});
test("Haribit handles an empty list and rejects changed structure, bad dates and executable templates", () => {
  assert.deepEqual(haribitNews(haribit("")), []);
  assert.throws(() => haribitNews("changed"), /changed/);
  assert.throws(() => haribitNews(haribit(haribitCard.replace("datetime:", "renamed:"))), /field missing/);
  assert.throws(() => haribitNews(haribit(haribitCard.replace("datetime:`2026年5月26日`", "datetime:`2026年5月`"))), /Invalid/);
  assert.throws(() => haribitNews(haribit(haribitCard.replace("融资进展", "${globalThis.sideEffect=1}"))), /field missing/);
  assert.equal((globalThis as { sideEffect?: unknown }).sideEffect, undefined);
});
test("Haribit discovers its news component and propagates HTTP errors", async () => {
  const read = async (url: string) => url.endsWith("/news-center") ? '<script src="/assets/index-abc.js"></script>' :
    url.includes("index-") ? 'const deps=["assets/news-center-abc.js"]' : haribit(haribitCard);
  assert.equal((await readScriptNews("haribit", read)).length, 1);
  await assert.rejects(() => readScriptNews("haribit", async () => "<html>empty</html>"), /changed/);
  await assert.rejects(() => readScriptNews("haribit", async () => { throw new Error("HTTP 503"); }), /HTTP 503/);
});
