import { beijingDate, beijingTime, beijingWeekday } from "@aihot/contracts/time";

/** "9月28日" of a calendar date (YYYY-MM-DD). */
export function monthDay(date: string): string {
  return `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
}

/** "周六" of a calendar date (YYYY-MM-DD). */
export function weekdayShort(date: string): string {
  return beijingWeekday(date).replace("星期", "周");
}

export function relativeTime(iso: string, now = Date.now(), locale: "en" | "zh-CN" = "zh-CN"): string {
  const t = Date.parse(iso);
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return locale === "en" ? "Just now" : "刚刚";
  const m = Math.round(s / 60);
  if (m < 60) return locale === "en" ? `${m} min ago` : `${m} 分钟前`;
  const h = Math.round(m / 60);
  if (h < 24) return locale === "en" ? `${h} hours ago` : `${h} 小时前`;
  const d = Math.round(h / 24);
  if (d < 30) return locale === "en" ? `${d} days ago` : `${d} 天前`;
  return beijingDate(iso);
}

export function fullDateTime(iso: string): string {
  return `${beijingDate(iso)} ${beijingTime(iso)}`;
}

/** "9月24日 10:51" (Beijing), for lists that span days. */
export function monthDayTime(iso: string, locale: "en" | "zh-CN" = "zh-CN"): string {
  return `${locale === "en" ? beijingDate(iso).slice(5) : monthDay(beijingDate(iso))} ${beijingTime(iso)}`;
}

export function sourceInitial(name: string): string {
  const s = name.replace(/^[^\p{L}\p{N}]+/u, "");
  return (s[0] ?? "A").toUpperCase();
}
