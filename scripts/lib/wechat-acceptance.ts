export const normalizedAccountName = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{S}\s\u200b]+/gu, "");

/** Only a real ghid merges accounts; unresolved names remain separate candidates. */
export function accountGroups<T extends { ghid?: string | null }>(rows: T[]): T[][] {
  const groups = new Map<string, T[]>();
  rows.forEach((row, i) => {
    const key = row.ghid ? `ghid:${row.ghid}` : `unresolved:${i}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  });
  return [...groups.values()];
}

/** Web availability is observed at read time, never inferred from the publisher's article date. */
export function channelChoice(input: {
  identityVerified: boolean; mpPassed: boolean; webPassed: boolean;
  comparisons: { mpPublishedAt: number; observedAt: number; webPresent: boolean; comparable: boolean }[];
}): "web" | "wechat" | "pending" {
  if (!input.identityVerified) return "pending";
  if (!input.webPassed) return input.mpPassed ? "wechat" : "pending";
  const comparable = input.comparisons.filter((c) => c.comparable && c.observedAt >= c.mpPublishedAt);
  if (comparable.some((c) => !c.webPresent && c.observedAt - c.mpPublishedAt > 12 * 3600_000)) return input.mpPassed ? "wechat" : "pending";
  if (comparable.some((c) => c.webPresent && c.observedAt - c.mpPublishedAt <= 12 * 3600_000) && comparable.every((c) => c.webPresent || c.observedAt - c.mpPublishedAt <= 12 * 3600_000)) return "web";
  return "pending";
}

/** A human-confirmed ghid still needs two independent lists and matching article publishers. */
export function confirmedAccountMatches(identity: { ghid?: string; wxid?: string } | undefined, account: any): boolean {
  if (!identity || !account) return false;
  const principal = account.principal?.data;
  const canonical = account.canonicalGhid;
  if (identity.ghid) {
    const rounds = account.rounds ?? [];
    const samples = Object.values<any>(account.samples ?? {});
    return identity.ghid === canonical && (!principal?.gh_id || principal.gh_id === canonical)
      && rounds.length === 2 && new Set(rounds.map((r: any) => r.receiptId)).size === 2
      && rounds.every((r: any) => r.ghid === canonical)
      && samples.length > 0 && samples.every((s) => s.publisherMetadata?.ghid === canonical);
  }
  return !!identity.wxid && principal?.wx_id === identity.wxid && principal?.gh_id === canonical;
}
