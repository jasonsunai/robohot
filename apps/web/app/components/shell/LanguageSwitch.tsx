import { Link, useLocation, useMatches, useRouteLoaderData } from "react-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { loader as rootLoader } from "../../root";
import type { loader as storyLoader } from "../../routes/story";
import type { loader as reportDetailLoader } from "../../routes/report-detail";
import { localeFromPath, localizedPath, type SiteLocale } from "../../lib/locale";

/** A language change keeps the same object ID, query and fragment. */
export function LanguageSwitch({ className = "" }: { className?: string }) {
  const root = useRouteLoaderData<typeof rootLoader>("root");
  const { pathname, search, hash } = useLocation();
  const page = useMatches().at(-1)?.loaderData as { englishReady?: boolean; englishAvailabilityPath?: string } | undefined;
  const availabilityPath = page?.englishAvailabilityPath;
  const { t } = useTranslation();
  const bare = localeFromPath(pathname) === "en" ? pathname.slice(3) || "/" : pathname;
  const topicMatch = /^\/topics\/([a-z0-9-]+)\/page\/(\d+)$/.exec(bare);
  const topicPage = topicMatch && Number(topicMatch[2]) > 1 ? topicMatch : null;
  const staticReady = /^\/topics\/[a-z0-9-]+$/.test(bare)
    || /^\/topics\/group\/[a-z0-9-]+$/.test(bare)
    || (topicMatch !== null && Number(topicMatch[2]) === 1) || new Set([
    "/", "/all", "/all/search-busy", "/search-busy", "/hot", "/daily", "/daily/archive", "/weekly", "/monthly", "/topics",
    "/more", "/starred", "/about", "/changelog", "/feedback", "/terms", "/privacy", "/agent",
  ]).has(bare);
  const itemId = /^\/items\/([a-zA-Z0-9_-]{1,80})(?:\/original)?$/.exec(bare)?.[1];
  const reportKind = /^\/(daily|weekly|monthly)\//.exec(bare)?.[1];
  const storyReady = useRouteLoaderData<typeof storyLoader>("routes/story")?.englishReady === true;
  const reportReady = useRouteLoaderData<typeof reportDetailLoader>(reportKind ? `${reportKind}-detail` : "")?.englishReady === true;
  const [checked, setChecked] = useState({ path: pathname, ready: staticReady });
  useEffect(() => {
    if (!root?.englishPublic || (!itemId && !topicPage && !availabilityPath)) return;
    const controller = new AbortController();
    setChecked({ path: pathname, ready: false });
    const url = availabilityPath ?? (itemId ? `/api/site/items/availability?ids=${encodeURIComponent(itemId)}&lang=en`
      : `/api/site/topics/${encodeURIComponent(topicPage![1]!)}?lang=en&page=${topicPage![2]}`);
    void fetch(url, {
      signal: controller.signal, cache: "no-store",
    }).then(async (response) => {
      if (!response.ok) return false;
      if (availabilityPath || !itemId) return true;
      const data = await response.json() as Record<string, { status: string }>;
      return data[itemId]?.status === "public" || data[itemId]?.status === "summary-only";
    }).then((ready) => setChecked({ path: pathname, ready })).catch((error) => {
      if (!controller.signal.aborted) {
        console.error("English availability check failed", error);
        setChecked({ path: pathname, ready: false });
      }
    });
    return () => controller.abort();
  }, [availabilityPath, itemId, pathname, root?.englishPublic, topicPage?.[0]]);
  if (!root?.englishPublic) return null;
  const current = localeFromPath(pathname);
  const targetReady = current === "en" || staticReady || page?.englishReady === true || storyReady || reportReady || (checked.path === pathname && checked.ready);
  const choice = (locale: SiteLocale, label: string) => {
    const selected = current === locale;
    const className = `inline-flex min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-full px-2.5 py-1.5 text-[12px] font-semibold transition-colors ${selected ? "bg-surface text-ink shadow-[var(--shadow-card)]" : "text-ink-3 hover:text-ink"}`;
    if (locale === "en" && !targetReady) {
      return <span aria-disabled="true" title={t("translating")} className={`${className} cursor-not-allowed opacity-50`}>{label}<span className="sr-only"> {t("translating")}</span></span>;
    }
    return <Link to={`${localizedPath(pathname, locale)}${search}${hash}`} lang={locale}
      aria-current={selected ? "page" : undefined} className={className}>{label}</Link>;
  };
  return (
    <div role="group" aria-label={t("language")} className={`flex min-w-0 items-center rounded-full border border-line bg-bg-sunk p-1 ${className}`}>
      <span className="sr-only">{t("language")}</span>
      <span className="flex min-w-0 flex-1 gap-0.5">{choice("zh-CN", t("chinese"))}{choice("en", t("english"))}</span>
    </div>
  );
}
