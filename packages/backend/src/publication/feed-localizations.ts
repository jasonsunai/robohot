import { ENGLISH_TAGS } from "@aihot/industry/tags.en";
import type { FeedItemSummary } from "@aihot/contracts/site";
import { sql, type Db } from "../db.ts";
import { englishItemStates, englishText } from "./localizations.ts";

export async function readyEnglishIds(ids: string[], now: Date, db: Db = sql): Promise<Set<string>> {
  const ready = new Set<string>();
  for (let start = 0; start < ids.length; start += 500) {
    for (const [id, state] of await englishItemStates(ids.slice(start, start + 500), now, db)) if (state.status === "ready") ready.add(id);
  }
  return ready;
}

/** Keep the native feed metadata and layout, replacing only currently publishable English copy. */
export async function englishFeedItems(items: FeedItemSummary[], now: Date, db: Db = sql): Promise<Map<string, FeedItemSummary>> {
  const ids = [...new Set(items.flatMap(item => [item.id, ...(item.sameEvent ? [item.sameEvent.id] : [])]))];
  const states: Awaited<ReturnType<typeof englishItemStates>> = new Map();
  for (let start = 0; start < ids.length; start += 500) for (const pair of await englishItemStates(ids.slice(start, start + 500), now, db)) states.set(...pair);
  const result = new Map<string, FeedItemSummary>();
  for (const item of items) {
    const state = states.get(item.id);
    if (state?.status !== "ready") continue;
    const same = item.sameEvent && states.get(item.sameEvent.id);
    result.set(item.id, {
      ...item, tags: item.tags.flatMap(tag => ENGLISH_TAGS[tag] ? [ENGLISH_TAGS[tag]!] : /[一-鿿]/u.test(tag) ? [] : [tag]), title: state.copy.title, summary: state.copy.summary, reason: item.reason ? state.copy.reason : null,
      sameEvent: item.sameEvent && same?.status === "ready" ? { id: item.sameEvent.id, title: same.copy.title } : null,
      x: item.x ? { ...item.x, media: item.x.media.map(media => ({ ...media, alt: media.alt && englishText(media.alt) ? media.alt : media.kind === "video" ? "Post video" : "Post image" })),
        quoted: item.x.quoted && englishText(item.x.quoted.text) ? { ...item.x.quoted, translation: null } : null } : null,
    });
  }
  return result;
}
