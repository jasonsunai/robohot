// Classification boundaries must not drift between reader descriptions and model steps, nor replace
// historical tags with guessed new topics. Categories, forms and score types remain separate vocabularies.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CATEGORY_TAGS, ITEM_TYPES, TOPIC_TAGS } from "@aihot/industry/taxonomy";
import { SCORE_SYSTEM, STRUCTURE_SYSTEM } from "@aihot/backend/editorial/analyze";
import { promptText } from "@aihot/backend/editorial/prompts";
import { normalizeTags } from "@aihot/backend/editorial/vocabulary";
import { UNDERSTAND_SYSTEM } from "@aihot/backend/editorial/writing";

const { topics } = JSON.parse(readFileSync(new URL("../industry/topics.json", import.meta.url), "utf8")) as {
  topics: Array<{ slug: string; name: string; group: string; tags?: string[]; definition: string }>;
};

test("all current directions and content forms describe the exact boundaries both model steps read", () => {
  const forms = topics.filter(topic => topic.group === "genre");
  assert.deepEqual(forms.map(topic => [topic.slug, topic.name, topic.tags]), [
    ["model-releases", "模型发布", ["模型发布"]],
    ["product-updates", "产品更新", ["产品更新"]],
    ["papers", "论文研究", ["论文/研究"]],
    ["benchmarks", "评测基准", ["评测/基准"]],
    ["tutorials", "教程实践", ["教程/实践"]],
    ["opinions", "大佬观点", ["大佬观点"]],
    ["trends", "现象与趋势", ["现象/趋势"]],
    ["industry", "行业动态", ["行业动态"]],
    ["policy", "政策监管", ["政策/监管"]],
  ]);
  for (const group of ["field", "genre"]) {
    const guide = promptText(group === "field" ? "technology-directions" : "content-forms");
    const entries = topics.filter(topic => topic.group === group);
    if (group === "field") assert.deepEqual(entries.map(topic => topic.name), [...TOPIC_TAGS]);
    for (const topic of entries) {
      const line = group === "field" ? `- ${topic.name}：${topic.definition}`
        : `- ${topic.name}（${topic.tags![0]}）：${topic.definition}`;
      assert.ok(guide.split("\n").includes(line), `${topic.slug}: page and prompt boundary`);
    }
    for (const system of [UNDERSTAND_SYSTEM, STRUCTURE_SYSTEM]) assert.ok(system.includes(guide));
  }
  for (const system of [UNDERSTAND_SYSTEM, STRUCTURE_SYSTEM]) assert.ok(!system.includes("{{"));
});

test("new classification rules preserve historical vocabulary and exceptions without guessing topic mappings", () => {
  const guide = promptText("content-forms");
  assert.ok(guide.includes("新内容不选它们作为首标签，也不作为额外标签补上"));
  assert.ok(guide.includes("材料属于机器人范围但不足以归类时，首标签用“其他”"));
  assert.ok(guide.includes("三者不要求一一对应"));
  for (const legacy of ["开源/仓库", "安全/对齐", "非机器人/通用工具", "其他"]) {
    assert.ok((CATEGORY_TAGS as readonly string[]).includes(legacy));
    assert.deepEqual(normalizeTags([legacy]), [legacy], `${legacy} remains readable and editable`);
    assert.ok(!topics.some(topic => topic.group === "genre" && topic.tags?.includes(legacy)), `${legacy} has no guessed form`);
  }
});

test("understanding and scoring share all seven type definitions while keeping the calibrated weight table", () => {
  const guide = promptText("item-types");
  assert.ok(UNDERSTAND_SYSTEM.includes(guide));
  assert.ok(SCORE_SYSTEM.includes(guide));
  assert.deepEqual([...guide.matchAll(/^- `([a-z_]+)`：/gm)].map(match => match[1]), [...ITEM_TYPES]);
  const weights = [...SCORE_SYSTEM.matchAll(/^\| ([a-z_]+) \| (\d+) \| (\d+) \| (\d+) \| (\d+) \| (\d+) \|$/gm)]
    .map(match => [match[1], ...match.slice(2).map(Number)]);
  assert.deepEqual(weights, [
    ["model_release", 3, 2, 2, 2, 1], ["product_launch", 2, 2, 1, 2, 3],
    ["tool_or_prompt", 1, 2, 1, 2, 4], ["research_paper", 5, 3, 1, 0, 1],
    ["industry_event", 3, 1, 2, 4, 0], ["opinion_analysis", 1, 3, 1, 4, 1],
    ["tutorial_explainer", 1, 1, 1, 3, 4],
  ]);
});
