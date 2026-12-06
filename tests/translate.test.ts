// Full-text translations follow the text: an article corrected while the model was translating the old
// wording is translated again, and a translation of an older revision is never shown as the current one.
// Links and images inside a paragraph survive the model, and the post an X item quotes is translated.
import { gate, stub, tag } from "./setup.ts";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { FRAGMENT_RECOVERY_EXHAUSTED, LEGACY_FRAGMENT_EXHAUSTION, SINGLE_FRAGMENT_REPAIR_EXHAUSTED, translateArticle, translatePending, translateQuotesEnglish } from "@aihot/backend/editorial/translate";
import { runTranslationTask } from "@aihot/backend/jobs/translation";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { publishArticle } from "@aihot/backend/publication/publish";
import { englishItemState, englishItemStates, publicationCopyHash, readEnglishCopyRecord } from "@aihot/backend/publication/localizations";
import { loadEnglishItemDetail } from "@aihot/backend/publication/detail-en";
import { sha256 } from "@aihot/backend/lib/ids";
import { buildApp } from "../apps/api/src/app.ts";

const T = tag();
const SOURCE = `test-translate-${T}`;
const URL_ = `https://example.com/translate-${T}`;

// The model: one Chinese sentence per segment. `hold` keeps an answer back while the test revises the text.
let hold: ReturnType<typeof gate<void>> | null = null;
let asked = gate();
const asks = new Map<string, number>();
const batchSizes: number[] = [];
const provider = await stub(async (_hit, req) => {
  const { segments, text } = JSON.parse(JSON.parse(req.body).messages[1].content) as { segments: string[]; text?: string };
  if (text !== undefined) {
    const translation = text.includes("中文拒译") ? "The robotics report is now available." : "Register for the event";
    return { choices: [{ message: { content: JSON.stringify({ translation }) } }] };
  }
  batchSizes.push(segments.length);
  if (hold) {
    asked.open();
    await hold.promise;
  }
  const t = segments.map((s) => {
    if (s === "⟦0⟧") return s;
    if (s === "OpenAI") return "OpenAI";
    if (s.includes("Recoverable body")) {
      const count = (asks.get(s) ?? 0) + 1;
      asks.set(s, count);
      return count <= 1 ? "丢失链接" : '恢复<a id="L0">文档</a>。';
    }
    if (s.includes("Legacy recovery link")) {
      const count = (asks.get(s) ?? 0) + 1;
      asks.set(s, count);
      return count <= (s.includes("single repair") ? 3 : 2) ? "丢失链接" : '恢复<a id="L0">文档</a>。';
    }
    if (s.includes("race-link")) {
      const count = (asks.get(s) ?? 0) + 1;
      asks.set(s, count);
      return count === 1 ? "缺少链接。" : '正确的<a id="L0">链接</a>。';
    }
    if (s.includes("English lead")) return "An English lead about robotics.";
    if (s.includes("中文拒译")) return "中文拒译仍未译。";
    if (s === "的") return "'s";
    if (s.includes("中文长文段落")) return "A complete English paragraph about robotics.";
    if (s.includes("机器人研究进展。")) return "Robotics research advanced.";
    if (s.includes("中文待续")) {
      const n = (asks.get(s) ?? 0) + 1;
      asks.set(s, n);
      return n <= 1 ? "This answer dropped its link." : 'Continue from the <a id="L0">source</a>.';
    }
    if (s.includes("中文短帖")) return "A short English post about robotics.";
    if (s.includes("Hola robots")) return "Hola robots";
    // A block with a link and an image: the first answer drops the link, the second keeps everything.
    if (s.includes("Neuroglancer")) {
      const n = (asks.get(s) ?? 0) + 1;
      asks.set(s, n);
      return n === 1 ? "解释 Neuroglancer 的文字 ⟦0⟧。" : '解释 <a id="L0">Neuroglancer</a> 的文字 ⟦0⟧。';
    }
    if (s.includes("never keeps")) return "丢了链接。";
    if (s.includes("Introducing")) return "隆重推出 Atlas。";
    return s.includes("twenty") ? "价格是二十美元。" : s.includes("ten") ? "价格是十美元。" : "译文";
  });
  return { id: "stub", choices: [{ message: { content: JSON.stringify({ t }) } }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } };
});
process.env.DEEPSEEK_BASE_URL = `${provider.url}/v1`;
process.env.DEEPSEEK_API_KEY = "test-key";
const app = await buildApp();

// Discovered "later" than anything else in the test database, so a one-item run takes this article. The
// tag keeps the text unique: identical input would reuse an earlier run's paid answer.
const material = (price: string) =>
  upsertMaterial({
    sourceId: SOURCE, url: URL_, title: `Price update ${T}`, language: "en", bodyText: `The price is ${price} dollars (${T}).`,
    bodyHtml: `<p>The price is ${price} dollars (${T}).</p>`, bodyStatus: "ok", via: "fetch", publishedAt: new Date(), discoveredAt: new Date(Date.now() + 600_000),
  });

async function detail(id: string) {
  const res = await app.inject({ method: "GET", url: `/api/site/items/${id}` });
  assert.equal(res.statusCode, 200);
  return JSON.parse(res.body) as { body: { zh: string | null; original: string | null; complete: boolean } };
}

