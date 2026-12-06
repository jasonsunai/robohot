import { data } from "react-router";
import type { EnglishItemDetail } from "@aihot/contracts/site";
import type { Route } from "./+types/item-original-en";
import { loadOr404 } from "../lib/api.server";
import { pageMeta, titled } from "../lib/seo";
import { EnglishItem, handle, headers } from "./item-en";

export { handle, headers };

export async function loader({ params, request }: Route.LoaderArgs) {
  const item = await loadOr404<EnglishItemDetail>(`/api/site/items/${encodeURIComponent(params.id)}/original?lang=en`, { signal: request.signal });
  return data({ item }, { headers: { "Cache-Control": "no-store" } });
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) return [{ title: titled("Article unavailable") }, { name: "robots", content: "noindex" }];
  const { item } = loaderData;
  return pageMeta({ title: item.title, description: item.summary ?? undefined, path: `/en/items/${item.id}`, locale: "en", type: "article", noindex: true });
}

export default function EnglishOriginalItemPage({ loaderData }: Route.ComponentProps) {
  return <EnglishItem item={loaderData.item} originalMode />;
}
