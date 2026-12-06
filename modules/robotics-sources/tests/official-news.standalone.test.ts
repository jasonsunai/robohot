import assert from "node:assert/strict";
import test from "node:test";
import { stepfunNews, guomaoNews, iflytekArticle, highpowerNews, readOfficialNews } from "../backend/official-news.ts";
const script = 'const articles=[{slug:"model-release",date:"2026-09-20",dateLabel:"2026年9月20日",title:"New embodied model",blocks:[{t:"p",md:"Nested [] and {braces}."},{t:"p",md:"Not executed: ${globalThis.executed=true}"}]}];';
test("VinMotion reads dates in day/month order from official article headers", async () => {
  const rows = await readOfficialNews("vinmotion", async url => url === "https://vinmotion.net/en/news/"
    ? '<a class="link-arrow" href="/en/news/team/">Read Article</a><a class="link-arrow" href="https://other.example/en/news/wrong/">Other</a>'
    : '<header class="motion-hero-copy"><p>News · 05/09/2026</p><h1 id="article-title">Building the team</h1></header>');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.url, "https://vinmotion.net/en/news/team/");
  assert.equal(rows[0]?.publishedAt?.toISOString(), "2026-09-04T17:00:00.000Z");
});
test("StepFun reads the official publication table and article paragraphs without executing JavaScript", () => {
  const [row] = stepfunNews(script);
  assert.equal(row!.url, "https://www.stepfun.com/news/model-release");
  assert.equal(row!.publishedAt!.toISOString(), "2026-09-20T00:00:00.000Z");
  assert.match(row!.bodyText!, /Nested \[\] and \{braces\}/);
  assert.equal((globalThis as { executed?: boolean }).executed, undefined);
  assert.throws(() => stepfunNews(script.replace('dateLabel:', 'renamed:')), /changed/);
  assert.throws(() => stepfunNews(script.replace('slug:"model-release"', 'slug:"..\/escape"')), /identity/);
  assert.throws(() => stepfunNews(script.replace('blocks:', 'renamed:').replace(/md:/g, 'text:')), /body missing/);
});
const guomao = { list: [{ id: "123", firmInfo: "Official robotics announcement", publishDate: "2026-09-19 09:10:00", createDate: "2024-01-01", updateDate: "2026-10-16", content: "<p>Robot news body.</p>" }] };
test("Guomao uses the frontend's publishDate instead of CMS create/update dates", () => {
  const [row] = guomaoNews(guomao);
  assert.equal(row!.publishedAt!.toISOString(), "2026-09-19T01:10:00.000Z");
  assert.equal(row!.url, "https://www.guomaoreducer.com/#/newsDetail?type=123");
  assert.equal(row!.bodyText, "Robot news body.");
  assert.throws(() => guomaoNews({ list: [{ ...guomao.list[0], publishDate: "" }] }), /publication date/);
  assert.throws(() => guomaoNews({ list: [{ ...guomao.list[0], id: "../other" }] }), /identity/);
  assert.throws(() => guomaoNews({ result: [] }), /list changed/);
});
const iflytek = { flag: true, code: 0, data: { newId: 42, newTitle: "Robot laboratory opens", newPublishTime: "2026-09-24 14:12:09", content: "<p>Official article body.</p>" } };
test("iFlytek requires a successful matching article and its complete publication time", () => {
  const row = iflytekArticle(iflytek, "42");
  assert.equal(row.url, "https://www.iflytek.com/news/42");
  assert.equal(row.publishedAt!.toISOString(), "2026-09-24T06:12:09.000Z");
  assert.throws(() => iflytekArticle(iflytek, "43"), /response changed/);
  assert.throws(() => iflytekArticle({ ...iflytek, flag: false }, "42"), /response changed/);
  assert.throws(() => iflytekArticle({ ...iflytek, data: { ...iflytek.data, newPublishTime: "2026-09" } }, "42"), /publication date/);
});
test("StepFun discovers the current public bundle rather than storing a build hash", async () => {
  const urls: string[] = [];
  const rows = await readOfficialNews("aiman-stepfun-com", async url => {
    urls.push(url);
    return url.endsWith("/news") ? '<script type="module" src="/assets/index-newbuild.js"></script>' : script;
  });
  assert.equal(rows.length, 1);
  assert.deepEqual(urls, ["https://www.stepfun.com/news", "https://www.stepfun.com/assets/index-newbuild.js"]);
  await assert.rejects(() => readOfficialNews("aiman-stepfun-com", async () => '<script type="module" src="https://external.example/index-abc.js"></script>'), /changed/);
});
test("iFlytek compares listing title/date with the independently read original article", async () => {
  const read = async (url: string) => JSON.stringify(url.includes("index-news") ? { flag: true, code: 0, data: [iflytek.data] } : iflytek);
  assert.equal((await readOfficialNews("aiman-iflytek-com", read)).length, 1);
  await assert.rejects(() => readOfficialNews("aiman-iflytek-com", async url => url.includes("index-news") ? JSON.stringify({ flag: true, code: 0, data: [{ ...iflytek.data, newTitle: "Wrong article" }] }) : JSON.stringify(iflytek)), /disagree/);
  await assert.rejects(() => readOfficialNews("aiman-guomaoreducer-com", async () => { throw new Error("HTTP 503"); }), /HTTP 503/);
  await assert.rejects(() => readOfficialNews("unregistered", read), /No official news connector/);
});

const highpower = (date: string, href = "/events/blogart293") => `<div class="bnews-list"><div class="row artblock"><div class="name"><a href="${href}">Robotics battery announcement</a></div><div class="article-meta">${date} / Company news</div></div></div>`;
test("Highpower reads DD.MM.YYYY explicitly, including ambiguous dates and invalid calendar days", () => {
  assert.equal(highpowerNews(highpower("08.10.2026"))[0]!.publishedAt!.toISOString(), "2026-10-08T00:00:00.000Z");
  assert.equal(highpowerNews(highpower("28.09.2026"))[0]!.publishedAt!.toISOString(), "2026-09-28T00:00:00.000Z");
  assert.throws(() => highpowerNews(highpower("31.02.2026")), /changed/);
  assert.throws(() => highpowerNews(highpower("08.10.2026", "/events/corporate-events")), /changed/);
  assert.throws(() => highpowerNews(highpower("08.10.2026", "https://other.example/events/blogart293")), /changed/);
});

test("Guomao hash-routed articles keep distinct identities instead of collapsing to the homepage", () => {
  const rows = guomaoNews({ list: [guomao.list[0], { ...guomao.list[0], id: "456" }] });
  assert.notEqual(rows[0]!.identityKey, rows[1]!.identityKey);
  assert.match(rows[0]!.identityKey!, /#\/newsDetail\?type=123$/);
});
test("iFlytek distinguishes an official image article from an empty body", () => {
  const row = iflytekArticle({ ...iflytek, data: { ...iflytek.data, content: '<p><img src="/image/notice.jpg"></p>' } }, "42");
  assert.equal(row.bodyStatus, "none");
  assert.equal((row.raw as { articleMediaCount: number }).articleMediaCount, 1);
  assert.throws(() => iflytekArticle({ ...iflytek, data: { ...iflytek.data, content: "" } }, "42"), /body missing/);
});

test("StepFun accepts its absolute same-origin bundle URL and still rejects other publishers", async () => {
  const rows = await readOfficialNews("aiman-stepfun-com", async url => url.endsWith("/news") ? '<script type="module" src="https://www.stepfun.com/assets/index-absolute.js"></script>' : script);
  assert.equal(rows.length, 1);
});
