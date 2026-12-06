// Small site-wide facts for the web shell (e.g. the changelog red-dot anchor).
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ChangelogResponse, SiteMeta } from "@aihot/contracts/site";
import { REPO_ROOT } from "../config.ts";

let changelogCache: ChangelogResponse | null = null;
let englishChangelogCache: ChangelogResponse | null = null;

/** Changelog is published as a data file of the site (site/changelog.json), newest first. */
export function loadChangelog(lang: "zh-CN" | "en" = "zh-CN"): ChangelogResponse {
  if (lang === "en") {
    englishChangelogCache ??= JSON.parse(readFileSync(path.join(REPO_ROOT, "site/changelog.en.json"), "utf8")) as ChangelogResponse;
    return englishChangelogCache;
  }
  changelogCache ??= JSON.parse(readFileSync(path.join(REPO_ROOT, "site/changelog.json"), "utf8")) as ChangelogResponse;
  return changelogCache;
}

export function siteMeta(): SiteMeta {
  return { changelogVersion: loadChangelog().latestVersion };
}
