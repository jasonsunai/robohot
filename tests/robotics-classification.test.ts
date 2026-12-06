// Every existing form and direction must have the same membership, description and names in topic
// discovery, topic pages, article links and the public feed. Legacy tags do not acquire guessed topics.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { tag } from "./setup.ts";
import { closeDb, sql } from "@aihot/backend/db";
import { TOPICS, loadTopicPage } from "@aihot/backend/publication/topics";
import { buildApp } from "../apps/api/src/app.ts";

const app = await buildApp();
after(async () => { await app.close(); await closeDb(); });

test("all nineteen technical and form topics agree across public readers without reclassifying legacy tags", async () => {
  const prefix = `classification-${tag()}`;
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode)
    VALUES (${prefix}, ${prefix}, 'rss', 'T1', 'editorial')`;
  const current = TOPICS.filter(topic => topic.group === "field" || topic.group === "genre");
  const categories: Record<string, string> = {
    "模型发布": "robo-models", "产品更新": "robo-products", "论文/研究": "paper",
    "评测/基准": "robo-models", "教程/实践": "tip", "大佬观点": "opinion",
    "现象/趋势": "opinion", "行业动态": "industry", "政策/监管": "industry",
  };
  const cases = [
    ...current.map(topic => ({ slug: topic.slug, tags: topic.tags, topic })),
    ...["开源/仓库", "安全/对齐", "其他"].map(legacy => ({ slug: legacy, tags: [legacy], topic: null })),
  ];
  for (const [i, row] of cases.entries()) {
    const id = `${prefix}-${i}`;
    const url = `https://example.org/${id}`;
    const at = new Date(Date.now() - 3_600_000);
    const category = row.topic?.group === "field" ? "paper" : categories[row.tags[0]!] ?? "industry";
    await sql`INSERT INTO articles (id, source_id, identity_key, url, title, discovered_at, timeline_at, published_at)
      VALUES (${id}, ${prefix}, ${id}, ${url}, ${id}, ${at}, ${at}, ${at})`;
    await sql`INSERT INTO publications (article_id, source_id, title, url, discovered_at, timeline_at,
      published_at, sort_at, visible_after, selected, eligible, visibility, channel, tags, category, search_text)
      VALUES (${id}, ${prefix}, ${id}, ${url}, ${at}, ${at}, ${at}, ${at}, ${at}, true, true, 'public', 'news', ${row.tags}, ${category}, ${id})`;
    const detail = await app.inject({ method: "GET", url: `/api/site/items/${id}` });
    assert.equal(detail.statusCode, 200);
    assert.deepEqual(detail.json().topics, row.topic ? [{ slug: row.topic.slug, name: row.topic.name }] : []);
    if (row.topic) {
      const page = await loadTopicPage(row.topic.slug, 1, new Date());
      assert.ok(page);
      assert.equal(page.topic.definition, row.topic.definition);
      assert.ok(page.items.some(item => item.id === id));
      assert.equal(page.topic.poolTotal, 1);
    }
  }
  const catalogue = await app.inject({ method: "GET", url: "/api/site/topics" });
  assert.equal(catalogue.statusCode, 200);
  assert.deepEqual(catalogue.json().topics.filter((topic: { group: string }) => topic.group !== "company")
    .map((topic: { slug: string; name: string; definition: string }) => [topic.slug, topic.name, topic.definition]),
  current.map(topic => [topic.slug, topic.name, topic.definition]));
  const suggestions = await app.inject({ method: "GET", url: "/api/site/search/suggestions" });
  assert.equal(suggestions.statusCode, 200);
  assert.deepEqual(suggestions.json().topics.filter((topic: { group: string }) => topic.group !== "company"),
    current.map(({ slug, name, group }) => ({ slug, name, group })));
  const feed = await app.inject({ method: "GET", url: `/api/v1/items?mode=selected&window=7d&q=${prefix}&limit=50` });
  assert.equal(feed.statusCode, 200);
  assert.deepEqual(feed.json().items.map((item: { id: string }) => item.id).sort(), cases.map((_row, i) => `${prefix}-${i}`).sort());
  for (const item of feed.json().items) {
    const i = Number(item.id.slice(prefix.length + 1));
    const row = cases[i]!;
    assert.equal(item.category, row.topic?.group === "field" ? "paper" : categories[row.tags[0]!] ?? "industry");
  }
});
