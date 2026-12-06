// Published dates as list pages, articles and JSON lists print them, read the same on every host.
import type { SourceRow } from "./types.ts";
import { beijingDate, beijingTime } from "@aihot/contracts/time";

/** The offset a source's article pages print their dates in: its detail rules' own, else its listing's. */
export function articleUtcOffset(config: SourceRow["config"]): string | undefined {
  return config.detail?.publishedAtUtcOffset ?? config.publishedAtUtcOffset;
}

/**
 * A time followed by its zone: "10:00Z", "10:00:00+08:00", "10:00:00 +0000", "10:00 PM GMT", "10:00 EST".
 * CST is no zone here: Date.parse reads US Central, Chinese pages mean China, so it is read in the source's offset.
 */
const EXPLICIT_ZONE = /\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:[AP]M\s*)?(?:Z|[+-]\d{2}:?\d{2}|GMT|UTC?|[EMP][SD]T|CDT)\b/i;

function calendarDay(y: string | number, mo: string | number, d: string | number): boolean {
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  return date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(mo) - 1 && date.getUTCDate() === Number(d);
}

function atOffset(y: string | number, mo: string | number, d: string | number, h: string | number, mi: string | number, s: string | number, utcOffset: string): Date | null {
  if (!calendarDay(y, mo, d) || Number(h) > 23 || Number(mi) > 59 || Number(s) > 59) return null;
  const p = (n: string | number) => String(n).padStart(2, "0");
  const t = Date.parse(`${y}-${p(mo)}-${p(d)}T${p(h)}:${p(mi)}:${p(s)}${utcOffset}`);
  return Number.isFinite(t) ? new Date(t) : null;
}

/**
 * A published date as a source prints it. Date.parse is kept only where it reads the same
 * on every host: a time with its zone, and an ISO date alone (UTC midnight). Anything else it would read
 * in the server's local zone (UTC in Docker), so "2026-09-26 10:00" is read in the source's offset instead.
 */
