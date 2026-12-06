import "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { buildApp } from "../apps/api/src/app.ts";
import { loadStoryArchive } from "@aihot/backend/publication/story-archive";

const app = await buildApp();
after(async () => { await app.close(); await closeDb(); });

test("Chinese discovery retains more than 500 events and filters withdrawn or merged evidence", async () => {
  await sql`INSERT INTO sources (id,name,kind,tier,participation_mode) VALUES ('sitemap-history','History','rss','T1','editorial')`;
  const stories = await sql<{ id: number; public_id: string }[]>`
    INSERT INTO stories (public_id,title,latest_at)
    SELECT gen_random_uuid(),'History ' || n,now() - n * interval '1 hour' FROM generate_series(1,503) n
    RETURNING id,public_id`;
  await sql`INSERT INTO articles (id,source_id,identity_key,url,title,discovered_at,timeline_at)
    SELECT 'history-' || id,'sitemap-history','history-' || id,'https://example.com/history-' || id,title,latest_at,latest_at FROM stories`;
  await sql`INSERT INTO facts (public_id,story_id,title) SELECT 'history-' || id,id,title FROM stories`;
  await sql`INSERT INTO fact_articles (fact_id,article_id,role) SELECT id,'history-' || story_id,'primary' FROM facts`;
  await sql`INSERT INTO publications (article_id,source_id,title,summary,url,timeline_at,discovered_at,sort_at,eligible,channel,selected,visible_after)
    SELECT 'history-' || id,'sitemap-history',title,'Summary','https://example.com/history-' || id,latest_at,latest_at,latest_at,true,'news',true,latest_at FROM stories`;
  const oldest = stories[500]!;
  const withdrawn = stories[501]!;
  const merged = stories[502]!;
  await sql`UPDATE publications SET visibility='withdrawn' WHERE article_id=${`history-${withdrawn.id}`}`;
  await sql`UPDATE stories SET merged_into=${oldest.id} WHERE id=${merged.id}`;
  delete process.env.ENGLISH_PUBLIC_ENABLED;
  for (const url of ["/sitemap.xml", "/sitemap-zh-1.xml", "/sitemaps/zh-1.xml"]) {
    const response = await app.inject(url);
    assert.equal(response.statusCode, 200, response.body);
    assert.equal((response.body.match(/<loc>[^<]*\/story\//g) ?? []).length, 501);
    assert.ok(response.body.includes(`/story/${oldest.public_id}</loc>`));
    assert.ok(!response.body.includes(`/story/${withdrawn.public_id}</loc>`));
    assert.ok(!response.body.includes(`/story/${merged.public_id}</loc>`));
  }
  assert.equal((await app.inject("/sitemap-en-1.xml")).statusCode, 404);
  process.env.ENGLISH_PUBLIC_ENABLED = "true";
  assert.equal((await loadStoryArchive(1, new Date(), "en"))?.total, 0, "pending English stories stay outside the archive");
  assert.match((await app.inject("/sitemap.xml")).body, /\/sitemap-zh-1\.xml<\/loc>/);
  const shard = await app.inject("/sitemap-zh-1.xml");
  assert.equal((shard.body.match(/<loc>[^<]*\/story\//g) ?? []).length, 501);
  assert.equal((await app.inject("/sitemap-zh-0.xml")).statusCode, 404);
  assert.equal((await app.inject("/sitemap-zh-2.xml")).statusCode, 404);
  const archive = await loadStoryArchive(13);
  assert.equal(archive?.total, 501);
  assert.equal(archive?.pageCount, 13);
  assert.ok(archive?.stories.some((story) => story.publicId === oldest.public_id));
  assert.equal(await loadStoryArchive(14), null);
  assert.equal(await loadStoryArchive(0), null);
  await sql`UPDATE publications SET visibility='withdrawn' WHERE article_id=${`history-${oldest.id}`}`;
  assert.ok(!(await loadStoryArchive(13))?.stories.some((story) => story.publicId === oldest.public_id));
});

test("Chinese-only discovery shards the complete URL set beyond one document", async (t) => {
  delete process.env.ENGLISH_PUBLIC_ENABLED;
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 301_000 });
  await sql`INSERT INTO articles (id,source_id,identity_key,url,title,discovered_at,timeline_at)
    SELECT 'large-' || n,'sitemap-history','large-' || n,'https://example.com/large-' || n,'Archive',now(),now()
    FROM generate_series(1,45000) n`;
  await sql`INSERT INTO publications (article_id,source_id,title,url,timeline_at,discovered_at,sort_at,indexable,channel)
    SELECT id,source_id,title,url,timeline_at,discovered_at,timeline_at,true,'news' FROM articles WHERE id LIKE 'large-%'`;
  const index = await app.inject("/sitemap.xml");
  assert.equal(index.statusCode, 200);
  assert.match(index.body, /<sitemapindex/);
  assert.match(index.body, /\/sitemap-zh-2\.xml<\/loc>/);
  assert.doesNotMatch(index.body, /\/sitemap-en-/);
  const first = await app.inject("/sitemap-zh-1.xml");
  const second = await app.inject("/sitemap-zh-2.xml");
  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 200);
  assert.equal((first.body.match(/<url>/g) ?? []).length, 45000);
  assert.ok((second.body.match(/<url>/g) ?? []).length > 0);
  assert.equal((await app.inject("/sitemaps/en-1.xml")).statusCode, 404);
});
