import { weekdayShort } from "../../lib/format";

/** Release notes carry a little Markdown: **bold** runs. */
export function Inline({ text }: { text: string }) {
  return <>{text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <b key={i} className="font-semibold text-ink-2">{part}</b> : part))}</>;
}

export function dateHeading(date: string, locale: "en" | "zh-CN" = "zh-CN"): { label: string; weekday: string } {
  if (locale === "en") { const day = new Date(date + "T00:00:00Z"); return { label: day.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }), weekday: day.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }) }; }
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return { label: `${y} 年 ${m} 月 ${d} 日`, weekday: weekdayShort(date) };
}