before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, site_fulltext, syndicate_fulltext, next_fetch_at)
            VALUES (${SOURCE}, 'Test translate', 'rss', 'T1', 'editorial', true, false, '2100-01-01')`;
});
after(async () => {
  await app.close();
  await provider.close();
  await stopBoss();
  await closeDb();
});

test("a text corrected while its translation was running is translated again, and the old translation is not shown", async () => {
  const { articleId: id } = await material("ten");
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
            VALUES (${id}, 1, 'rule', 'pass', 'robo-models', ${`价格更新-${T}`}, '摘要', '理由', 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) });

  // The model is asked about revision 1; the source corrects the price before it answers.
  hold = gate();
  const running = translatePending({ limit: 1 });
  await Promise.race([asked.promise, running.then(() => assert.fail("the run ended without asking the model"))]);
  const revised = await material("twenty");
  assert.equal(revised.revised, true);
  hold.open();
  hold = null;
  await running;

  const [attempt] = await sql<{ revision: number; outcome: string }[]>`SELECT revision, outcome FROM translation_attempts WHERE article_id = ${id}`;
  assert.equal(attempt, undefined, "a revision that lost selection does not consume a translation attempt");
  const stale = await detail(id);
  assert.equal(stale.body, null, "a revision awaiting selection does not expose its body");

  // The corrected material waits for its own analysis and identity decision before another paid
  // translation. Install that completed current-revision fixture, as the processing chain does.
  assert.equal((await sql`SELECT selected FROM publications WHERE article_id=${id}`)[0]!.selected, false);
  await sql`UPDATE analyses SET input_revision=2 WHERE article_id=${id}`;
  await sql`UPDATE articles SET processing_state='analyzed',grouping_status='complete',grouped_at=now() WHERE id=${id}`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) });
  await translatePending({ limit: 1 });
  const [tr] = await sql<{ revision: number }[]>`SELECT revision FROM translations WHERE article_id = ${id}`;
  assert.equal(tr?.revision, 2, "the corrected text is translated on the next run");
  const current = await detail(id);
  assert.ok(current.body.zh?.includes("二十美元") && current.body.complete, "the page shows the translation of the corrected text");
});

test("a translation finishing during a presentation update keeps the current layout", async () => {
  const text = `The price is ten dollars (layout-race-${T}).`;
  const input = { sourceId: SOURCE, url: `${URL_}-inflight-layout`, title: `Layout ${T}`, language: "en", bodyText: text,
    bodyHtml: `<p>${text}</p>`, bodyStatus: "ok" as const, via: "fetch" as const, publishedAt: new Date() };
  const { articleId } = await upsertMaterial(input);
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,reason_zh,score,selected)
    VALUES (${articleId},1,'rule','pass','robo-models','价格','摘要','理由',90,true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  asked = gate();
  hold = gate();
  const translating = translateArticle(articleId);
  await Promise.race([asked.promise, translating.then(() => assert.fail("no translation request"))]);
  try { await upsertMaterial({ ...input, bodyHtml: `<p>${text}</p><figure><img src="https://example.com/restored.png"></figure>` }); }
  finally { hold.open(); hold = null; }
  assert.equal((await translating).status, "translated");
  assert.match((await detail(articleId)).body.zh ?? "", /restored\.png/);
});

test("links and images inside a paragraph survive the translation, or the paragraph stays in the original", async () => {
  // Google's fly-brain post lost its link to the Neuroglancer docs; a GPU price post lost two charts.
  const html = `<p>Explaining <a href="https://neuroglancer.dev/docs">Neuroglancer</a> in text ${T} <img src="https://example.com/chart-${T}.png" alt="B200 prices"></p>` +
    `<p>A paragraph the model <a href="https://example.com/kept">never keeps</a> whole ${T}.</p>`;
  const { articleId: id } = await upsertMaterial({
    sourceId: SOURCE, url: `${URL_}-links`, title: `Links ${T}`, language: "en", bodyText: `Explaining Neuroglancer. ${T}`, bodyHtml: html,
    bodyStatus: "ok", via: "fetch", publishedAt: new Date(), discoveredAt: new Date(Date.now() + 1_200_000),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
            VALUES (${id}, 1, 'rule', 'pass', 'robo-models', ${`链接-${T}`}, '摘要', '理由', 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) });
  await translatePending({ limit: 1 });
  const [tr] = await sql<{ body_html: string; complete: boolean }[]>`SELECT body_html, complete FROM translations WHERE article_id = ${id}`;
  assert.ok(tr!.body_html.includes('<a href="https://neuroglancer.dev/docs">Neuroglancer</a>'), tr!.body_html);
  assert.ok(tr!.body_html.includes(`chart-${T}.png`), "the chart stays");
  assert.ok(tr!.body_html.includes('<a href="https://example.com/kept">never keeps</a>'), "a paragraph that loses its link stays in the original");
  assert.equal(tr!.complete, false);
  const receipts = await sql<{ status: string }[]>`SELECT status FROM receipts WHERE purpose = 'translate_body' AND subject LIKE ${`article:${id}@1#%`}`;
  assert.ok(receipts.length >= 2, "the initial batch and fallback/retry batches are retained");
  assert.ok(receipts.every((receipt) => receipt.status === "completed"), "every paid batch covered by the committed translation is completed");
});

test("translation storage and receipt completion commit together, then reuse the saved answer", async () => {
  const { articleId: id } = await upsertMaterial({
    sourceId: SOURCE, url: `${URL_}-receipt`, title: `Receipt ${T}`, language: "en",
    bodyText: `Receipt lifecycle ${T}.`, bodyHtml: `<p>Receipt lifecycle ${T}.</p>`,
    bodyStatus: "ok", via: "fetch", publishedAt: new Date(), discoveredAt: new Date(Date.now() + 1_500_000),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
            VALUES (${id}, 1, 'rule', 'pass', 'robo-models', ${`回执-${T}`}, '摘要', '理由', 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) });

  await sql.unsafe(`CREATE FUNCTION fail_translation_receipt() RETURNS trigger LANGUAGE plpgsql AS $body$ BEGIN
    IF NEW.status = 'completed' AND NEW.purpose = 'translate_body' THEN RAISE EXCEPTION 'receipt commit interrupted'; END IF;
    RETURN NEW; END $body$`);
  await sql`CREATE TRIGGER fail_translation_receipt BEFORE UPDATE ON receipts FOR EACH ROW EXECUTE FUNCTION fail_translation_receipt()`;
  const before = provider.hits();
  try {
    await assert.rejects(translateArticle(id), /receipt commit interrupted/);
  } finally {
    await sql`DROP TRIGGER fail_translation_receipt ON receipts`;
    await sql`DROP FUNCTION fail_translation_receipt()`;
  }
  assert.equal(provider.hits(), before + 1);
  assert.equal((await sql`SELECT 1 FROM translations WHERE article_id = ${id}`).length, 0, "translation write rolls back with receipt completion");
  const [received] = await sql<{ status: string }[]>`SELECT status FROM receipts WHERE purpose = 'translate_body' AND subject = ${`article:${id}@1#0`}`;
  assert.equal(received!.status, "received");

  const retried = await translateArticle(id);
  assert.equal(retried.status, "translated");
  assert.equal(provider.hits(), before + 1, "retry reuses the already received provider answer");
  const [completed] = await sql<{ status: string }[]>`SELECT status FROM receipts WHERE purpose = 'translate_body' AND subject = ${`article:${id}@1#0`}`;
  assert.equal(completed!.status, "completed");
  assert.equal((await sql`SELECT 1 FROM translations WHERE article_id = ${id}`).length, 1);
});

test("the post a selected X post quotes is translated once and shown with the item", async () => {
  const tweetId = `7${Date.now()}`;
  const { articleId: id } = await upsertMaterial({
    sourceId: SOURCE, url: `https://x.com/bcherny/status/8${Date.now()}`, title: `Atlas ${T}`, language: "en", bodyText: "Try it!", bodyStatus: "ok",
    via: "fetch", publishedAt: new Date(), discoveredAt: new Date(Date.now() + 1_800_000),
    xPost: { tweetId: `8${Date.now()}`, authorName: "Boris", handle: "bcherny", text: "Try it!", quoted: { authorName: "Boston Dynamics", handle: "robotics-fixture", text: `Introducing Atlas ${T}`, url: `https://x.com/robotics-fixture/status/${tweetId}` } },
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
            VALUES (${id}, 1, 'rule', 'pass', 'robo-models', ${`引用-${T}`}, '摘要', '理由', 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) });
  const run = await translatePending({ limit: 1 });
  assert.ok(run.quotes >= 1);
  const [q] = await sql<{ text_zh: string; origin: string }[]>`SELECT text_zh, origin FROM quote_translations WHERE tweet_id = ${tweetId}`;
  assert.deepEqual({ ...q }, { text_zh: "隆重推出 Atlas。", origin: "model" });
  const res = await app.inject({ method: "GET", url: `/api/site/items/${id}` });
  const item = JSON.parse(res.body) as { x: { quoted: { text: string; translation: string | null } } };
  assert.deepEqual([item.x.quoted.text, item.x.quoted.translation], [`Introducing Atlas ${T}`, "隆重推出 Atlas。"]);
  await translatePending({ limit: 1 });
  const receipts = await sql<{ status: string }[]>`SELECT status FROM receipts WHERE purpose = 'translate_quoted' AND subject = ${`quote:${tweetId}`}`;
  assert.equal(receipts.length, 1, "translated once");
  assert.equal(receipts[0]!.status, "completed");
});

test("English translation completes a Chinese body beyond the old 60k limit", async () => {
  const nonce = Date.now();
  const paragraphs = Array.from({ length: 70 }, (_, i) => `<p>中文长文段落 ${nonce}-${i}：${"机器人研发进展。".repeat(110)}</p>`);
  const bodyHtml = paragraphs.join("");
  assert.ok(bodyHtml.length > 60_000);
  const { articleId: id } = await upsertMaterial({
    sourceId: SOURCE, url: `${URL_}-long-en-${nonce}`, title: `中文长文 ${T}`, language: "zh",
    bodyText: `中文长文段落 ${T}`, bodyHtml, bodyStatus: "ok", via: "fetch",
    publishedAt: new Date(), discoveredAt: new Date(Date.now() + 2_100_000),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
            VALUES (${id}, 1, 'rule', 'pass', 'robo-models', ${`长文-${T}`}, '摘要', '理由', 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) });
  const result = await translateArticle(id, "en");
  assert.equal(result.status, "translated");
  assert.equal(result.segments, paragraphs.length);
  const [translation] = await sql<{ lang: string; complete: boolean; body_html: string }[]>`
    SELECT lang, complete, body_html FROM translations WHERE article_id = ${id} AND lang = 'en'`;
  assert.equal(translation?.complete, true);
  assert.equal(translation?.body_html.match(/A complete English paragraph/g)?.length, paragraphs.length);
  const receipts = await sql<{ status: string }[]>`
    SELECT status FROM receipts WHERE purpose = 'translate_body' AND subject LIKE ${`article:${id}@1:en#%`}`;
  assert.ok(receipts.length > 1);
  assert.ok(receipts.every((receipt) => receipt.status === "completed"));
});

