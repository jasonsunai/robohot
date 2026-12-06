import assert from "node:assert/strict";
import { test } from "node:test";
import { validEnglishCopy } from "../packages/backend/src/editorial/localize.ts";
import type { PublicationCopyInput } from "../packages/backend/src/publication/localizations.ts";

const valid = (title: string, translated: string) => validEnglishCopy({ title, summary: null, reason: null,
  articleRevision: 1, publicationRevision: 1, originalTitle: null, sourceTitle: title, sourceExcerpt: null,
  sourceLanguage: null, visibility: "public", bodyMode: "summary" } satisfies PublicationCopyInput,
  { title: translated, summary: null, reason: null, origin: "model" });

test("live backlog currency checks distinguish names and Eurozone from monetary units", () => {
  assert.equal(valid("袁清茂发表讲话", "Yuan Qingmao delivers a speech"), true);
  assert.equal(valid("欧元区9月零售下降0.7%", "Eurozone retail fell 0.7% in September"), true);
  assert.equal(valid("十元贴纸", "Ten-yuan stickers"), true);
  assert.equal(valid("融资1亿元", "Raised 100 million dollars"), false);
  assert.equal(valid("融资1亿元", "Raised 100 million"), false);
  assert.equal(valid("人民币兑美元中间价报6.7150", "Yuan midpoint set at 6.7150 per dollar"), true);
  assert.equal(valid("三元嫉妒的设计研究", "Design research on triadic jealousy"), true);
  assert.equal(valid("David Yuan谈数字世界", "David Yuan discusses the digital world"), true);
  assert.equal(valid("融资数亿元人民币", "Funding of hundreds of millions of yuan"), true);
});

test("live backlog ownership, identifiers and nonnumeric Chinese words retain their boundaries", () => {
  assert.equal(valid("100%全资持股，注册资本1亿元", "Wholly owned 100%, registered capital RMB 100 million"), true);
  assert.equal(valid("100%全资持股，注册资本1亿元", "Wholly owned, registered capital RMB 100 million"), true);
  assert.equal(valid("三合一3D相机", "3-in-1 3D camera"), true);
  assert.equal(valid("三合一3D相机", "3-in-1 2D camera"), false);
  assert.equal(valid("无一成功", "No successes"), true);
  assert.equal(valid("这一成果", "This result"), true);
  assert.equal(valid("六成企业", "60% of companies"), true);
  assert.equal(valid("六成企业", "50% of companies"), false);
  assert.equal(valid("近四成为电动车", "Nearly 40% are electric vehicles"), true);
  assert.equal(valid("欧元区债务率上升", "Debt ratios rise in the euro area"), true);
});

test("live backlog ordinal contexts preserve second without mistaking a time unit", () => {
  assert.equal(valid("第二版草稿", "Second draft"), true);
  assert.equal(valid("第二晶圆厂", "Second fab"), true);
  assert.equal(valid("第二款人形机器人", "Second humanoid robot"), true);
  assert.equal(valid("第二版草稿", "Third draft"), false);
  assert.equal(valid("耗时2秒", "It takes one second"), false);
  assert.equal(valid("5万小时第一视角视频", "50,000 hours of egocentric video"), true);
  assert.equal(valid("首款机器人", "First robot"), true);
});

test("live backlog magnitudes distinguish energy units and Chinese magnitude prefixes", () => {
  assert.equal(valid("发电量159.88万兆瓦时", "Generation of 1,598,800 MWh"), true);
  assert.equal(valid("发电量159.88万兆瓦时", "Generation of 159,880 MWh"), false);
  assert.equal(valid("年发电量超千亿千瓦时", "Annual generation exceeds 100 billion kWh"), true);
  assert.equal(valid("融完一个亿", "Raised 100 million"), true);
  assert.equal(valid("百亿采购需求", "10 billion in procurement demand"), true);
  assert.equal(valid("百亿采购需求", "100 billion in procurement demand"), false);
  assert.equal(valid("0.8B参数模型", "0.8B-parameter model"), true);
  assert.equal(valid("0.8B参数模型", "0.9B-parameter model"), false);
  assert.equal(valid("0.8B、2B、4B三档参数版本", "0.8B, 2B, and 4B parameter versions in three sizes"), true);
  assert.equal(valid("4B学生模型", "4B student model"), true);
  assert.equal(valid("型号600B参数和27B激活", "Model with 600B parameters and 27B activated"), true);
  assert.equal(valid("国补后4999元起，2K屏", "Starting at 4,999 yuan after subsidy, 2K display"), true);
  assert.equal(valid("iPhone 20或取消按键", "iPhone 20 may drop buttons"), true);
  assert.equal(valid("12月可能加息", "May Have to Raise Rates in December"), true);
});

test("reviewed production formats preserve named entities, fractions, counts and currency", () => {
  assert.equal(valid("九号公司向九号海南提供5亿元", "Ninebot provides 500 million yuan to Ninebot Hainan"), true);
  assert.equal(valid("九号公司向九号海南提供5亿元", "Ninebot provides 50 million yuan to Ninebot Hainan"), false);
  assert.equal(valid("四维图新发布AC8035", "NavInfo releases AC8035"), true);
  assert.equal(valid("1/3成本追平模型5.5", "Matches model 5.5 at 1/3 of the cost"), true);
  assert.equal(valid("1/3成本追平模型5.5", "Matches model 5.5 at 1/4 of the cost"), false);
  assert.equal(valid("双11成交涨50%", "Double 11 transactions rise 50%"), true);
  assert.equal(valid("5.9万Stars", "59k Stars"), true);
  assert.equal(valid("零件成本8千美元", "Parts cost 8,000 USD"), true);
  assert.equal(valid("零件成本8千美元", "Parts cost 800 USD"), false);
  assert.equal(valid("万点鼓声", "Ten Thousand Drumbeats"), true);
  assert.equal(valid("万点鼓声", "Twelve Thousand Drumbeats"), false);
  assert.equal(valid("雷军展示7月机器人", "Lei Jun shows the robot from July"), true);
  assert.equal(valid("75,000㎡验证中心", "75,000 square metres of validation facilities"), true);
  assert.equal(valid("前三季度亿嘉和营收1.32亿元", "Yijiahe revenue of 132 million yuan in Q1–Q3"), true);
  assert.equal(valid("输入$8每百万token", "$8 input per million tokens"), true);
});
