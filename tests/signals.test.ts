// Live news before history, and discussion posts that come before the first report: a discussion post
// skips the analysis queue; history (a backfill that was already old when found) waits behind live
// work and founds no event; a post that found no story is grouped again when a report founds a fact
// close to it, or when the post it quotes arrives and joins a fact.
import { stub, tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { groupArticle } from "@aihot/backend/events/group";
import { queueProcessing, settleNonEditorial } from "@aihot/backend/jobs/content";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { publishArticle } from "@aihot/backend/publication/publish";

const T = tag();
const EDITORIAL = `test-sig-ed-${T}`;
const SIGNAL = `test-sig-hs-${T}`;
const TOPIC = `WL${T}`;
/** Text of its own: close to nothing stored. */
const ALONE = `ZZ${T}`;
const OTHER_TOPIC = `YY${T}`;

// Embeddings: texts about the topic point one way, everything else another. The judge calls the first
// candidate the same occurrence.
const provider = await stub((_hit, req) => {
  const body = JSON.parse(req.body) as { input?: string[]; messages?: Array<{ content: string }> };
  if (body.input) {
    // The topic's axis is this run's own, so stored vectors of earlier runs never match it.
    const axis = 2 + (parseInt(T.slice(-4), 36) % 1000);
    return { data: body.input.map((text, index) => ({ index, embedding: Array.from({ length: 1024 }, (_v, i) => (i === (text.includes(TOPIC) ? axis : text.includes(ALONE) ? axis + 1 : text.includes(OTHER_TOPIC) ? axis + 2 : 1) ? 1 : 0)) })) };
  }
  const answer = { query: "收购", decisions: [{ id: "C1", relation: "SAME_OCCURRENCE", confidence: 0.95, note: "" }], selection: { addsValue: true, reason: "fixture news" } };
  return { id: "stub", choices: [{ message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } };
});
for (const name of ["DASHSCOPE_BASE_URL", "DEEPSEEK_BASE_URL"]) process.env[name] = `${provider.url}/v1`;
for (const name of ["DASHSCOPE_API_KEY", "DEEPSEEK_API_KEY"]) process.env[name] = "test-key";

async function job(articleId: string) {
  const [j] = await sql<{ name: string; priority: number; data: { signalOnly?: boolean } }[]>`
    SELECT name, priority, data FROM pgboss.job WHERE singleton_key = ${articleId} ORDER BY created_on DESC LIMIT 1`;
  return j ?? null;
}

async function report(suffix: string, opts: { title: string; backfill?: string; publishedAt?: Date }) {
  const { articleId } = await upsertMaterial({
    sourceId: EDITORIAL, url: `https://example.com/sig-${T}-${suffix}`, title: opts.title, bodyText: "Body.", bodyStatus: "ok", via: "fetch",
    publishedAt: opts.publishedAt ?? new Date(), backfill: opts.backfill ?? null,
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected, output)
            VALUES (${articleId}, 1, 'rule', 'pass', 'robo-models', ${opts.title}, '摘要', 80, false, ${sql.json({ fact: { title: opts.title } })})`;
  await publishArticle(articleId);
  return articleId;
}

before(async () => {
  await sql`UPDATE budgets SET per_minute = 1000, per_hour = 10000, per_day = 100000 WHERE service IN ('dashscope', 'deepseek')`;
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, next_fetch_at) VALUES
            (${EDITORIAL}, 'Test editorial', 'rss', 'T1', 'editorial', '2100-01-01'),
            (${SIGNAL}, 'Test signal', 'rss', 'T2', 'hot_signal', '2100-01-01')`;
});
after(async () => {
  await provider.close();
  await stopBoss();
  await closeDb();
});

test("a discussion post that came before any report is grouped again when a report founds its fact", async () => {
  const { articleId: postId } = await upsertMaterial({ sourceId: SIGNAL, url: `https://example.com/sig-${T}-post`, title: `AMD to acquire ${TOPIC}`, via: "fetch", publishedAt: new Date() });
  await queueProcessing(postId);
  const queued = await job(postId);
  assert.deepEqual([queued?.name, queued?.priority, queued?.data.signalOnly], ["events.group", -1, true], "straight to grouping, behind reports");

  assert.deepEqual(await settleNonEditorial(postId), { group: true });
  assert.equal((await groupArticle(postId, { signalOnly: true })).verdict, "signal-unmatched");
  const [decided] = await sql<{ verdict: string }[]>`SELECT verdict FROM grouping_decisions WHERE article_id = ${postId}`;
  assert.equal(decided?.verdict, "signal-unmatched", "a post that found nothing is recorded as such");

  const reportId = await report("first", { title: `AMD 收购 ${TOPIC}` });
  const founded = await groupArticle(reportId);
  assert.equal(founded.verdict, "new-story");
  assert.equal(founded.rematched, 1);
  assert.deepEqual([(await job(postId))?.name, (await job(postId))?.data.signalOnly], ["events.group", true]);

  // The worker takes the job; here the test decides it.
  const again = await groupArticle(postId, { signalOnly: true });
  assert.equal(again.verdict, "signal");
  assert.equal(again.storyId, founded.storyId);
});

test("an unmatched recheck preserves heat when the original report is outside recall", async () => {
  const reportId = await report("old-recall", { title: `Launch ${ALONE}` });
  const { storyId } = await groupArticle(reportId);
  const material = { sourceId: SIGNAL, url: `https://example.com/sig-${T}-old-recall-post`, title: `Different subject ${OTHER_TOPIC}`,
    via: "fetch" as const, publishedAt: new Date() };
  const { articleId } = await upsertMaterial(material);
  await settleNonEditorial(articleId);
  await sql`INSERT INTO story_signals (story_id, article_id, participant_key, source_id, kind, observed_at)
    VALUES (${storyId!}, ${articleId}, ${`source:${SIGNAL}`}, ${SIGNAL}, 'signal', now())`;
  await sql`UPDATE articles SET discovered_at = now() - interval '20 days' WHERE id = ${reportId}`;
  assert.equal((await groupArticle(articleId, { signalOnly: true })).verdict, "signal-unmatched");
  assert.deepEqual((await sql`SELECT story_id FROM story_signals WHERE article_id = ${articleId}`).map(r => Number(r.story_id)), [storyId]);
});

test("history waits behind live work and founds no event; a new source's post from today is news", async () => {
  const old = await report("old", { title: `旧闻 ${T}`, backfill: "first-import", publishedAt: new Date(Date.now() - 30 * 86_400_000) });
  await queueProcessing(old, { step: "analyze" });
  assert.deepEqual([(await job(old))?.name, (await job(old))?.priority], ["content.analyze", -2]);
  assert.equal((await groupArticle(old)).verdict, "historical");
  assert.equal((await sql`SELECT 1 FROM fact_articles WHERE article_id = ${old}`).length, 0);

  const fresh = await report("fresh", { title: `新闻 ${T}`, backfill: "first-import", publishedAt: new Date(Date.now() - 3_600_000) });
  await queueProcessing(fresh, { step: "analyze" });
  assert.equal((await job(fresh))?.priority, 0);
  assert.notEqual((await groupArticle(fresh)).verdict, "historical");
  assert.equal((await sql`SELECT 1 FROM fact_articles WHERE article_id = ${fresh}`).length, 1);
});

test("a discussion post that quotes a post not yet collected joins its story when the original arrives", async () => {
  // A discussion post quoted the robotics announcement before it was collected; the
  // original then joined the fact a report had already founded (same-fact: no new fact, no rematch).
  const tweetId = `9${Date.now()}`;
  const { articleId: postId } = await upsertMaterial({
    sourceId: SIGNAL, url: `https://x.com/danshipper/status/1${Date.now()}`, title: `ATLAS IS OUT! ${ALONE}`, via: "fetch", publishedAt: new Date(),
    xPost: { tweetId: `1${Date.now()}`, authorName: "Dan", handle: "danshipper", text: "ATLAS IS OUT!", quoted: { authorName: "Boston Dynamics", handle: "robotics-fixture", text: "Introducing", url: `https://x.com/robotics-fixture/status/${tweetId}` } },
  });
  assert.deepEqual(await settleNonEditorial(postId), { group: true });
  assert.equal((await groupArticle(postId, { signalOnly: true })).verdict, "signal-unmatched");

  const first = await groupArticle(await report("quoted-first", { title: `Boston Dynamics 发布 ${TOPIC} Atlas` }));
  const { articleId: originalId } = await upsertMaterial({
    sourceId: EDITORIAL, url: `https://x.com/robotics-fixture/status/${tweetId}`, title: `Introducing ${TOPIC} Atlas`, bodyText: "Introducing.", bodyStatus: "ok",
    via: "fetch", publishedAt: new Date(), xPost: { tweetId, authorName: "Boston Dynamics", handle: "robotics-fixture", text: `Introducing ${TOPIC} Atlas` },
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected, output)
            VALUES (${originalId}, 1, 'rule', 'pass', 'robo-models', ${`Boston Dynamics 发布 ${TOPIC} Atlas`}, '摘要', 80, false, ${sql.json({ fact: { title: "Atlas" } })})`;
  const joined = await groupArticle(originalId);
  assert.equal(joined.verdict, "same-fact");
  assert.equal(joined.storyId, first.storyId);
  assert.equal(joined.reclaimed, 1);
  assert.equal((await job(postId))?.data.signalOnly, true);

  const again = await groupArticle(postId, { signalOnly: true });
  assert.deepEqual([again.verdict, again.storyId], ["signal-native", first.storyId]);
});
