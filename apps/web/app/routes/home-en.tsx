import { redirect } from "react-router";
import type { Route } from "./+types/home-en";
import type { TimelineResponse } from "@aihot/contracts/site";
import { loadOr404, uncachedPage } from "../lib/api.server";
import { filterParams, itemListLd, listPath, pageMeta, readFilters, siteLd } from "../lib/seo";
import type { Screen } from "../components/shell/screens";
export { default } from "./home";
export const handle: Screen = { tab: "featured", name: "Featured" };
export const headers = () => ({ "Cache-Control": "no-store", "X-Accel-Expires": "0" });
export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  if (url.searchParams.get("q")?.trim()) throw redirect(`/en/all${url.search}`);
  const filters = readFilters(url.searchParams);
  const data = await loadOr404<TimelineResponse>(listPath("/api/site/timeline", { ...filterParams(filters), lang: "en" }), { signal: request.signal });
  return uncachedPage({ data, filters, englishReady: true, legacyPage: url.searchParams.has("page") });
}
export function meta({ loaderData }: Route.MetaArgs) {
  const path = listPath("/en", loaderData ? filterParams(loaderData.filters) : {});
  return pageMeta({ title: "Featured robotics news", description: "Selected robotics news and research, written in English.", path, image: "/og/en/site.png", locale: "en",
    noindex: !loaderData || loaderData.legacyPage || (path !== "/en" && !loaderData.data.cards.length), alternates: loaderData && !loaderData.legacyPage ? { zh: path.slice(3) || "/", en: path } : undefined,
    jsonLd: path === "/en" ? [...siteLd("en"), itemListLd(path, "Featured", loaderData?.data.cards.map(card => card.item.title) ?? [], "en")] : undefined });
}
