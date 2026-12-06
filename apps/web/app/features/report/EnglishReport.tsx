import type { ReportDetail, ReportNavigationEntry } from "@aihot/contracts/site";
import { beijingDate } from "@aihot/contracts/time";
import { EmptyState } from "../../components/ui/Page";
import { ReportLayout } from "./ReportLayout";
import { ReportPaper, reportOutline } from "./ReportPaper";

export type EnglishReportKind = "daily" | "weekly" | "monthly";
export const englishReportName = (kind: EnglishReportKind) => ({ daily: "Daily", weekly: "Weekly", monthly: "Monthly" })[kind];
export function englishReportKind(pathname: string): EnglishReportKind {
  // React Router client navigation uses the same route with a .data suffix.
  const kind = pathname.split("/")[2]?.replace(/\.data$/, "");
  if (kind === "daily" || kind === "weekly" || kind === "monthly") return kind;
  throw new Response("Not found", { status: 404 });
}

export function EnglishReport({ report, kind, index }: { report: ReportDetail | null; kind: EnglishReportKind; index: ReportNavigationEntry[] }) {
  return <ReportLayout kind={kind} index={index} current={report?.key ?? null} today={beijingDate(Date.now())} outline={report ? reportOutline(report, "en") : []}>
    {report ? <ReportPaper report={report} index={index} /> : <EmptyState title={`No ${englishReportName(kind).toLowerCase()} edition is ready yet.`}>Completed English editions will appear here.</EmptyState>}
  </ReportLayout>;
}
