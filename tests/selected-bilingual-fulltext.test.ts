import { gate, stub, tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { publishArticle } from "@aihot/backend/publication/publish";
import { translateArticle, translatePending } from "@aihot/backend/editorial/translate";
import { englishItemState, publicationCopyHash, readEnglishCopyRecord } from "@aihot/backend/publication/localizations";
import { buildApp } from "../apps/api/src/app.ts";

const prefix = `selected-bilingual-${tag()}`;
const app = await buildApp();
const oldEnglish = process.env.ENGLISH_PUBLIC_ENABLED;
process.env.ENGLISH_PUBLIC_ENABLED = "true";

after(async () => {
  if (oldEnglish === undefined) delete process.env.ENGLISH_PUBLIC_ENABLED;
  else process.env.ENGLISH_PUBLIC_ENABLED = oldEnglish;
  await app.close();
  await stopBoss();
  await closeDb();
});

async function fixture(name: string, fulltext: boolean, language: "zh" | "en" | null = "zh") {
  const source = `${prefix}-${name}`;
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, site_fulltext, syndicate_fulltext, next_fetch_at)
    VALUES (${source}, ${source}, 'rss', 'T1', 'editorial', ${fulltext}, false, '2100-01-01')`;
  const text = language === "zh" ? "机器人正文。" : "The robot was announced.";
  const { articleId } = await upsertMaterial({ sourceId: source, url: `https://example.com/${source}`,
    title: "机器人发布", language, bodyText: text, bodyHtml: `<p>${text}</p>`,
    bodyStatus: "ok", via: "fetch", publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
    VALUES (${articleId}, 1, 'rule', 'pass', 'robo-products', '机器人发布', '机器人已发布。', '机器人发布。', 90, true)`;
  await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${articleId}`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  const record = await readEnglishCopyRecord(articleId);
  assert.ok(record);
  await sql`INSERT INTO publication_localizations (article_id, lang, title, summary, reason, input_hash, origin)
    VALUES (${articleId}, 'en', 'Robot announced', 'A robot was announced.', 'A robot was announced.',
      ${publicationCopyHash(record.input)}, 'manual')`;
  return { source, articleId };
}

test("body versions preserve the Chinese edition while showing an English translation", async () => {
  const { articleId } = await fixture("independent-zh", true, "zh");
  await sql`INSERT INTO translations (article_id, lang, revision, body_html, body_text, complete, origin)
    VALUES (${articleId}, 'en', 1, '<p>The robot source was translated.</p>', 'The robot source was translated.', true, 'model')`;
  const translated = await app.inject({ url: `/api/site/items/${articleId}?body=translation` });
  assert.equal(translated.statusCode, 200);
  assert.equal(translated.json().title, '机器人发布');
  assert.equal(translated.json().bodyVersion, 'translation');
  assert.equal(translated.json().bodyLanguage, 'en');
  assert.match(translated.json().body.zh, /The robot source/);
  assert.deepEqual(translated.json().bodyTranslation, { language: 'en', status: 'ready' });
  const original = (await app.inject({ url: `/api/site/items/${articleId}/original?lang=en` })).json();
  assert.equal(original.title, 'Robot announced');
  assert.equal(original.bodyVersion, 'original');
  assert.match(original.body.html, /机器人正文/);
  assert.equal((await app.inject({ url: `/api/site/items/${articleId}?body=invalid` })).statusCode, 400);
});

test("body versions preserve the English edition while showing a Chinese translation", async () => {
  const { articleId } = await fixture("independent-en", true, "en");
  await sql`INSERT INTO translations (article_id, lang, revision, body_html, body_text, complete, origin)
    VALUES (${articleId}, 'zh', 1, '<p>机器人译文。</p>', '机器人译文。', true, 'model')`;
  const translated = (await app.inject({ url: `/api/site/items/${articleId}?lang=en&body=translation` })).json();
  assert.equal(translated.title, 'Robot announced');
  assert.equal(translated.bodyVersion, 'translation');
  assert.equal(translated.bodyLanguage, 'zh');
  assert.match(translated.body.html, /机器人译文/);
  const original = (await app.inject({ url: `/api/site/items/${articleId}?lang=en` })).json();
  assert.equal(original.bodyVersion, 'original');
  assert.match(original.body.html, /The robot was announced/);
});

