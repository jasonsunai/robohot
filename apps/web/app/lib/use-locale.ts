import { ENGLISH_TAGS } from "@aihot/industry/tags.en";
import { CATEGORY_LABELS, type CategoryKey } from "@aihot/contracts/taxonomy";
import { PUBLIC_CATEGORIES } from "@aihot/site";
import { useLocation } from "react-router";
import { localeFromPath, localizedPath } from "./locale";

/** Shared page components keep their layout while choosing copy and links for the current URL. */
export function useLocale() {
  const locale = localeFromPath(useLocation().pathname);
  const english = locale === "en";
  return {
    locale, english,
    tagLabel: (tag: string) => english ? ENGLISH_TAGS[tag] ?? tag : tag,
    categoryLabel: (key: CategoryKey) => english ? (PUBLIC_CATEGORIES.feedLabelsEn[key as keyof typeof PUBLIC_CATEGORIES.feedLabelsEn] ?? key) : CATEGORY_LABELS[key],
    text: (zh: string, en: string) => english ? en : zh,
    path: (value: string) => {
      if (!value.startsWith("/")) return value;
      const [, pathname, suffix] = /^([^?#]*)(.*)$/.exec(value)!;
      return localizedPath(pathname!, locale) + suffix!;
    },
  };
}
