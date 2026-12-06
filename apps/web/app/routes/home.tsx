import { useLocale } from "../lib/use-locale";
import { redirect, useLoaderData } from "react-router";
import type { Route } from "./+types/home";
import type { TimelineResponse } from "@aihot/contracts/site";
import { apiExists, cachedPage, loadOr404, uncachedPage } from "../lib/api.server";
import { pageReuse } from "../lib/page-reuse";
import { filteredTitle, filterParams, itemListLd, listPath, pageMeta, readFilters, siteLd } from "../lib/seo";
import type { Screen } from "../components/shell/screens";
import { Timeline } from "../features/feed/Timeline";
import { HotTopics } from "../features/feed/HotTopics";
import { ActiveFilters, CategoryTabs, FeedBar, SearchField } from "../features/feed/Filters";

import { loadParts } from "../site-modules";
const HOME_INTROS = await loadParts((m) => m.homeIntro);

export const handle: Screen = { tab: "featured", name: "精选" };
export { pageHeaders as headers } from "../lib/api.server";
export const { clientLoader, shouldRevalidate } = pageReuse<typeof loader>();

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const q = url.searchParams.get("q");
  // Search lives on /all; keep the parameters so old links still land on results.
  if (q && q.trim()) throw redirect(`/all${url.search}`);
  const filters = readFilters(url.searchParams);
  const upstream = new Headers();
  const data = await loadOr404<TimelineResponse>(listPath("/api/site/timeline", filterParams(filters)), { responseHeaders: upstream, signal: request.signal });
  const englishReady = process.env.ENGLISH_PUBLIC_ENABLED === "true" && await apiExists("/api/v1/selected/snapshot?lang=en&limit=1", request.signal)
    .catch((error: unknown) => { if (request.signal.aborted) throw error; return false; });
  const value = { data, filters, englishReady };
  return process.env.ENGLISH_PUBLIC_ENABLED === "true" ? uncachedPage(value) : cachedPage(60, value, upstream);
}

export function meta({ loaderData }: Route.MetaArgs) {
  const path = listPath("/", loaderData ? filterParams(loaderData.filters) : {});
  const titles = loaderData?.data.cards.map((c) => c.item.title) ?? [];
  return pageMeta({
    path,
    ...(path !== "/" ? { title: filteredTitle("机器人精选动态", loaderData?.filters), description: `${filteredTitle("机器人精选动态", loaderData?.filters)}，附中文摘要与原始出处。` } : {}),
    // Empty filter results stay out of search until matching content exists.
    noindex: path !== "/" && loaderData?.data.cards.length === 0,
    alternates: path === "/" && loaderData?.englishReady ? { zh: "/", en: "/en" } : undefined,
    jsonLd: path === "/" ? [...siteLd(), itemListLd("/", "精选", titles)] : undefined,
  });
}

export default function Home() {
  const { locale, english, text: copy, path: localPath, categoryLabel } = useLocale();
  const { data, filters } = useLoaderData<typeof loader>();
  const title = filters.tag ? `#${filters.tag}` : copy("精选", "Featured");
  return (
    <div className="pb-6">
      {/* Phones: the bar (精选 | 全部, filter, search), the filter in use, today's hot topics, the feed. */}
      <FeedBar base="/" category={filters.category} channel={filters.channel} />
      <ActiveFilters base="/" category={filters.category} channel={filters.channel} tag={filters.tag} />
      <div className="hidden lg:block">
        <h1 className="text-[24px] font-semibold leading-[1.3] text-ink">{title}</h1>
        <div className="mb-5 mt-4 flex items-center justify-between gap-4">
          <CategoryTabs base="/" category={filters.category} channel={filters.channel} layoutId="home-cat-desk" className="min-w-0" />
          <SearchField keep={{ category: filters.category }} />
        </div>
      </div>

      {HOME_INTROS.map(({ name, part: Intro }) => <Intro key={name} />)}
      {data.hot && <HotTopics entries={data.hot} />}

      <Timeline initial={data} filters={data.filters} />
    </div>
  );
}
