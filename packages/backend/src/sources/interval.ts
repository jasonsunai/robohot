import { SOURCE_DEFAULTS } from "@aihot/site";

/** The site's company-account cadence applies to both scheduling and administration. */
export function sourceIntervalMinutes(kind: string, config: Record<string, unknown>, minutes: number): number {
  return kind === "mp_account" && config.publisherRole === "company" ? SOURCE_DEFAULTS.companyMpIntervalMinutes : minutes;
}
