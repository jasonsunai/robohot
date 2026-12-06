export type SiteLocale = "zh-CN" | "en";

/** The URL is authoritative; a stored preference never changes an explicit address. */
export function localeFromPath(pathname: string): SiteLocale {
  return pathname === "/en" || pathname.startsWith("/en/") ? "en" : "zh-CN";
}

export function localizedPath(pathname: string, locale: SiteLocale): string {
  const bare = localeFromPath(pathname) === "en" ? pathname.slice(3) || "/" : pathname;
  return locale === "en" ? `/en${bare === "/" ? "" : bare}` : bare;
}

export function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}
