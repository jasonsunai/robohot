import assert from "node:assert/strict";
import { test } from "node:test";
import { reusableEnglishCopy, validEnglishCopy } from "../packages/backend/src/editorial/localize.ts";
import type { PublicationCopyInput, EnglishCopy } from "../packages/backend/src/publication/localizations.ts";
const input = (title:string):PublicationCopyInput=>({title,summary:"公司发布2款新品",reason:"更新涉及2个产品",articleRevision:1,
  publicationRevision:1,originalTitle:null,sourceTitle:title,sourceExcerpt:null,sourceLanguage:null,visibility:"public",bodyMode:"summary"});
const copy:EnglishCopy={title:"Robotics market news roundup",summary:"The company launches 2 products",reason:"Updates cover 2 products",origin:"model"};
test("long textual titles can be summarized without matching every source number",()=>{
  const source=input("【行业速览20条】"+"公司公告融资3亿元和发布4个产品。".repeat(20));
  assert.equal(validEnglishCopy(source,copy),true);
  assert.equal(validEnglishCopy(source,{...copy,title:"中文概括标题"}),false);
  assert.equal(validEnglishCopy(source,{...copy,title:"A".repeat(241)}),false);
  assert.equal(validEnglishCopy(source,{...copy,summary:"The company launches 3 products"}),false);
  assert.equal(validEnglishCopy(source,{...copy,reason:"Updates cover 3 products"}),false);
  assert.equal(validEnglishCopy(source,{...copy,summary:null}),false);
});
test("normal title boundary and long links still preserve their numbers",()=>{
  const normal=input("A".repeat(238)+" 2");
  assert.equal(normal.title.length,240);
  assert.equal(validEnglishCopy(normal,{...copy,title:"Company launches 3 products"}),false);
  assert.equal(validEnglishCopy(normal,{...copy,title:"Company launches 2 products"}),true);
  const url="https://example.com/"+"a".repeat(250)+"/2";
  assert.equal(validEnglishCopy(input(url),{...copy,title:url}),true);
  assert.equal(validEnglishCopy(input(url),{...copy,title:url.slice(0,-1)+"3"}),false);
  const title="A long English source announcement. ".repeat(10);
  assert.equal(reusableEnglishCopy({...input(title),sourceLanguage:"en",summary:null,reason:null,sourceTitle:title,sourceExcerpt:null}),null);
});