test("exhausted body translation is failed rather than pending and original reading stays available", async () => {
  const { articleId, source } = await fixture("failed-state", true, "zh");
  await sql`INSERT INTO translation_attempts (task_kind, article_id, lang, revision, attempts, outcome, reason)
    VALUES ('body', ${articleId}, 'en', 1, 3, 'failed', 'translation fragments exhausted')`;
  const failed = (await app.inject({ url: `/api/site/items/${articleId}?lang=en` })).json();
  assert.deepEqual(failed.bodyTranslation, { language: 'en', status: 'failed' });
  assert.equal(failed.body.html, null);
  assert.match((await app.inject({ url: `/api/site/items/${articleId}/original?lang=en` })).json().body.html, /机器人正文/);
  await sql`UPDATE sources SET site_fulltext = false WHERE id = ${source}`;
  const closed = (await app.inject({ url: `/api/site/items/${articleId}?lang=en&body=translation` })).json();
  assert.equal(closed.body, null);
  assert.equal(closed.bodyTranslation, undefined);
});

test("selected Chinese body, pending English translation, and removal of selection", async () => {
  const { articleId } = await fixture("selection", true);
  const zh = await app.inject({ url: `/api/site/items/${articleId}` });
  assert.equal(zh.statusCode, 200);
  assert.match(zh.json().body.zh, /机器人正文/);
  assert.equal(zh.headers["cache-control"], "no-store");

  const pending = await app.inject({ url: `/api/site/items/${articleId}?lang=en` });
  assert.equal(pending.statusCode, 200);
  assert.equal(pending.json().body.html, null);
  await sql`INSERT INTO translations (article_id, lang, revision, body_text, body_html, complete, origin)
    VALUES (${articleId}, 'en', 1, 'A robot was announced.', '<p>A robot was announced.</p>', true, 'model')`;
  const translated = await app.inject({ url: `/api/site/items/${articleId}?lang=en` });
  assert.match(translated.json().body.html, /A robot was announced/);

  await sql`UPDATE analyses SET selected = false WHERE article_id = ${articleId}`;
  await publishArticle(articleId);
  const newCopyInput = await readEnglishCopyRecord(articleId);
  assert.ok(newCopyInput);
  await sql`UPDATE publication_localizations SET reason = NULL, input_hash = ${publicationCopyHash(newCopyInput.input)}
    WHERE article_id = ${articleId} AND lang = 'en'`;
  const detail = await app.inject({ url: `/api/site/items/${articleId}/original` });
  assert.equal(detail.json().body, null);
  const englishOriginal = await app.inject({ url: `/api/site/items/${articleId}/original?lang=en` });
  assert.equal(englishOriginal.statusCode, 200);
  assert.equal(englishOriginal.json().body, null);
  const markdown = await app.inject({ url: `/items/${articleId}/markdown` });
  assert.equal(markdown.statusCode, 200);
  assert.doesNotMatch(markdown.body, /机器人正文/);
  assert.equal(markdown.headers["cache-control"], "no-store");
});

test("enabling a source reuses valid manual English copy during republication", async () => {
  const { source, articleId } = await fixture("reuse", false);
  assert.equal((await englishItemState(articleId)).status, "ready");
  await sql`UPDATE sources SET site_fulltext = true WHERE id = ${source}`;
  await publishArticle(articleId);
  assert.equal((await englishItemState(articleId)).status, "ready");
  const record = await readEnglishCopyRecord(articleId);
  assert.equal(record?.saved?.origin, "manual");
  assert.equal(record?.saved?.title, "Robot announced");
  assert.equal(record?.input.bodyMode, "full");
});

