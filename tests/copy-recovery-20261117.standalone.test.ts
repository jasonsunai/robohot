import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeEnglishCopy, validEnglishCopy } from "../packages/backend/src/editorial/localize.ts";
import type { PublicationCopyInput } from "../packages/backend/src/publication/localizations.ts";

function valid(source: string, translated: string) {
  const input: PublicationCopyInput = { articleRevision: 1, publicationRevision: 1, title: "消息", originalTitle: null,
    summary: source, reason: null, sourceTitle: "消息", sourceExcerpt: null, sourceLanguage: null,
    visibility: "public", bodyMode: "summary" };
  const copy = normalizeEnglishCopy(input, { title: "News", summary: translated, reason: null });
  return !!copy && validEnglishCopy(input, copy);
}

test("observed copy failures preserve currency boundaries, magnitudes, dates and time units", () => {
  for (const [source, translated] of [
    ["发布2026-11-16元数据", "Releases 2026-11-16 metadata"],
    ["中俄美元首会晤", "China-Russia-US heads-of-state meeting"],
    ["12.75亿美元首付款", "$1.275 billion upfront payment"],
    ["花两毛钱", "Costs 0.2 yuan"], ["千英镑预算", "A 1,000-pound budget"],
    ["二十省四十市", "20 provinces and 40 cities"],
    ["百场巡展", "100-event tour"], ["万卡集群", "10,000-GPU cluster"],
    ["车长2米8", "Car length of 2.8m"], ["GB200性能提升五成", "GB200 performance improves by 50%"],
    ["售价SUV26.99万", "SUV price of 269,900"],
    ["第1900万辆下线", "The 19 millionth vehicle rolls off the line"],
    ["每四年一届", "Held every four years"],
    ["每百万输入token收费0.10美元", "$0.10 per million input tokens"],
    ["三四成", "30% to 40%"], ["十五飞", "15th flight"],
    ["第二部手机", "A second phone"], ["第二只手", "A second hand"],
    ["第二次飞行点火10秒", "Second flight with a 10-second burn"],
    ["上午十点五十五", "At 10:55 a.m."], ["下午3:15", "3:15 PM"],
    ["下午5:00–9:00", "5:00–9:00 PM"],
    ["30 novembre à Paris", "November 30 in Paris"],
    ["Les 1er & 2 décembre à Paris", "December 1 and 2 in Paris"],
    ["11月3日持续至11月17日", "November 3 to November 17"],
    ["W1四合一助行器", "W1 four-in-one walker"],
  ]) assert.equal(valid(source, translated), true, `${source} -> ${translated}`);
});

test("copy recovery rejects changes to monetary facts, model IDs, dates and ordinal quantities", () => {
  for (const [source, translated] of [
    ["花两毛钱", "Costs 20 yuan"], ["千英镑预算", "A 1,000-dollar budget"],
    ["融资数亿元", "Funding of hundreds of millions"],
    ["负载2磅", "Payload of 2 pounds sterling"],
    ["12.75亿美元首付款", "1.275 billion yuan upfront payment"],
    ["二十省四十市", "20 provinces and 41 cities"],
    ["GB200性能提升五成", "GB200 performance improves by 60%"],
    ["GB200性能提升五成", "GB210 performance improves by 50%"],
    ["售价SUV26.99万", "SUV price of 269,990"],
    ["第1900万辆下线", "The 20 millionth vehicle rolls off the line"],
    ["每四年一届", "Held every five years"],
    ["每百万输入token收费0.10美元", "$0.20 per million input tokens"],
    ["三四成", "30% to 50%"], ["十五飞", "16th flight"],
    ["第二部手机", "A third phone"],
    ["第二次飞行点火10秒", "Second flight with a 20-second burn"],
    ["上午十点五十五", "At 10:57 a.m."], ["下午3:15", "3:15 AM"],
    ["30 novembre à Paris", "December 30 in Paris"],
    ["W1四合一助行器", "W1 five-in-one walker"],
    ["型号v1.20发布", "Model v1.2 released"],
  ]) assert.equal(valid(source, translated), false, `${source} -> ${translated}`);
});
