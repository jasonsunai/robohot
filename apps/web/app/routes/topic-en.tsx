import { Link, redirect, useLoaderData } from "react-router";
import { SITE } from "@aihot/site";
import type { TopicPage } from "@aihot/contracts/site";
import type { Route } from "./+types/topic-en";
import { loadOr404 } from "../lib/api.server";
import { breadcrumbLd, pageMeta, topicLd } from "../lib/seo";
import { PhoneBar } from "../components/shell/PhoneBar";
import type { Screen } from "../components/shell/screens";

export const handle: Screen = { tab: "me", name: "Topic" };
export const headers = () => ({ "Cache-Control": "no-store", "X-Accel-Expires": "0" });

export async function loader({ params, request }: Route.LoaderArgs) {
  const page = params.page ? Number(params.page) : 1;
  if (params.page && (!/^\d+$/.test(params.page) || page < 1)) throw new Response("Not found", { status: 404 });
  if (params.page === "1") throw redirect(`/en/topics/${params.slug}`, 308);
  const result = await loadOr404<TopicPage>(`/api/site/topics/${encodeURIComponent(params.slug)}?lang=en&page=${page}`, { signal: request.signal });
  return { data: result };
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) return pageMeta({ title: "Topic unavailable", path: "/en/topics", locale: "en", noindex: true });
  const { topic, page, items } = loaderData.data;
  const path = page > 1 ? `/en/topics/${topic.slug}/page/${page}` : `/en/topics/${topic.slug}`;
  const zh = path.slice(3);
  const indexable = topic.indexable && (page === 1 || items.length > 0);
  return pageMeta({ title: page > 1 ? `${topic.name} · Page ${page}` : `${topic.name} · Latest updates`,
    description: topic.definition, path, image: `/og/en/topics/${topic.slug}.png`, locale: "en", noindex: !indexable,
    alternates: indexable && page === 1 ? { zh, en: path } : undefined,
    jsonLd: page > 1
      ? breadcrumbLd([{ name: SITE.name, path: "/en" }, { name: "Topics", path: "/en/topics" }, { name: topic.name, path: `/en/topics/${topic.slug}` }])
      : [
          topicLd({ path, name: `${topic.name} · Latest updates`, description: topic.definition,
            dateModified: topic.latest?.at ?? null,
            lists: [{ name: "Selected reports", entries: items.map((item) => ({ title: item.title, href: null })) }] }, "en"),
          breadcrumbLd([{ name: SITE.name, path: "/en" }, { name: "Topics", path: "/en/topics" }, { name: topic.name, path }]),
        ],
  });
}

export { default } from "./topic";
