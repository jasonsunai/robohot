import assert from "node:assert/strict";
import { test } from "node:test";
import { reportTexts } from "@aihot/backend/editorial/localize-report";
import { reportEnglishHash, validEnglishReportContent, type ReportEnglishInput } from "@aihot/backend/publication/report-localizations";

test("report translation targets frozen prose and preserves citation identities", () => {
  const content = {
    lead: { title: "机器人发布", leadParagraph: "一家公司发布机器人。" },
    sections: [{ label: "产品", items: [{ itemId: "article-1", title: "机器人发布", summary: "详细内容。", sourceName: "测试来源", sourceUrl: "https://example.com/zh" }] }],
    generator: { version: "v1", model: "internal" },
  };
  const paths = reportTexts(content).map((entry) => entry.path.join("."));
  assert.deepEqual(paths, ["lead.title", "lead.leadParagraph", "sections.0.label", "sections.0.items.0.title", "sections.0.items.0.summary"]);
});

test("a withdrawn frozen citation changes the English issue fingerprint without a new revision", () => {
  const input: ReportEnglishInput = {
    id: 1, kind: "daily", key: "2026-10-31", revision: 1,
    content: { sections: [{ items: [{ itemId: "article-1", title: "Frozen title" }] }] },
    citationHash: "visible", unavailableCitations: [],
  };
  assert.notEqual(reportEnglishHash(input), reportEnglishHash({ ...input, citationHash: "withdrawn", unavailableCitations: ["article-1"] }));
});

test("English issue content keeps frozen fields and translates every prose field", () => {
  const source = { lead: { title: "机器人发布" }, sections: [{ label: "产品", items: [{ itemId: "article-1", summary: "详情。", sourceName: "中文来源" }] }] };
  const valid = { lead: { title: "Robot launched" }, sections: [{ label: "Products", items: [{ itemId: "article-1", summary: "Launch details.", sourceName: "中文来源" }] }] };
  assert.equal(validEnglishReportContent(source, valid), true);
  assert.equal(validEnglishReportContent(source, { ...valid, lead: {} }), false);
  assert.equal(validEnglishReportContent(source, { ...valid, lead: { title: "机器人发布" } }), false);
  assert.equal(validEnglishReportContent(source, { ...valid, sections: [{ ...valid.sections[0], items: [{ ...valid.sections[0]!.items[0], itemId: "article-2" }] }] }), false);
});
