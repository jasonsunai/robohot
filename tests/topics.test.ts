// Topic pages: which articles a topic takes, and their counts.
// Written before the code, from the ways it can go wrong:
// - a company topic takes an article about another company that only mentions it (several subjects,
//   its name nowhere in the title), or drops one about it whose title names it in English, in another
//   case, next to Chinese text, or only by a product (it is the article's only subject);
// - a Latin name matches inside another word ("AgiBotics" is not AgiBot); a headline naming a company
//   that is not a subject of the article gets in;
// - a technical-direction topic stops taking its tags;
// - withdrawn or not yet released articles appear in a list or a count;
// - an article or story page names a topic its reports do not belong to;
// - a topic without content has no page, or an unknown slug or a page past the end has one.
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { publishArticle } from "@aihot/backend/publication/publish";
import { TOPICS, loadTopicPage, listTopicSummaries, topicsOfStory } from "@aihot/backend/publication/topics";
import { buildApp } from "../apps/api/src/app.ts";

const T = tag();
const OFFICIAL = `test-topics-official-${T}`;
const MEDIA = `test-topics-media-${T}`;
const app = await buildApp();

before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, first_party, next_fetch_at) VALUES
    (${OFFICIAL}, 'Official', 'rss', 'T1', 'editorial', true, '2100-01-01'),
    (${MEDIA}, 'Media', 'rss', 'T2', 'editorial', false, '2100-01-01')`;
});
after(async () => {
  await app.close();
  await stopBoss();
  await closeDb();
});

let n = 0;
interface Report {
  source?: string;
  at: Date;
  title: string;
  originalTitle?: string;
  subjects?: string[];
  tags?: string[];
  score?: number;
  selected?: boolean;
  fact?: number;
  category?: string;
}

/** A published report; `fact` links it to a fact before publishing, as grouping would. */
async function report(r: Report): Promise<string> {
  n += 1;
  const { articleId } = await upsertMaterial({
    sourceId: r.source ?? MEDIA, url: `https://example.com/topics-${T}-${n}`, title: r.originalTitle ?? r.title, bodyText: "body", bodyHtml: "<p>body</p>", bodyStatus: "ok", via: "fetch", publishedAt: r.at,
  });
  await sql`UPDATE articles SET discovered_at = ${r.at}, timeline_at = ${r.at}, grouped_at = now() WHERE id = ${articleId}`;
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected, subjects, tags)
            VALUES (${articleId}, 1, 'rule', 'pass', ${r.category ?? "robo-models"}, ${r.title}, ${`摘要 ${n}`}, ${r.score ?? 80}, ${r.selected ?? true}, ${r.subjects ?? []}, ${[r.category === "robo-products" ? "产品更新" : r.category === "paper" ? "论文/研究" : r.category === "tip" ? "教程/实践" : r.category === "industry" ? "行业动态" : r.category === "opinion" ? "大佬观点" : "模型发布", ...(r.tags ?? [])]})`;
  if (r.fact) await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${r.fact}, ${articleId}, 'report')`;
  await publishArticle(articleId, { releasedAt: new Date(r.at.getTime() + 60_000) });
  return articleId;
}

async function story(title: string): Promise<{ id: number; publicId: string }> {
  const publicId = randomUUID();
  const [s] = await sql<{ id: number }[]>`INSERT INTO stories (public_id, title, first_report_at, latest_at) VALUES (${publicId}, ${title}, now(), now()) RETURNING id`;
  return { id: s!.id, publicId };
}

async function fact(storyId: number | null, title: string): Promise<number> {
  const [f] = await sql<{ id: number }[]>`INSERT INTO facts (public_id, story_id, title) VALUES (${`f-${T}-${randomUUID()}`}, ${storyId}, ${title}) RETURNING id`;
  return f!.id;
}

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000);
const ids = (items: Array<{ id: string }>) => items.map((i) => i.id);
const page = async (slug: string, p = 1) => {
  const data = await loadTopicPage(slug, p, new Date());
  assert.ok(data, `${slug} page ${p}`);
  return data;
};
/** Every article of a topic, over all its pages. */
async function members(slug: string): Promise<string[]> {
  const first = await page(slug);
  const out = ids(first.items);
  for (let p = 2; p <= first.pageCount; p++) out.push(...ids((await page(slug, p)).items));
  return out;
}