test("English translation completes one oversized plain-text paragraph in bounded fragments", async () => {
  const nonce = Date.now();
  const bodyHtml = `<p>${`中文长文段落 ${nonce}：机器人研发进展。`.repeat(500)}</p>`;
  assert.ok(bodyHtml.length > 3_500);
  const { articleId: id } = await upsertMaterial({
    sourceId: SOURCE, url: `${URL_}-one-long-en-${nonce}`, title: `中文单段长文 ${T}`, language: "zh",
    bodyText: `中文长文段落 ${T}`, bodyHtml, bodyStatus: "ok", via: "fetch",
    publishedAt: new Date(), discoveredAt: new Date(Date.now() + 2_150_000),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
    VALUES (${id}, 1, 'rule', 'pass', 'robo-models', ${`单段长文-${T}`}, '摘要', '理由', 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) });
  const result = await translateArticle(id, "en");
  assert.equal(result.status, "translated");
  assert.equal(result.segments, 1);
  const [translation] = await sql<{ complete: boolean; body_html: string }[]>`
    SELECT complete, body_html FROM translations WHERE article_id = ${id} AND lang = 'en'`;
  assert.equal(translation?.complete, true);
  assert.ok((translation?.body_html.match(/A complete English paragraph/g)?.length ?? 0) > 1);
  const receipts = await sql<{ status: string }[]>`
    SELECT status FROM receipts WHERE purpose = 'translate_body' AND subject LIKE ${`article:${id}@1:en#%`}`;
  assert.ok(receipts.length > 1);
  assert.ok(receipts.every((receipt) => receipt.status === "completed"));
});

test("English translation completes one oversized paragraph with protected inline markup", async () => {
  const nonce = Date.now();
  const bodyHtml = `<p>${"中文长文段落。".repeat(550)}<a href="https://example.com/source">中文长文段落。</a><code>robot.start()</code>${"中文长文段落。".repeat(550)}</p>`;
  assert.ok(bodyHtml.length > 3_500);
  const { articleId: id } = await upsertMaterial({
    sourceId: SOURCE, url: `${URL_}-inline-long-en-${nonce}`, title: `中文行内长文 ${T}`, language: "zh",
    bodyText: `中文长文段落 ${T}`, bodyHtml, bodyStatus: "ok", via: "fetch",
    publishedAt: new Date(), discoveredAt: new Date(Date.now() + 2_160_000),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
    VALUES (${id}, 1, 'rule', 'pass', 'robo-models', ${`行内长文-${T}`}, '摘要', '理由', 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) });
  const result = await translateArticle(id, "en");
  assert.equal(result.status, "translated");
  assert.equal(result.segments, 1);
  const [translation] = await sql<{ complete: boolean; body_html: string }[]>`
    SELECT complete, body_html FROM translations WHERE article_id = ${id} AND lang = 'en'`;
  assert.equal(translation?.complete, true);
  assert.match(translation?.body_html ?? "", /href="https:\/\/example\.com\/source"/);
  assert.match(translation?.body_html ?? "", /<code>robot\.start\(\)<\/code>/);
  assert.ok((translation?.body_html.match(/A complete English paragraph/g)?.length ?? 0) > 2);
});

test("an English-labelled body with Chinese after the opening is translated before English publication", async () => {
  const nonce = Date.now();
  const lead = "English lead about robotics. ".repeat(24);
  assert.ok(lead.length > 500);
  const { articleId: id } = await upsertMaterial({
    sourceId: SOURCE, url: `${URL_}-mixed-en-${nonce}`, title: `Mixed robotics report ${T}`, language: "en",
    bodyText: lead, bodyHtml: `<p>${lead}</p><p>中文长文段落。</p>`, bodyStatus: "ok", via: "fetch",
    publishedAt: new Date(), discoveredAt: new Date(Date.now() + 2_200_000),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
    VALUES (${id}, 1, 'rule', 'pass', 'robo-models', '混合语言报道', '机器人研究进展。', '技术细节已公布。', 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) });
  const record = await readEnglishCopyRecord(id);
  assert.ok(record);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${id}, 'en', 'Mixed robotics report', 'Robotics research progressed.',
      'Technical details were published.', ${publicationCopyHash(record.input)}, 'manual')`;
  assert.equal((await englishItemState(id)).status, "ready");
  assert.equal((await englishItemStates([id])).get(id)?.status, "ready");
  assert.equal((await loadEnglishItemDetail(id))?.body?.html, null);
  const calls = provider.hits();
  await sql`UPDATE sources SET site_fulltext = false WHERE id = ${SOURCE}`;
  try {
    assert.equal((await translateArticle(id, "en")).status, "skipped");
    assert.equal(provider.hits(), calls, "a tightened licence must stop paid translation before republishing");
  } finally {
    await sql`UPDATE sources SET site_fulltext = true WHERE id = ${SOURCE}`;
  }
  const result = await translateArticle(id, "en");
  assert.equal(result.status, "translated");
  assert.equal(result.segments, 2);
  assert.equal((await englishItemState(id)).status, "ready");
  assert.equal((await englishItemStates([id])).get(id)?.status, "ready");
  const detail = await loadEnglishItemDetail(id);
  assert.equal(detail?.body?.kind, "translation");
  assert.doesNotMatch(detail?.body?.html ?? "", /中文长文段落/);
});

test("Chinese model answers cannot complete or expose an English body", async () => {
  const nonce = Date.now();
  const { articleId: id } = await upsertMaterial({
    sourceId: SOURCE, url: `${URL_}-untranslated-en-${nonce}`, title: `中文拒译 ${T}`, language: "zh",
    bodyText: "中文拒译仍未译。", bodyHtml: "<p>中文拒译仍未译。</p>", bodyStatus: "ok", via: "fetch",
    publishedAt: new Date(), discoveredAt: new Date(Date.now() + 2_300_000),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
    VALUES (${id}, 1, 'rule', 'pass', 'robo-models', '中文拒译', '机器人研究进展。', '技术细节已公布。', 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) });
  const record = await readEnglishCopyRecord(id);
  assert.ok(record);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${id}, 'en', 'Robotics report', 'Robotics research progressed.',
      'Technical details were published.', ${publicationCopyHash(record.input)}, 'manual')`;
  assert.equal((await translateArticle(id, "en")).status, "failed");
  assert.equal((await englishItemState(id)).status, "ready");
  assert.equal((await englishItemStates([id])).get(id)?.status, "ready");
  assert.equal((await loadEnglishItemDetail(id))?.body?.html, null);
  const receipts = await sql<{ status: string }[]>`
    SELECT status FROM receipts WHERE purpose = 'translate_body' AND subject LIKE ${`article:${id}@1:en#%`}`;
  assert.equal(receipts.length, 3);
  assert.ok(receipts.every((receipt) => receipt.status === "completed"));
  const calls = provider.hits();
  assert.equal((await translateArticle(id, "en")).status, "failed");
  assert.equal(provider.hits(), calls, "exhausted fragments do not buy another answer");

  await sql`INSERT INTO translations (article_id, lang, revision, title, body_html, body_text, complete, origin)
    VALUES (${id}, 'en', 1, 'Robotics report', '<p>中文拒译仍未译。</p>', '中文拒译仍未译。', true, 'model')`;
  assert.equal((await englishItemState(id)).status, "ready");
  assert.equal((await englishItemStates([id])).get(id)?.status, "ready");
  assert.equal((await loadEnglishItemDetail(id))?.body?.html, null);
});

