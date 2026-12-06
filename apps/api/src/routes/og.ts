// Share images (1200×630 PNG) for pages, items, reports, topics and events. Only public content
// gets a card; anything else is a real 404.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { feedCategoryLabelEn, type PublicApiCategoryKey, CATEGORY_LABELS } from "@aihot/contracts/taxonomy";
import { beijingDate } from "@aihot/contracts/time";
import { loadItemOgCard, loadItemShare } from "@aihot/backend/publication/og";
import { loadReport, type ReportKind } from "@aihot/backend/publication/reports";
import { englishTopic, ENGLISH_TOPIC_GROUPS, findTopic, TOPIC_GROUPS, TOPICS } from "@aihot/backend/publication/topics";
import { loadStoryDetail, resolveStory } from "@aihot/backend/publication/stories";
import { ogEtag, renderOg, type OgCard } from "@aihot/backend/media/og";
import { posterEtag, renderPoster, type Poster } from "@aihot/backend/media/poster";
import { CARDS, ITEM_COPY, REPORTS, subjectAfter, withSubject } from "@aihot/site";
import { config } from "@aihot/backend/config";
import { loadEnglishItemDetail } from "@aihot/backend/publication/detail-en";
import { loadEnglishReportDetail } from "@aihot/backend/publication/reports";
import { loadEnglishStoryDetail } from "@aihot/backend/publication/story-detail-en";

/** The pages' share cards: the site's texts, and the topic count of the topic list. */
const PAGES: Record<string, OgCard> = {
  ...CARDS,
  topics: { kicker: "主题", title: `${TOPICS.length} ${subjectAfter("个长期追踪的", "方向")}`, subtitle: `${TOPIC_GROUPS.map((g) => g.name).join("、")}。` },
};

/**
 * Article, event and report images carry editable content. A reader may keep a copy for five
 * minutes; shared caches are refreshed on publication changes. Brand images keep their own lifetime.
 */
const CONTENT_IMAGE_CACHE = "public, max-age=300, s-maxage=3600, must-revalidate";

