import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { collectConnector } from "../backend/collect.ts";
import { guomaoNews } from "../backend/official-news.ts";
after(async () => { await stopBoss(); await closeDb(); });
test("hash-routed official news stores two articles, keeps canonical links, and is idempotent", async () => {
  const id = "aiman-guomaoreducer-com", day = new Date().toISOString().slice(0, 10);
  const rows = guomaoNews({ list: ["123", "456"].map(articleId => ({ id: articleId,
    firmInfo: `Official robot news ${articleId}`, publishDate: day, content: "<p>Local fixture body, no external request.</p>" })) });
  await sql`INSERT INTO sources(id,name,kind,config,tier,participation_mode,enabled)
    VALUES(${id},${id},'external','{}','T1','isolated',true)`;
  const read = async () => [...rows, rows[0]!];
  process.env.COLLECT_ENABLED = "true";
  assert.equal((await collectConnector(id, read)).created, 2);
  const articles = await sql`SELECT url, identity_key FROM articles WHERE source_id=${id} ORDER BY url`;
  assert.equal(articles.length, 2);
  assert.ok(articles.every(row => row.url.includes("/#/newsDetail?type=")));
  assert.notEqual(articles[0]!.identity_key, articles[1]!.identity_key);
  assert.equal((await collectConnector(id, read)).created, 0);
});
