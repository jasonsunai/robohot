import { defineServerModule } from "../../packages/backend/src/modules.ts";
import { PILOT_TOPICS, topicOverview } from "./overview.ts";
import { TOPIC_PAGE_SIZE } from "../../packages/backend/src/publication/topics.ts";
import { loadStoryArchive } from "../../packages/backend/src/publication/story-archive.ts";

export default defineServerModule({
  name: "growth",
  http(app) {
    app.get("/api/growth/events", async (request, reply) => {
      const query = request.query as { page?: string; lang?: string };
      const raw = query.page ?? "1";
      const lang = query.lang === "en" ? "en" : "zh-CN";
      const enabled = lang === "zh-CN" || process.env.ENGLISH_PUBLIC_ENABLED === "true";
      const archive = enabled && /^\d+$/.test(raw) ? await loadStoryArchive(Number(raw), new Date(), lang) : null;
      reply.header("Cache-Control", "no-store");
      return archive ?? reply.code(404).send({ code: "not_found" });
    });
  },
  sitemap: { async entries() {
    const archive = await loadStoryArchive(1);
    if (!archive?.total) return [];
    return [{ loc: "/events", changefreq: "daily", priority: 0.6 },
      ...Array.from({ length: archive.pageCount - 1 }, (_, i) => ({ loc: `/events/page/${i + 2}`, changefreq: "daily", priority: 0.3 }))];
  } },
  topics: { page: { read(ask) {
    const recent = ask.page === 1 && PILOT_TOPICS.includes(ask.topic.slug);
    const pageIds = ask.members.slice((ask.page - 1) * TOPIC_PAGE_SIZE, ask.page * TOPIC_PAGE_SIZE).map((member) => member.id);
    const ids = recent ? ask.members.filter((member) => member.at.getTime() > ask.now.getTime() - 30 * 86_400_000).map((member) => member.id) : [];
    return { recheck: [...new Set([...ids, ...pageIds])], part: (current) => {
      const overview = topicOverview([...current.values()], ask.topic.slug, ask.now, pageIds);
      return recent ? overview : { ...overview, week: [], month: [] };
    } };
  } } },
});
