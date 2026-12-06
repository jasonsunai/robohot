// The English short-copy projection is valid only for the currently published source fields.
// Every public exit asks this layer; a stale or absent row is never treated as English content.
import { sql, type Db } from "../db.ts";
import { sha256, stableJson } from "../lib/ids.ts";
import { releasedCondition } from "./scope.ts";
import { stripTagMarkup } from "../lib/text.ts";
import { isEmptyOrLinkOnly } from "../content/posts.ts";

export interface PublicationCopyInput {
  articleRevision: number;
  publicationRevision: number;
  title: string;
  originalTitle: string | null;
  summary: string | null;
  reason: string | null;
  sourceTitle: string;
  sourceExcerpt: string | null;
  sourceLanguage: string | null;
  visibility: string;
  bodyMode: string;
}

export function publicationCopyHash(input: PublicationCopyInput): string {
  return sha256(stableJson(input));
}

/** Inputs that affect the model request or its source-language reuse decision. */
export function publicationTranslationHash(input: PublicationCopyInput): string {
  return sha256(stableJson({ title: input.title, summary: input.summary, reason: input.reason,
    sourceTitle: input.sourceTitle, sourceExcerpt: input.sourceExcerpt?.slice(0, 1200) ?? null,
    sourceLanguage: input.sourceLanguage }));
}

export interface EnglishCopy {
  title: string;
  summary: string | null;
  reason: string | null;
  origin: "source" | "model" | "manual";
}

/** The same deterministic language boundary used when editorial copy is saved. */
export const englishText = (text: string): boolean => /[A-Za-z]{2}/.test(text) && !/[一-鿿ぁ-ゟ゠-ヿ가-힣]/u.test(text);
export const englishOrNeutralLink = (text: string): boolean => englishText(text) || (!!text.trim() && isEmptyOrLinkOnly(text));

/** Symbols and short ASCII identifiers need no translation; accept them only unchanged. */
export const neutralCopyText = (text: string): boolean => !!text.trim()
  && /^[A-Za-z0-9\p{P}\p{S}\s\uFE0F\u200D]+$/u.test(text) && !/[A-Za-z]{2}/.test(text);
export const englishOrUnchangedNeutral = (source: string, translated: string): boolean => neutralCopyText(source)
  ? source.trim().normalize("NFKC") === translated.trim().normalize("NFKC") : englishOrNeutralLink(translated);

/** A source explicitly marked as another language cannot become English by an unchanged answer. */
export const unchangedNonEnglish = (source: string, translated: string | null, markedOtherLanguage: boolean): boolean =>
  markedOtherLanguage && translated !== null && source.replace(/\s+/g, "") === translated.replace(/\s+/g, "");

export type EnglishCopyState =
  | { status: "ready"; copy: EnglishCopy }
  | { status: "pending" | "stale" | "needs_human_review" | "not_found" };

export const sourceBodyIsEnglish = (language: string | null, text: string, html = ""): boolean => {
  const englishMarkers = text.match(/\b(?:the|and|is|are|was|were|this|that|with|for|from|has|have|will|its|our|their|of|to)\b/gi) ?? [];
  return (language === "en" || (language === null && englishMarkers.length >= 2)) && englishText(text)
    && (!html || englishText(stripTagMarkup(html, "")));
};

const matchesField = (source: string | null, translated: string | null) =>
  source?.trim() ? !!translated?.trim() && englishOrUnchangedNeutral(source, translated) : !translated?.trim();

export function englishCopyState(input: PublicationCopyInput, saved: (EnglishCopy & { inputHash: string }) | null): EnglishCopyState {
  if (!saved) return { status: "pending" };
  if (saved.inputHash !== publicationCopyHash(input)) {
    return { status: saved.origin === "manual" ? "needs_human_review" : "stale" };
  }
  if (!englishOrUnchangedNeutral(input.title, saved.title) || !matchesField(input.summary, saved.summary) || !matchesField(input.reason, saved.reason)) {
    return { status: saved.origin === "manual" ? "needs_human_review" : "pending" };
  }
  return { status: "ready", copy: { title: saved.title, summary: saved.summary, reason: saved.reason, origin: saved.origin } };
}

export interface PublicationCopyRecord {
  input: PublicationCopyInput;
  saved: (EnglishCopy & { inputHash: string }) | null;
}

