import { NAV } from "@aihot/site";
import { useLocale } from "../lib/use-locale";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useRouteLoaderData } from "react-router";
import { POLICY, SITE } from "@aihot/site";
import type { loader as rootLoader } from "../root";
import { useChangelogDot } from "../components/shell/Sidebar";
import { PhoneBar } from "../components/shell/PhoneBar";
import type { Screen } from "../components/shell/screens";
import { edgeTtl } from "../lib/api.server";
import { webModules } from "../site-modules";
import { pageMeta } from "../lib/seo";
import { useStarred } from "../lib/local-state";
import { ThemeSwitch } from "../components/shell/ThemeSwitch";
import { LanguageSwitch } from "../components/shell/LanguageSwitch";
import { IconBookmark, IconChevronRight, IconGrid, IconHeart, IconMessage, IconMoon, IconPlug, IconSparkles } from "../components/icons";

export const handle: Screen = { tab: "me", name: "我的" };

export function headers() {
  return edgeTtl(300);
}

export function meta() {
  return pageMeta({ title: "我的", path: "/more", noindex: true });
}

/**
 * "我的", the phone's last tab (the address stays /more): this browser's bookmarks and appearance first,
 * then the tools, then the site's own pages.
 */
type Row = { to: string; label: string; icon: ReactNode; detail?: ReactNode };

/** The ways in that the agent page offers, the modules' first; its row names the first three. */
const agentWays = () => [...webModules().flatMap((m) => m.agentWays ?? []), "MCP", "RSS", "API"];

/** The modules' tools first, then the engine's. */
const tools = (english = false): Row[] => [
  ...webModules().flatMap((m) => m.tools ?? []),
  { to: "/topics", label: english ? "Topics" : "主题", icon: <IconGrid size={20} /> },
  { to: "/agent", label: english ? "Agent access" : "Agent 接入", icon: <IconPlug size={20} />, detail: agentWays().slice(0, 3).join(" · ") },
];

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section>
      {title && <h2 className="px-4 pb-2 pt-6 text-[13px] font-semibold text-ink-3">{title}</h2>}
      <ul className="card divide-y divide-line-soft overflow-hidden">{children}</ul>
    </section>
  );
}

function RowLink({ row, dot = false }: { row: Row; dot?: boolean }) {
  const { text: ui, locale, english, path: localPath } = useLocale();
  if (NAV.hidden.includes(row.to)) return null;
  return (
    <li>
      <Link viewTransition to={localPath(row.to)} className="flex min-h-[52px] items-center gap-3 px-4 text-[16px] font-medium text-ink transition-colors active:bg-bg-sunk lg:hover:bg-bg-sunk">
        <span className="text-ink-3">{row.icon}</span>
        <span className="flex flex-1 items-center gap-2">
          {row.label}
          {dot && <span className="size-[7px] rounded-full bg-hot" aria-label={ui("有新的更新", "New updates")} />}
        </span>
        {row.detail && <span className="text-[14px] font-normal text-ink-4">{row.detail}</span>}
        <IconChevronRight size={16} className="text-ink-4" />
      </Link>
    </li>
  );
}

export default function MorePage() {
  const { text: ui, locale, english, path: localPath } = useLocale();
  const root = useRouteLoaderData<typeof rootLoader>("root");
  const changelogDot = useChangelogDot(root?.changelogVersion ?? null);
  const starred = useStarred();
  // The count is this browser's: shown once the page runs here, never in the shared server copy.
  const [here, setHere] = useState(false);
  useEffect(() => setHere(true), []);
  return (
    <div className="mx-auto max-w-[var(--page-max-reading)] pb-8">
      <PhoneBar title={ui("我的", "My")} large />
      <h1 className="hidden pb-4 pt-1 text-[22px] font-bold text-ink lg:block">{ui("我的", "My")}</h1>
      <div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-4 2xl:grid-cols-3">
        <Group>
          <RowLink row={{ to: "/starred", label: ui("收藏", "Bookmarks"), icon: <IconBookmark size={20} />, detail: here && starred.length > 0 ? <span className="num">{starred.length}</span> : undefined }} />
          {root?.englishPublic && <li className="px-4 py-2"><LanguageSwitch /></li>}
          <li className="flex min-h-[56px] items-center gap-3 px-4 text-[16px] font-medium text-ink">
            <span className="text-ink-3">
              <IconMoon size={20} />
            </span>
            <span className="flex-1">{ui("外观", "Appearance")}</span>
            <ThemeSwitch className="w-[126px]" />
          </li>
        </Group>
        <Group title={ui("工具与入口", "Tools and links")}>
          {tools(english).map((r) => (
            <RowLink key={r.to} row={r} />
          ))}
        </Group>
        <Group title={ui("关于", "About")}>
          <RowLink row={{ to: "/about", label: english ? `About ${SITE.name}` : `关于 ${SITE.name}`, icon: <IconHeart size={20} /> }} />
          <RowLink row={{ to: "/changelog", label: ui("更新日志", "Changelog"), icon: <IconSparkles size={20} /> }} dot={changelogDot} />
          <RowLink row={{ to: "/feedback", label: ui("意见反馈", "Feedback"), icon: <IconMessage size={20} /> }} />
        </Group>
      </div>
      <div className="mt-6 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[12px] leading-[2] text-ink-4">
        <Link viewTransition to={localPath("/terms")} className="hover:text-ink-2">{ui(POLICY.terms.name, "Terms of use")}</Link>
        <Link viewTransition to={localPath("/privacy")} className="hover:text-ink-2">{ui("隐私说明", "Privacy")}</Link>
        <a href={english ? "/en/feed.xml" : "/feed.xml"} className="hover:text-ink-2">RSS</a>
        {SITE.github && <a href={SITE.github} target="_blank" rel="noopener noreferrer" className="hover:text-ink-2">{ui("GitHub 开源", "Source on GitHub")}</a>}
        {SITE.icp && <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer" className="hover:text-ink-2">{SITE.icp}</a>}
      </div>
    </div>
  );
}
