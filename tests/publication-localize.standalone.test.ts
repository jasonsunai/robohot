import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeEnglishCopy, reusableEnglishCopy, validEnglishCopy } from "../packages/backend/src/editorial/localize.ts";
import type { PublicationCopyInput } from "../packages/backend/src/publication/localizations.ts";

const input: PublicationCopyInput = {
  articleRevision: 1, publicationRevision: 1, title: "机器人公司推出 2 款新品", originalTitle: "Robotics company launches 2 products",
  summary: "公司宣布推出 2 款新品。", reason: "有 2 个产品更新。",
  sourceTitle: "Robotics company launches 2 products", sourceExcerpt: "The company launched 2 products.",
  sourceLanguage: "en", visibility: "public", bodyMode: "summary",
};

test("published English source copy is reused only when its actual fields match", () => {
  assert.equal(reusableEnglishCopy(input), null);
  const same = { ...input, title: input.sourceTitle, summary: input.sourceExcerpt, reason: null };
  assert.equal(reusableEnglishCopy(same)?.origin, "source");
  assert.equal(reusableEnglishCopy({ ...same, sourceLanguage: "unknown" }), null);
  assert.equal(reusableEnglishCopy({ ...same, summary: "A different published summary" }), null);
});

test("backfill month, ordinal, quarter and named-number expressions preserve values", () => {
  const valid = (title: string, translated: string) => validEnglishCopy({ ...input, title, summary:null, reason:null },
    { title:translated, summary:null, reason:null, origin:"model" });
  for (const [source, target] of [
    ["9月机器人销量", "Robot sales in September"], ["5月机器人销量", "Robot sales in May"],
    ["第4轮融资", "The fourth funding round"], ["三季报公布", "Q3 report released"],
    ["第2轮融资", "The second funding round"],
    ["朱雀二号发射", "Zhuque-2 launched"], ["每万人有500台机器人", "500 robots per 10,000 workers"],
  ]) assert.equal(valid(source, target), true, `${source} → ${target}`);
  for (const [source, target] of [
    ["9月机器人销量", "Robot sales in October"], ["第4轮融资", "The fifth funding round"],
    ["三季报公布", "Q2 report released"], ["朱雀二号发射", "Zhuque-3 launched"],
    ["第三季度业绩公布", "Fourth quarter results released"], ["朱雀二号发射", "Zhuque launched"],
    ["每万人有500台机器人", "500 robots per 1,000 workers"],
    ["08北京奥运会", "2008 Beijing Olympics"], ["B2C业务与中小B客户", "B2C business and B2B customers"],
    ["2台机器人", "Robot launched in February"], ["5台机器人", "May Robotics launched"],
    ["5家企业、5个项目获奖", "5 companies and projects win awards"],
    ["耗时2秒", "It takes one second"],
  ]) assert.equal(valid(source, target), false, `${source} → ${target}`);
});

test("normalization preserves empty and neutral fields without inventing or dropping source facts", () => {
  const post = { ...input, title:"／", summary:"", reason:null };
  const copy = normalizeEnglishCopy(post, { title:"/", summary:"Invented summary" });
  assert.deepEqual(copy, { title:"／", summary:null, reason:null, origin:"model" });
  assert.equal(validEnglishCopy(post, copy!), true);
  for (const title of ["3C", "🎃", "🔥🔥🔥 👇", "🤝"]) {
    const neutral = { ...post, title };
    assert.equal(validEnglishCopy(neutral, reusableEnglishCopy(neutral)!), true);
  }
  assert.equal(reusableEnglishCopy({ ...post, title:"三季报" }), null);
  assert.equal(normalizeEnglishCopy(input, { title:"English headline", reason:"A reason" }), null);
  assert.equal(normalizeEnglishCopy(input, { title:"English headline", summary:42, reason:null }), null);
  assert.equal(normalizeEnglishCopy(input, null), null);
  assert.equal(validEnglishCopy({ ...post, title:"3C" }, { title:"4C", summary:null, reason:null, origin:"model" }), false);
  assert.equal(validEnglishCopy({ ...post, title:"🎃" }, { title:"🔥", summary:null, reason:null, origin:"model" }), false);
  assert.equal(validEnglishCopy(post, { title:"Invented news", summary:null, reason:null, origin:"model" }), false);
  assert.equal(validEnglishCopy({ ...post, title:"English title" }, { title:"English title", summary:"Invented", reason:null, origin:"model" }), false);
});

test("a link-only post reuses its language-neutral URL without a model call", () => {
  const url = "https://example.com/robot-report";
  const link = { ...input, title: url, summary: url, reason: null, sourceTitle: url,
    sourceExcerpt: null, sourceLanguage: null };
  assert.deepEqual(reusableEnglishCopy(link), { title: url, summary: url, reason: null, origin: "source" });
  assert.equal(validEnglishCopy(link, reusableEnglishCopy(link)!), true);
  const localizedUrl = "https://example.com/机器人研究";
  const localizedLink = { ...link, title: localizedUrl, summary: localizedUrl, sourceTitle: localizedUrl };
  assert.equal(validEnglishCopy(localizedLink, reusableEnglishCopy(localizedLink)!), true);
  assert.equal(reusableEnglishCopy({ ...link, title: `Read ${url}` }), null);
});