export async function readEnglishCopyRecord(articleId: string, now = new Date(), db: Db = sql): Promise<PublicationCopyRecord | null> {
  const [row] = await db<{
    article_revision: number; publication_revision: number; title: string; original_title: string | null;
    summary: string | null; reason: string | null; source_title: string; source_excerpt: string | null;
    source_language: string | null; visibility: string; body_mode: string;
    en_title: string | null; en_summary: string | null; en_reason: string | null;
    en_input_hash: string | null; en_origin: EnglishCopy["origin"] | null;
  }[]>`
    SELECT a.revision AS article_revision, p.revision AS publication_revision, p.title, p.original_title,
      p.summary, p.reason, a.title AS source_title, a.excerpt AS source_excerpt,
      a.language AS source_language, p.visibility, p.body_mode,
      en.title AS en_title, en.summary AS en_summary, en.reason AS en_reason,
      en.input_hash AS en_input_hash, en.origin AS en_origin
    FROM publications p JOIN articles a ON a.id = p.article_id JOIN sources s ON s.id = p.source_id
    LEFT JOIN publication_localizations en ON en.article_id = p.article_id AND en.lang = 'en'
    WHERE p.article_id = ${articleId} AND p.visibility IN ('public', 'summary-only')
      AND s.participation_mode = 'editorial' AND ${releasedCondition(now)}`;
  if (!row) return null;
  const input: PublicationCopyInput = {
    articleRevision: row.article_revision, publicationRevision: row.publication_revision,
    title: row.title, originalTitle: row.original_title, summary: row.summary, reason: row.reason,
    sourceTitle: row.source_title, sourceExcerpt: row.source_excerpt, sourceLanguage: row.source_language,
    visibility: row.visibility, bodyMode: row.body_mode,
  };
  const saved = row.en_input_hash && row.en_origin && row.en_title
    ? { title: row.en_title, summary: row.en_summary, reason: row.en_reason, origin: row.en_origin, inputHash: row.en_input_hash }
    : null;
  return { input, saved };
}

export async function loadEnglishCopy(articleId: string, now = new Date()): Promise<EnglishCopyState> {
  const record = await readEnglishCopyRecord(articleId, now);
  return record ? englishCopyState(record.input, record.saved) : { status: "not_found" };
}

/** English editorial copy can be published while the full-body translation is pending. */
export async function englishItemState(articleId: string, now = new Date(), db: Db = sql): Promise<EnglishCopyState> {
  const record = await readEnglishCopyRecord(articleId, now, db);
  return record ? englishCopyState(record.input, record.saved) : { status: "not_found" };
}

/** Batch version of the same short-copy availability check. */
export async function englishItemStates(ids: string[], now = new Date(), db: Db = sql): Promise<Map<string, EnglishCopyState>> {
  const out = new Map<string, EnglishCopyState>();
  if (!ids.length) return out;
  const rows = await db<{
    id: string; article_revision: number; publication_revision: number; title: string; original_title: string | null;
    summary: string | null; reason: string | null; source_title: string; source_excerpt: string | null;
    source_language: string | null; visibility: string; body_mode: string;
    en_title: string | null; en_summary: string | null; en_reason: string | null;
    en_input_hash: string | null; en_origin: EnglishCopy["origin"] | null;
  }[]>`
    SELECT p.article_id AS id, a.revision AS article_revision, p.revision AS publication_revision,
      p.title, p.original_title, p.summary, p.reason, a.title AS source_title, a.excerpt AS source_excerpt,
      a.language AS source_language, p.visibility, p.body_mode,
      en.title AS en_title, en.summary AS en_summary, en.reason AS en_reason,
      en.input_hash AS en_input_hash, en.origin AS en_origin
    FROM publications p JOIN articles a ON a.id = p.article_id JOIN sources s ON s.id = p.source_id
    LEFT JOIN publication_localizations en ON en.article_id = p.article_id AND en.lang = 'en'
    WHERE p.article_id = ANY(${ids}::text[]) AND p.visibility IN ('public', 'summary-only')
      AND s.participation_mode = 'editorial' AND ${releasedCondition(now)}`;
  for (const row of rows) {
    const input: PublicationCopyInput = {
      articleRevision: row.article_revision, publicationRevision: row.publication_revision,
      title: row.title, originalTitle: row.original_title, summary: row.summary, reason: row.reason,
      sourceTitle: row.source_title, sourceExcerpt: row.source_excerpt, sourceLanguage: row.source_language,
      visibility: row.visibility, bodyMode: row.body_mode,
    };
    const saved = row.en_input_hash && row.en_origin && row.en_title
      ? { title: row.en_title, summary: row.en_summary, reason: row.en_reason, origin: row.en_origin, inputHash: row.en_input_hash }
      : null;
    out.set(row.id, englishCopyState(input, saved));
  }
  return out;
}
