import { data, Link } from "react-router";
import type { EnglishStoryDetail, StoryDetail } from "@aihot/contracts/site";
import type { Route } from "./+types/story-en";
import { loadOr404 } from "../lib/api.server";
import { breadcrumbLd, pageMeta, titled } from "../lib/seo";
import { PhoneBar } from "../components/shell/PhoneBar";
import type { Screen } from "../components/shell/screens";
import { HeatChart } from "../features/story/HeatChart";

export const handle: Screen = { tab: "hot", name: "Event" };
export const headers = () => ({ "Cache-Control": "no-store", "X-Accel-Expires": "0" });

export async function loader({ params, request }: Route.LoaderArgs) {
  const story = await loadOr404<EnglishStoryDetail>(`/api/site/stories/${encodeURIComponent(params.publicId)}?lang=en`, {
    signal: request.signal, merged: (id) => `/en/story/${id}`,
  });
  const view: StoryDetail = { ...story, ...story.display, digestUpdatedAt: story.display?.digestUpdatedAt ?? null,
    excerpt: null, latestReport: story.display?.latestReport ?? (story.reports[0] ? { id: story.reports[0].id } : null),
    timeline: story.reports,
    whyHot: story.display?.whyHot ?? { participants48h: 0, newParticipants6h: 0, recentReports24h: 0, observationComplete: false, rank: null },
    developments: story.developments.flatMap(fact => fact.representative ? [{ ...fact, representative: fact.representative }] : []),
  };
  return data({ story: view }, { headers: { "Cache-Control": "no-store" } });
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) return [{ title: titled("Event unavailable") }, { name: "robots", content: "noindex" }];
  const { story } = loaderData;
  return pageMeta({ title: story.title, description: story.digest ?? story.summary ?? undefined, path: `/en/story/${story.publicId}`, image: `/og/en/stories/${story.publicId}.png`, locale: "en", type: "article", alternates: { zh: `/story/${story.publicId}`, en: `/en/story/${story.publicId}` },
    jsonLd: breadcrumbLd([{ name: "RoboHot", path: "/en" }, { name: "Trending events", path: "/en/hot" }, { name: story.title, path: `/en/story/${story.publicId}` }]) });
}

export { default } from "./story";
