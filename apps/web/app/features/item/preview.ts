// Phones: what a list card already showed of an item, kept for the moment of the tap, so its article
// opens at once with that while the full text loads (routes/item.tsx clientLoader). Memory only.
import type { FeedItemSummary } from "@aihot/contracts/site";

const previews = new Map<string, FeedItemSummary>();
const MAX_PREVIEWS = 40;

export function rememberPreview(item: FeedItemSummary, locale = "zh-CN") {
  previews.delete(`${locale}:${item.id}`);
  previews.set(`${locale}:${item.id}`, item);
  if (previews.size > MAX_PREVIEWS) previews.delete(previews.keys().next().value!);
}

/** The card's data for an article about to open, once. */
export function takePreview(id: string, locale = "zh-CN"): FeedItemSummary | null {
  const preview = previews.get(`${locale}:${id}`) ?? null;
  previews.delete(`${locale}:${id}`);
  return preview;
}