test("English translation includes short Chinese X text", async () => {
  const { articleId: id } = await upsertMaterial({
    sourceId: SOURCE, url: `https://x.com/robotics-fixture/status/${Date.now()}`, title: `中文短帖 ${T}`,
    language: "zh", bodyText: "中文短帖。", bodyStatus: "ok", via: "fetch",
    publishedAt: new Date(), discoveredAt: new Date(Date.now() + 2_400_000),
    xPost: { tweetId: `${Date.now()}`, authorName: "Robot", handle: "robotics-fixture", text: "中文短帖。" },
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
            VALUES (${id}, 1, 'rule', 'pass', 'robo-models', ${`短帖-${T}`}, '摘要', '理由', 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) });
  const result = await translateArticle(id, "en");
  assert.equal(result.status, "translated");
  const [translation] = await sql<{ body_text: string; complete: boolean }[]>`
    SELECT body_text, complete FROM translations WHERE article_id = ${id} AND lang = 'en'`;
  assert.equal(translation?.body_text, "A short English post about robotics.");
  assert.equal(translation?.complete, true);
});

test("an unchanged Spanish X body stays hidden while English copy is available", async () => {
  const nonce = Date.now();
  const { articleId: id } = await upsertMaterial({
    sourceId: SOURCE, url: `https://x.com/robotics-fixture/status/${nonce + 11}`, title: `西语短帖 ${T}`,
    language: "es", bodyText: "Hola robots", bodyStatus: "ok", via: "fetch",
    publishedAt: new Date(), discoveredAt: new Date(Date.now() + 2_450_000),
    xPost: { tweetId: `${nonce + 11}`, authorName: "Robot", handle: "robotics-fixture", text: "Hola robots" },
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
    VALUES (${id}, 1, 'rule', 'pass', 'robo-models', ${`西语短帖-${T}`}, '摘要', '理由', 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) });
  const record = await readEnglishCopyRecord(id);
  assert.ok(record);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${id}, 'en', 'Robot update', 'A robot update was posted.', 'The update is relevant.',
      ${publicationCopyHash(record.input)}, 'manual')`;
  assert.equal((await translateArticle(id, "en")).status, "failed");
  assert.equal((await sql`SELECT 1 FROM translations WHERE article_id = ${id} AND lang = 'en'`).length, 0);
  assert.equal((await englishItemState(id)).status, "ready");
  assert.equal((await englishItemStates([id])).get(id)?.status, "ready");
  assert.equal((await loadEnglishItemDetail(id))?.body?.html, null);
  await sql`INSERT INTO translations (article_id, lang, revision, title, body_html, body_text, complete, origin)
    VALUES (${id}, 'en', 1, 'Robot update', '<p>Hola robots</p>', 'Hola robots', true, 'model')`;
  assert.equal((await englishItemState(id)).status, "ready");
  assert.equal((await englishItemStates([id])).get(id)?.status, "ready");
  assert.equal((await loadEnglishItemDetail(id))?.body?.html, null);
});

test("English translation completes a long Chinese X post in bounded fragments", async () => {
  const nonce = Date.now();
  const text = `中文长文段落 ${nonce}：机器人研发进展。`.repeat(500);
  assert.ok(text.length > 3_500);
  const { articleId: id } = await upsertMaterial({
    sourceId: SOURCE, url: `https://x.com/robotics-fixture/status/${nonce + 1}`, title: `中文长帖 ${T}`,
    language: "zh", bodyText: text, bodyStatus: "ok", via: "fetch",
    publishedAt: new Date(), discoveredAt: new Date(Date.now() + 2_500_000),
    xPost: { tweetId: `${nonce + 1}`, authorName: "Robot", handle: "robotics-fixture", text },
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
    VALUES (${id}, 1, 'rule', 'pass', 'robo-models', ${`长帖-${T}`}, '摘要', '理由', 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) });
  const result = await translateArticle(id, "en");
  assert.equal(result.status, "translated");
  assert.ok((result.segments ?? 0) > 1);
  const [translation] = await sql<{ complete: boolean; body_text: string }[]>`
    SELECT complete, body_text FROM translations WHERE article_id = ${id} AND lang = 'en'`;
  assert.equal(translation?.complete, true);
  assert.equal(translation?.body_text.match(/A complete English paragraph/g)?.length, result.segments);
  const receipts = await sql<{ status: string }[]>`
    SELECT status FROM receipts WHERE purpose = 'translate_body' AND subject LIKE ${`article:${id}@1:en#%`}`;
  assert.ok(receipts.length > 1);
  assert.ok(receipts.every((receipt) => receipt.status === "completed"));
});

