import { data } from "react-router";
import type { ReportLatestPage } from "@aihot/contracts/site";
import type { Route } from "./+types/report-latest-en";
import { apiOptional, loadOr404 } from "../lib/api.server";
import { pageMeta, reportLd, titled } from "../lib/seo";
import { EnglishReport, englishReportKind, englishReportName } from "../features/report/EnglishReport";
import type { Screen } from "../components/shell/screens";

export const handle: Screen = { tab: "daily", name: "Edition" };
export const headers = () => ({ "Cache-Control": "no-store", "X-Accel-Expires": "0" });

export async function loader({ request }: Route.LoaderArgs) {
  const kind = englishReportKind(new URL(request.url).pathname);
  const page = await loadOr404<ReportLatestPage>(`/api/site/reports/${kind}/latest-page?lang=en`, { signal: request.signal });
  const chinese = page.report ? await apiOptional<ReportLatestPage>(`/api/site/reports/${kind}/latest-page`, request.signal)
    .catch((error: unknown) => { if (request.signal.aborted) throw error; return null; }) : null;
  return data({ kind, page, sameIssue: !!page.report && chinese?.report?.key === page.report.key }, { headers: { "Cache-Control": "no-store" } });
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) return [{ title: titled("Edition unavailable") }, { name: "robots", content: "noindex" }];
  const { kind, page } = loaderData;
  return pageMeta({ title: `${englishReportName(kind)} edition`, description: `RoboHot ${englishReportName(kind).toLowerCase()} robotics edition.`, path: `/en/${kind}`, locale: "en", type: "article", noindex: !page.report,
    alternates: loaderData.sameIssue ? { zh: `/${kind}`, en: `/en/${kind}` } : undefined,
    jsonLd: page.report ? reportLd(page.report, `/en/${kind}`, page.report.lead?.leadParagraph ?? page.report.overview ?? "", "en") : undefined });
}

export default function EnglishLatestReport({ loaderData }: Route.ComponentProps) {
  return <EnglishReport report={loaderData.page.report} kind={loaderData.kind} index={loaderData.page.index} />;
}
