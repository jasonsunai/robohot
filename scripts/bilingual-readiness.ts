// Pure checks for a fresh, complete bilingual inventory. Passing this file does not open the site.
type Counts = Record<"ready" | "pending" | "stale" | "needs_human_review" | "not_found", number>;
type Readiness = { counts: Counts; blockers: unknown[] };
type Inventory = {
  t0: string;
  databaseName: string;
  scope: string;
  articles: Array<{ count: number }>;
  stories: { count: number };
  reports: Array<{ count: number }>;
  quotedPosts: { variants: number; sourceEnglish: number; savedReady: number; structuralEmpty: number; pending: number };
  readiness: { articles: Readiness; stories: Readiness; reports: Readiness };
};

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const statuses = ["ready", "pending", "stale", "needs_human_review", "not_found"] as const;
const blockedStatuses = ["pending", "stale", "needs_human_review", "not_found"] as const;

export function bilingualInventoryErrors(value: unknown, now = new Date()): string[] {
  if (!object(value) || !object(value.readiness) || !object(value.stories) || !object(value.quotedPosts)
    || !Array.isArray(value.articles) || !Array.isArray(value.reports)) return ["盘点文件结构不完整"];
  const inventory = value as unknown as Inventory;
  if (typeof inventory.databaseName !== "string" || !inventory.databaseName.trim()
    || /_(?:test|ci)$/i.test(inventory.databaseName)) return ["必须使用非测试库生成的生产盘点"];
  if (inventory.scope !== "released public and summary-only article pages from editorial sources; publicly reported unmerged stories; all retained reports") {
    return ["盘点范围与当前公开读取约定不符"];
  }
  const at = Date.parse(inventory.t0);
  if (!Number.isFinite(at) || at > now.getTime() + 60_000 || now.getTime() - at > 2 * 3600_000) {
    return ["T_open 盘点必须在最近两小时的只读快照中生成"];
  }
  const errors: string[] = [];
  const totals: Record<keyof Inventory["readiness"], number> = {
    articles: inventory.articles.reduce((sum, row) => sum + (integer(row?.count) ? row.count : NaN), 0),
    stories: inventory.stories.count,
    reports: inventory.reports.reduce((sum, row) => sum + (integer(row?.count) ? row.count : NaN), 0),
  };
  if (!integer(totals.articles) || totals.articles === 0) errors.push("公开文章总数为空或无效，需核对生产库和盘点范围");
  for (const kind of ["articles", "stories", "reports"] as const) {
    const section = inventory.readiness[kind];
    if (!object(section) || !object(section.counts) || !Array.isArray(section.blockers)
      || statuses.some((status) => !integer(section.counts[status]))) {
      errors.push(`${kind} 就绪统计结构不完整`);
      continue;
    }
    const counts = section.counts as Counts;
    const blocked = blockedStatuses.reduce((sum, status) => sum + counts[status], 0);
    const listed = { pending: 0, stale: 0, needs_human_review: 0, not_found: 0 };
    const ids = new Set<string>();
    let validList = true;
    for (const blocker of section.blockers) {
      if (!object(blocker) || !blockedStatuses.includes(blocker.status as typeof blockedStatuses[number])
        || (typeof blocker.id !== "string" && typeof blocker.id !== "number")) {
        validList = false;
        continue;
      }
      const id = String(blocker.id);
      if (ids.has(id)) validList = false;
      ids.add(id);
      listed[blocker.status as keyof typeof listed] += 1;
    }
    if (!integer(totals[kind]) || statuses.reduce((sum, status) => sum + counts[status], 0) !== totals[kind]
      || section.blockers.length !== blocked || !validList
      || blockedStatuses.some((status) => listed[status] !== counts[status])) {
      errors.push(`${kind} 总数或阻塞清单与就绪统计不一致`);
    }
    if (blocked) errors.push(`${kind} 仍有 ${blocked} 项缺稿、失效或待人工复核`);
  }
  const quotes = inventory.quotedPosts;
  if (![quotes.variants, quotes.sourceEnglish, quotes.savedReady, quotes.structuralEmpty, quotes.pending].every(integer)
    || quotes.sourceEnglish + quotes.savedReady + quotes.structuralEmpty + quotes.pending !== quotes.variants) {
    errors.push("X 引用帖版本统计不一致");
  } else if (quotes.pending) {
    errors.push(`X 引用帖仍有 ${quotes.pending} 个文本版本待处理`);
  }
  return errors;
}
