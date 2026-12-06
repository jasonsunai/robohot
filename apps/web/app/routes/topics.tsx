import { useLocale } from "../lib/use-locale";
import { NavLink, useLoaderData } from "react-router";
import { SITE, subjectAfter, withSubject } from "@aihot/site";
import type { Route } from "./+types/topics";
import type { TopicSummary, TopicsResponse } from "@aihot/contracts/site";
import { apiGet, cachedPage, uncachedPage } from "../lib/api.server";
import { pageReuse } from "../lib/page-reuse";
import { breadcrumbLd, pageMeta, siteUrl } from "../lib/seo";
import { relativeTime } from "../lib/format";
import { IconChevronRight } from "../components/icons";
import { IntentLink } from "../components/ui/IntentLink";
import { BrandMark } from "../components/BrandMark";
import { PhoneBar } from "../components/shell/PhoneBar";
import type { Screen } from "../components/shell/screens";

export const handle: Screen = { home: "me", name: "主题" };
export { pageHeaders as headers } from "../lib/api.server";
export const { clientLoader, shouldRevalidate } = pageReuse<typeof loader>();

export function selectTopicGroup(data: TopicsResponse, key: string | undefined) {
  const group = key === undefined ? null : data.groups.find((g) => g.key === key);
  if (group === undefined) throw new Response("Not found", { status: 404 });
  return { ...data, group, topics: group ? data.topics.filter((topic) => topic.group === group.key) : data.topics };
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const data = await apiGet<TopicsResponse>("/api/site/topics", { signal: request.signal });
  const result = { ...selectTopicGroup(data, params.group),
    englishPublic: process.env.ENGLISH_PUBLIC_ENABLED === "true" };
  return result.englishPublic ? uncachedPage(result) : cachedPage(300, result);
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) return pageMeta({ title: SITE.topicsTitle, path: "/topics", image: "/og/pages/topics.png" });
  const { groups, topics, group } = loaderData;
  const path = group ? `/topics/group/${group.key}` : "/topics";
  const by = groups.map((g) => g.name).join("、");
  const indexed = topics.filter((t) => t.indexable);
  const named = indexed.slice(0, 6).map((t) => t.name.split(" / ")[0]).join("、");
  const base = siteUrl();
  return pageMeta({
    title: group?.name ?? SITE.topicsTitle,
    description: group?.blurb ?? `按${by}${subjectAfter("追踪", "最新动态")}：${named ? `${named}等 ` : ""}${topics.length} 个主题，浏览最新精选与重要进展，持续更新。`,
    path,
    image: "/og/pages/topics.png",
    alternates: loaderData.englishPublic ? { zh: path, en: `/en${path}` } : undefined,
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        "@id": `${base}${path}#collection`,
        url: `${base}${path}`,
        name: group?.name ?? withSubject("主题"),
        inLanguage: SITE.locale,
        isPartOf: { "@id": `${base}/#website` },
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: indexed.length,
          itemListElement: indexed.map((t, i) => ({ "@type": "ListItem", position: i + 1, name: t.name, url: `${base}/topics/${t.slug}` })),
        },
      },
      breadcrumbLd([{ name: SITE.name, path: "/" }, { name: "主题", path: "/topics" },
        ...(group ? [{ name: group.name, path }] : [])]),
    ],
  });
}