test("model copy must preserve required fields and numbers", () => {
  assert.equal(validEnglishCopy(input, { title: "Robotics company launches 2 products", summary: "The company announced 2 new products.", reason: "2 product updates matter.", origin: "model" }), true);
  assert.equal(validEnglishCopy(input, { title: "Robotics company launches 3 products", summary: "The company announced 2 new products.", reason: "2 product updates matter.", origin: "model" }), false);
  assert.equal(validEnglishCopy(input, { title: "Robotics company launches 2 products", summary: null, reason: "2 product updates matter.", origin: "model" }), false);
  assert.equal(validEnglishCopy(input, { title: "机器人公司推出 2 款新品", summary: "The company announced 2 new products.", reason: "2 product updates matter.", origin: "model" }), false);
});

test("remaining backfill quantity formats preserve values without weakening identifiers", () => {
  const valid = (title: string, translated: string) => validEnglishCopy({ ...input,title,summary:null,reason:null },
    {title:translated,summary:null,reason:null,origin:"model"});
  for (const [a,b] of [
    ["三维重建与四驱机器人", "3D reconstruction and 4WD robots"],
    ["融资300-500万元", "Raised 3–5 million yuan"],
    ["预算200-320亿元", "Budget of 20–32 billion yuan"],
    ["2.8万亿参数模型", "A 2.8-trillion-parameter model"],
    ["11 月发布", "Launch in November"],
    ["10月可能暂停，12月继续", "May pause in October and continue in December"],
    ["10月可能暂停，12月继续", "It may pause in October and continue in December"],
    ["近百家企业", "Nearly 100 companies"], ["一万亿参数", "1 trillion parameters"],
    ["六成企业增长", "60% of companies grow"], ["上半年增长", "Growth in H1"],
    ["耗时3分半", "It takes 3.5 minutes"],
    ["售价七折", "Price is 70% of the original"], ["售价七折", "Price is 30% off"],
  ]) assert.equal(valid(a,b), true, `${a} → ${b}`);
  for (const [a,b] of [
    ["三维重建", "2D reconstruction"], ["融资300-500万元", "Raised 3–6 million yuan"],
    ["2.8万亿参数模型", "A 2.8-billion-parameter model"], ["六成企业增长", "70% of companies grow"],
    ["近百家企业", "Nearly 200 companies"], ["上半年增长", "Growth in H2"],
    ["10月发布", "Launch in May"], ["型号v1.20", "Model v1.2"],
    ["售价七折", "Price is 70% off"],
    ["每万人500台", "500 robots per 10,000 workers and 10,000 companies"],
  ]) assert.equal(valid(a,b), false, `${a} → ${b}`);
});

test("English dates and magnitude conversions preserve quantities in real backfill patterns", () => {
  const valid = (title: string, translated: string) => validEnglishCopy({ ...input,title,summary:null,reason:null },
    {title:translated,summary:null,reason:null,origin:"model"});
  assert.equal(valid("库卡于10月12日发布智能平台", "KUKA launched its intelligent platform on October 12"),true);
  assert.equal(valid("10月22日开源AGIBOT WORLD 2026", "AGIBOT WORLD 2026 was open-sourced on October 22"),true);
  assert.equal(valid("10月22日开源AGIBOT WORLD 2026", "AGIBOT WORLD 2026 was open-sourced on 22 October"),true);
  assert.equal(valid("发送货物超11万标箱", "Over 110,000 TEUs shipped"),true);
  assert.equal(valid("融资1.4亿元", "Raised 140 million yuan"),true);
  assert.equal(valid("投入1.2万亿元", "Invested 1.2 trillion yuan"),true);
  assert.equal(valid("融资0.11亿元", "Raised 11 million yuan"),true);
  assert.equal(valid("5家企业获奖", "Five companies win awards"),true);
  assert.equal(valid("7个交易日上涨65%", "Shares rose 65% in seven trading days"),true);
  assert.equal(valid("第三季度销售额增长4.1%", "Q3 sales rose 4.1%"),true);
  assert.equal(valid("十五五能源规划印发", "15th Five-Year Energy Plan issued"),true);
  assert.equal(valid("完成超亿元融资", "Raised over 100 million yuan"),true);
  assert.equal(valid("型号v1.20发布", "Model v1.2 released"),false);
  assert.equal(valid("库卡于10月12日发布平台", "KUKA launched its platform on November 12"),false);
  assert.equal(valid("库卡于10月12日发布平台", "KUKA launched its platform on October 13"),false);
  assert.equal(valid("发送货物超11万标箱", "Over 11,000 TEUs shipped"),false);
  assert.equal(valid("融资1.4亿元", "Raised 140 billion yuan"),false);
  assert.equal(valid("融资0.11亿元", "Raised 12 million yuan"),false);
  assert.equal(valid("5家企业获奖", "Six companies win awards"),false);
  assert.equal(valid("5家企业获奖", "Two companies win awards"),false);
  assert.equal(valid("第三季度销售额增长4.1%", "Q2 sales rose 4.1%"),false);
  assert.equal(valid("十五五能源规划印发", "16th Five-Year Energy Plan issued"),false);
  assert.equal(valid("完成超亿元融资", "Raised over 10 million yuan"),false);
  assert.equal(valid("5家企业、5个项目获奖", "Five companies and six projects win awards"),false);
});