test("an English original without a language label appears in English and uses its Chinese translation", async () => {
  const { articleId } = await fixture("unknown-language", true, null);
  await sql`INSERT INTO translations (article_id, lang, revision, body_text, body_html, complete, origin)
    VALUES (${articleId}, 'zh', 1, '机器人译文。', '<p>机器人译文。</p>', true, 'model')`;
  const english = await app.inject({ url: `/api/site/items/${articleId}?lang=en` });
  assert.equal(english.statusCode, 200);
  assert.equal(english.json().body.kind, "original");
  assert.match(english.json().body.html, /The robot was announced/);
  const chinese = await app.inject({ url: `/api/site/items/${articleId}` });
  assert.match(chinese.json().body.zh, /机器人译文/);
});

test("a selected X Article translates and displays the introduction and the saved long article", async () => {
  const { source, articleId } = await fixture("x-long", true, "en");
  const post = { tweetId: "12345678912345", authorName: "Robotics Lab", handle: "robotics",
    text: "Introduction to our research. https://x.com/i/article/12345678912345", media: [] };
  const article = { title: "Research report", text: "The first detailed finding.\n\nThe second detailed finding." };
  await sql`UPDATE articles SET x_post = ${sql.json(post)}, x_article = ${sql.json(article)},
    body_html = NULL, body_text = ${`${post.text}\n\n${article.title}\n\n${article.text}`} WHERE id = ${articleId}`;
  await sql`UPDATE sources SET syndicate_fulltext = true WHERE id = ${source}`;
  await publishArticle(articleId);
  const copy = await readEnglishCopyRecord(articleId);
  assert.ok(copy);
  await sql`UPDATE publication_localizations SET input_hash = ${publicationCopyHash(copy.input)} WHERE article_id = ${articleId} AND lang = 'en'`;
  const inputs: string[] = [];
  const provider = await stub((_hit, req) => {
    const { segments } = JSON.parse(JSON.parse(req.body).messages[1].content) as { segments: string[] };
    inputs.push(...segments);
    return { id: "stub", choices: [{ message: { content: JSON.stringify({ t: segments.map((_, i) => `中文长文第${i + 1}段`) }) } }],
      usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } };
  });
  const oldBase = process.env.DEEPSEEK_BASE_URL;
  const oldKey = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_BASE_URL = `${provider.url}/v1`;
  process.env.DEEPSEEK_API_KEY = "test-key";
  try {
    assert.equal((await translateArticle(articleId)).status, "translated");
    assert.match(inputs.join(" "), /Introduction to our research/);
    assert.match(inputs.join(" "), /first detailed finding/);
    assert.match(inputs.join(" "), /second detailed finding/);
    const zh = await app.inject({ url: `/api/site/items/${articleId}` });
    assert.match(zh.json().body.zh, /中文长文/);
    const en = await app.inject({ url: `/api/site/items/${articleId}?lang=en` });
    assert.match(en.json().body.html, /first detailed finding/);
    assert.match(en.json().body.html, /second detailed finding/);
    const markdown = await app.inject({ url: `/items/${articleId}/markdown` });
    assert.match(markdown.body, /first detailed finding/);
    assert.match(markdown.body, /中文长文/);
    const feed = await app.inject({ url: "/feed/full.xml" });
    const entry = feed.body.match(/<item>[\s\S]*?<\/item>/g)?.find((item: string) => item.includes(articleId));
    assert.ok(entry);
    assert.match(entry, /<content:encoded>/);
    assert.match(entry, /中文长文/);
  } finally {
    if (oldBase === undefined) delete process.env.DEEPSEEK_BASE_URL;
    else process.env.DEEPSEEK_BASE_URL = oldBase;
    if (oldKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = oldKey;
    await provider.close();
  }
});

