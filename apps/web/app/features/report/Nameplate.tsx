// The report nameplates (site/brand/nameplates/, made by scripts/nameplates.ts from the pack's
// subject word). Each logotype is cached on its own; the two paths take the theme's ink and accent.
import { useLocale } from "../../lib/use-locale";
import daily from "@aihot/site/brand/nameplates/daily.svg?url&no-inline";
import weekly from "@aihot/site/brand/nameplates/weekly.svg?url&no-inline";
import monthly from "@aihot/site/brand/nameplates/monthly.svg?url&no-inline";
import archive from "@aihot/site/brand/nameplates/archive.svg?url&no-inline";
import viewBoxes from "@aihot/site/brand/nameplates/index.json";

const NAMEPLATES = {
  daily: { url: daily, viewBox: viewBoxes.daily },
  weekly: { url: weekly, viewBox: viewBoxes.weekly },
  monthly: { url: monthly, viewBox: viewBoxes.monthly },
  archive: { url: archive, viewBox: viewBoxes.archive },
} as const;

export function Nameplate({ which, className = "" }: { which: keyof typeof NAMEPLATES; className?: string }) {
  const { english } = useLocale();
  const n = NAMEPLATES[which];
  if (english) {
    const box = n.viewBox.split(" ").map(Number);
    const width = box[2], height = box[3];
    const label = { daily: "DAILY", weekly: "WEEKLY", monthly: "MONTHLY", archive: "ARCHIVE" }[which];
    return <svg viewBox={n.viewBox} className={className} aria-hidden="true" focusable="false">
      <text x="0" y={box[1]! + height * 0.8} fontFamily="var(--font-sans)" fontWeight="900" fontSize={height * 0.83} textLength={width} lengthAdjust="spacingAndGlyphs" className="fill-ink">ROBOHOT <tspan className="fill-accent">{label}</tspan></text>
    </svg>;
  }
  return (
    <svg viewBox={n.viewBox} className={className} aria-hidden="true" focusable="false">
      <use href={`${n.url}#accent`} className="fill-accent" />
      <use href={`${n.url}#ink`} className="fill-ink" />
    </svg>
  );
}