async function send(req: FastifyRequest, reply: FastifyReply, card: OgCard, maxAge: number, cacheControl = `public, max-age=${maxAge}, s-maxage=${maxAge * 7}, stale-while-revalidate=86400`) {
  const tag = `"og-${ogEtag(card)}"`;
  reply.header("ETag", tag).header("Cache-Control", cacheControl);
  if (String(req.headers["if-none-match"] ?? "").split(",").some((t) => t.trim().replace(/^W\//, "") === tag)) return reply.code(304).send();
  return reply.type("image/png").send((await renderOg(card)).png);
}

function notFound(reply: FastifyReply, noStore = false) {
  return reply.code(404).header("Cache-Control", noStore ? "no-store" : "public, max-age=300").type("text/plain; charset=utf-8").send("Not found");
}

const REPORT_NAMES: Record<ReportKind, string> = { daily: withSubject("日报"), weekly: withSubject("周报"), monthly: withSubject("月报") };

export function registerOg(app: FastifyInstance) {
  app.get("/og/en/site.png", (req, reply) => {
    if (process.env.ENGLISH_PUBLIC_ENABLED !== "true") return notFound(reply, true);
    return send(req, reply, { kicker: "RoboHot", title: "Robotics news and research", subtitle: "Selected reporting and analysis in English." }, 0, "no-store");
  });

  app.get("/og/en/items/:file", async (req, reply) => {
    if (process.env.ENGLISH_PUBLIC_ENABLED !== "true") return notFound(reply, true);
    const file = (req.params as { file: string }).file;
    if (!file.endsWith(".png")) return notFound(reply, true);
    const item = await loadEnglishItemDetail(file.slice(0, -4));
    if (!item) return notFound(reply, true);
    return send(req, reply, { kicker: item.selected ? "Featured article" : "Article", title: item.title, subtitle: item.summary, meta: item.source.name }, 0, "no-store");
  });

  app.get("/og/en/reports/:kind/:file", async (req, reply) => {
    if (process.env.ENGLISH_PUBLIC_ENABLED !== "true") return notFound(reply, true);
    const { kind, file } = req.params as { kind: string; file: string };
    if (!["daily", "weekly", "monthly"].includes(kind) || !file.endsWith(".png")) return notFound(reply, true);
    const report = await loadEnglishReportDetail(kind as ReportKind, file.slice(0, -4));
    if (!report) return notFound(reply, true);
    return send(req, reply, { kicker: `${kind.toUpperCase()} · ${report.key}`, title: report.lead?.title ?? report.title, subtitle: report.lead?.leadParagraph ?? report.overview }, 0, "no-store");
  });

  app.get("/og/en/stories/:file", async (req, reply) => {
    if (process.env.ENGLISH_PUBLIC_ENABLED !== "true") return notFound(reply, true);
    const file = (req.params as { file: string }).file;
    if (!file.endsWith(".png")) return notFound(reply, true);
    const found = await resolveStory(file.slice(0, -4));
    if (found.kind !== "found") return notFound(reply, true);
    const story = await loadEnglishStoryDetail(found.storyId);
    if (!story) return notFound(reply, true);
    return send(req, reply, { kicker: "Event", title: story.title, subtitle: story.latest, meta: `${story.sourceCount} sources · ${story.reportCount} reports` }, 0, "no-store");
  });

  app.get("/og/en/topics/:file", async (req, reply) => {
    if (process.env.ENGLISH_PUBLIC_ENABLED !== "true") return notFound(reply, true);
    const file = (req.params as { file: string }).file;
    const topic = file.endsWith(".png") ? findTopic(file.slice(0, -4)) : null;
    if (!topic) return notFound(reply, true);
    const copy = englishTopic(topic);
    const group = ENGLISH_TOPIC_GROUPS.find((entry) => entry.key === topic.group)?.name ?? "";
    return send(req, reply, { kicker: `Topic · ${group}`, title: `${copy.name} · Latest updates`, subtitle: copy.definition }, 0, "no-store");
  });

  app.get("/og/site.png", (req, reply) => send(req, reply, PAGES.site!, 86400));

  app.get("/og/pages/:file", async (req, reply) => {
    const name = (req.params as { file: string }).file.replace(/\.png$/, "");
    const card = PAGES[name];
    if (!card || !(req.params as { file: string }).file.endsWith(".png")) return notFound(reply);
    return send(req, reply, card, 86400);
  });

  app.get("/og/items/:file", async (req, reply) => {
    const file = (req.params as { file: string }).file;
    if (!file.endsWith(".png")) return notFound(reply);
    const card = await loadItemOgCard(file.slice(0, -4));
    if (!card) return notFound(reply);
    return send(req, reply, card, 3600, CONTENT_IMAGE_CACHE);
  });

  // Phone share poster for an article (1080×1440), generated on first request and cached by content.
  app.get("/og/posters/:file", async (req, reply) => {
    const file = (req.params as { file: string }).file;
    if (!file.endsWith(".png")) return notFound(reply);
    const lang = (req.query as { lang?: string }).lang;
    if (lang && lang !== "en" && lang !== "zh-CN") return notFound(reply);
    const english = lang === "en";
    if (english && process.env.ENGLISH_PUBLIC_ENABLED !== "true") return notFound(reply);
    const translated = english ? await loadEnglishItemDetail(file.slice(0, -4)) : null;
    if (english && !translated) return notFound(reply);
    const d = english && translated ? { ...translated, category: translated.display?.category ?? null,
      timelineAt: translated.display?.timelineAt ?? translated.discoveredAt, score: translated.display?.score ?? null } : await loadItemShare(file.slice(0, -4));
    if (!d) return notFound(reply);
    const poster: Poster = {
      locale: english ? "en" : "zh-CN",
      url: `${config.siteUrl}${english ? "/en" : ""}/items/${d.id}`,
      kicker: english ? (d.category ? feedCategoryLabelEn(d.category as PublicApiCategoryKey) : "Robotics updates") : d.category ? CATEGORY_LABELS[d.category] : withSubject("动态"),
      title: d.title,
      summary: d.summary,
      source: d.source.name,
      date: beijingDate(d.timelineAt),
      score: d.selected && ITEM_COPY.showScore ? d.score : null,
    };
    const tag = `"poster-${posterEtag(poster)}"`;
    reply.header("ETag", tag).header("Cache-Control", english ? "no-store" : CONTENT_IMAGE_CACHE);
    if (String(req.headers["if-none-match"] ?? "").split(",").some((t) => t.trim().replace(/^W\//, "") === tag)) return reply.code(304).send();
    return reply.type("image/png").send((await renderPoster(poster)).png);
  });

  app.get("/og/reports/:kind/:file", async (req, reply) => {
    const { kind, file } = req.params as { kind: string; file: string };
    if (!["daily", "weekly", "monthly"].includes(kind) || !file.endsWith(".png")) return notFound(reply);
    const r = await loadReport(kind as ReportKind, file.slice(0, -4));
    if (!r) return notFound(reply);
    const count = r.sections.reduce((n, s) => n + s.items.length, 0);
    return send(req, reply, {
      kicker: `${REPORT_NAMES[r.kind]} · ${r.key}`,
      title: r.lead?.title ?? r.title,
      subtitle: r.lead?.leadParagraph ?? r.overview,
      // A quiet day's issue (REPORTS.quiet) has nothing to count.
      meta: count > 0 ? `${count} ${REPORTS.shareUnit} · 约 ${r.readingMinutes} 分钟读完` : null,
    }, 3600, CONTENT_IMAGE_CACHE);
  });

  app.get("/og/topics/:file", async (req, reply) => {
    const file = (req.params as { file: string }).file;
    const t = file.endsWith(".png") ? findTopic(file.slice(0, -4)) : null;
    if (!t) return notFound(reply);
    return send(req, reply, { kicker: `主题 · ${TOPIC_GROUPS.find((g) => g.key === t.group)?.name ?? ""}`, title: `${t.name} 最新动态`, subtitle: t.definition }, 86400);
  });

  app.get("/og/stories/:file", async (req, reply) => {
    const file = (req.params as { file: string }).file;
    if (!file.endsWith(".png")) return notFound(reply);
    const found = await resolveStory(file.slice(0, -4));
    if (found.kind !== "found") return notFound(reply);
    const s = await loadStoryDetail(found.storyId);
    if (!s) return notFound(reply);
    return send(req, reply, {
      kicker: s.whyHot.rank ? `热点第 ${s.whyHot.rank} · 事件` : "事件",
      title: s.title,
      subtitle: s.latest ?? s.digest,
      meta: `${s.sourceCount} 个来源 · ${s.reportCount} 篇报道`,
      accent: s.whyHot.rank ? "hot" : "teal",
    }, 3600, CONTENT_IMAGE_CACHE);
  });
}
