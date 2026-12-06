import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { publishArticle } from "@aihot/backend/publication/publish";
import { publicationCopyHash, readEnglishCopyRecord } from "@aihot/backend/publication/localizations";
import { loadTimeline } from "@aihot/backend/publication/timeline";
import { loadEnglishPool } from "@aihot/backend/publication/pool-en";
import { buildApp } from "../apps/api/src/app.ts";
import { stopBoss } from "@aihot/backend/jobs/queue";
const app = await buildApp();
const T = tag();
const SOURCE = `ui-en-${T}`;
const filters = { channel: "all" as const, category: null, tag: null };
const previous = process.env.ENGLISH_PUBLIC_ENABLED;
after(async () => { if (previous === undefined) delete process.env.ENGLISH_PUBLIC_ENABLED; else process.env.ENGLISH_PUBLIC_ENABLED = previous; await app.close(); await stopBoss(); await closeDb(); });

test("English native timeline and pool preserve metadata, chronological paging and current-copy gates", async () => {
  await sql`INSERT INTO sources (id,name,kind,tier,site_fulltext,next_fetch_at)
    VALUES (${SOURCE},'English UI fixture','rss','T1',false,'2100-01-01')`;
  const now = new Date();
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) {
    const at = new Date(now.getTime() - (10 - i) * 60_000);
    const { articleId } = await upsertMaterial({ sourceId: SOURCE, url: `https://example.test/${T}/${i}`, title: `Source robot ${i}`,
      language: "en", bodyText: "A robot learns a new skill.", via: "fetch", publishedAt: at });
    ids.push(articleId);
    await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
      VALUES (${articleId},1,'rule','pass','robo-models',${`机器人 ${i}`},'机器人学会技能。',90,true)`;
    await sql`UPDATE articles SET grouping_status='complete',grouped_at=now() WHERE id=${articleId}`;
    await publishArticle(articleId, { releasedAt: at });
    const record = await readEnglishCopyRecord(articleId);
    assert.ok(record);
    await sql`INSERT INTO publication_localizations(article_id,lang,title,summary,reason,input_hash,origin)
      VALUES (${articleId},'en',${`Robot ${i}`},'A robot learns a new skill.',null,${publicationCopyHash(record.input)},'manual')`;
  }
  const first = await loadTimeline({ ...filters, lang: "en", limit: 1, now });
  assert.equal(first.cards[0]?.item.id, ids[2]);
  assert.equal(first.cards[0]?.item.title, "Robot 2");
  assert.equal(first.cards[0]?.item.category, "robo-models");
  assert.equal(first.cards[0]?.item.score, 90);
  assert.ok(first.nextCursor);
  const second = await loadTimeline({ ...filters, lang: "en", cursor: first.nextCursor, limit: 1, now });
  assert.equal(second.cards[0]?.item.id, ids[1]);
  await assert.rejects(loadTimeline({ ...filters, cursor: first.nextCursor, now }));
  const pool = await loadEnglishPool({ ...filters, q: null, tab: "time", page: 1 }, now);
  assert.deepEqual(pool.items.map(item => item.id), [...ids].reverse());
  assert.equal(pool.total, 3);
  assert.equal(pool.pageCount, 1);
  assert.equal(pool.items[0]?.category, "robo-models");
  assert.doesNotMatch(JSON.stringify(pool.items), /机器人/);
  delete process.env.ENGLISH_PUBLIC_ENABLED;
  assert.equal((await app.inject({ url: "/api/site/timeline?lang=en" })).statusCode, 404);
  process.env.ENGLISH_PUBLIC_ENABLED = "true";
  const open = await app.inject({ url: "/api/site/timeline?lang=en&limit=1" });
  assert.equal(open.statusCode, 200, open.body);
  assert.equal(open.headers["cache-control"], "no-store");
  assert.equal(open.headers["x-accel-expires"], "0");
  await sql`UPDATE publications SET title='更新了的标题' WHERE article_id=${ids[2]!}`;
  const stale = await loadTimeline({ ...filters, lang: "en", limit: 3, now });
  assert.equal(stale.cards.some(card => card.item.id === ids[2]), false);
  await sql`UPDATE publications SET visibility='withdrawn' WHERE article_id=${ids[1]!}`;
  const withdrawn = await loadEnglishPool({ ...filters, q: null, tab: "time", page: 1 }, now);
  assert.deepEqual(withdrawn.items.map(item => item.id), [ids[0]]);
});