test("a company topic takes the articles about it, not the ones that only mention it", async () => {
  const about = await report({ at: hoursAgo(30), title: `Spot 推出插件 ${T}`, subjects: ["boston-dynamics"] });
  const product = await report({ at: hoursAgo(31), title: `Atlas 新版上线 ${T}`, subjects: ["boston-dynamics"] });
  const english = await report({ at: hoursAgo(32), title: `新模型发布 ${T}`, originalTitle: `Boston Dynamics launches a model ${T}`, subjects: ["boston-dynamics", "unitree-robotics"] });
  const subpoena = await report({ at: hoursAgo(33), title: `加州检察长向 Unitree Robotics 发出传票 ${T}`, subjects: ["unitree-robotics", "boston-dynamics", "hugging-face"] });
  const lowerCase = await report({ at: hoursAgo(34), title: `unitree 公布新的安全框架 ${T}`, subjects: ["unitree-robotics", "boston-dynamics"] });
  const pact = await report({ at: hoursAgo(35), title: `二十余家科技公司签署安全协议 ${T}`, subjects: ["unitree-robotics", "boston-dynamics", "physical-intelligence"] });
  const metadata = await report({ at: hoursAgo(36), title: `AgiBotics 标准发布，Unitree Robotics 参与 ${T}`, subjects: ["agibot", "unitree-robotics"] });
  const adjacent = await report({ at: hoursAgo(37), title: `发布AgiBot的新模型 ${T}`, subjects: ["agibot", "unitree-robotics"] });
  const headline = await report({ at: hoursAgo(38), title: `Boston Dynamics 被一篇盘点提到 ${T}`, subjects: ["physical-intelligence"] });
  const agent = await report({ at: hoursAgo(39), title: `机器人任务规划框架发布 ${T}`, tags: ["规划与决策"] });

  const bostonDynamics = await members("boston-dynamics");
  for (const id of [about, product, english]) assert.ok(bostonDynamics.includes(id), "about Boston Dynamics");
  for (const id of [subpoena, lowerCase, pact, headline]) assert.ok(!bostonDynamics.includes(id), "only mentions Boston Dynamics");
  const unitree = await members("unitree-robotics");
  for (const id of [subpoena, lowerCase, metadata]) assert.ok(unitree.includes(id), "about Unitree Robotics");
  for (const id of [english, pact]) assert.ok(!unitree.includes(id), "only mentions Unitree Robotics");
  const agibot = await members("agibot");
  assert.ok(agibot.includes(adjacent), "AgiBot next to Chinese text");
  assert.ok(!agibot.includes(metadata), "AgiBotics is not AgiBot");
  assert.ok((await members("agent")).includes(agent), "a technical direction takes its tag");

  // The article page names the topics it belongs to.
  const topicsOf = async (id: string) => {
    const res = await app.inject({ method: "GET", url: `/api/site/items/${id}` });
    return (JSON.parse(res.body) as { topics: Array<{ slug: string }> }).topics.map((t) => t.slug);
  };
  assert.deepEqual(await topicsOf(about), ["boston-dynamics", "model-releases"]);
  assert.deepEqual(await topicsOf(subpoena), ["unitree-robotics", "model-releases"]);
  assert.deepEqual(await topicsOf(pact), ["model-releases"]);
  assert.deepEqual(await topicsOf(agent), ["agent", "model-releases"]);
});

test("a story page names the topics of its reports", async () => {
  const launch = await story(`机器人任务规划框架 V2 发布 ${T}`);
  await report({ source: OFFICIAL, at: hoursAgo(26), title: `机器人任务规划框架 V2 发布 ${T}`, tags: ["规划与决策"], fact: await fact(launch.id, "发布 V2") });
  assert.deepEqual(await topicsOfStory(launch.id), [{ slug: "agent", name: "规划与决策" }, { slug: "model-releases", name: "模型发布" }]);
});

