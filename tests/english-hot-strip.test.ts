import "./setup.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import type { HotEntry } from "@aihot/backend/events/hot";
import { loadHotStrip } from "@aihot/backend/publication/hot";
import { englishHotBoard, englishHotStrip } from "@aihot/backend/publication/agent-en";
import { storyEnglishInput, storyEnglishHash } from "@aihot/backend/publication/story-localizations";
import { publicationCopyHash, readEnglishCopyRecord } from "@aihot/backend/publication/localizations";

after(closeDb);

test("English home keeps the same top five while translations change and later ranks cannot replace them", async () => {
  const at = new Date(Date.now() - 60_000);
  await sql`INSERT INTO sources (id,name,kind,tier,participation_mode,site_fulltext,next_fetch_at)
    VALUES ('hot-strip-en','Fixture source','rss','T1','editorial',false,'2100-01-01')`;
  const entries: HotEntry[] = [];
  for (let rank = 1; rank <= 10; rank++) {
    const id = `hot-strip-en-${rank}`;
    const title = `热点事件 ${rank}`;
    const [story] = await sql<{ id: number; public_id: string }[]>`
      INSERT INTO stories(public_id,title) VALUES (${randomUUID()},${title}) RETURNING id,public_id`;
    const [fact] = await sql<{ id: number }[]>`
      INSERT INTO facts(public_id,story_id,title) VALUES (${randomUUID()},${story!.id},${title}) RETURNING id`;
    await sql`INSERT INTO articles(id,source_id,identity_key,url,title,discovered_at,timeline_at)
      VALUES (${id},'hot-strip-en',${id},${`https://example.test/${id}`},${title},${at},${at})`;
    await sql`INSERT INTO fact_articles(fact_id,article_id,role) VALUES (${fact!.id},${id},'report')`;
    await sql`INSERT INTO publications(article_id,source_id,title,url,timeline_at,discovered_at,sort_at,body_mode,eligible,channel,story_id,fact_id)
      VALUES (${id},'hot-strip-en',${title},${`https://example.test/${id}`},${at},${at},${at},'summary',true,'news',${story!.id},${fact!.id})`;
    entries.push({ rank, storyId: story!.id, storyPublicId: story!.public_id, title, heat: 100 - rank,
      trend: 'flat', trendPct: 0, badges: [], participantCount: 1, sourceCount: 1, signalCount: 0,
      reportCount: 1, sourceNames: ['Fixture source'], latestAt: at.toISOString(), firstReportAt: at.toISOString(),
      representativeItemId: id, representativeUrl: `https://example.test/${id}`,
      representativeSource: 'Fixture source', participants: [] });
  }
  await sql`INSERT INTO hot_rankings(computed_at,rule_version,entries,published)
    VALUES (now(),'test',${sql.json(entries as never)},true)`;

  const translated = async (rank: number) => {
    const entry = entries[rank - 1]!;
    const record = await readEnglishCopyRecord(entry.representativeItemId!);
    const input = await storyEnglishInput(entry.storyId);
    assert.ok(record);
    assert.ok(input);
    await sql`INSERT INTO publication_localizations(article_id,lang,title,summary,reason,input_hash,origin)
      VALUES (${entry.representativeItemId!},'en',${`Event ${rank}`},null,null,${publicationCopyHash(record.input)},'manual')`;
    await sql`INSERT INTO story_localizations(story_id,lang,title,summary,digest,story_version,digest_inputs_hash,display_hash,origin)
      VALUES (${entry.storyId},'en',${`Event ${rank}`},null,null,${input.version},${input.digestInputsHash},${storyEnglishHash(input)},'manual')`;
  };
  const zh = await loadHotStrip();
  const pending = await englishHotStrip();
  assert.equal(pending?.length, 5, "all-pending English still retains the Chinese five places");
  assert.ok(pending?.every(entry => entry.translationPending && entry.title === "English translation pending"));
  assert.deepEqual(pending?.map(entry => entry.storyPublicId), zh?.map(entry => entry.storyPublicId));

  for (const rank of [5, 8, 10]) await translated(rank);
  const partial = await englishHotStrip();
  assert.deepEqual(partial?.map(entry => entry.rank), [1, 2, 3, 4, 5]);
  assert.deepEqual(partial?.map(entry => entry.storyPublicId), zh?.map(entry => entry.storyPublicId));
  assert.deepEqual(partial?.map(entry => entry.heat), zh?.map(entry => entry.heat));
  assert.deepEqual(partial?.map(entry => entry.translationPending), [true, true, true, true, false]);
  assert.equal(partial?.[4]?.title, "Event 5");
  assert.doesNotMatch(JSON.stringify(partial), /热点事件/);
  assert.deepEqual((await englishHotBoard()).entries.map(entry => entry.rank), [5, 8, 10], "full English board retains its existing ready-only behavior");

  await translated(1);
  assert.equal((await englishHotStrip())?.[0]?.translationPending, false, "a newly ready event opens its own slot");
  await sql`UPDATE story_localizations SET display_hash='stale' WHERE story_id=${entries[0]!.storyId}`;
  assert.equal((await englishHotStrip())?.[0]?.translationPending, true, "a revised event goes back to a placeholder");
  await sql`UPDATE publications SET visibility='withdrawn' WHERE article_id=${entries[1]!.representativeItemId!}`;
  assert.deepEqual((await englishHotStrip())?.map(entry => entry.storyPublicId), (await loadHotStrip())?.map(entry => entry.storyPublicId), "both languages drop withdrawn evidence before choosing the same five");
});