test("English quoted-post translation is shared by quoted tweet ID", async () => {
  const nonce = Date.now();
  const tweetId = `${nonce + 2}`;
  const quoteId = `${nonce + 3}`;
  const { articleId: id } = await upsertMaterial({
    sourceId: SOURCE, url: `https://x.com/robotics-fixture/status/${tweetId}`, title: `引用帖 ${T}`,
    language: "en", bodyText: "Robotics research was announced.", bodyStatus: "ok", via: "fetch",
    publishedAt: new Date(), discoveredAt: new Date(Date.now() + 2_510_000),
    xPost: { tweetId, authorName: "Robot", handle: "robotics-fixture", text: "Robotics research was announced.",
      quoted: { authorName: "Research", handle: "research", text: "中文长文段落。", url: `https://x.com/research/status/${quoteId}` } },
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
    VALUES (${id}, 1, 'rule', 'pass', 'robo-models', ${`引用帖-${T}`}, '摘要', '理由', 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) });
  const copy = await readEnglishCopyRecord(id);
  assert.ok(copy);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${id}, 'en', 'Robotics research announcement', 'Robotics research was announced.', 'A new report is available.',
      ${publicationCopyHash(copy.input)}, 'manual')`;
  assert.equal((await englishItemState(id)).status, "ready");
  assert.equal((await loadEnglishItemDetail(id))?.x?.quoted, null);
  assert.ok((await translateQuotesEnglish({ limit: 100 })) >= 1);
  const [translation] = await sql<{ text_en: string; origin: string }[]>`
    SELECT text_en, origin FROM quote_translations_en WHERE tweet_id = ${quoteId}`;
  assert.equal(translation?.text_en, "A complete English paragraph about robotics.");
  assert.equal(translation?.origin, "model");
  assert.equal((await englishItemState(id)).status, "ready");
  const [seat] = await sql<{ in_set: boolean }[]>`SELECT in_set FROM selected_state_en WHERE article_id = ${id}`;
  assert.equal(seat?.in_set, true, "the quote's completion also publishes the English selected update");
  const hits = provider.hits();
  await translateQuotesEnglish({ limit: 100 });
  assert.equal(provider.hits(), hits, "the quoted post reuses its saved English text");
  const variantText = "中文长文段落。更新内容。";
  const { articleId: variantId } = await upsertMaterial({
    sourceId: SOURCE, url: `https://x.com/robotics-fixture/status/${nonce + 4}`, title: `另一种引用 ${T}`,
    language: "en", bodyText: "Another robotics update was announced.", bodyStatus: "ok", via: "fetch",
    publishedAt: new Date(), discoveredAt: new Date(Date.now() + 2_520_000),
    xPost: { tweetId: `${nonce + 4}`, authorName: "Robot", handle: "robotics-fixture",
      text: "Another robotics update was announced.",
      quoted: { authorName: "Research", handle: "research", text: variantText, url: `https://x.com/research/status/${quoteId}` } },
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
    VALUES (${variantId}, 1, 'rule', 'pass', 'robo-models', ${`另一种引用-${T}`}, '摘要', '理由', 90, true)`;
  await publishArticle(variantId, { releasedAt: new Date(Date.now() - 60_000) });
  assert.ok((await translateQuotesEnglish({ limit: 100 })) >= 1);
  const variants = await sql<{ source_text: string }[]>`
    SELECT source_text FROM quote_translations_en WHERE tweet_id = ${quoteId}`;
  assert.deepEqual(new Set(variants.map((row) => row.source_text)), new Set(["中文长文段落。", variantText]));
  assert.equal((await englishItemState(id)).status, "ready", "a new rendering does not invalidate the earlier citation");
});

test("a non-English Latin quote cannot be published when the model returns it unchanged", async () => {
  const nonce = Date.now();
  const quoteId = `${nonce + 5}`;
  const { articleId: id } = await upsertMaterial({
    sourceId: SOURCE, url: `https://x.com/robotics-fixture/status/${nonce + 6}`, title: `西语引用 ${T}`,
    language: "en", bodyText: "The robot was demonstrated.", bodyStatus: "ok", via: "fetch",
    publishedAt: new Date(), discoveredAt: new Date(Date.now() + 2_530_000),
    xPost: { tweetId: `${nonce + 6}`, authorName: "Robot", handle: "robotics-fixture", text: "The robot was demonstrated.",
      quoted: { authorName: "Research", handle: "research", text: "Hola robots", lang: "es",
        url: `https://x.com/research/status/${quoteId}` } },
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
    VALUES (${id}, 1, 'rule', 'pass', 'robo-models', ${`西语引用-${T}`}, '摘要', '理由', 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) });
  const record = await readEnglishCopyRecord(id);
  assert.ok(record);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${id}, 'en', 'Robot demonstration', 'The robot was demonstrated.', 'A demonstration is available.',
      ${publicationCopyHash(record.input)}, 'manual')`;
  const { articleId: englishCiter } = await upsertMaterial({
    sourceId: SOURCE, url: `https://x.com/robotics-fixture/status/${nonce + 7}`, title: `English citation ${T}`,
    language: "en", bodyText: "A second robot was demonstrated.", bodyStatus: "ok", via: "fetch",
    publishedAt: new Date(), discoveredAt: new Date(Date.now() + 2_535_000),
    xPost: { tweetId: `${nonce + 7}`, authorName: "Robot", handle: "robotics-fixture",
      text: "A second robot was demonstrated.",
      quoted: { authorName: "Research", handle: "research", text: "Hola robots", lang: "en",
        url: `https://x.com/research/status/${quoteId}` } },
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
    VALUES (${englishCiter}, 1, 'rule', 'pass', 'robo-models', ${`英文引用-${T}`}, '摘要', '理由', 90, true)`;
  await publishArticle(englishCiter, { releasedAt: new Date(Date.now() - 60_000) });
  const englishRecord = await readEnglishCopyRecord(englishCiter);
  assert.ok(englishRecord);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${englishCiter}, 'en', 'Second robot demonstration', 'A second robot was demonstrated.',
      'Another report is available.', ${publicationCopyHash(englishRecord.input)}, 'manual')`;
  assert.equal((await englishItemState(id)).status, "ready");
  assert.equal((await englishItemState(englishCiter)).status, "ready");
  assert.equal((await englishItemStates([id, englishCiter])).get(englishCiter)?.status, "ready");
  assert.equal((await loadEnglishItemDetail(id))?.x?.quoted, null);
  assert.equal((await loadEnglishItemDetail(englishCiter))?.x?.quoted, null, "a conflicting language mark blocks direct source reuse");
  await translateQuotesEnglish({ limit: 100 });
  assert.equal((await sql`SELECT 1 FROM quote_translations_en WHERE tweet_id = ${quoteId}`).length, 0);
  assert.equal((await englishItemState(id)).status, "ready");
  assert.equal((await loadEnglishItemDetail(id))?.x?.quoted, null);
  const receipts = await sql<{ status: string }[]>`
    SELECT status FROM receipts WHERE purpose = 'translate_quoted' AND subject LIKE ${`quote:${quoteId}:en#%`}`;
  assert.equal(receipts.length, 2);
  assert.ok(receipts.every((receipt) => receipt.status === "completed"));
  await sql`INSERT INTO quote_translations_en (tweet_id, text_hash, source_text, text_en, origin)
    VALUES (${quoteId}, ${sha256("Hola robots")}, 'Hola robots', 'Hola robots', 'model')`;
  assert.equal((await englishItemState(id)).status, "ready");
  assert.equal((await englishItemState(englishCiter)).status, "ready");
  assert.equal((await loadEnglishItemDetail(id))?.x?.quoted, null, "readers reject an unchanged non-English quote");
  assert.equal((await loadEnglishItemDetail(englishCiter))?.x?.quoted, null);
  await sql`UPDATE quote_translations_en SET text_en = 'Hello robots' WHERE tweet_id = ${quoteId}`;
  assert.equal((await englishItemState(englishCiter)).status, "ready");
  assert.equal((await englishItemStates([englishCiter])).get(englishCiter)?.status, "ready");
  assert.equal((await loadEnglishItemDetail(englishCiter))?.x?.quoted?.text, "Hello robots",
    "the detail uses the valid English projection even when this citer labelled the source as English");
  const quotedUrl = `https://example.com/research-${nonce}`;
  const { articleId: linkCiter } = await upsertMaterial({
    sourceId: SOURCE, url: `https://x.com/robotics-fixture/status/${nonce + 8}`, title: `纯链接引用 ${T}`,
    language: "en", bodyText: "A link was shared.", bodyStatus: "ok", via: "fetch",
    publishedAt: new Date(), discoveredAt: new Date(Date.now() + 2_540_000),
    xPost: { tweetId: `${nonce + 8}`, authorName: "Robot", handle: "robotics-fixture", text: "A link was shared.",
      quoted: { authorName: "Research", handle: "research", text: quotedUrl, lang: "es",
        url: `https://x.com/research/status/${nonce + 9}` } },
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
    VALUES (${linkCiter}, 1, 'rule', 'pass', 'robo-models', ${`纯链接引用-${T}`}, '摘要', '理由', 90, true)`;
  await publishArticle(linkCiter, { releasedAt: new Date(Date.now() - 60_000) });
  const linkRecord = await readEnglishCopyRecord(linkCiter);
  assert.ok(linkRecord);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${linkCiter}, 'en', 'Shared research link', 'A link was shared.', 'The link is relevant.',
      ${publicationCopyHash(linkRecord.input)}, 'manual')`;
  assert.equal((await englishItemState(linkCiter)).status, "ready");
  assert.equal((await loadEnglishItemDetail(linkCiter))?.x?.quoted?.text, quotedUrl);
});

test("an incomplete English body resumes only its missing block", async () => {
  const nonce = Date.now();
  const { articleId: id } = await upsertMaterial({
    sourceId: SOURCE, url: `${URL_}-resume-en-${nonce}`, title: `中文续译 ${T}`, language: "zh",
    bodyText: `中文长文段落。中文待续 ${nonce}。`,
    bodyHtml: `<p>中文长文段落。</p><p>中文待续 ${nonce}：<a href="https://example.com/source">信源</a>。</p>`,
    bodyStatus: "ok", via: "fetch", publishedAt: new Date(), discoveredAt: new Date(Date.now() + 2_700_000),
  });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
            VALUES (${id}, 1, 'rule', 'pass', 'robo-models', ${`续译-${T}`}, '摘要', '理由', 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) });
  assert.equal((await translateArticle(id, "en", { incremental: true })).status, "partial");
  const [checkpoint] = await sql<{ body_html: string; complete: boolean; origin: string }[]>`
    SELECT body_html, complete, origin FROM translations WHERE article_id = ${id} AND lang = 'en'`;
  assert.equal(checkpoint?.origin, "model");
  assert.equal(checkpoint?.complete, false);
  assert.ok(checkpoint?.body_html.includes("A complete English paragraph"));
  const before = provider.hits();
  assert.equal((await translateArticle(id, "en")).status, "translated");
  assert.equal(provider.hits(), before + 1, "only the missing block needs another paid answer");
  const [translation] = await sql<{ body_html: string; complete: boolean }[]>`
    SELECT body_html, complete FROM translations WHERE article_id = ${id} AND lang = 'en'`;
  assert.equal(translation?.complete, true);
  assert.ok(translation?.body_html.includes('href="https://example.com/source"'));
  assert.equal(translation?.body_html.match(/A complete English paragraph/g)?.length, 1);
});

