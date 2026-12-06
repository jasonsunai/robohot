import type { TopicMember } from "../../packages/backend/src/publication/topics.ts";

export const PILOT_TOPICS = ["embodied", "motion-control", "data-training"];
const DAY = 86_400_000;
export interface OverviewEntry {
  id: string;
  title: string;
  summary: string | null;
  at: string;
  href: string;
  sourceName: string | null;
  sourceUrl: string | null;
}
export interface Overview { week: OverviewEntry[]; month: OverviewEntry[]; history: OverviewEntry[] }

/** Only current topic members may supply text, dates, identity or source links. */
export function topicOverview(members: readonly TopicMember[], slug: string, now: Date, pageIds: readonly string[] = []): Overview {
  const entries: OverviewEntry[] = [];
  const seen = new Set<string>();
  const cutoff = now.getTime() - 30 * DAY;
  for (const member of [...members].sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id))) {
    if (!member.topics.includes(slug) || member.at > now) continue;
    const identity = member.story ?? (member.factId === null ? `item:${member.id}` : `fact:${member.factId}`);
    if (seen.has(identity)) continue;
    seen.add(identity);
    entries.push({
      id: member.id, title: member.title, summary: member.summary ?? null, at: member.at.toISOString(),
      href: member.story ? `/story/${member.story}` : `/items/${member.id}`,
      sourceName: member.sourceName ?? null, sourceUrl: member.sourceUrl ?? null,
    });
  }
  return {
    week: entries.filter((entry) => Date.parse(entry.at) > now.getTime() - 7 * DAY).slice(0, 5),
    month: entries.filter((entry) => Date.parse(entry.at) > cutoff).slice(0, 10),
    history: entries.filter((entry) => pageIds.includes(entry.id) && entry.href.startsWith("/story/")),
  };
}
