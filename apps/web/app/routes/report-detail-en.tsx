import { data } from "react-router";
import type { ReportDetail, ReportIndexResponse } from "@aihot/contracts/site";
import type { Route } from "./+types/report-detail-en";
import { loadOr404 } from "../lib/api.server";
import { pageMeta, reportLd, titled } from "../lib/seo";
import { EnglishReport, englishReportKind } from "../features/report/EnglishReport";
import type { Screen } from "../components/shell/screens";

export const handle: Screen = { tab: "daily", name: "Edition" };
export const headers = () => ({ "Cache-Control": "no-store", "X-Accel-Expires": "0" });

export async function loader({ params, request }: Route.LoaderArgs) {
  const kind = englishReportKind(new URL(request.url).pathname);
  const [report, index] = await Promise.all([
    loadOr404<ReportDetail>(`/api/site/reports/${kind}/${encodeURIComponent(params.key)}?lang=en`, { signal: request.signal }),
    loadOr404<ReportIndexResponse>(`/api/site/reports/${kind}?lang=en`, { signal: request.signal }),
  ]);
  return data({ kind, report, index: index.items }, { headers: { "Cache-Control": "no-store" } });
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) return [{ title: titled("Edition unavailable") }, { name: "robots", content: "noindex" }];
  const { kind, report } = loaderData;
  const path = `/en/${kind}/${report.key}`;
  const description = report.lead?.leadParagraph ?? report.overview ?? "";
  return pageMeta({ title: report.title, description, path, image: `/og/en/reports/${kind}/${report.key}.png`, locale: "en", type: "article",
    alternates: { zh: `/${kind}/${report.key}`, en: path }, jsonLd: reportLd(report, path, description, "en") });
}

export default function EnglishReportDetail({ loaderData }: Route.ComponentProps) {
  return <EnglishReport report={loaderData.report} kind={loaderData.kind} index={loaderData.index} />;
}
