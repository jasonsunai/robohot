import { data } from "react-router";
import type { Route } from "./+types/all-en";
import type { PoolResponse } from "@aihot/contracts/site";
import { isCategoryKey, isChannelKey } from "@aihot/contracts/taxonomy";
import { loadOr404 } from "../lib/api.server";
import { itemListLd, listPath, pageMeta } from "../lib/seo";
import { PhoneBar } from "../components/shell/PhoneBar";
import type { Screen } from "../components/shell/screens";

export const handle: Screen = { tab: "featured", name: "All updates" };
export const headers = () => ({ "Cache-Control": "no-store", "X-Accel-Expires": "0" });

const categories = [
  ["robo-models", "Models"], ["robo-products", "Products"], ["industry", "Industry"],
  ["paper", "Research"], ["tip", "Guides"], ["opinion", "Opinion"],
] as const;
const channels = [["all", "All sources"], ["news", "News"], ["x", "X posts"], ["firstParty", "First party"]] as const;

export async function loader({ request }: Route.LoaderArgs) {
  const params = new URL(request.url).searchParams;
  const channel = params.get("channel") ?? "all";
  const category = params.get("category");
  const query = {
    channel: isChannelKey(channel) ? channel : "all",
    category: category && isCategoryKey(category) ? category : null,
    tag: params.get("tag")?.trim().slice(0, 60) || null,
    q: params.get("q")?.trim().slice(0, 200) || null,
    tab: params.get("tab") === "relevance" ? "relevance" : "time",
    page: Math.min(Math.max(Number.parseInt(params.get("page") ?? "1", 10) || 1, 1), 50),
  } as const;
  const path = listPath("/api/site/pool", { lang: "en", ...query, page: query.page > 1 ? query.page : null });
  const result = await loadOr404<PoolResponse>(path, { signal: request.signal, busyRedirect: `/en/all/search-busy${new URL(request.url).search}` });
  return data({ data: result }, { headers: { "Cache-Control": "no-store" } });
}

export function meta({ loaderData }: Route.MetaArgs) {
  const f = loaderData?.data.filters;
  const path = listPath("/en/all", {
    channel: f?.channel === "all" ? null : f?.channel, category: f?.category, tag: f?.tag, q: f?.q,
    tab: f?.tab === "relevance" ? "relevance" : null, page: loaderData && loaderData.data.page > 1 ? loaderData.data.page : null,
  });
  return pageMeta({ title: f?.q ? `Search: ${f.q}` : "All robotics updates", path, locale: "en",
    description: "Browse public robotics reporting in English by topic, channel, and search term.",
    image: "/og/en/site.png", noindex: !loaderData || !!f?.q || (path !== "/en/all" && !loaderData.data.items.length),
    alternates: loaderData ? { zh: path.slice(3), en: path } : undefined,
    jsonLd: loaderData && !f?.q ? itemListLd(path, "All updates", loaderData.data.items.map((item) => item.title), "en") : undefined });
}

export { default } from "./all";
