import { Link, redirect, useLoaderData } from "react-router";
import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import type { StoryArchive } from "@aihot/contracts/site";
import { loadOr404, uncachedPage, pageHeaders } from "../../../apps/web/app/lib/api.server";
import { pageMeta, breadcrumbLd } from "../../../apps/web/app/lib/seo";
import { Pagination } from "../../../apps/web/app/features/feed/DayList";
import { monthDayTime } from "../../../apps/web/app/lib/format";
import { useLocale } from "../../../apps/web/app/lib/use-locale";

export const headers = pageHeaders;
export async function loader({ params, request }: LoaderFunctionArgs) {
  const raw = params.page ?? "1";
  const english = new URL(request.url).pathname.startsWith("/en/");
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Response("Not found", { status: 404 });
  if (params.page === "1") throw redirect(english ? "/en/events" : "/events", 308);
  const archive = await loadOr404<StoryArchive>(`/api/growth/events?page=${raw}${english ? "&lang=en" : ""}`, { signal: request.signal });
  return uncachedPage({ ...archive, english, englishReady: english || archive.page === 1,
    englishAvailabilityPath: !english && archive.page > 1 ? `/api/growth/events?page=${raw}&lang=en` : undefined });
}

export const meta: MetaFunction<typeof loader> = ({ loaderData: data, location }) => {
  if (!data) return pageMeta({ title: location.pathname.startsWith("/en/") ? "Event archive unavailable" : "历史事件归档",
    path: location.pathname, locale: location.pathname.startsWith("/en/") ? "en" : "zh-CN", noindex: true });
  const prefix = data.english ? "/en" : "";
  const path = prefix + (data.page === 1 ? "/events" : `/events/page/${data.page}`);
  const title = data.english ? "Robot event archive" : "机器人历史事件归档";
  return pageMeta({ title: data.page === 1 ? title : `${title} · ${data.english ? "Page" : "第"} ${data.page}${data.english ? "" : " 页"}`,
    description: data.english ? "Explore robot industry events, reporting timelines and original sources." : "按时间回看机器人行业事件，查看事件概览、报道时间线与原始来源。", path,
    locale: data.english ? "en" : "zh-CN", noindex: data.total === 0,
    jsonLd: breadcrumbLd([{ name: data.english ? "Hot" : "热点榜", path: `${prefix}/hot` }, { name: title, path }]) });
};

export default function EventArchive() {
  const data = useLoaderData<typeof loader>();
  const { text: ui, path: localPath, locale } = useLocale();
  return <div className="mx-auto max-w-[900px] pb-6">
    <Link to={localPath("/hot")} className="text-[13px] text-accent hover:underline">{ui("返回热点榜", "Back to hot events")}</Link>
    <h1 className="mb-5 mt-3 text-[24px] font-bold text-ink">{ui("机器人历史事件归档", "Robot event archive")}</h1>
    <ul className="divide-y divide-line">{data.stories.map((story) => <li key={story.publicId} className="py-3">
      <Link to={localPath(`/story/${story.publicId}`)} className="font-medium text-ink hover:text-accent">{story.title}</Link>
      {story.at && <time dateTime={story.at} className="mt-1 block text-[12px] text-ink-4">{monthDayTime(story.at, locale)}</time>}
    </li>)}</ul>
    {data.total === 0 && <p className="py-8 text-[14px] text-ink-3">{ui("暂时没有可公开的事件。", "No published events yet.")}</p>}
    <Pagination page={data.page} pageCount={data.pageCount} href={(page) => localPath(page === 1 ? "/events" : `/events/page/${page}`)} />
  </div>;
}
