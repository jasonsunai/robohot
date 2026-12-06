import type { ReportDetail } from "../../packages/contracts/src/site.ts";

export function reportShare(report: ReportDetail, base: string): string {
  const entries = [...report.highlights, ...report.sections.flatMap((section) => section.items), ...report.flashes];
  const seen = new Set<string>();
  const selected = entries.filter((entry) => {
    const key = entry.itemId ?? entry.sourceUrl;
    if (!entry.available || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 5);
  const title = `RoboHot 机器人${{ daily: "日报", weekly: "周报", monthly: "月报" }[report.kind]} · ${report.key}`;
  const campaign = `utm_source=share&utm_medium=community&utm_campaign=${report.kind}-${report.key}`;
  return [title, ...selected.map((entry) => `${entry.title}\n${base}${entry.itemId ? `/items/${entry.itemId}` : `/${report.kind}/${report.key}`}?${campaign}`), `${base}/${report.kind}/${report.key}?${campaign}`].join("\n\n");
}