/** Phones: a row per topic in a grouped list; wider screens: a card per topic. */
function TopicCard({ t }: { t: TopicSummary }) {
  const { text: ui, locale, path: localPath } = useLocale();
  return (
    <IntentLink
      viewTransition
      to={localPath(`/topics/${t.slug}`)}
      className="group flex items-center gap-3 py-3 pl-4 pr-3 transition-colors active:bg-bg-sunk lg:card lg:card-hover lg:h-full lg:flex-col lg:items-stretch lg:gap-0 lg:px-5 lg:py-4 lg:active:bg-surface"
    >
      {t.brand && (
        <span className="flex shrink-0 lg:hidden">
          <BrandMark brand={t.brand} size={30} />
        </span>
      )}
      <span className="min-w-0 flex-1 lg:flex lg:flex-col">
        <span className="flex items-center gap-2.5 text-[15.5px] font-semibold text-ink transition-colors group-hover:text-accent lg:text-[15px] lg:font-bold">
          {t.brand && (
            <span className="hidden lg:flex">
              <BrandMark brand={t.brand} size={22} />
            </span>
          )}
          {t.name}
        </span>
        <span className="mt-0.5 line-clamp-1 text-[12.5px] leading-[1.6] text-ink-4 lg:mt-1.5 lg:line-clamp-2 lg:flex-1 lg:text-[13px] lg:leading-[1.65] lg:text-ink-2">
          {t.latest?.title ?? t.definition}
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] text-ink-4 lg:mt-3 lg:justify-between">
          {t.latest && <time dateTime={t.latest.at} suppressHydrationWarning>{relativeTime(t.latest.at, Date.now(), locale)}</time>}
          <span>
            {t.recent > 0 ? (
              <>
                {ui("近 30 天", "Past 30 days")} <span className="num font-semibold text-ink-3">{t.recent}</span> {ui("条", " updates")}
              </>
            ) : (
              ui("近 30 天暂无新精选", "No featured updates in the past 30 days")
            )}
          </span>
        </span>
      </span>
      <IconChevronRight size={16} className="shrink-0 text-ink-4 lg:hidden" />
    </IntentLink>
  );
}

export default function TopicsPage() {
  const { text: ui, english, path: localPath } = useLocale();
  const { groups, group, topics } = useLoaderData<typeof loader>();
  const directory = localPath("/topics");
  const tabs = [
    { to: directory, label: ui("全部主题", "All topics") },
    ...groups.map((g) => ({ to: localPath(`/topics/group/${g.key}`), label: g.name })),
  ];
  return (
    <div className="pb-10">
      <PhoneBar back={group ? { to: directory, label: ui("主题", "Topics") }
        : { to: localPath("/more"), label: ui("我的", "My") }} title={group?.name ?? ui("主题", "Topics")} />
      <header className="pb-2 pt-3 lg:pt-1">
        <h1 data-page-title="" className="text-[24px] font-semibold leading-[1.3] text-ink">{group?.name ?? (english ? "Browse topics" : subjectAfter("按主题看"))}</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-ink-3">
          {group?.blurb ?? <><span className="num">{topics.length}</span>{ui(" 个主题，追踪最新精选与重要进展。", " topics tracking featured reporting and key developments.")}</>}
        </p>
      </header>
      <nav aria-label={ui("主题分类", "Topic categories")} className="mt-3 flex flex-wrap gap-2">
        {tabs.map(({ to, label }) => (
          <NavLink key={to} to={to} end className={({ isActive }) =>
            `inline-flex min-h-10 items-center rounded-full border px-3 text-[13px] font-semibold transition-colors ${isActive
              ? "border-accent bg-surface text-accent"
              : "border-line bg-surface text-ink-3 hover:border-accent hover:text-accent"}`
          }>{label}</NavLink>
        ))}
      </nav>
      {(group ? [group] : groups).map((g) => (
        <section key={g.key} aria-labelledby={group ? undefined : `topics-${g.key}`} className={group ? "pt-2" : "pt-8"}>
          {!group && <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <h2 id={`topics-${g.key}`} className="text-[15px] font-bold text-ink">
              <IntentLink to={localPath(`/topics/group/${g.key}`)} className="inline-flex items-center gap-1 hover:text-accent">
                {g.name}<IconChevronRight size={14} />
              </IntentLink>
            </h2>
            <p className="text-[12px] text-ink-4">{g.blurb}</p>
          </div>}
          <ul className="mt-3 divide-y divide-line-soft overflow-hidden rounded-card border border-line bg-surface lg:mt-3.5 lg:grid lg:grid-cols-3 lg:gap-3 lg:divide-y-0 lg:overflow-visible lg:rounded-none lg:border-0 lg:bg-transparent xl:grid-cols-4">
            {topics
              .filter((t) => t.group === g.key)
              .map((t) => (
                <li key={t.slug}>
                  <TopicCard t={t} />
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
