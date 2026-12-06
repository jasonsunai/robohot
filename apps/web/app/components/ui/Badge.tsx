import { useLocale } from "../../lib/use-locale";
import type { ReactNode } from "react";

type Tone = "selected" | "accent" | "amber" | "hot" | "ok" | "neutral";

const TONES: Record<Tone, string> = {
  selected: "bg-amber-soft text-amber-ink",
  accent: "bg-accent-soft text-accent",
  amber: "bg-amber-soft text-amber-ink",
  hot: "bg-hot-soft text-hot",
  ok: "bg-ok-soft text-ok",
  neutral: "bg-bg-sunk text-ink-3 border border-line-soft",
};

/** Small label next to a source or title: 精选, statuses and counts. */
export function Badge({ tone = "neutral", dot = false, children, className = "", title }: { tone?: Tone; dot?: boolean; children: ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={`inline-flex h-[18px] shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-medium leading-none ${TONES[tone]} ${className}`}>
      {dot && <span className="size-[5px] rounded-full bg-current" aria-hidden="true" />}
      {children}
    </span>
  );
}

/** The "精选" mark on a report. */
export function SelectedBadge() {
  const { locale, english, text: copy, path: localPath, categoryLabel } = useLocale();
  return (
    <Badge tone="selected" dot>
      {copy("精选", "Featured")}
    </Badge>
  );
}

/** A selected report whose fact is shown by another report (the one holding its selected seat). */
export function SameEventBadge() {
  const { locale, english, text: copy, path: localPath, categoryLabel } = useLocale();
  return <Badge title={copy("同一新闻已有精选代表", "Another report represents this event")}>{copy("同新闻", "Same event")}</Badge>;
}
