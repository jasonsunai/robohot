import assert from "node:assert/strict";
import { after, test } from "node:test";
import { sql, closeDb } from "@aihot/backend/db";
import { installModules } from "@aihot/backend/modules";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { publishArticle } from "@aihot/backend/publication/publish";
import { loadTopicPage } from "@aihot/backend/publication/topics";
import { stopBoss } from "@aihot/backend/jobs/queue";
import growth from "../server.ts";
import type { Overview } from "../overview.ts";
import { buildApp } from "../../../apps/api/src/app.ts";

after(async () => { installModules([]); await stopBoss(); await closeDb(); });
test("topic overview rechecks withdrawal, corrected summaries and topic membership within the cached index", async () => {
  installModules([growth]);
  assert.deepEqual(await growth.sitemap!.entries!(), []);
  await sql`INSERT INTO sources (id,name,kind,tier,participation_mode) VALUES ('growth-fixture','Robot Lab','rss','T1','editorial')`;
  const at = new Date(Date.now() - 3600000);
  const { articleId } = await upsertMaterial({ sourceId: "growth-fixture", url: "https://example.com/growth", title: "机器人模型更新", bodyText: "正文", bodyHtml: "<p>正文</p>", bodyStatus: "ok", via: "fetch", publishedAt: at });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected,subjects,tags)
    VALUES (${articleId},1,'rule','pass','robo-models','机器人模型更新','公开摘要',80,true,${[]},${["机器人模型与学习"]})`;
  await publishArticle(articleId, { releasedAt: at });
  const [story] = await sql<{ id: number; public_id: string }[]>`INSERT INTO stories (public_id,title,latest_at)
    VALUES (gen_random_uuid(),'机器人模型更新',${at}) RETURNING id,public_id`;
  const [fact] = await sql<{ id: number }[]>`INSERT INTO facts (public_id,story_id,title)
    VALUES ('growth-fact',${story!.id},'机器人模型更新') RETURNING id`;
  await sql`INSERT INTO fact_articles (fact_id,article_id,role) VALUES (${fact!.id},${articleId},'primary')`;
  await sql`UPDATE publications SET story_id=${story!.id},fact_id=${fact!.id} WHERE article_id=${articleId}`;
  const app = await buildApp();
  try {
    const archive = await app.inject('/api/growth/events');
    assert.equal(archive.statusCode, 200);
    assert.equal(archive.json().stories[0].publicId, story!.public_id);
    assert.equal((await app.inject('/api/growth/events?page=0')).statusCode, 404);
  } finally { await app.close(); }
  const overview = async () => (await loadTopicPage("embodied", 1))!.modules.growth as Overview;
  assert.equal((await overview()).week[0].summary, "公开摘要");
  assert.equal((await overview()).history[0].href, `/story/${story!.public_id}`);
  await sql`UPDATE publications SET summary='更正后的摘要' WHERE article_id=${articleId}`;
  assert.equal((await overview()).week[0].summary, "更正后的摘要");
  await sql`UPDATE publications SET tags=${["运动控制"]} WHERE article_id=${articleId}`;
  assert.deepEqual((await overview()).month, []);
  await sql`UPDATE publications SET tags=${["机器人模型与学习"]},visibility='withdrawn' WHERE article_id=${articleId}`;
  assert.deepEqual((await overview()).week, []);
  assert.deepEqual((await overview()).history, []);
});