test("historical Chinese translation resumes completed blocks without paying for them again", async () => {
  const { articleId } = await fixture("resume-zh", true, "en");
  await sql`UPDATE articles SET discovered_at = now() - interval '30 days',
    body_text = 'First finding. Second source finding.',
    body_html = '<p>First finding.</p><p>Second <a href="https://example.com/source">source</a> finding.</p>' WHERE id = ${articleId}`;
  await sql`UPDATE publications SET discovered_at = now() - interval '30 days' WHERE article_id = ${articleId}`;
  const inputs: string[] = [];
  let secondAttempts = 0;
  const provider = await stub((_hit, req) => {
    const { segments } = JSON.parse(JSON.parse(req.body).messages[1].content) as { segments: string[] };
    inputs.push(...segments);
    const answers = segments.map((segment) => {
      if (!segment.includes("Second")) return "第一项发现。";
      secondAttempts++;
      return secondAttempts <= 1 ? "第二项发现。" : '第二项<a id="L0">来源</a>发现。';
    });
    return { id: "stub", choices: [{ message: { content: JSON.stringify({ t: answers }) } }],
      usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } };
  });
  const oldBase = process.env.DEEPSEEK_BASE_URL;
  const oldKey = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_BASE_URL = `${provider.url}/v1`;
  process.env.DEEPSEEK_API_KEY = "test-key";
  try {
    assert.equal((await translateArticle(articleId, "zh", { incremental: true })).status, "partial");
    assert.equal(inputs.filter((segment) => segment.includes("First")).length, 1);
    const result = await translatePending({ limit: 30 });
    assert.ok(result.done.some((item) => item.articleId === articleId && item.status === "translated"));
    assert.equal(inputs.filter((segment) => segment.includes("First")).length, 1);
    const [translation] = await sql<{ complete: boolean; body_html: string }[]>`
      SELECT complete, body_html FROM translations WHERE article_id = ${articleId} AND lang = 'zh'`;
    assert.equal(translation?.complete, true);
    assert.match(translation!.body_html, /第一项发现/);
    assert.match(translation!.body_html, /https:\/\/example.com\/source/);
  } finally {
    if (oldBase === undefined) delete process.env.DEEPSEEK_BASE_URL;
    else process.env.DEEPSEEK_BASE_URL = oldBase;
    if (oldKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = oldKey;
    await provider.close();
  }
});

test("a translation finishing after deselection completes its receipt without storing a body", async () => {
  const { articleId } = await fixture("deselected-in-flight", true, "en");
  const asked = gate<void>();
  const release = gate<void>();
  const provider = await stub(async (_hit, req) => {
    const { segments } = JSON.parse(JSON.parse(req.body).messages[1].content) as { segments: string[] };
    asked.open();
    await release.promise;
    return { id: "stub", choices: [{ message: { content: JSON.stringify({ t: segments.map(() => "机器人已发布。") }) } }],
      usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } };
  });
  const oldBase = process.env.DEEPSEEK_BASE_URL;
  const oldKey = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_BASE_URL = `${provider.url}/v1`;
  process.env.DEEPSEEK_API_KEY = "test-key";
  try {
    const running = translateArticle(articleId);
    await asked.promise;
    await sql`UPDATE analyses SET selected = false WHERE article_id = ${articleId}`;
    await publishArticle(articleId);
    release.open();
    await assert.rejects(running, /translation eligibility changed/);
    assert.equal((await sql`SELECT 1 FROM translations WHERE article_id = ${articleId} AND lang = 'zh'`).length, 0);
    const receipts = await sql<{ status: string }[]>`SELECT status FROM receipts WHERE purpose = 'translate_body' AND subject LIKE ${`article:${articleId}@%`}`;
    assert.ok(receipts.length > 0);
    assert.ok(receipts.every((receipt) => receipt.status === "completed"));
  } finally {
    release.open();
    if (oldBase === undefined) delete process.env.DEEPSEEK_BASE_URL;
    else process.env.DEEPSEEK_BASE_URL = oldBase;
    if (oldKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = oldKey;
    await provider.close();
  }
});
