import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router";
import { defineWebModule, type TopicPagePart } from "../../apps/web/app/modules";
import { CopyButton } from "../../apps/web/app/features/agent/CodeBlock";
import { readRaw, writeRaw } from "../../apps/web/app/lib/local-state";
import { siteUrl } from "../../apps/web/app/lib/seo";
import type { Overview } from "./overview.ts";
import type { ReportDetail } from "../../packages/contracts/src/site.ts";
import { reportShare } from "./sharing.ts";
import { useLocale } from "../../apps/web/app/lib/use-locale";

function track(name: string) {
  window.dispatchEvent(new CustomEvent("robohot:action", { detail: name }));
}
function Subscribe() {
  return <div className="flex flex-wrap items-center gap-3 py-3 text-[13px] text-ink-3">
    <span>每天 08:00，一份机器人日报</span>
    <CopyButton text={`${siteUrl()}/feed/daily.xml`} label="复制日报 RSS" />
    <Link to="/agent?tab=rss" className="text-accent hover:underline">订阅方式</Link>
  </div>;
}
function Entry() {
  const { pathname, search } = useLocation();
  const params = new URLSearchParams(search);
  if (pathname === "/" && !["category", "tag", "channel", "q"].some((key) => params.has(key))) return <section className="mb-3 border-b border-line pb-2" aria-label="机器人每日情报">
    <p className="whitespace-nowrap text-[13px] leading-relaxed text-ink-3">面向机器人研发与产品从业者的每日情报</p>
    <div className="flex min-h-10 items-center gap-3 whitespace-nowrap text-[13px]">
      <Link to="/daily" className="font-semibold text-accent hover:underline">读今日日报 →</Link>
      <CopyButton text={`${siteUrl()}/feed/daily.xml`} label="复制 RSS" />
      <Link to="/agent?tab=rss" className="text-accent hover:underline">订阅方式</Link>
    </div>
  </section>;
  return null;
}
function AnalyticsPreference() {
  const [storageError, setStorageError] = useState(false);
  const [excluded, setExcluded] = useState(false);
  useEffect(() => setExcluded(readRaw("robohot.analytics.exclude") === "true"), []);
  return <button type="button" className="text-[12px] text-ink-4 underline" onClick={() => {
    const next = !excluded;
    if (!writeRaw("robohot.analytics.exclude", String(next))) { setStorageError(true); return; }
    setStorageError(false);
    setExcluded(next);
  }}>{storageError ? "浏览器不允许保存统计偏好" : excluded ? "恢复本浏览器访问统计" : "排除本浏览器访问统计"}</button>;
}
function Preference() {
  const { pathname } = useLocation();
  const { text: ui, path: localPath } = useLocale();
  if (["/hot", "/topics", "/en/hot", "/en/topics"].includes(pathname)) return <nav aria-label={ui("历史事件", "Event archive")} className="px-5 pb-6 text-[13px]">
    <Link to={localPath("/events")} className="text-accent hover:underline">{ui("历史事件归档 →", "Event archive →")}</Link>
  </nav>;
  return pathname === "/privacy" ? <div className="mx-auto max-w-[640px] px-5 pb-8"><AnalyticsPreference /></div> : null;
}
function ReportActions({ report }: { report: ReportDetail }) {
  const { pathname } = useLocation();
  if (pathname.startsWith("/en")) return null;
  return <div className="border-b border-line py-2">
    <Subscribe />
    <CopyButton text={reportShare(report, siteUrl())} label="复制本期分享摘要" onCopied={() => track("share_copy")} />
  </div>;
}
const topicPage: TopicPagePart = {
  name: "近期进展",
  shows: (data) => (data as Overview).month.length > 0 || ((data as Overview).history ?? []).length > 0,
  news: (data) => (data as Overview).week.map((entry) => entry.title),
  entries: (data) => {
    const { month, history = [] } = data as Overview;
    const unique = new Map([...month, ...history].map((entry) => [entry.href, entry]));
    return [...unique.values()].map(({ title, href }) => ({ title, href }));
  },
  Block: ({ data }) => {
    const overview = data as Overview;
    const weekIds = new Set(overview.week.map((entry) => entry.id));
    const recentHrefs = new Set(overview.month.map((entry) => entry.href));
    const history = (overview.history ?? []).filter((entry) => !recentHrefs.has(entry.href));
    const sections = [{ title: "近 7 天进展", entries: overview.week }, { title: "近 30 天事件回顾", entries: overview.month.filter((entry) => !weekIds.has(entry.id)) }];
    return <section className="border-y border-line py-4" aria-label="近期进展">
      {overview.month.length > 0 && <Subscribe />}
      <div className="grid gap-6 sm:grid-cols-2 sm:gap-8">
      {sections.filter((section) => section.entries.length > 0).map((section) => <div key={section.title} className="min-w-0">
        <h2 className="mb-3 text-[17px] font-semibold">{section.title}</h2>
        <ul className="space-y-4">{section.entries.map((entry) => <li key={entry.id}>
          <time dateTime={entry.at} className="text-[12px] text-ink-4">{new Date(entry.at).toLocaleDateString("zh-CN", { timeZone: "Asia/Shanghai" })}</time>
          <h3><Link to={entry.href} className="font-medium text-ink hover:text-accent">{entry.title}</Link></h3>
          {entry.summary && <p className="mt-1 text-[13px] leading-relaxed text-ink-3">{entry.summary}</p>}
          {entry.sourceName && entry.sourceUrl && <a href={entry.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-[12px] text-accent">{entry.sourceName} · 原始报道 ↗</a>}
        </li>)}</ul>
      </div>)}
      </div>
      {history.length > 0 && <nav aria-label="本页相关事件" className="mt-4 border-t border-line pt-4">
        <h2 className="mb-3 text-[17px] font-semibold">本页相关事件</h2>
        <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">{history.map((entry) => <li key={entry.href} className="min-w-0 text-[13px] leading-relaxed">
          <Link to={entry.href} className="text-ink-2 hover:text-accent">{entry.title}</Link>
        </li>)}</ul>
      </nav>}
    </section>;
  },
};
export default defineWebModule({ name: "growth", root: { Bottom: Preference }, homeIntro: async () => ({ default: Entry }), topicPage: async () => ({ default: topicPage }), reportActions: async () => ({ default: ReportActions }) });
