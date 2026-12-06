import { data, Link, useLoaderData } from "react-router";
import type { HotResponse } from "@aihot/contracts/site";
import type { Route } from "./+types/hot-en";
import { loadOr404 } from "../lib/api.server";
import { pageMeta } from "../lib/seo";
import { PhoneBar } from "../components/shell/PhoneBar";
import type { Screen } from "../components/shell/screens";



export const handle: Screen = { tab: "hot", name: "Trending events" };
export const headers = () => ({ "Cache-Control": "no-store", "X-Accel-Expires": "0" });

export async function loader({ request }: Route.LoaderArgs) {
  const hot = await loadOr404<HotResponse>("/api/site/hot?lang=en", { signal: request.signal });
  return data({ hot }, { headers: { "Cache-Control": "no-store" } });
}

export function meta({ loaderData }: Route.MetaArgs) {
  return pageMeta({ title: "Trending robotics events", description: "Current robotics events with English reporting and timelines.",
    path: "/en/hot", image: "/og/en/site.png", locale: "en", noindex: !loaderData,
    alternates: loaderData ? { zh: "/hot", en: "/en/hot" } : undefined });
}

export { default } from "./hot";
