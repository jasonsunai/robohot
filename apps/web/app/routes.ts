import { type RouteConfig, type RouteConfigEntry, index, layout, route } from "@react-router/dev/routes";
import type { ModulePage } from "@aihot/contracts/modules";
import { MODULES } from "@aihot/site/modules";

/** A module's route module, from the app directory. */
const file = (module: string, path: string) => `../../../modules/${module}/${path}`;
const page = (module: string, p: ModulePage) => route(p.path, file(module, p.file), p.id ? { id: p.id } : {});

/** The site's modules' pages, after the engine's. */
const modulePages: RouteConfigEntry[] = MODULES.flatMap((m) =>
  (m.pages ?? []).map((p) => ("layout" in p ? layout(file(m.name, p.layout), p.id ? { id: p.id } : {}, p.pages.map((c) => page(m.name, c))) : page(m.name, p))),
);
const moduleAdminPages: RouteConfigEntry[] = MODULES.flatMap((m) => (m.adminPages ?? []).map((p) => page(m.name, p)));

export default [
  index("routes/home.tsx"),
  route("all", "routes/all.tsx"),
  route("all/search-busy", "routes/search-busy.tsx", { id: "all-search-busy" }),
  route("search-busy", "routes/search-busy.tsx", { id: "search-busy" }),
  route("items/:id", "routes/item.tsx"),
  route("items/:id/original", "routes/item-original.tsx", { id: "item-original" }),
  route("hot", "routes/hot.tsx"),
  route("story/:publicId", "routes/story.tsx"),
  route("daily", "routes/report-latest.tsx", { id: "daily-latest" }),
  route("daily/archive", "routes/daily-archive.tsx"),
  route("daily/:key", "routes/report-detail.tsx", { id: "daily-detail" }),
  route("weekly", "routes/report-latest.tsx", { id: "weekly-latest" }),
  route("weekly/:key", "routes/report-detail.tsx", { id: "weekly-detail" }),
  route("monthly", "routes/report-latest.tsx", { id: "monthly-latest" }),
  route("monthly/:key", "routes/report-detail.tsx", { id: "monthly-detail" }),
  route("topics", "routes/topics.tsx"),
  route("topics/group/:group", "routes/topics.tsx", { id: "topic-group" }),
  route("topics/:slug", "routes/topic.tsx", { id: "topic" }),
  route("topics/:slug/page/:page", "routes/topic.tsx", { id: "topic-page" }),
  route("about", "routes/about.tsx"),
  route("terms", "routes/terms.tsx"),
  route("privacy", "routes/privacy.tsx"),
  route("changelog", "routes/changelog.tsx"),
  route("feedback", "routes/feedback.tsx"),
  route("more", "routes/more.tsx"),
  route("starred", "routes/starred.tsx"),
  route("agent", "routes/agent.tsx"),
  ...modulePages,
  route("admin/login", "routes/admin-login.tsx"),
  layout("routes/admin/layout.tsx", { id: "admin-layout" }, [
    route("admin", "routes/admin/index.tsx"),
    route("admin/content", "routes/admin/content.tsx"),
    route("admin/content/:id", "routes/admin/content-item.tsx"),
    route("admin/sources", "routes/admin/sources.tsx"),
    route("admin/sources/new", "routes/admin/source-new.tsx"),
    route("admin/sources/:id", "routes/admin/source.tsx"),
    route("admin/feedback", "routes/admin/feedback.tsx"),
    route("admin/runs", "routes/admin/runs.tsx"),
    route("admin/models", "routes/admin/models.tsx"),
    route("admin/selectbench", "routes/admin/selectbench.tsx"),
    route("admin/selectbench/:runId", "routes/admin/selectbench-run.tsx"),
    route("admin/settings", "routes/admin/settings.tsx"),
    route("admin/audit", "routes/admin/audit.tsx"),
    ...moduleAdminPages,
  ]),
  // Public English pages use distinct route IDs.
  route("en", "routes/home-en.tsx", { id: "en-home" }),
  route("en/all", "routes/all-en.tsx", { id: "en-all" }),
  route("en/all/search-busy", "routes/search-busy-en.tsx", { id: "en-all-search-busy" }),
  route("en/search-busy", "routes/search-busy-en.tsx", { id: "en-search-busy" }),
  route("en/hot", "routes/hot-en.tsx", { id: "en-hot" }),
  route("en/topics", "routes/topics-en.tsx", { id: "en-topics" }),
  route("en/topics/group/:group", "routes/topics-en.tsx", { id: "en-topic-group" }),
  route("en/topics/:slug", "routes/topic-en.tsx", { id: "en-topic" }),
  route("en/topics/:slug/page/:page", "routes/topic-en.tsx", { id: "en-topic-page" }),
  route("en/more", "routes/more-en.tsx", { id: "en-more" }),
  route("en/starred", "routes/starred-en.tsx", { id: "en-starred" }),
  route("en/feedback", "routes/feedback-en.tsx", { id: "en-feedback" }),
  route("en/about", "routes/about-en.tsx", { id: "en-about" }),
  route("en/changelog", "routes/changelog-en.tsx", { id: "en-changelog" }),
  route("en/items/:id", "routes/item-en.tsx", { id: "en-item" }),
  route("en/items/:id/original", "routes/item-original-en.tsx", { id: "en-item-original" }),
  route("en/story/:publicId", "routes/story-en.tsx", { id: "en-story" }),
  route("en/daily", "routes/report-latest-en.tsx", { id: "en-daily-latest" }),
  route("en/daily/archive", "routes/daily-archive-en.tsx", { id: "en-daily-archive" }),
  route("en/daily/:key", "routes/report-detail-en.tsx", { id: "en-daily-detail" }),
  route("en/weekly", "routes/report-latest-en.tsx", { id: "en-weekly-latest" }),
  route("en/weekly/:key", "routes/report-detail-en.tsx", { id: "en-weekly-detail" }),
  route("en/monthly", "routes/report-latest-en.tsx", { id: "en-monthly-latest" }),
  route("en/monthly/:key", "routes/report-detail-en.tsx", { id: "en-monthly-detail" }),
  route("en/terms", "routes/terms.tsx", { id: "en-terms" }),
  route("en/privacy", "routes/privacy.tsx", { id: "en-privacy" }),
  route("en/agent", "routes/agent-en.tsx", { id: "en-agent" }),
] satisfies RouteConfig;