test("unusable body retries persist identity across a failed translation commit and process restart", async () => {
  const title = `Recoverable body ${T}`;
  const { articleId } = await upsertMaterial({ sourceId: SOURCE, url: `${URL_}-recoverable`, title, language: 'en',
    bodyText: title, bodyHtml: `<p>${title} <a href="https://example.org/docs">docs</a></p>`, bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,reason_zh,score,selected)
    VALUES (${articleId},1,'rule','pass','robo-models','可恢复正文','摘要','理由',90,true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now()-60_000) });
  assert.equal((await translateArticle(articleId, 'zh', { incremental: true })).status, 'partial');
  const [request] = await sql`SELECT revision, request_tag FROM translation_requests WHERE article_id=${articleId} AND lang='zh'`;
  assert.equal(request!.revision, 1);
  await sql.unsafe(`CREATE FUNCTION reject_retry_translation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'translation commit rejected'; END $$`);
  await sql.unsafe(`CREATE TRIGGER reject_retry_translation BEFORE INSERT ON translations FOR EACH ROW EXECUTE FUNCTION reject_retry_translation()`);
  try { await assert.rejects(translateArticle(articleId), /translation commit rejected/); }
  finally { await sql.unsafe('DROP TRIGGER reject_retry_translation ON translations; DROP FUNCTION reject_retry_translation()'); }
  const calls = provider.hits();
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
    const { translateArticle } = await import('@aihot/backend/editorial/translate');
    const { closeDb } = await import('@aihot/backend/db');
    const { stopBoss } = await import('@aihot/backend/jobs/queue');
    let result;
    try { result = await translateArticle(${JSON.stringify(articleId)}); }
    finally { await stopBoss(); await closeDb(); }
    console.log(JSON.stringify(result));
  `], { env: { ...process.env } });
  assert.equal(JSON.parse(stdout.trim().split('\n').at(-1)!).status, 'translated');
  assert.equal(provider.hits(), calls, 'a database failure reuses the received answer on the persisted request identity');
  assert.equal((await sql`SELECT request_tag FROM translation_requests WHERE article_id=${articleId} AND lang='zh'`)[0]!.request_tag, request!.request_tag);
  assert.match((await sql`SELECT body_html FROM translations WHERE article_id=${articleId} AND lang='zh'`)[0]!.body_html, /example.org\/docs/);
});

test("incremental body translation saves bounded batches and resumes paid fragments", async () => {
  const text = `A very long report ${T} ${"robotics research advances steadily ".repeat(400)}`;
  const { articleId } = await upsertMaterial({ sourceId: SOURCE, url: `${URL_}-incremental`, title: 'Incremental report', language: 'en',
    bodyText: text, bodyHtml: `<p>${text}</p>`, bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
    VALUES (${articleId},1,'rule','pass','robo-models','机器人报告','摘要',90,true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  const before = provider.hits();
  let result = await translateArticle(articleId, 'zh', { incremental: true });
  assert.equal(result.status, 'partial');
  assert.equal(provider.hits(), before + 1);
  const [fragment] = await sql`SELECT count(*)::int AS n FROM translation_fragments WHERE article_id=${articleId} AND answer IS NOT NULL`;
  assert.ok(fragment!.n > 0);
  for (let round = 0; round < 20 && result.status === 'partial'; round++) {
    const calls = provider.hits();
    result = await translateArticle(articleId, 'zh', { incremental: true });
    assert.ok(provider.hits() - calls <= 1, 'each invocation sends at most one batch');
  }
  assert.equal(result.status, 'translated');
  const [saved] = await sql`SELECT complete FROM translations WHERE article_id=${articleId} AND lang='zh'`;
  assert.equal(saved!.complete, true);
});

test("a broken link gets a low-priority recovery attempt before the job stops", async () => {
  const text = `A report that never keeps its link ${T}`;
  const { articleId } = await upsertMaterial({ sourceId: SOURCE, url: `${URL_}-incremental-invalid`, title: 'Unusable link', language: 'en',
    bodyText: text, bodyHtml: `<p>${text} <a href="https://example.org">source</a></p>`, bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
    VALUES (${articleId},1,'rule','pass','robo-models','链接报告','摘要',90,true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  await sql`UPDATE pgboss.job SET state='active', started_on=now()
    WHERE name='translation.body' AND data->>'articleId'=${articleId} AND data->>'lang'='zh'`;
  const before = provider.hits();
  const task = { articleId, lang: 'zh' as const };
  assert.equal((await runTranslationTask('body', task, 10)).status, 'partial');
  await sql`DELETE FROM pgboss.job WHERE name='translation.body' AND state='created' AND data->>'articleId'=${articleId}`;
  assert.equal((await runTranslationTask('body', task, 10)).status, 'partial');
  const [continuation] = await sql`SELECT priority FROM pgboss.job
    WHERE name='translation.body' AND state='created' AND data->>'articleId'=${articleId}`;
  assert.equal(continuation?.priority, 0);
  const failed = await runTranslationTask('body', task, 0);
  assert.equal(failed.status, 'failed');
  assert.ok('reason' in failed);
  assert.equal(failed.reason, FRAGMENT_RECOVERY_EXHAUSTED);
  assert.equal((await runTranslationTask('body', task, 0)).status, 'blocked');
  assert.equal(provider.hits() - before, 3);
  const repair = { ...task, repairRevision: 1 };
  assert.equal((await runTranslationTask('body', { ...repair, repairRevision: 2 })).status, 'stale');
  const repaired = await runTranslationTask('body', repair);
  assert.ok('reason' in repaired);
  assert.equal(repaired.reason, SINGLE_FRAGMENT_REPAIR_EXHAUSTED);
  assert.equal((await runTranslationTask('body', repair)).status, 'stale');
  assert.equal(provider.hits() - before, 4);
});

test("legacy exhaustion resumes paid fragments in smaller batches and keeps successful receipts", async () => {
  const first = `A completed first paragraph ${T}.`;
  const links = Array.from({ length: 10 }, (_, i) => `Legacy recovery link ${T} ${i}`);
  const { articleId } = await upsertMaterial({ sourceId: SOURCE, url: `${URL_}-legacy-recovery`, title: 'Recovery',
    language: 'en', bodyText: [first, ...links].join(' '),
    bodyHtml: `<p>${first}</p>` + links.map(text => `<p>${text} <a href="https://example.org">source</a></p>`).join(''),
    bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
    VALUES (${articleId},1,'rule','pass','robo-models','恢复正文','摘要',90,true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  const task = { articleId, lang: 'zh' as const };
  for (const expected of [11, 10]) {
    assert.equal((await translateArticle(articleId, 'zh', { incremental: true })).status, 'partial');
    assert.equal(batchSizes.at(-1), expected);
  }
  const [original] = await sql`SELECT receipt_id, attempts FROM translation_fragments WHERE article_id=${articleId} AND block_index=0`;
  await sql`INSERT INTO translation_attempts (task_kind, article_id, lang, revision, attempts, outcome, reason)
    VALUES ('body',${articleId},'zh',1,3,'failed',${LEGACY_FRAGMENT_EXHAUSTION})`;
  assert.equal((await runTranslationTask('body', task)).status, 'partial');
  assert.equal(batchSizes.at(-1), 8);
  assert.equal((await runTranslationTask('body', task)).status, 'translated');
  assert.equal(batchSizes.at(-1), 2);
  const [retained] = await sql`SELECT receipt_id, attempts FROM translation_fragments WHERE article_id=${articleId} AND block_index=0`;
  assert.ok(original);
  assert.deepEqual(retained, original);
  const [attempt] = await sql`SELECT outcome, attempts FROM translation_attempts WHERE task_kind='body' AND article_id=${articleId}`;
  assert.equal(attempt?.outcome, 'translated');
  assert.equal(attempt?.attempts, 3);
});

test("targeted repair makes single-fragment requests and leaves accepted work intact", async () => {
  const first = `A verified first paragraph ${T}.`;
  const missing = ["first", "second"].map(n => `Legacy recovery link single repair ${n} ${T}`);
  const { articleId } = await upsertMaterial({ sourceId: SOURCE, url: `${URL_}-single-repair`, title: 'Single repair',
    language: 'en', bodyText: [first, ...missing].join(' '),
    bodyHtml: `<p>${first}</p>` + missing.map(text => `<p>${text} <a href="https://example.org/source">source</a></p>`).join(''),
    bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
    VALUES (${articleId},1,'rule','pass','robo-models','单段补译','摘要',90,true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  const task = { articleId, lang: 'zh' as const };
  for (let i = 0; i < 3; i++) await runTranslationTask('body', task);
  const [original] = await sql`SELECT receipt_id, attempts FROM translation_fragments WHERE article_id=${articleId} AND block_index=0`;
  assert.ok(original);
  assert.equal((await runTranslationTask('body', task)).status, 'blocked');
  const repair = { ...task, repairRevision: 1 };
  const start = batchSizes.length;
  assert.equal((await runTranslationTask('body', repair)).status, 'partial');
  assert.equal((await runTranslationTask('body', repair)).status, 'translated');
  assert.deepEqual(batchSizes.slice(start), [1, 1]);
  const [retained] = await sql`SELECT receipt_id, attempts FROM translation_fragments WHERE article_id=${articleId} AND block_index=0`;
  assert.deepEqual(retained, original);
  const [saved] = await sql`SELECT complete, body_html FROM translations WHERE article_id=${articleId} AND lang='zh'`;
  assert.equal(saved?.complete, true);
  assert.equal(saved?.body_html.match(/href="https:\/\/example\.org\/source"/g)?.length, 2);
});

test("alternate repair reuses a short paid answer and translates text outside leaf blocks", async () => {
  const source = '<p>中文拒译仍未译。</p><p>的</p><ul><li><a href="https://example.org/event">活动报名</a><ul><li>机器人研究进展。</li></ul></li></ul>';
  const { articleId } = await upsertMaterial({ sourceId: SOURCE, url: `${URL_}-alternate-repair`, title: 'Alternate repair',
    language: 'zh', bodyText: '中文拒译仍未译。的 活动报名 机器人研究进展。', bodyHtml: source,
    bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
    VALUES (${articleId},1,'rule','pass','robo-models','机器人研究','摘要',90,true)`;
  const original = process.env.ENGLISH_PUBLIC_ENABLED;
  process.env.ENGLISH_PUBLIC_ENABLED = "true";
  try {
    await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
    const task = { articleId, lang: 'en' as const };
    for (let i = 0; i < 3; i++) await runTranslationTask('body', task);
    const repair = { ...task, repairRevision: 1 };
    assert.equal((await runTranslationTask('body', repair)).status, 'partial');
    const exhausted = await runTranslationTask('body', repair);
    assert.ok('reason' in exhausted);
    assert.equal(exhausted.reason, SINGLE_FRAGMENT_REPAIR_EXHAUSTED);
    const [original] = await sql`SELECT receipt_id FROM translation_fragments WHERE article_id=${articleId} AND block_index=1`;
    assert.ok(original);
    const before = provider.hits();
    assert.equal((await runTranslationTask('body', { ...repair, repairMode: 'alternate' })).status, 'translated');
    assert.equal(provider.hits() - before, 2);
    const [retained] = await sql`SELECT receipt_id, answer FROM translation_fragments WHERE article_id=${articleId} AND block_index=1`;
    assert.equal(retained?.receipt_id, original.receipt_id);
    assert.equal(retained?.answer, "'s");
    const [translation] = await sql`SELECT complete, body_html FROM translations WHERE article_id=${articleId} AND lang='en'`;
    assert.equal(translation?.complete, true);
    assert.match(translation?.body_html, /<a[^>]+href="https:\/\/example\.org\/event"[^>]*>Register for the event<\/a>/);
  } finally {
    if (original === undefined) delete process.env.ENGLISH_PUBLIC_ENABLED;
    else process.env.ENGLISH_PUBLIC_ENABLED = original;
  }
});

