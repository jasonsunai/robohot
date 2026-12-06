import assert from "node:assert/strict";
import test from "node:test";
import { braincoNews, readBraincoNews, BRAINCO_NEWS_URL } from "../backend/brainco-news.ts";
import { readConnector } from "../backend/read.ts";
const item = {documentId:"wc47rl6fgzpfpozhn26zygbb",title:"强脑科技发布 Revo3",time:"2026-04-09",img:{formats:["small","large"]}};
function page(items: unknown[]) { return `<script>self.__next_f.push(${JSON.stringify([1,`7:${JSON.stringify({initialNewsList:items})}\n`])})</script>`; }
test("BrainCo reads literal Flight data including nested arrays and escaped bracket characters",()=>{
  const [article]=braincoNews(page([{...item,title:'Revo3 [news] "release"'}]));
  assert.equal(article!.title,'Revo3 [news] "release"');
  assert.equal(article!.url,`https://www.brainco.cn/zh-CN/news/${item.documentId}`);
  assert.equal(article!.publishedAt!.toISOString(),"2026-04-09T00:00:00.000Z");
});
test("BrainCo distinguishes a genuine empty array from missing or truncated data",()=>{
 assert.deepEqual(braincoNews(page([])),[]);
 for(const html of ['<script>unrelated()</script>',page([item]).replace('initialNewsList','changed'),'<script>self.__next_f.push([1,"7:{\\"initialNewsList\\":["])</script>']) assert.throws(()=>braincoNews(html),/missing|incomplete/);
});
test("BrainCo rejects invalid dates and identities, never executes script, and deduplicates",()=>{
 for(const value of [null,{...item,time:"2026-04"},{...item,documentId:"../bad"},{...item,title:""}])assert.throws(()=>braincoNews(page([item,value])),/Invalid/);
 assert.equal(braincoNews(page([item,item])).length,1);
 assert.throws(()=>braincoNews('<script>self.__next_f.push(globalThis.sideEffect=true)</script>'),/missing/);
});
test("BrainCo registered reader reads its official listing and propagates HTTP errors",async()=>{
 assert.equal((await readConnector("brainco",{readText:async url=>{return url===BRAINCO_NEWS_URL?page([item]):'<meta property="article:published_time" content="2026-04-09T12:15:00.000Z">';}})).length,1);
 await assert.rejects(()=>readConnector("brainco",{readText:async()=>{throw new Error("HTTP 503");}}),/HTTP 503/);
});

test("BrainCo uses the original instant across a Beijing calendar boundary and refuses guessed timestamps",async()=>{
 const read=async(url:string)=>url===BRAINCO_NEWS_URL?page([item]):'<script type="application/ld+json">{"@type":"NewsArticle","datePublished":"2026-02-26T16:00:00.000Z"}</script>';
 const [article]=await readBraincoNews(read);
 assert.equal(article!.publishedAt!.toISOString(),"2026-02-26T16:00:00.000Z");
 for(const date of ["2026-02-26","2026-02-26T16:00:00","invalid"])await assert.rejects(()=>readBraincoNews(async url=>url===BRAINCO_NEWS_URL?page([item]):`<meta property="article:published_time" content="${date}">`),/timestamp/);
});
