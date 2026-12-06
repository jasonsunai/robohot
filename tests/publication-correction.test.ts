import { tag, stub, pointModels } from "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { sql, closeDb } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { publishArticle } from "@aihot/backend/publication/publish";
import { localizePublication } from "@aihot/backend/editorial/localize";
import { stopBoss } from "@aihot/backend/jobs/queue";
const T=tag();
const requests:any[]=[];
const provider=await stub(async(_hit,req)=>{
  const body=JSON.parse(req.body);requests.push(body);
  const correction=body.messages[0].content.includes("Correct this rejected answer");
  return {choices:[{message:{content:JSON.stringify({title:"Robot launches",summary:correction?"Company launches 2 products":"Company launches 3 products",reason:null})},finish_reason:"stop"}]};
});
pointModels(provider.url,["deepseek-flash"]);process.env.TRANSLATE_MODEL="deepseek-flash";
after(async()=>{await provider.close();await stopBoss();await closeDb();});
test("reviewed correction uses an anchored receipt, keeps source payload stable and reuses a received answer after interruption",async()=>{
  const source=`correction-${T}`;
  await sql`INSERT INTO sources(id,name,kind,tier,participation_mode,site_fulltext,next_fetch_at)
    VALUES(${source},'Correction test','rss','T1','editorial',false,'2100-01-01')`;
  const {articleId}=await upsertMaterial({sourceId:source,url:`https://example.test/${T}`,title:"机器人发布",language:"zh",via:"fetch",publishedAt:new Date()});
  await sql`INSERT INTO analyses(article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
    VALUES(${articleId},1,'rule','pass','robo-products','机器人发布','公司发布2款新品',50,false)`;
  await publishArticle(articleId);
  assert.equal(await localizePublication(articleId),"invalid");
  const [receipt]=await sql`SELECT id FROM receipts WHERE purpose='localize_publication' AND subject LIKE ${`article:${articleId}@en:%`} ORDER BY id DESC LIMIT 1`;
  assert.equal(requests.length,1);
  await assert.rejects(localizePublication(articleId,{correctionReceiptId:999999999}),/no matching prior/);
  assert.equal(requests.length,1,"missing/incorrect prior receipts must not trigger a paid correction");
  await sql.unsafe(`CREATE FUNCTION correction_commit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'interrupted correction'; END $$`);
  await sql`CREATE TRIGGER correction_commit_failure BEFORE INSERT ON publication_localizations FOR EACH ROW EXECUTE FUNCTION correction_commit_failure()`;
  await assert.rejects(localizePublication(articleId,{correctionReceiptId:Number(receipt!.id)}),/interrupted correction/);
  assert.equal(requests.length,2);
  await sql`DROP TRIGGER correction_commit_failure ON publication_localizations`;
  await sql`DROP FUNCTION correction_commit_failure()`;
  assert.equal(await localizePublication(articleId,{correctionReceiptId:Number(receipt!.id)}),"model");
  assert.equal(requests.length,2,"restart reuses the same correction receipt instead of paying again");
  assert.deepEqual(requests[1].messages[1],requests[0].messages[1]);
  assert.match(requests[1].messages[0].content,/failedFields.*summary/);
  assert.match(requests[1].messages[0].content,/Company launches 3 products/);
  const saved=await sql`SELECT summary FROM publication_localizations WHERE article_id=${articleId} AND lang='en'`;
  assert.equal(saved[0]!.summary,"Company launches 2 products");
});
