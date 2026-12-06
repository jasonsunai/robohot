import type { Route } from "./+types/topics-en";
import type { TopicsResponse } from "@aihot/contracts/site";
import { loadOr404 } from "../lib/api.server";
import { pageMeta } from "../lib/seo";
import type { Screen } from "../components/shell/screens";
import { selectTopicGroup } from "./topics";

export const handle: Screen = { tab: "me", name: "Topics" };
export const headers = () => ({ "Cache-Control": "no-store", "X-Accel-Expires": "0" });

export async function loader({ request, params }: Route.LoaderArgs) {
  const data = await loadOr404<TopicsResponse>("/api/site/topics?lang=en", { signal: request.signal });
  return selectTopicGroup(data, params.group);
}

export function meta({ loaderData }: Route.MetaArgs) {
  const group = loaderData?.group;
  const zh = group ? `/topics/group/${group.key}` : "/topics";
  const en = `/en${zh}`;
  return pageMeta({ title: group?.name ?? "Robotics topics",
    description: group?.blurb ?? "Explore robotics companies, technology areas, and content types.",
    path: en, locale: "en", noindex: !loaderData, alternates: { zh, en } });
}

export { default } from "./topics";