export function parseLooseDate(value: string | null | undefined, utcOffset = "+08:00"): Date | null {
  if (!value) return null;
  const v = value.trim().replace(/(\d),?\s+at\s+(?=\d{1,2}:\d{2})/gi, "$1 ");
  if (!v) return null;
  const numeric = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:(?:T|\s*)(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(v);
  if (numeric && !calendarDay(numeric[1]!, numeric[2]!, numeric[3]!)) return null;
  const english = /\b([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,\s*|\s+)(\d{4})\b/i.exec(v)
    ?? /\b(\d{1,2})\s+([a-z]{3,9})\.?\s+(\d{4})\b/i.exec(v)?.map((part, i, match) => i === 1 ? match[2]! : i === 2 ? match[1]! : part);
  if (english) {
    const month = Date.parse(`${english[1]} 1, ${english[3]} 00:00:00 GMT`);
    if (!Number.isFinite(month) || !calendarDay(english[3]!, new Date(month).getUTCMonth() + 1, english[2]!)) return null;
  }
  if (!numeric && !english) return null;
  const text = v.replace(/(\d)(st|nd|rd|th)\b/gi, "$1").replace(/\b([a-z]{3,4})\.(?=\s)/gi, "$1");
  if (EXPLICIT_ZONE.test(v) || /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const direct = Date.parse(text);
    if (Number.isFinite(direct)) return new Date(direct);
    if (!numeric) return null;
  }
  // 2026-09-26 / 2026/09/26 / 2026-09-26T10:00 / 2026年9月26日 (+ optional time), interpreted in the given offset.
  const m = numeric;
  if (m) {
    const [, y, mo, d, h = "00", mi = "00", s = "00"] = m;
    return atOffset(y!, mo!, d!, h, mi, s, utcOffset);
  }
  // Parse English wall-clock fields in UTC so the host's daylight-saving rules cannot shift them.
  const en = Date.parse(`${text} GMT`);
  if (!Number.isFinite(en)) return null;
  const utc = new Date(en);
  return atOffset(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate(), utc.getUTCHours(), utc.getUTCMinutes(), utc.getUTCSeconds(), utcOffset);
}

const RELATIVE_UNITS: Record<string, number> = { 秒: 1e3, 分钟: 60e3, 分: 60e3, 小时: 3600e3, 天: 86400e3, second: 1e3, minute: 60e3, min: 60e3, m: 60e3, hour: 3600e3, hr: 3600e3, h: 3600e3, day: 86400e3, d: 86400e3 };
const DAYS_BACK: Record<string, number> = { 今天: 0, 昨天: 1, 前天: 2, yesterday: 1 };

/** Read a complete relative date from a source's date element, using the source's timezone. */
export function readRelativeDate(value: string | null | undefined, now: Date, utcOffset = "+08:00"): Date | null {
  const text = (value ?? "").replace(/\s+/g, " ").trim().replace(/^[^·]+·\s*/, "");
  if (!text) return null;
  const offset = atOffset(2000, 1, 1, 0, 0, 0, utcOffset);
  if (!offset) return null;
  const offsetMs = Date.UTC(2000, 0, 1) - offset.getTime();
  const dayAt = (date: Date) => new Date(date.getTime() + offsetMs).toISOString().slice(0, 10);
  const dayTime = /^(今天|昨天|前天)\s*(\d{1,2}):(\d{2})$/.exec(text);
  if (dayTime) {
    const day = dayAt(new Date(now.getTime() - DAYS_BACK[dayTime[1]!]! * 86400e3));
    return atOffset(day.slice(0, 4), day.slice(5, 7), day.slice(8, 10), dayTime[2]!, dayTime[3]!, 0, utcOffset);
  }
  let elapsed: number | null = null;
  let unit = 0;
  if (/^(刚刚|just now)$/i.test(text)) elapsed = 0;
  else if (/^(昨天|前天|yesterday)$/i.test(text)) [elapsed, unit] = [DAYS_BACK[text.toLowerCase()]! * 86400e3, 86400e3];
  else {
    const match = /^(\d{1,3})\s*(秒|分钟|分|小时|天)前$/.exec(text) ?? /^(\d{1,3})\s*(?:(second|minute|min|hour|hr|day)s?|(m|h|d))\s+ago$/i.exec(text);
    const name = (match?.[2] ?? match?.[3])?.toLowerCase();
    if (match && name) [elapsed, unit] = [Number(match[1]) * RELATIVE_UNITS[name]!, RELATIVE_UNITS[name]!];
  }
  if (elapsed === null) return null;
  const at = new Date(now.getTime() - elapsed);
  if (unit < 86400e3) return at;
  const day = dayAt(at);
  return atOffset(day.slice(0, 4), day.slice(5, 7), day.slice(8, 10), 0, 0, 0, utcOffset);
}

/** Preserve the precision actually stated by a source; unknown formats stay unknown. */
export function sourcePublicationTime(value: string | null | undefined, at: Date | null, utcOffset = "+08:00"): string | null {
  if (!value || !at || !Number.isFinite(at.getTime())) return null;
  const text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  if (/\d{1,2}:\d{2}|^\d{14}$/.test(text) || /(?:秒|分钟|分|小时)前$|\b(?:seconds?|minutes?|mins?|hours?|hrs?|[mh])\s+ago$/i.test(text) || /^(刚刚|just now)$/i.test(text)) return at.toISOString();
  const offset = atOffset(2000, 1, 1, 0, 0, 0, utcOffset);
  if (!offset) return null;
  const offsetMs = Date.UTC(2000, 0, 1) - offset.getTime();
  return new Date(at.getTime() + offsetMs).toISOString().slice(0, 10);
}

export function describePublicationTime(at: Date | null, source: string | null | undefined): string {
  if (!at) return "未知";
  if (!source) return `${beijingDate(at)} ${beijingTime(at)}（历史记录，原始精度未知）`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(source)) return `${source}（原文仅有日期，时刻未知）`;
  return `${beijingDate(at)} ${beijingTime(at)}（北京时间）`;
}

