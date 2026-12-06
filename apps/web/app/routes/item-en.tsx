import { ItemView } from "./item";
import { data } from "react-router";
import type { EnglishItemDetail, SiteItemDetail } from "@aihot/contracts/site";
import type { Route } from "./+types/item-en";
import { loadOr404 } from "../lib/api.server";
import { articleLd, breadcrumbLd, pageMeta, titled } from "../lib/seo";
import type { Screen } from "../components/shell/screens";

export const handle: Screen = { home: "featured", name: "Article" };
export const headers = () => ({ "Cache-Control": "no-store", "X-Accel-Expires": "0" });

export async function loader({ params, request }: Route.LoaderArgs) {
  const item = await loadOr404<EnglishItemDetail>(`/api/site/items/${encodeURIComponent(params.id)}?lang=en${new URL(request.url).searchParams.get("body") === "translation" ? "&body=translation" : ""}`, { signal: request.signal });
  return data({ item }, { headers: { "Cache-Control": "no-store" } });
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) return [{ title: titled("Article unavailable") }, { name: "robots", content: "noindex" }];
  const { item } = loaderData;
  return pageMeta({
    title: item.title,
    description: item.summary ?? undefined,
    path: `/en/items/${item.id}`,
    image: `/og/en/items/${item.id}.png`,
    locale: "en",
    type: "article",
    noindex: !item.indexable,
    alternates: item.indexable ? { zh: `/items/${item.id}`, en: `/en/items/${item.id}` } : undefined,
    jsonLd: item.indexable ? [
      articleLd({ path: `/en/items/${item.id}`, headline: item.title, description: item.summary,
        publishedAt: item.publishedAt, basedOn: item.links.original, locale: "en" }),
      breadcrumbLd([{ name: "RoboHot", path: "/en" }, { name: item.selected ? "Featured" : "All updates", path: item.selected ? "/en" : "/en/all" },
        { name: item.title, path: `/en/items/${item.id}` }]),
    ] : undefined,
  });
}

export function EnglishItem({ item, originalMode = false }: { item: EnglishItemDetail; originalMode?: boolean }) {
  const display = item.display;
  const view: SiteItemDetail = { ...item, ...display,
    originalTitle: null, timelineAt: display?.timelineAt ?? item.publishedAt ?? item.discoveredAt,
    category: display?.category ?? null, tags: display?.tags ?? [], score: display?.score ?? null,
    author: display?.author ?? null, group: display?.group ?? null, outline: display?.outline ?? [],
    markdownAvailable: !originalMode, hasTranslation: item.body?.kind === "translation" || originalMode,
    bodyLanguage: originalMode ? "original" : item.bodyLanguage ?? "zh",
    body: item.body ? { zh: originalMode ? null : item.body.html, original: originalMode ? item.body.html : null,
      zhKind: item.body.kind, complete: item.body.complete ?? true } : null,
  };
  return <ItemView item={view} />;
}
export default function EnglishItemPage({ loaderData }: Route.ComponentProps) {
  return <EnglishItem item={loaderData.item} />;
}