test("robot directions classify reports independently and allow grounded technical overlap", async () => {
  const cases = [
    ["multimodal", "感知与定位", "四足机器人地形与接触状态估计"],
    ["agent", "规划与决策", "四足机器人落足点与路径规划"],
    ["motion-control", "运动控制", "四足机器人全身控制与抗扰动"],
    ["manipulation", "抓取与操作", "双臂机器人柔性物体装配"],
    ["embodied", "机器人模型与学习", "四足机器人强化学习运动策略"],
    ["data-training", "数据与仿真", "遥操作数据集与仿真迁移工具"],
    ["robot-hardware", "本体与核心部件", "机器人关节模组结构设计"],
    ["engineering", "软件与计算系统", "ROS 2 实时通信与端侧推理优化"],
    ["voice", "人机交互与协作", "共享自主与操作员反馈研究"],
    ["safety", "安全与可靠性", "机器人故障恢复与碰撞防护"],
  ] as const;
  const published = [];
  for (const [slug, name, title] of cases) {
    const id = await report({ at: hoursAgo(2), title: `${title} ${T}`, category: "paper", tags: [name] });
    published.push({ slug, id });
    const detail = await app.inject({ method: "GET", url: `/api/site/items/${id}` });
    assert.deepEqual(JSON.parse(detail.body).topics, [{ slug, name }, { slug: "papers", name: "论文研究" }]);
  }
  for (const { slug, id } of published) {
    const data = await page(slug);
    assert.ok(ids(data.items).includes(id), slug);
    for (const other of published.filter((entry) => entry.slug !== slug)) assert.ok(!ids(data.items).includes(other.id), `${other.slug} is not ${slug}`);
  }
  const overlap = await report({ at: hoursAgo(1), title: `灵巧手强化学习研究 ${T}`, category: "paper", tags: ["抓取与操作", "机器人模型与学习"] });
  assert.ok((await members("manipulation")).includes(overlap));
  assert.ok((await members("embodied")).includes(overlap));
  const suggestions = await app.inject({ method: "GET", url: "/api/site/search/suggestions" });
  assert.deepEqual(JSON.parse(suggestions.body).topics.filter((topic: { group: string }) => topic.group === "field"),
    cases.map(([slug, name]) => ({ slug, name, group: "field" })));
  for (const slug of ["coding", "reasoning", "image-gen", "video", "on-device", "open-source", "mcp"]) {
    assert.equal((await app.inject({ method: "GET", url: `/api/site/topics/${slug}` })).statusCode, 404, slug);
  }
});

test("withdrawn articles stay out of lists and counts", async () => {
  const kept = await report({ at: hoursAgo(5), title: `Fourier Intelligence 发布新模型 ${T}`, subjects: ["fourier-intelligence"] });
  const withdrawn = await report({ at: hoursAgo(4), title: `Fourier Intelligence 撤回的消息 ${T}`, subjects: ["fourier-intelligence"] });
  await sql`UPDATE publications SET visibility = 'withdrawn' WHERE article_id = ${withdrawn}`;

  const data = await page("fourier-intelligence");
  assert.deepEqual(ids(data.items), [kept]);
  assert.equal(data.topic.total, 1);
  const summary = (await listTopicSummaries()).topics.find((t) => t.slug === "fourier-intelligence")!;
  assert.equal(summary.latest?.title, `Fourier Intelligence 发布新模型 ${T}`, "the index shows the newest public article");
});

test("every topic has a page; unknown topics and pages past the end have none", async () => {
  const empty = await page("apptronik");
  assert.equal(empty.topic.indexable, false, "a topic without content is not indexed");
  assert.deepEqual(empty.items, []);
  assert.equal(await loadTopicPage("not-a-topic", 1, new Date()), null);
  assert.equal(await loadTopicPage("apptronik", 2, new Date()), null);
  const index = await app.inject({ method: "GET", url: "/api/site/topics" });
  const body = JSON.parse(index.body) as { groups: Array<{ key: string }>; topics: Array<{ slug: string }> };
  assert.deepEqual(body.groups.map((g) => g.key), ["company", "field", "genre"]);
  assert.deepEqual(body.topics.map((t) => t.slug).sort(), TOPICS.map((t) => t.slug).sort(), "the index lists every topic");
});
