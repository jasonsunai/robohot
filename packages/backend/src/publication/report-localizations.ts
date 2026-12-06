import { sql, type Db } from "../db.ts";
import { sha256, stableJson } from "../lib/ids.ts";
import { listedCondition } from "./scope.ts";

export interface ReportEnglishInput {
  id: number; kind: "daily" | "weekly" | "monthly"; key: string; revision: number;
  content: Record<string, unknown>; citationHash: string; unavailableCitations: string[];
}
export const reportEnglishHash = (input: ReportEnglishInput) =>
  sha256(stableJson({ revision: input.revision, content: input.content, citationHash: input.citationHash }));

const TEXT_KEYS = new Set(["title", "summary", "reason", "leadParagraph", "headline", "overview", "heading", "label", "digest"]);
const english = (value: string) => /[A-Za-z]{2}/.test(value) && !/[一-鿿ぁ-ゟ゠-ヿ가-힣]/u.test(value);
type Path = Array<string | number>;
type Text = { path: Path; value: string };

/** Editorial prose only; citation identities, dates, URLs and generator metadata stay frozen. */
export function reportTexts(value: unknown, path: Path = []): Text[] {
  if (!value || typeof value !== "object") return [];
  const entries = Array.isArray(value) ? value.map((child, index) => [index, child] as const) : Object.entries(value);
  return entries.flatMap(([key, child]) => {
    const next = [...path, key];
    if (typeof child === "string" && TEXT_KEYS.has(String(key)) && child.trim()) return [{ path: next, value: child }];
    return reportTexts(child, next);
  });
}

export function validEnglishReportContent(source: Record<string, unknown>, saved: unknown): saved is Record<string, unknown> {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return false;
  const restored = structuredClone(saved) as Record<string, unknown>;
  for (const { path, value } of reportTexts(source)) {
    let parent: unknown = restored;
    for (const part of path.slice(0, -1)) {
      if (!parent || typeof parent !== "object") return false;
      parent = (parent as Record<string | number, unknown>)[part];
    }
    if (!parent || typeof parent !== "object") return false;
    const key = path.at(-1)!;
    const translated = (parent as Record<string | number, unknown>)[key];
    if (typeof translated !== "string" || !translated.trim()) return false;
    if (/\p{L}/u.test(value) ? !english(translated) : translated !== value) return false;
    (parent as Record<string | number, unknown>)[key] = value;
  }
  return stableJson(restored) === stableJson(source);
}

function citedIds(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap(citedIds);
  const row = value as Record<string, unknown>;
  return [typeof row.itemId === "string" ? row.itemId : null, ...Object.values(row).flatMap(citedIds)]
    .filter((id): id is string => !!id);
}

export async function reportEnglishInput(id: number, db: Db = sql, now = new Date()): Promise<ReportEnglishInput | null> {
  const [row] = await db<Pick<ReportEnglishInput, "id" | "kind" | "key" | "revision" | "content">[]>`
    SELECT id, kind, key, revision, content FROM reports WHERE id = ${id}`;
  if (!row) return null;
  const ids = [...new Set(citedIds(row.content))].sort();
  const statuses = ids.length ? await db<{ article_id: string; available: boolean }[]>`
    SELECT p.article_id, (${listedCondition(now)}) AS available FROM publications p
    WHERE p.article_id = ANY(${ids}::text[])` : [];
  const available = new Map(statuses.map((r) => [r.article_id, r.available]));
  // Older frozen citations can outlive their publication row. Match the Chinese report reader:
  // only an existing publication explicitly outside the public scope is a withdrawal.
  const unavailableCitations = ids.filter((itemId) => available.get(itemId) === false);
  return { ...row, citationHash: sha256(stableJson(ids.map((itemId) => [itemId, available.get(itemId) ?? null]))), unavailableCitations };
}

export type EnglishReportState =
  | { status: "ready"; input: ReportEnglishInput; content: Record<string, unknown> }
  | { status: "pending" | "stale" | "needs_human_review" | "not_found" };

export async function loadEnglishReport(id: number, db: Db = sql, now = new Date()): Promise<EnglishReportState> {
  const input = await reportEnglishInput(id, db, now);
  if (!input) return { status: "not_found" };
  if (input.unavailableCitations.length) return { status: "needs_human_review" };
  const [saved] = await db<{ report_revision: number; source_hash: string; content: Record<string, unknown>; origin: string }[]>`
    SELECT report_revision, source_hash, content, origin FROM report_localizations WHERE report_id = ${id} AND lang = 'en'`;
  if (!saved) return { status: "pending" };
  if (saved.report_revision !== input.revision || saved.source_hash !== reportEnglishHash(input) ||
      !validEnglishReportContent(input.content, saved.content)) {
    return { status: saved.origin === "manual" ? "needs_human_review" : "stale" };
  }
  return { status: "ready", input, content: saved.content };
}

/** Batch validation for archive selectors; each issue still uses its frozen content and citation state. */
export async function englishReportIndexRows(kind: ReportEnglishInput["kind"], limit = 400, now = new Date()) {
  return sql.begin(async (tx) => {
    await tx`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
    type IndexRow = {
      id: number; key: string; revision: number; issue_number: number; content: Record<string, unknown>;
      saved_revision: number | null; saved_hash: string | null; saved_content: Record<string, unknown> | null;
    };
    const ready: Array<{ key: string; issueNumber: number; content: Record<string, unknown> }> = [];
    let offset = 0;
    const scanSize = 400;
    while (ready.length < limit) {
      const rows = await tx<IndexRow[]>`
        SELECT r.*, en.report_revision AS saved_revision, en.source_hash AS saved_hash, en.content AS saved_content
        FROM (
          SELECT id, key, revision, content, (row_number() OVER (ORDER BY key))::int AS issue_number
          FROM reports WHERE kind = ${kind}
        ) r LEFT JOIN report_localizations en ON en.report_id = r.id AND en.lang = 'en'
        ORDER BY r.key DESC LIMIT ${scanSize} OFFSET ${offset}`;
      if (!rows.length) break;
      const allIds = [...new Set(rows.flatMap((row) => citedIds(row.content)))].sort();
      const states = allIds.length ? await tx<{ article_id: string; available: boolean }[]>`
        SELECT p.article_id, (${listedCondition(now)}) AS available FROM publications p
        WHERE p.article_id = ANY(${allIds}::text[])` : [];
      const available = new Map(states.map((row) => [row.article_id, row.available]));
      for (const row of rows) {
        if (!row.saved_content || row.saved_revision !== row.revision || !row.saved_hash) continue;
        const ids = [...new Set(citedIds(row.content))].sort();
        if (ids.some((id) => available.get(id) === false)) continue;
        const input: ReportEnglishInput = {
          id: row.id, key: row.key, kind, revision: row.revision, content: row.content,
          citationHash: sha256(stableJson(ids.map((id) => [id, available.get(id) ?? null]))),
          unavailableCitations: [],
        };
        if (row.saved_hash === reportEnglishHash(input) && validEnglishReportContent(row.content, row.saved_content)) {
          ready.push({ key: row.key, issueNumber: row.issue_number, content: row.saved_content });
          if (ready.length >= limit) break;
        }
      }
      if (rows.length < scanSize) break;
      offset += rows.length;
    }
    return ready;
  });
}
