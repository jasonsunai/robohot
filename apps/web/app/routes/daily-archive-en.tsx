import { beijingDate } from "@aihot/contracts/time";
import { Link } from "react-router";
import { data } from "react-router";
import type { ReportIndexResponse } from "@aihot/contracts/site";
import type { Route } from "./+types/daily-archive-en";
import { loadOr404 } from "../lib/api.server";
import { archiveLd, pageMeta } from "../lib/seo";
import { PhoneBar } from "../components/shell/PhoneBar";
import type { Screen } from "../components/shell/screens";

export const handle: Screen = { tab: "daily", name: "Archive" };
export const headers = () => ({ "Cache-Control": "no-store", "X-Accel-Expires": "0" });

export async function loader({ request }: Route.LoaderArgs) {
  const english = await loadOr404<ReportIndexResponse>("/api/site/reports/daily?lang=en", { signal: request.signal });
  return data({ index: english.items, today: beijingDate(Date.now()) }, { headers: { "Cache-Control": "no-store" } });
}

export function meta({ loaderData }: Route.MetaArgs) {
  const items = loaderData?.index ?? [];
  return pageMeta({
    title: "Daily archive",
    description: "Browse past RoboHot daily robotics editions by month.",
    path: "/en/daily/archive",
    locale: "en",
    noindex: items.length === 0,
    jsonLd: items.length ? archiveLd("/en/daily/archive", "RoboHot daily archive", items.map((entry) => ({
      path: `/en/daily/${entry.key}`, name: entry.title ?? `Daily edition ${entry.key}`,
    }))) : undefined,
  });
}

export { default } from "./daily-archive";