test("a historical body made entirely of inline text can be repaired", async () => {
  const text = "活动报名";
  const { articleId } = await upsertMaterial({ sourceId: SOURCE, url: `${URL_}-inline-only-repair`, title: 'Inline repair',
    language: 'zh', bodyText: text, bodyHtml: `<span><a href="https://example.org/event">${text}</a></span>`,
    bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
    VALUES (${articleId},1,'rule','pass','robo-models','报名信息','摘要',90,true)`;
  const original = process.env.ENGLISH_PUBLIC_ENABLED;
  process.env.ENGLISH_PUBLIC_ENABLED = "true";
  try {
    await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
    const task = { articleId, lang: 'en' as const };
    const skipped = await runTranslationTask('body', task);
    assert.ok('reason' in skipped);
    assert.equal(skipped.reason, "no translatable text");
    assert.equal((await runTranslationTask('body', { ...task, repairRevision: 1, repairMode: 'alternate' })).status, 'translated');
    const [saved] = await sql`SELECT complete,body_html FROM translations WHERE article_id=${articleId} AND lang='en'`;
    assert.equal(saved?.complete, true);
    assert.match(saved?.body_html, /Register for the event<\/a>/);
  } finally {
    if (original === undefined) delete process.env.ENGLISH_PUBLIC_ENABLED;
    else process.env.ENGLISH_PUBLIC_ENABLED = original;
  }
});

test("a Japanese body with many kanji still gets a Chinese translation", async () => {
  const text = "東京都経済産業局長は新しい産業用ロボットを発表しました。";
  const { articleId } = await upsertMaterial({ sourceId: SOURCE, url: `${URL_}-japanese-body`, title: 'Industrial robot',
    language: 'ja', bodyText: text, bodyHtml: `<p>${text}</p>`, bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
    VALUES (${articleId},1,'rule','pass','robo-models','工业机器人','摘要',90,true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  assert.equal((await runTranslationTask('body', { articleId, lang: 'zh' })).status, 'translated');
  assert.match((await detail(articleId)).body.zh!, /译文/);
});

test("a failed fragment checkpoint replays its paid answer", async () => {
  const text = `A checkpoint recovery report ${T}`;
  const { articleId } = await upsertMaterial({ sourceId: SOURCE, url: `${URL_}-fragment-rollback`, title: 'Checkpoint', language: 'en',
    bodyText: text, bodyHtml: `<p>${text}</p>`, bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
    VALUES (${articleId},1,'rule','pass','robo-models','恢复检查','摘要',90,true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  await sql.unsafe(`CREATE FUNCTION reject_fragment_checkpoint() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'checkpoint rejected'; END $$`);
  await sql`CREATE TRIGGER reject_fragment_checkpoint BEFORE INSERT ON translation_fragments FOR EACH ROW EXECUTE FUNCTION reject_fragment_checkpoint()`;
  const calls = provider.hits();
  try { await assert.rejects(translateArticle(articleId, 'zh', { incremental: true }), /checkpoint rejected/); }
  finally {
    await sql`DROP TRIGGER reject_fragment_checkpoint ON translation_fragments`;
    await sql`DROP FUNCTION reject_fragment_checkpoint()`;
  }
  assert.equal(provider.hits(), calls + 1);
  const [receipt] = await sql`SELECT status FROM receipts WHERE purpose='translate_body' AND subject=${`article:${articleId}@1#0`}`;
  assert.equal(receipt?.status, 'received');
  assert.equal((await translateArticle(articleId, 'zh', { incremental: true })).status, 'translated');
  assert.equal(provider.hits(), calls + 1);
});

test("an in-progress long translation keeps its paid fragments after a link destination changes", async () => {
  const lead = `Research ${T} ${'robotics progress '.repeat(240)}`;
  const tail = ' further robotics work '.repeat(240);
  const text = `${lead}Robot${tail}`;
  const html = (href: string) => `<p>${lead}<a href="${href}">Robot</a>${tail}</p>`;
  const input = { sourceId: SOURCE, url: `${URL_}-fragment-layout`, title: 'Layout fragments', language: 'en',
    bodyText: text, bodyHtml: html('https://example.org/old'), bodyStatus: 'ok' as const, via: 'fetch' as const, publishedAt: new Date() };
  const { articleId } = await upsertMaterial(input);
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
    VALUES (${articleId},1,'rule','pass','robo-models','布局报告','摘要',90,true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  assert.equal((await translateArticle(articleId, 'zh', { incremental: true })).status, 'partial');
  const [first] = await sql`SELECT receipt_id FROM translation_fragments WHERE article_id = ${articleId} LIMIT 1`;
  assert.ok(first?.receipt_id);
  const revised = await upsertMaterial({ ...input, bodyHtml: html('https://example.org/new') });
  assert.equal(revised.revised, false);
  let result = await translateArticle(articleId, 'zh', { incremental: true });
  for (let round = 0; round < 20 && result.status === 'partial'; round++) {
    result = await translateArticle(articleId, 'zh', { incremental: true });
  }
  assert.equal(result.status, 'translated');
  const [saved] = await sql`SELECT body_html FROM translations WHERE article_id = ${articleId} AND lang = 'zh'`;
  assert.match(saved!.body_html, /href="https:\/\/example.org\/new"/);
  const [retained] = await sql`SELECT receipt_id FROM translation_fragments WHERE article_id = ${articleId} AND receipt_id = ${first.receipt_id}`;
  assert.ok(retained);
});

test("an English name inside a long Chinese paragraph survives unchanged", async () => {
  const lead = `中文长文段落 ${T} ${'机器人研究进展。'.repeat(300)}`;
  const tail = '机器人研究进展。'.repeat(300);
  const text = `${lead}OpenAI${tail}`;
  const { articleId } = await upsertMaterial({ sourceId: SOURCE, url: `${URL_}-english-name`, title: '中文机器人研究', language: 'zh',
    bodyText: text, bodyHtml: `<p>${lead}<a href="https://example.org/openai">OpenAI</a>${tail}</p>`, bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
    VALUES (${articleId},1,'rule','pass','robo-models','中文机器人研究','摘要',90,true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  assert.equal((await translateArticle(articleId, 'en')).status, 'translated');
  const [saved] = await sql`SELECT body_html FROM translations WHERE article_id = ${articleId} AND lang = 'en'`;
  assert.match(saved!.body_html, /<a href="https:\/\/example.org\/openai">OpenAI<\/a>/);
});

test("concurrent deliveries retain one first attempt before a corrected fragment", async () => {
  const text = `A race-link report ${T}`;
  const { articleId } = await upsertMaterial({ sourceId: SOURCE, url: `${URL_}-fragment-race`, title: 'Fragment race', language: 'en',
    bodyText: text, bodyHtml: `<p>${text} <a href="https://example.org/race">source</a></p>`, bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
    VALUES (${articleId},1,'rule','pass','robo-models','并发报告','摘要',90,true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  await sql`CREATE SEQUENCE fragment_race_sequence`;
  await sql.unsafe(`CREATE FUNCTION block_first_fragment_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF nextval('fragment_race_sequence') = 1 THEN PERFORM pg_advisory_xact_lock(7110711); END IF;
    RETURN NEW; END $$`);
  await sql`CREATE TRIGGER block_first_fragment_write BEFORE INSERT ON translation_fragments FOR EACH ROW EXECUTE FUNCTION block_first_fragment_write()`;
  const lock = await sql.reserve();
  await lock`SELECT pg_advisory_lock(7110711)`;
  const before = provider.hits();
  const first = translateArticle(articleId, 'zh', { incremental: true });
  let second: Promise<Awaited<typeof first>> | undefined;
  let locked = true;
  try {
    let waiting = false;
    for (let i = 0; i < 100 && !waiting; i++) {
      const [row] = await sql`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
        AND wait_event = 'advisory' AND query LIKE '%translation_fragments%') AS waiting`;
      waiting = !!row?.waiting;
      if (!waiting) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(waiting, 'the first fragment write reached the held lock');
    second = translateArticle(articleId, 'zh', { incremental: true });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await lock`SELECT pg_advisory_unlock(7110711)`;
    locked = false;
    const [initial, concurrent] = await Promise.all([first, second]);
    assert.equal(initial.status, 'partial');
    assert.ok(concurrent.status === 'partial' || concurrent.status === 'translated');
    assert.equal((await translateArticle(articleId, 'zh', { incremental: true })).status, 'translated');
  } finally {
    if (locked) await lock`SELECT pg_advisory_unlock(7110711)`;
    lock.release();
    await Promise.allSettled([first, ...(second ? [second] : [])]);
    await sql`DROP TRIGGER block_first_fragment_write ON translation_fragments`;
    await sql`DROP FUNCTION block_first_fragment_write()`;
    await sql`DROP SEQUENCE fragment_race_sequence`;
  }
  const [fragment] = await sql`SELECT attempts, answer FROM translation_fragments WHERE article_id = ${articleId}`;
  assert.equal(fragment?.attempts, 2);
  assert.match(fragment!.answer, /L0/);
  assert.equal(provider.hits() - before, 2);
});


test("many short body blocks have a bounded segment count per request", async () => {
  const text = Array.from({ length: 90 }, (_, i) => `A bounded short fragment ${T} ${i}.`);
  const { articleId } = await upsertMaterial({ sourceId: SOURCE, url: `${URL_}-bounded-blocks`, title: 'Bounded blocks', language: 'en',
    bodyText: text.join(' '), bodyHtml: text.map(t => `<p>${t}</p>`).join(''), bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
    VALUES (${articleId},1,'rule','pass','robo-models','多段正文','摘要',90,true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  const start = batchSizes.length;
  assert.equal((await translateArticle(articleId, 'zh')).status, 'translated');
  const sizes = batchSizes.slice(start);
  assert.ok(sizes.length >= 3);
  assert.ok(sizes.every(size => size <= 32));
});

test("unchanged protected code-only fragments do not block an English body", async () => {
  const { articleId } = await upsertMaterial({ sourceId: SOURCE, url: `${URL_}-neutral-code`, title: 'Code', language: 'zh',
    bodyText: '中文长文段落 OpenAI', bodyHtml: '<p>中文长文段落</p><p><code>OpenAI</code></p>', bodyStatus: 'ok', via: 'fetch', publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
    VALUES (${articleId},1,'rule','pass','robo-models','代码正文','摘要',90,true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  assert.equal((await translateArticle(articleId, 'en')).status, 'translated');
  const [saved] = await sql`SELECT complete,body_html FROM translations WHERE article_id=${articleId} AND lang='en'`;
  assert.equal(saved.complete, true);
  assert.match(saved.body_html, /<code>OpenAI<\/code>/);
});
