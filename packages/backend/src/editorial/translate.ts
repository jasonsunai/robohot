// Full-text translations: made by the worker after an item
// is selected, for sources whose full text may be shown on the site; a page read never translates.
// Bodies are translated block by block (paragraphs, headings, list items, captions, table cells) so the
// sanitised structure stays as it is. Inside a block, images and inline code never reach the model
// (placeholders) and links keep only their text and an id; a block whose answer loses or repeats any of
// them is retried with a final smaller batch, then kept in the original. Each batch is a receipt, so a re-run reuses
// answers already paid for. A translation missing any block is stored as incomplete, never as whole.
// The post a selected X post quotes is translated too (once per quoted post, shared by every quote).
import * as cheerio from "cheerio";
import type { AnyNode, Element, Text } from "domhandler";
import { z } from "zod";
import { sql } from "../db.ts";
import { sanitizeBody, textToHtml } from "../content/sanitize.ts";
import { chatJson, escapeControlCharsInStrings, ModelOutputError } from "../providers/llm.ts";
import { completeReceipt } from "../providers/receipts.ts";
import { collapseWhitespace } from "../lib/text.ts";
import { isEmptyOrLinkOnly, xArticleBody } from "../content/posts.ts";
import { sha256 } from "../lib/ids.ts";
import { modelFor } from "./models.ts";
import { shutdownSignal } from "../jobs/queue.ts";
import { promptText, promptVersion } from "./prompts.ts";
import { emit } from "../modules.ts";
import { syncEnglishLedger } from "../publication/english-ledger.ts";
import { rebaseTranslation } from "../content/presentation.ts";
import { englishText, englishOrUnchangedNeutral, sourceBodyIsEnglish, unchangedNonEnglish } from "../publication/localizations.ts";

export const TRANSLATE_PROMPT_VERSION = promptVersion("translate-body", "translate-post");
export const TRANSLATE_EN_PROMPT_VERSION = promptVersion("translate-body-en", "translate-post-en");
const BATCH_CHARS = 3500;
// Production batches with hundreds of short fragments lost array entries; bound both dimensions.
const BATCH_PARTS = 32;
const NORMAL_FRAGMENT_ATTEMPTS = 2;
const RECOVERY_BATCH_PARTS = 8;
const MAX_FRAGMENT_ATTEMPTS = NORMAL_FRAGMENT_ATTEMPTS + 1;
export const LEGACY_FRAGMENT_EXHAUSTION = "translation fragments exhausted";
export const FRAGMENT_RECOVERY_EXHAUSTED = "translation fragment recovery exhausted";
export const SINGLE_FRAGMENT_REPAIR_EXHAUSTED = "translation single-fragment repair exhausted";
export const ALTERNATE_FRAGMENT_REPAIR_EXHAUSTED = "translation alternate repair exhausted";
export const ALTERNATE_REPAIR_REASONS = [SINGLE_FRAGMENT_REPAIR_EXHAUSTED, "no translatable text"];
export type BodyRepairMode = "alternate";

// Keep long paragraphs in one HTML block, but send bounded text fragments to the model.
function plainFragments(value: string): string[] {
  const chars = Array.from(value);
  const fragments: string[] = [];
  for (let start = 0; start < chars.length;) {
    let end = Math.min(start + BATCH_CHARS, chars.length);
    if (end < chars.length) {
      for (let i = end - 1; i > start + Math.floor(BATCH_CHARS / 2); i--) {
        const c = chars[i]!;
        if (/[。！？；\n\s]/u.test(c) || (/[.!?;]/.test(c) && /\s/u.test(chars[i + 1] ?? ""))) {
          end = i + 1;
          break;
        }
      }
      const head = chars.slice(start, end).join("");
      const url = [...head.matchAll(/https?:\/\/\S+/g)].at(-1);
      if (url?.index !== undefined && url.index + url[0].length === head.length) {
        const urlStart = start + Array.from(head.slice(0, url.index)).length;
        if (urlStart > start && !/\s/u.test(chars[end] ?? "")) end = urlStart;
      }
    }
    fragments.push(chars.slice(start, end).join(""));
    start = end;
  }
  return fragments;
}

const BLOCK = new Set(["p", "h2", "h3", "h4", "h5", "li", "blockquote", "figcaption", "td", "th", "dt", "dd", "caption"]);
const CONTAINER = /^(p|h[2-5]|li|blockquote|figcaption|td|th|dt|dd|caption|ul|ol|table|pre|figure|div)$/;

const Output = z.object({ t: z.array(z.string()) });

class TranslationInterruptedError extends Error {}
export class TranslationEligibilityChangedError extends Error {}

const SYSTEM_BODY = promptText("translate-body");

const SYSTEM_POST = promptText("translate-post");
const SYSTEM_BODY_EN = promptText("translate-body-en");
const SYSTEM_POST_EN = promptText("translate-post-en");
export type BodyLocale = "zh" | "en";

export interface TranslateResult {
  articleId: string;
  status: "translated" | "partial" | "skipped" | "failed";
  /** The article revision this result is about: the one read and translated, not a later one. */
  revision?: number;
  segments?: number;
  reason?: string;
  recoveryPending?: boolean;
}

const isChinese = (language: string | null, sample: string) => {
  if (language === "ja" || language === "ko") return false;
  const head = sample.slice(0, 400);
  const han = (head.match(/[一-鿿]/g) ?? []).length;
  const latin = (head.match(/[A-Za-z]/g) ?? []).length;
  return han >= 2 && han * 2 >= latin;
};
const isEnglish = (language: string | null, text: string) => sourceBodyIsEnglish(language, text);
const isTarget = (target: BodyLocale, language: string | null, sample: string) => target === "zh" ? isChinese(language, sample) : isEnglish(language, sample);
const englishSegment = (html: string, source?: string) => {
  const text = cheerio.load(html, null, false).root().text();
  return source === undefined ? englishText(text) : englishOrUnchangedNeutral(cheerio.load(source, null, false).root().text(), text);
};

async function completeTranslationReceipts(ids: number[]) {
  await sql.begin(async (tx) => {
    for (const id of new Set(ids)) await completeReceipt(tx, id);
  });
}

/** Leaf text blocks of a sanitised body, in document order, skipping code. */
function segmentsOf($: cheerio.CheerioAPI, target: BodyLocale): Element[] {
  const out: Element[] = [];
  const visit = (nodes: AnyNode[]) => {
    for (const node of nodes) {
      if (node.type !== "tag") continue;
      const el = node as Element;
      if (el.name === "pre" || el.name === "code") continue;
      const hasBlockChild = el.children.some((c) => c.type === "tag" && CONTAINER.test((c as Element).name));
      if (BLOCK.has(el.name) && !hasBlockChild) {
        if (target === "zh" ? /[A-Za-zÀ-ɏЀ-ӿ぀-ヿ]/.test($(el).text()) : /\p{L}/u.test($(el).text())) out.push(el);
        continue;
      }
      visit(el.children);
    }
  };
  visit($.root().children().toArray());
  return out;
}

interface BatchTranslation {
  translated: string[] | null;
  receiptId: number;
}

async function translateBatch(articleId: string, revision: number, index: number, parts: string[], system: string, target: BodyLocale, attemptTag?: string, alternate = false): Promise<BatchTranslation> {
  if (shutdownSignal.signal.aborted) throw new TranslationInterruptedError("worker shutting down");
  const model = alternate ? "deepseek-flash" : await modelFor("translate");
  if (shutdownSignal.signal.aborted) throw new TranslationInterruptedError("worker shutting down");
  const plain = alternate && parts.length === 1 && !/[<⟦]/u.test(parts[0]!);
  const res = await chatJson({
    model,
    purpose: "translate_body",
    subject: target === "zh" ? `article:${articleId}@${revision}#${index}` : `article:${articleId}@${revision}:en#${index}`,
    promptVersion: target === "zh" ? TRANSLATE_PROMPT_VERSION : TRANSLATE_EN_PROMPT_VERSION,
    system: plain ? "Translate the provided text to natural English. Translate every Chinese, Japanese or Korean word; use established English names or romanize names when necessary. Keep numbers, units, names, attribution and uncertainty. Add no information. Return just a JSON object with a single string field named translation." : system,
    user: plain ? JSON.stringify({ text: cheerio.load(parts[0]!, null, false).root().text() }) : JSON.stringify({ segments: parts }),
    schema: plain ? z.object({ translation: z.string() }).transform(({ translation }) => ({ t: [translation] })) : Output,
    temperature: 0.2,
    maxTokens: Math.min(8000, Math.ceil(parts.join("").length * (alternate ? 2 : 1.2)) + 400),
    timeoutMs: 180_000,
    retainInvalidResponse: true,
    attemptTag,
  });
  const translated = plain ? res.data.t.map(text => cheerio.load("<i></i>", null, false)("i").text(text).html()!) : res.data.t;
  return { translated: translated.length === parts.length ? translated : null, receiptId: res.receiptId };
}

// These specific source fragments have unambiguous short English forms that the ordinary
// two-consecutive-letter check rejects. A paid answer is reusable only when it matches exactly.
function reusableShortAnswer(source: string, receiptContent: string | null): string | null {
  if (!receiptContent || /[<⟦]/u.test(source)) return null;
  const text = cheerio.load(source, null, false).root().text().trim();
  const symbol = /^(?=[\s\S]*[\u2090-\u209c∈])[A-Za-z\u2090-\u209c0-9\p{S}\p{P}\s]+$/u.test(text);
  const valid = symbol ? [text] : text === "的" ? ["'s", "’s", "of"] : [];
  if (!valid.length) return null;
  try {
    const raw = receiptContent.slice(receiptContent.indexOf("{"), receiptContent.lastIndexOf("}") + 1);
    const parsed = Output.safeParse(JSON.parse(escapeControlCharsInStrings(raw)));
    return parsed.success && parsed.data.t.length === 1 && valid.includes(parsed.data.t[0]!.trim()) ? parsed.data.t[0]! : null;
  } catch { return null; }
}

/** A block as the model sees it: media and inline code as ⟦n⟧, links as <a id="Ln"> with their attributes kept here. */
interface Shielded {
  html: string;
  tokens: string[];
  links: Array<Record<string, string>>;
}

export function shield(inner: string): Shielded {
  const $ = cheerio.load(inner, null, false);
  const tokens: string[] = [];
  for (const node of $("picture, video, img, code").toArray()) {
    if ($(node).parents("picture, video, code").length) continue;
    tokens.push($.html(node));
    $(node).replaceWith(`⟦${tokens.length - 1}⟧`);
  }
  const links: Shielded["links"] = [];
  $("a").each((i, a) => {
    links.push({ ...(a as Element).attribs });
    (a as Element).attribs = { id: `L${i}` };
  });
  return { html: $.html(), tokens, links };
}

/** The translated block with its media, code and links put back; null when the answer lost or repeated any. */
export function unshield(translated: string, s: Shielded): string | null {
  const counts = new Map<number, number>();
  for (const m of translated.matchAll(/⟦(\d+)⟧/g)) counts.set(Number(m[1]), (counts.get(Number(m[1])) ?? 0) + 1);
  if (counts.size !== s.tokens.length || s.tokens.some((_t, i) => counts.get(i) !== 1)) return null;
  const $ = cheerio.load(translated, null, false);
  const seen = new Set<number>();
  let intact = true;
  $("a").each((_i, a) => {
    const n = /^L(\d+)$/.exec((a as Element).attribs.id ?? "")?.[1];
    const attribs = n === undefined ? undefined : s.links[Number(n)];
    if (!attribs || seen.has(Number(n))) intact = false;
    else {
      seen.add(Number(n));
      (a as Element).attribs = attribs;
    }
  });
  if (!intact || seen.size !== s.links.length) return null;
  return $.html().replace(/⟦(\d+)⟧/g, (_m, n: string) => s.tokens[Number(n)]!);
}

interface FragmentPlan {
  parts: string[];
  assemble(answers: Array<string | null>): string | null;
}

export function fragmentPlan(s: Shielded): FragmentPlan {
  if (s.html.length <= BATCH_CHARS) {
    return { parts: [s.html], assemble: ([answer]) => answer ? unshield(answer, s) : null };
  }
  if (!/<|⟦/.test(s.html)) {
    const parts = plainFragments(cheerio.load(s.html, null, false).root().text());
    return { parts, assemble: (answers) => answers.every((answer) => answer !== null) ? unshield(answers.join(" "), s) : null };
  }

  // For inline markup, translate text nodes while keeping the DOM, links and media placeholders
  // locally. The final unshield check still verifies that every protected object occurs once.
  const $ = cheerio.load(s.html, null, false);
  const parts: string[] = [];
  const slots: Array<{ node: Text; pieces: Array<string | number[]> }> = [];
  const visit = (nodes: AnyNode[]) => {
    for (const node of nodes) {
      if (node.type === "text") {
        const pieces: Array<string | number[]> = [];
        for (const value of node.data.split(/(⟦\d+⟧)/g)) {
          if (!value) continue;
          if (/^⟦\d+⟧$/.test(value) || !/\p{L}/u.test(value)) { pieces.push(value); continue; }
          const indexes = plainFragments(value).map((part) => parts.push(part) - 1);
          pieces.push(indexes);
        }
        slots.push({ node, pieces });
      } else if (node.type === "tag") visit(node.children);
    }
  };
  visit($.root().contents().toArray());
  if (!parts.length) return { parts: [s.html], assemble: ([answer]) => answer ? unshield(answer, s) : null };
  return {
    parts,
    assemble: (answers) => {
      if (answers.length !== parts.length || answers.some((answer) => answer === null)) return null;
      for (const { node, pieces } of slots) node.data = pieces.map((piece) =>
        typeof piece === "string" ? piece : piece.map((index) => answers[index]).join(" ")).join("");
      return unshield($.html(), s);
    },
  };
}

interface SavedFragment {
  block_index: number;
  part_index: number;
  input_hash: string;
  answer: string | null;
  attempts: number;
  receipt_id: string | number | null;
}

/** Persist one bounded batch so another job can continue without buying it again. */
async function translateIncremental(articleId: string, revision: number, target: BodyLocale,
  plans: Map<number, FragmentPlan>, system: string, markedOtherLanguage: boolean, sourceHtml: string,
  initialTag: string | undefined, repair: "single" | "alternate" | "residual" | null): Promise<{ translations: Map<number, string>; more: boolean; recoveryPending?: boolean }> {
  const singleRepair = repair !== null;
  const alternate = repair === "alternate" || repair === "residual";
  const maxAttempts = repair === "residual" ? 2 : MAX_FRAGMENT_ATTEMPTS + Number(singleRepair) + Number(alternate);
  await sql`INSERT INTO translation_fragment_runs (article_id, lang, revision, attempt_tag, source_html)
    VALUES (${articleId}, ${target}, ${revision}, ${initialTag ?? null}, ${sourceHtml})
    ON CONFLICT (article_id, lang, revision) DO UPDATE SET source_html = EXCLUDED.source_html
      WHERE translation_fragment_runs.source_html IS NULL`;
  const [run] = await sql<{ attempt_tag: string | null; source_html: string | null }[]>`SELECT attempt_tag, source_html FROM translation_fragment_runs
    WHERE article_id = ${articleId} AND lang = ${target} AND revision = ${revision}`;
  if (run?.source_html !== sourceHtml) return { translations: new Map(), more: true };
  const partsByBlock = new Map([...plans].map(([block, plan]) => [block,
    plan.parts.map((html, part) => ({ block, part, html, hash: sha256(html) }))]));
  const parts = [...partsByBlock.values()].flat();
  const load = () => sql<SavedFragment[]>`SELECT block_index, part_index, input_hash, answer, attempts, receipt_id FROM translation_fragments
    WHERE article_id = ${articleId} AND lang = ${target} AND revision = ${revision}`;
  const answers = new Map<number, string>();
  const check = async (rows: SavedFragment[]): Promise<Map<string, SavedFragment>> => {
    answers.clear();
    const byPart = new Map(rows.map((row) => [`${row.block_index}:${row.part_index}`, row]));
    for (const [block, plan] of plans) {
      const own = partsByBlock.get(block)!;
      const saved = own.map((part) => {
        const row = byPart.get(`${part.block}:${part.part}`);
        return row?.input_hash === part.hash ? row : undefined;
      });
      if (!saved.every((row) => row?.answer)) continue;
      const html = plan.assemble(saved.map((row) => row!.answer));
      if (html) answers.set(block, html);
      else {
        const receiptIds = [...new Set(saved.map((row) => row!.receipt_id).filter((id) => id !== null))];
        const updated = await sql`UPDATE translation_fragments SET answer = NULL WHERE article_id = ${articleId} AND lang = ${target}
          AND revision = ${revision} AND block_index = ${block} AND (receipt_id = ANY(${receiptIds}::bigint[]) OR (receipt_id IS NULL AND ${saved.some((row) => row?.receipt_id === null)}))
          AND answer IS NOT NULL RETURNING part_index`;
        if (updated.length !== saved.length) return check(await load());
        for (const row of saved) if (row) row.answer = null;
      }
    }
    return byPart;
  };
  let rows = await load();
  if (alternate) {
    const previous = new Map(rows.map(row => [`${row.block_index}:${row.part_index}`, row]));
    for (const part of parts) {
      const row = previous.get(`${part.block}:${part.part}`);
      if (!row?.receipt_id || row.answer || row.attempts !== 4 || row.input_hash !== part.hash
        || !/(?:^的$|[\u2090-\u209c∈])/u.test(part.html.trim()) || part.html.length > 40) continue;
      const [receipt] = await sql<{ content: string | null }[]>`
        SELECT response #>> '{choices,0,message,content}' AS content FROM receipts WHERE id=${row.receipt_id} AND status='completed'`;
      const answer = reusableShortAnswer(part.html, receipt?.content ?? null);
      if (!answer) continue;
      const [updated] = await sql`UPDATE translation_fragments SET answer=${answer}
        WHERE article_id=${articleId} AND lang=${target} AND revision=${revision}
          AND block_index=${part.block} AND part_index=${part.part} AND input_hash=${part.hash}
          AND attempts=4 AND receipt_id=${row.receipt_id} AND answer IS NULL RETURNING part_index`;
      if (updated) row.answer = answer;
    }
  }
  let byPart = await check(rows);
  const eligibleParts = () => {
    const exhausted = new Set<number>();
    for (const part of parts) {
      const row = byPart.get(`${part.block}:${part.part}`);
      if (row?.input_hash === part.hash && !row.answer && row.attempts >= maxAttempts) exhausted.add(part.block);
    }
    return parts.filter((part) => {
      if (answers.has(part.block) || exhausted.has(part.block)) return false;
      const row = byPart.get(`${part.block}:${part.part}`);
      return !row || row.input_hash !== part.hash || (!row.answer && row.attempts < maxAttempts);
    });
  };
  const generationOf = (part: typeof parts[number]): number => {
    const saved = byPart.get(`${part.block}:${part.part}`);
    return saved?.input_hash === part.hash ? saved.attempts : 0;
  };
  const available = eligibleParts();
  if (available.length) {
    const first = available.find((part) => generationOf(part) < NORMAL_FRAGMENT_ATTEMPTS) ?? available[0]!;
    const generation = generationOf(first);
    const recovering = generation === NORMAL_FRAGMENT_ATTEMPTS;
    const batchLimit = singleRepair ? 1 : recovering ? RECOVERY_BATCH_PARTS : BATCH_PARTS;
    const batch: typeof parts = [];
    let chars = 0;
    for (const part of available) {
      if (generationOf(part) !== generation) continue;
      if (batch.length >= batchLimit
        || (batch.length && chars + part.html.length > BATCH_CHARS)) break;
      batch.push(part);
      chars += part.html.length;
    }
    const [eligible] = await sql`SELECT 1 FROM publications p JOIN sources s ON s.id = p.source_id
      JOIN articles a ON a.id = p.article_id
      LEFT JOIN translations tr ON tr.article_id = a.id AND tr.lang = ${target}
      WHERE p.article_id = ${articleId} AND a.revision = ${revision}
        AND p.selected AND p.visibility = 'public' AND p.visible_after <= now() AND p.body_mode = 'full'
        AND s.site_fulltext AND s.participation_mode = 'editorial'
        AND (tr.article_id IS NULL OR (tr.origin <> 'source' AND (tr.revision < a.revision OR (tr.revision = a.revision AND NOT tr.complete))))`;
    if (!eligible) throw new TranslationEligibilityChangedError("translation eligibility changed");
    const stage = alternate ? `alternate-repair-${generation}` : singleRepair ? `single-repair-${generation}` : recovering ? "recovery" : generation ? "retry" : undefined;
    const tag = stage ? (run?.attempt_tag ? `${run.attempt_tag}-${stage}` : stage) : run?.attempt_tag ?? undefined;
    let translated: Array<string | null> | null = null;
    let receiptId: number;
    try {
      const prompt = singleRepair ? `${system}\n\nTranslate the single input fragment. Return only a JSON object with key "t" and an array containing exactly one string. Preserve every link ID and protected placeholder in that string.${alternate ? " Convert any remaining Chinese, Japanese or Korean text, including names using established English names or romanization." : ""}` : system;
      const result = await translateBatch(articleId, revision, 0, batch.map((part) => part.html),
        prompt, target, tag, alternate);
      translated = result.translated;
      receiptId = result.receiptId;
    } catch (error) {
      if (!(error instanceof ModelOutputError) || error.receiptId === null) throw error;
      receiptId = error.receiptId;
    }
    const committed = await sql.begin(async (tx) => {
      const [current] = await tx`SELECT 1 FROM articles a JOIN publications p ON p.article_id = a.id
        JOIN sources s ON s.id = p.source_id LEFT JOIN translations tr ON tr.article_id = a.id AND tr.lang = ${target}
        WHERE a.id = ${articleId} AND a.revision = ${revision}
          AND p.selected AND p.visibility = 'public' AND p.visible_after <= now() AND p.body_mode = 'full'
          AND s.site_fulltext AND s.participation_mode = 'editorial'
          AND (tr.article_id IS NULL OR (tr.origin <> 'source' AND (tr.revision < a.revision OR (tr.revision = a.revision AND NOT tr.complete))))
        FOR UPDATE OF a FOR SHARE OF p, s`;
      if (current) {
        for (const [index, part] of batch.entries()) {
          const raw = translated?.[index] ?? null;
          const original = cheerio.load(part.html, null, false).root().text();
          const text = raw ? cheerio.load(raw, null, false).root().text() : null;
          const acceptedShort = alternate && original.trim() === "的" && text !== null && ["'s", "’s", "of"].includes(text.trim());
          const answer = raw && (target !== "en" || acceptedShort
            || (englishSegment(raw, part.html) && !unchangedNonEnglish(original, text, markedOtherLanguage))) ? raw : null;
          await tx`INSERT INTO translation_fragments (article_id, lang, revision, block_index, part_index, input_hash, answer, attempts, receipt_id)
            VALUES (${articleId}, ${target}, ${revision}, ${part.block}, ${part.part}, ${part.hash}, ${answer}, 1, ${receiptId})
            ON CONFLICT (article_id, lang, revision, block_index, part_index) DO UPDATE SET
              answer = EXCLUDED.answer, input_hash = EXCLUDED.input_hash,
              attempts = CASE WHEN translation_fragments.input_hash <> EXCLUDED.input_hash THEN 1
                WHEN translation_fragments.receipt_id = EXCLUDED.receipt_id THEN translation_fragments.attempts
                ELSE translation_fragments.attempts + 1 END, receipt_id = EXCLUDED.receipt_id
            WHERE translation_fragments.input_hash <> EXCLUDED.input_hash OR
              (translation_fragments.attempts = ${generation} AND translation_fragments.receipt_id IS DISTINCT FROM EXCLUDED.receipt_id)`;
        }
      }
      await completeReceipt(tx, receiptId);
      return !!current;
    });
    if (!committed) throw new TranslationEligibilityChangedError("translation eligibility changed");
    rows = await load();
    byPart = await check(rows);
  }
  const remaining = eligibleParts();
  return {
    translations: answers,
    more: remaining.length > 0,
    recoveryPending: remaining.length > 0 && remaining.every((part) => generationOf(part) === NORMAL_FRAGMENT_ATTEMPTS),
  };
}

function remainingCjkNodes($: cheerio.CheerioAPI): Text[] {
  const nodes: Text[] = [];
  const visit = (children: AnyNode[]) => {
    for (const node of children) {
      if (node.type === "text" && /[一-鿿ぁ-ゟ゠-ヿ가-힣]/u.test(node.data)) nodes.push(node);
      if (node.type === "tag" && node.name !== "pre" && node.name !== "code") visit(node.children);
    }
  };
  visit($.root().contents().toArray());
  return nodes;
}

export async function translateArticle(articleId: string, target: BodyLocale = "zh",
  opts: { incremental?: boolean; repairRevision?: number; repairMode?: BodyRepairMode } = {}): Promise<TranslateResult> {
  if (!opts.incremental) {
    let result: TranslateResult;
    do { result = await translateArticle(articleId, target, { ...opts, incremental: true }); }
    while (result.status === "partial" && result.reason === "translation in progress" && !shutdownSignal.signal.aborted);
    if (result.status === "partial" && shutdownSignal.signal.aborted) throw new TranslationInterruptedError("worker shutting down");
    return result;
  }
  const [row] = await sql<{ revision: number; channel: string; language: string | null; body_html: string | null; body_text: string | null; x_post: { text?: string } | null; x_article: { title?: string | null; text?: string | null } | null; title: string; selected: boolean; released: boolean; body_mode: string; visibility: string; site_fulltext: boolean; source_mode: string }[]>`
    SELECT a.revision, p.channel, a.language, a.body_html, a.body_text, a.x_post, a.x_article, p.title, p.selected, p.body_mode, p.visibility,
      coalesce(p.visible_after <= now(), false) AS released, s.site_fulltext, s.participation_mode AS source_mode
    FROM publications p JOIN articles a ON a.id = p.article_id JOIN sources s ON s.id = p.source_id
    WHERE p.article_id = ${articleId}`;
  if (!row) return { articleId, status: "skipped", reason: "not published" };
  const result = (r: Omit<TranslateResult, "articleId" | "revision">): TranslateResult => ({ articleId, revision: row.revision, ...r });
  if (!row.selected || !row.released || row.visibility !== "public" || row.body_mode !== "full"
    || !row.site_fulltext || row.source_mode !== "editorial") {
    return result({ status: "skipped", reason: "not a licensed selected full-text item" });
  }
  const [saved] = await sql<{ revision: number; complete: boolean; origin: string }[]>`
    SELECT revision, complete, origin FROM translations WHERE article_id = ${articleId} AND lang = ${target}`;
  if (saved?.origin === "source") return result({ status: "skipped", reason: "source translation" });
  if (saved && saved.revision > row.revision) return result({ status: "skipped", reason: "stale revision" });
  if (saved?.revision === row.revision && saved.complete) return result({ status: "translated" });
  const [attempt] = await sql<{ outcome: string; attempts: number; error_count: number; reason: string | null }[]>`
    SELECT outcome, attempts, error_count, reason FROM translation_attempts WHERE task_kind = 'body' AND article_id = ${articleId}
      AND lang = ${target} AND revision = ${row.revision}`;
  const singleRepair = opts.repairRevision !== undefined;
  const alternate = singleRepair && opts.repairMode === "alternate";
  const validRepair = alternate ? target === "en" && ALTERNATE_REPAIR_REASONS.includes(attempt?.reason ?? "")
    : attempt?.reason === FRAGMENT_RECOVERY_EXHAUSTED;
  if (singleRepair && (opts.repairRevision !== row.revision || !validRepair)) {
    return result({ status: "skipped", reason: "repair version or eligibility changed" });
  }
  if (attempt?.outcome === "failed" && (attempt.error_count >= 3
    || (attempt.attempts >= 3 && attempt.reason !== LEGACY_FRAGMENT_EXHAUSTION && !singleRepair))) {
    return result({ status: "failed", reason: attempt.reason ?? "translation attempts exhausted" });
  }

  const article = row.channel === "x" && row.x_article?.text ? row.x_article : null;
  const [request] = await sql<{ request_tag: string | null }[]>`
    INSERT INTO translation_requests (article_id, lang, revision) VALUES (${articleId}, ${target}, ${row.revision})
    ON CONFLICT (article_id, lang) DO UPDATE SET
      request_tag = CASE WHEN translation_requests.revision = EXCLUDED.revision THEN translation_requests.request_tag ELSE NULL END,
      revision = EXCLUDED.revision
    WHERE translation_requests.revision <= EXCLUDED.revision RETURNING request_tag`;
  if (!request) return result({ status: "skipped", reason: "stale revision" });
  const requestTag = request.request_tag ?? undefined;
  const shortPost = row.channel === "x" && !article;
  const postText = String(row.x_post?.text ?? row.body_text ?? "").trim();
  if (shortPost && isEmptyOrLinkOnly(postText)) return result({ status: "skipped", reason: "no text to translate" });
  const currentHtml = article ? xArticleBody(String(row.x_post?.text ?? ""), article) : shortPost ? textToHtml(postText) : row.body_html;
  const bodyAlreadyTarget = isTarget(target, row.language, shortPost ? postText : row.body_text ?? cheerio.load(currentHtml ?? "", null, false).root().text());
  const mixedEnglishHtml = target === "en" && /[一-鿿ぁ-ゟ゠-ヿ가-힣]/u.test(cheerio.load(currentHtml ?? "", null, false).root().text());
  if (!currentHtml || (bodyAlreadyTarget && !mixedEnglishHtml)) {
    return result({ status: "skipped", reason: "no body to translate" });
  }
  const [savedRun] = await sql<{ source_html: string | null }[]>`SELECT source_html FROM translation_fragment_runs
    WHERE article_id = ${articleId} AND lang = ${target} AND revision = ${row.revision}`;
  const sourceHtml = savedRun?.source_html ?? currentHtml;
  const $ = cheerio.load(sourceHtml, null, false);
  const blocks = segmentsOf($, target);
  if (!blocks.length && !alternate) return result({ status: "skipped", reason: "no translatable text" });
  const shielded = blocks.map((el) => shield($(el).html() ?? ""));
  const translations: Array<string | null> = new Array(blocks.length).fill(null);
  let resumeTag: string | undefined = requestTag;
  {
    const [previous] = await sql<{ body_html: string | null; created_at: Date }[]>`
      SELECT body_html, created_at FROM translations
      WHERE article_id = ${articleId} AND lang = ${target} AND revision = ${row.revision} AND NOT complete AND origin = 'model'`;
    if (previous?.body_html) {
      const prior = cheerio.load(previous.body_html, null, false);
      const sourceBlocks = segmentsOf($, "en");
      const priorBlocks = segmentsOf(prior, "en");
      if (priorBlocks.length === sourceBlocks.length) {
        blocks.forEach((block, i) => {
          const el = priorBlocks[sourceBlocks.indexOf(block)];
          if (!el) return;
          const oldHtml = $(block).html() ?? "";
          const savedHtml = prior(el).html() ?? "";
          const translated = target === "en" ? englishSegment(savedHtml) : /[一-鿿]/u.test(prior(el).text());
          if (savedHtml !== oldHtml && translated) translations[i] = savedHtml;
        });
        resumeTag = requestTag ? `${requestTag}:resume-${previous.created_at.getTime()}` : `resume-${previous.created_at.getTime()}`;
      }
    }
  }
  const pending = translations.flatMap((t, i) => (t === null ? [i] : []));
  const plans = new Map(pending.map((i) => [i, fragmentPlan(shielded[i]!)]));
  const system = shortPost ? (target === "zh" ? SYSTEM_POST : SYSTEM_POST_EN) : (target === "zh" ? SYSTEM_BODY : SYSTEM_BODY_EN);
  const rejectUnchanged = shortPost && !!row.language && row.language !== "en" && !/[一-鿿ぁ-ゟ゠-ヿ가-힣]/u.test(postText);
  const incremental = await translateIncremental(articleId, row.revision, target, plans, system, rejectUnchanged, sourceHtml, resumeTag,
    alternate ? "alternate" : singleRepair ? "single" : null);
  if (shutdownSignal.signal.aborted) throw new TranslationInterruptedError("worker shutting down");
  for (const [i, html] of incremental.translations) translations[i] = html;
  let done = 0;
  blocks.forEach((el, i) => {
    if (translations[i]) { $(el).html(translations[i]!); done++; }
  });
  let more = incremental.more;
  let repairedResidual = false;
  if (alternate && !more && done === blocks.length) {
    const nodes = remainingCjkNodes($);
    if (nodes.length) {
      const escape = (text: string) => cheerio.load("<i></i>", null, false)("i").text(text).html()!;
      const residual = new Map(nodes.map((node, i) => [blocks.length + i, fragmentPlan(shield(escape(node.data)))]));
      const repair = await translateIncremental(articleId, row.revision, target, residual, system, false, sourceHtml, resumeTag, "residual");
      more = repair.more;
      // Keep the same original node order until the complete residual pass can be committed.
      if (!more && repair.translations.size === nodes.length) {
        nodes.forEach((node, i) => { node.data = cheerio.load(repair.translations.get(blocks.length + i)!, null, false).root().text(); });
        repairedResidual = true;
      }
    }
  }
  if (done || repairedResidual) {
    const html = sanitizeBody($.html());
    const text = cheerio.load(html, null, false).root().text().trim();
    const complete = done === blocks.length && (target !== "en" || englishText(text));
    await store(articleId, row.revision, row.title, html, text, complete, [], target, shortPost ? undefined : sourceHtml, !!article);
    if (complete) {
      if (!shortPost) return result({ status: "translated", segments: done });
      const [count] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM translation_fragments
        WHERE article_id = ${articleId} AND lang = ${target} AND revision = ${row.revision} AND answer IS NOT NULL`;
      return result({ status: "translated", segments: count?.n ?? done });
    }
  }
  return result({ status: more || done ? "partial" : "failed", segments: done,
    reason: more ? "translation in progress" : alternate ? ALTERNATE_FRAGMENT_REPAIR_EXHAUSTED
      : singleRepair ? SINGLE_FRAGMENT_REPAIR_EXHAUSTED : FRAGMENT_RECOVERY_EXHAUSTED,
    ...(incremental.recoveryPending ? { recoveryPending: true } : {}) });

}

async function store(articleId: string, revision: number, title: string, html: string, text: string, complete: boolean, receiptIds: number[], target: BodyLocale, sourceHtml?: string, xArticle = false) {
  // Never over a translation of a later revision (a slow run finishing after a newer one).
  const eligibleAtCommit = await sql.begin(async (tx) => {
    const [article] = await tx<{ body_html: string | null; x_post: { text?: string } | null; x_article: { title?: string | null; text?: string | null } | null }[]>`
      SELECT body_html, x_post, x_article FROM articles WHERE id = ${articleId} AND revision = ${revision} FOR UPDATE`;
    const [eligible] = article ? await tx`
      SELECT p.article_id FROM publications p JOIN sources s ON s.id = p.source_id
      WHERE p.article_id = ${articleId} AND p.selected AND p.visibility = 'public'
        AND p.visible_after <= now() AND p.body_mode = 'full'
        AND s.site_fulltext AND s.participation_mode = 'editorial' FOR SHARE OF p, s` : [];
    if (!eligible) {
      for (const receiptId of new Set(receiptIds)) await completeReceipt(tx, receiptId);
      return false;
    }
    if (sourceHtml !== undefined) {
      const currentHtml = xArticle && article.x_article?.text ? xArticleBody(String(article.x_post?.text ?? ""), article.x_article) : article.body_html ?? "";
      if (currentHtml !== sourceHtml) html = rebaseTranslation(sourceHtml, currentHtml, html);
    }
    const changed = await tx`
      INSERT INTO translations (article_id, lang, revision, title, body_html, body_text, complete, origin)
      SELECT ${articleId}, ${target}, ${revision}, ${title}, ${html}, ${text}, ${complete}, 'model'
      FROM articles a WHERE a.id = ${articleId} AND a.revision = ${revision}
      ON CONFLICT (article_id, lang) DO UPDATE SET revision = EXCLUDED.revision, title = EXCLUDED.title, body_html = EXCLUDED.body_html,
        body_text = EXCLUDED.body_text, complete = EXCLUDED.complete, origin = 'model', created_at = now()
      WHERE translations.origin <> 'source' AND translations.revision <= EXCLUDED.revision
        AND NOT (translations.revision = EXCLUDED.revision AND translations.complete AND NOT EXCLUDED.complete)
        AND (translations.revision, translations.title, translations.body_html, translations.body_text, translations.complete, translations.origin)
          IS DISTINCT FROM (EXCLUDED.revision, EXCLUDED.title, EXCLUDED.body_html, EXCLUDED.body_text, EXCLUDED.complete, EXCLUDED.origin)
      RETURNING article_id`;
    if (changed.length) await emit("articleChanged", { id: articleId, kind: "body", reason: `${target} body translation` }, tx);
    if (target === "en" && changed.length) await syncEnglishLedger(tx, articleId);
    for (const receiptId of new Set(receiptIds)) await completeReceipt(tx, receiptId);
    return true;
  });
  if (!eligibleAtCommit) throw new TranslationEligibilityChangedError("translation eligibility changed");
}

/** A quoted post worth translating: at least a few letters beyond its links, and not already Chinese. */
function quoteTranslatable(text: string): boolean {
  const words = collapseWhitespace(text.replace(/https?:\/\/\S+/g, " "));
  return words.length >= 10 && (words.match(/\p{L}/gu) ?? []).length >= 2 && !/[一-鿿]/.test(words);
}

/**
 * The posts that selected X posts of the last `days` quote, translated once per quoted post: the
 * translation of the quoted post's own item is reused when it was collected and translated, else
 * DeepSeek (the translate model) translates it. Returns how many were stored.
 */
export async function translateQuotes(opts: { days?: number; limit?: number; budgetMs?: number } = {}): Promise<number> {
  const started = Date.now();
  const rows = await sql<{ tweet_id: string; text: string; text_hash: string | null; own_zh: string | null }[]>`
    SELECT DISTINCT ON (q.tweet_id) q.tweet_id, a.x_post->'quoted'->>'text' AS text, qt.text_hash,
      (SELECT tr.body_text FROM articles o JOIN translations tr ON tr.article_id = o.id AND tr.lang = 'zh' AND tr.revision >= o.revision
       WHERE o.identity_key = 'x:' || q.tweet_id AND tr.complete AND coalesce(tr.body_text, '') <> ''
         AND coalesce(o.x_article->>'text', '') = '') AS own_zh
    FROM publications p JOIN articles a ON a.id = p.article_id JOIN sources s ON s.id = p.source_id
    CROSS JOIN LATERAL (SELECT substring(a.x_post->'quoted'->>'url' from '/status/([0-9]+)') AS tweet_id) q
    LEFT JOIN quote_translations qt ON qt.tweet_id = q.tweet_id
    WHERE p.channel = 'x' AND p.selected AND p.visibility = 'public' AND p.visible_after <= now() AND p.body_mode = 'full'
      AND s.site_fulltext AND s.participation_mode = 'editorial'
      AND p.discovered_at > now() - make_interval(days => ${opts.days ?? 3})
      AND q.tweet_id IS NOT NULL AND coalesce(a.x_post->'quoted'->>'text', '') <> ''
    ORDER BY q.tweet_id, p.discovered_at DESC`;
  let stored = 0;
  for (const r of rows) {
    if (stored >= (opts.limit ?? 30) || Date.now() - started > (opts.budgetMs ?? 2 * 60_000) || shutdownSignal.signal.aborted) break;
    const hash = sha256(r.text);
    if (r.text_hash === hash || !quoteTranslatable(r.text)) continue;
    let zh = r.own_zh;
    let origin: "reused" | "model" = "reused";
    let receiptId: number | null = null;
    if (!zh) {
      origin = "model";
      try {
        const res = await chatJson({
          model: await modelFor("translate"), purpose: "translate_quoted", subject: `quote:${r.tweet_id}`, promptVersion: TRANSLATE_PROMPT_VERSION,
          system: SYSTEM_POST, user: JSON.stringify({ segments: [r.text] }), schema: Output, temperature: 0.2,
          maxTokens: Math.min(4000, Math.ceil(r.text.length * 1.5) + 200), timeoutMs: 120_000,
        });
        receiptId = res.receiptId;
        zh = res.data.t.length === 1 ? res.data.t[0]!.trim() : null;
      } catch (error) {
        // Switched-off calls or an exhausted budget stop the run; one unusable answer skips its post (its
        // receipt is reused next time, so a retry costs nothing).
        if (/disabled|not configured|budget/i.test((error as Error).message)) throw error;
        continue;
      }
    }
    if (!zh) continue;
    const changed = await sql.begin(async (tx) => {
      const saved = await tx`
        INSERT INTO quote_translations (tweet_id, text_hash, text_zh, origin)
        SELECT ${r.tweet_id}, ${hash}, ${zh}, ${origin}
        WHERE EXISTS (
          SELECT 1 FROM publications p JOIN articles a ON a.id = p.article_id JOIN sources s ON s.id = p.source_id
          WHERE p.channel = 'x' AND p.selected AND p.visibility = 'public' AND p.visible_after <= now()
            AND p.body_mode = 'full' AND s.site_fulltext AND s.participation_mode = 'editorial'
            AND substring(a.x_post->'quoted'->>'url' from '/status/([0-9]+)') = ${r.tweet_id}
            AND a.x_post->'quoted'->>'text' = ${r.text})
        ON CONFLICT (tweet_id) DO UPDATE SET text_hash = EXCLUDED.text_hash, text_zh = EXCLUDED.text_zh, origin = EXCLUDED.origin, created_at = now()
        WHERE (quote_translations.text_hash, quote_translations.text_zh, quote_translations.origin)
          IS DISTINCT FROM (EXCLUDED.text_hash, EXCLUDED.text_zh, EXCLUDED.origin)
        RETURNING tweet_id`;
      if (saved.length) {
        const cited = await tx<{ id: string }[]>`
          SELECT a.id FROM articles a JOIN publications p ON p.article_id = a.id
          WHERE substring(a.x_post->'quoted'->>'url' from '/status/([0-9]+)') = ${r.tweet_id}`;
        for (const { id } of cited) await emit("articleChanged", { id, kind: "body", reason: "quoted post translation" }, tx);
      }
      if (receiptId !== null) await completeReceipt(tx, receiptId);
      return saved.length > 0;
    });
    if (changed) stored += 1;
  }
  return stored;
}

/**
 * Every few minutes: selected full-text items lacking a current translation, including older items,
 * followed by the posts selected X posts quote. Stops after the time budget.
 */
export async function translatePending(opts: { limit?: number; budgetMs?: number } = {}): Promise<{ done: TranslateResult[]; quotes: number }> {
  const started = Date.now();
  const rows = await sql<{ article_id: string }[]>`
    SELECT p.article_id FROM publications p JOIN articles a ON a.id = p.article_id
    JOIN sources s ON s.id = p.source_id
    LEFT JOIN translations tr ON tr.article_id = p.article_id AND tr.lang = 'zh'
    LEFT JOIN translation_attempts attempt ON attempt.article_id = p.article_id AND attempt.revision = a.revision
      AND attempt.task_kind = 'body' AND attempt.lang = 'zh'
    WHERE p.selected AND p.visibility = 'public' AND p.body_mode = 'full' AND coalesce(a.language, '') <> 'zh'
      AND p.visible_after <= now() AND s.site_fulltext AND s.participation_mode = 'editorial'
      AND (tr.article_id IS NULL OR (tr.origin <> 'source' AND (tr.revision < a.revision OR NOT tr.complete)))
      AND NOT EXISTS (SELECT 1 FROM translation_attempts t WHERE t.article_id = p.article_id AND t.revision = a.revision
                      AND t.task_kind = 'body' AND t.lang = 'zh'
                      AND (t.outcome = 'translated' OR (t.outcome = 'skipped' AND coalesce(t.reason, '') NOT IN ('no batch translated', 'translation did not produce target-language text', 'translation did not line up')) OR t.attempts >= 3))
    ORDER BY coalesce(attempt.attempts, 0), p.discovered_at DESC LIMIT ${opts.limit ?? 30}`;
  const done: TranslateResult[] = [];
  for (const r of rows) {
    if (Date.now() - started > (opts.budgetMs ?? 4 * 60_000) || shutdownSignal.signal.aborted) break;
    let outcome: "translated" | "partial" | "skipped" | "failed";
    let reason: string | null = null;
    // The attempt is recorded against the revision actually read: when the text was revised while the
    // model was answering, the new revision still has no attempt and is translated on the next run.
    let revision: number | null = null;
    try {
      const result = await translateArticle(r.article_id);
      done.push(result);
      outcome = result.status;
      reason = result.reason ?? null;
      revision = result.revision ?? null;
    } catch (error) {
      // A deploy stops between paid fragments, never aborts a sent request. Received answers stay
      // in receipts and are reused next run; do not mark an interrupted article terminal/partial.
      if (error instanceof TranslationInterruptedError) break;
      if (error instanceof TranslationEligibilityChangedError) continue;
      const message = (error as Error).message;
      // Switched-off model calls or an exhausted budget: stop this run without counting an attempt.
      if (/disabled|not configured|budget/i.test(message)) break;
      done.push({ articleId: r.article_id, status: "skipped", reason: message.slice(0, 200) });
      outcome = "failed";
      reason = message.slice(0, 300);
    }
    await sql`
      INSERT INTO translation_attempts (article_id, revision, attempts, outcome, reason)
      SELECT ${r.article_id}, coalesce(${revision}::int, a.revision), 1, ${outcome}, ${reason} FROM articles a WHERE a.id = ${r.article_id}
      ON CONFLICT (task_kind, article_id, lang) DO UPDATE SET
        attempts = CASE WHEN translation_attempts.revision = EXCLUDED.revision THEN translation_attempts.attempts + 1 ELSE 1 END,
        revision = EXCLUDED.revision, outcome = EXCLUDED.outcome, reason = EXCLUDED.reason, updated_at = now()`;
  }
  const budgetMs = opts.budgetMs ?? 4 * 60_000;
  let quotes = 0;
  const left = budgetMs - (Date.now() - started);
  if (left > 0 && !shutdownSignal.signal.aborted) {
    try {
      quotes = await translateQuotes({ budgetMs: left });
    } catch (error) {
      if (error instanceof TranslationInterruptedError || /disabled|not configured|budget/i.test((error as Error).message)) return { done, quotes };
      throw error;
    }
  }
  return { done, quotes };
}

/** Walks all selected quoted X posts, sharing each English answer by quoted tweet ID and text hash. */
async function translateEnglishQuote(tweetId: string, text: string, markedOtherLanguage: boolean): Promise<{ text: string | null; receipts: number[] }> {
  const receipts: number[] = [];
  const parts: string[] = [];
  for (const [index, part] of plainFragments(text).entries()) {
    if (!/\p{L}/u.test(part)) { parts.push(part); continue; }
    let translated: string | null = null;
    for (const attemptTag of [undefined, "retry"] as const) {
      const answer = await chatJson({
        model: await modelFor("translate"), purpose: "translate_quoted", subject: `quote:${tweetId}:en#${index}`,
        promptVersion: TRANSLATE_EN_PROMPT_VERSION, system: SYSTEM_POST_EN,
        user: JSON.stringify({ segments: [part] }), schema: Output, temperature: 0.2,
        maxTokens: Math.min(8000, Math.ceil(part.length * 1.5) + 200), timeoutMs: 120_000, attemptTag,
      });
      receipts.push(answer.receiptId);
      const value = answer.data.t.length === 1 ? answer.data.t[0]!.trim() : "";
      if (englishText(value) && !unchangedNonEnglish(part, value, markedOtherLanguage)) { translated = value; break; }
    }
    if (!translated) return { text: null, receipts };
    parts.push(translated);
  }
  return { text: parts.join(" ").trim(), receipts };
}

export async function translateQuotesEnglish(opts: { limit?: number; budgetMs?: number } = {}): Promise<number> {
  const started = Date.now();
  const [setting] = await sql<{ tweet_id: string | null; text: string | null }[]>`
    SELECT value->>'tweetId' AS tweet_id, value->>'text' AS text FROM settings WHERE key = 'translate_quote_en_cursor'`;
  const cursor = { tweetId: setting?.tweet_id ?? "", text: setting?.text ?? "" };
  const limit = Math.max(1, Math.min(opts.limit ?? 30, 100));
  const rows = await sql<{ tweet_id: string; text: string; all_english: boolean; has_non_english: boolean;
    text_hash: string | null; text_en: string | null; own_en: string | null }[]>`
    SELECT DISTINCT ON (q.tweet_id, q.text) q.tweet_id, q.text,
      bool_and(coalesce(q.lang = 'en', false)) OVER (PARTITION BY q.tweet_id, q.text) AS all_english,
      bool_or(q.lang IS NOT NULL AND q.lang <> 'en') OVER (PARTITION BY q.tweet_id, q.text) AS has_non_english,
      qt.text_hash, qt.text_en,
      (SELECT tr.body_text FROM articles own JOIN translations tr ON tr.article_id = own.id
        AND tr.lang = 'en' AND tr.revision = own.revision AND tr.complete
       WHERE own.identity_key = 'x:' || q.tweet_id AND own.x_post->>'text' = q.text
         AND coalesce(own.x_article->>'text', '') = ''
       LIMIT 1) AS own_en
    FROM publications p JOIN articles a ON a.id = p.article_id JOIN sources s ON s.id = p.source_id
    CROSS JOIN LATERAL (SELECT substring(a.x_post->'quoted'->>'url' from '/status/([0-9]+)') AS tweet_id,
      a.x_post->'quoted'->>'text' AS text, a.x_post->'quoted'->>'lang' AS lang) q
    LEFT JOIN quote_translations_en qt ON qt.tweet_id = q.tweet_id AND qt.source_text = q.text
    WHERE p.channel = 'x' AND p.selected AND p.visibility = 'public' AND p.visible_after <= now() AND p.body_mode = 'full'
      AND s.site_fulltext AND s.participation_mode = 'editorial'
      AND (q.tweet_id, q.text) > (${cursor.tweetId}, ${cursor.text}) AND q.text IS NOT NULL AND q.text <> ''
    ORDER BY q.tweet_id, q.text, p.discovered_at DESC LIMIT ${limit}`;
  let stored = 0;
  let last = cursor;
  for (const row of rows) {
    if (Date.now() - started > (opts.budgetMs ?? 4 * 60_000) || shutdownSignal.signal.aborted) break;
    const hash = sha256(row.text);
    if (row.text_hash !== hash || !englishText(row.text_en ?? "")
      || unchangedNonEnglish(row.text, row.text_en, row.has_non_english)) {
      if (!(row.all_english && englishText(row.text)) && !isEmptyOrLinkOnly(row.text)) {
        let en = row.own_en && englishText(row.own_en)
          && !unchangedNonEnglish(row.text, row.own_en, row.has_non_english) ? row.own_en : null;
        let receiptIds: number[] = [];
        if (!en) {
          const answer = await translateEnglishQuote(row.tweet_id, row.text, row.has_non_english);
          en = answer.text;
          receiptIds = answer.receipts;
        }
        if (unchangedNonEnglish(row.text, en, row.has_non_english)) en = null;
        if (en) {
          const changed = await sql.begin(async (tx) => {
            const saved = await tx`
              INSERT INTO quote_translations_en (tweet_id, text_hash, source_text, text_en, origin)
              SELECT ${row.tweet_id}, ${hash}, ${row.text}, ${en}, ${row.own_en === en ? "reused" : "model"}
              WHERE EXISTS (
                SELECT 1 FROM publications p JOIN articles a ON a.id = p.article_id JOIN sources s ON s.id = p.source_id
                WHERE p.channel = 'x' AND p.selected AND p.visibility = 'public' AND p.visible_after <= now() AND p.body_mode = 'full'
                  AND s.site_fulltext AND s.participation_mode = 'editorial'
                  AND substring(a.x_post->'quoted'->>'url' from '/status/([0-9]+)') = ${row.tweet_id}
                  AND a.x_post->'quoted'->>'text' = ${row.text})
              ON CONFLICT (tweet_id, text_hash) DO UPDATE SET source_text = EXCLUDED.source_text,
                text_en = EXCLUDED.text_en, origin = EXCLUDED.origin, created_at = now()
              WHERE (quote_translations_en.source_text, quote_translations_en.text_en, quote_translations_en.origin)
                IS DISTINCT FROM (EXCLUDED.source_text, EXCLUDED.text_en, EXCLUDED.origin)
              RETURNING tweet_id`;
            if (saved.length) {
              const cited = await tx<{ id: string }[]>`
                SELECT a.id FROM articles a JOIN publications p ON p.article_id = a.id
                WHERE substring(a.x_post->'quoted'->>'url' from '/status/([0-9]+)') = ${row.tweet_id}
                  AND a.x_post->'quoted'->>'text' = ${row.text}`;
              for (const { id } of cited) {
                await syncEnglishLedger(tx, id);
                await emit("articleChanged", { id, kind: "body", reason: "en quoted post translation" }, tx);
              }
            }
            for (const receiptId of new Set(receiptIds)) await completeReceipt(tx, receiptId);
            return saved.length > 0;
          });
          if (changed) stored += 1;
        } else if (receiptIds.length) await completeTranslationReceipts(receiptIds);
      }
    }
    last = { tweetId: row.tweet_id, text: row.text };
    await sql`INSERT INTO settings (key, value) VALUES ('translate_quote_en_cursor', ${sql.json(last)})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  }
  if (rows.length < limit && (rows.length === 0 || (last.tweetId === rows.at(-1)!.tweet_id && last.text === rows.at(-1)!.text))) {
    await sql`INSERT INTO settings (key, value) VALUES ('translate_quote_en_cursor', ${sql.json({ tweetId: "", text: "" })})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  }
  return stored;
}

/** Walks the entire selected history in stable ID order; the saved cursor survives worker restarts. */
export async function translatePendingEnglish(opts: { limit?: number; budgetMs?: number } = {}): Promise<{ done: TranslateResult[]; cursor: string; quotes: number }> {
  const started = Date.now();
  const [setting] = await sql<{ cursor: string | null }[]>`
    SELECT value->>'cursor' AS cursor FROM settings WHERE key = 'translate_en_cursor'`;
  const cursor = setting?.cursor ?? "";
  const limit = Math.max(1, Math.min(opts.limit ?? 20, 100));
  const rows = await sql<{ article_id: string }[]>`
    SELECT p.article_id FROM publications p JOIN articles a ON a.id = p.article_id JOIN sources s ON s.id = p.source_id
    LEFT JOIN translations tr ON tr.article_id = p.article_id AND tr.lang = 'en'
    WHERE p.article_id > ${cursor} AND p.selected AND p.visibility = 'public' AND p.visible_after <= now() AND p.body_mode = 'full'
      AND s.site_fulltext AND s.participation_mode = 'editorial'
      AND (coalesce(a.language, '') <> 'en' OR coalesce(a.body_text, '') ~ '[一-鿿ぁ-ゟ゠-ヿ가-힣]'
           OR coalesce(a.x_post->>'text', '') ~ '[一-鿿ぁ-ゟ゠-ヿ가-힣]'
           OR coalesce(a.body_html, '') ~ '[一-鿿ぁ-ゟ゠-ヿ가-힣]')
      AND (a.body_html IS NOT NULL OR (p.channel = 'x' AND a.x_post IS NOT NULL))
      AND (tr.article_id IS NULL OR tr.revision < a.revision OR NOT tr.complete)
    ORDER BY p.article_id LIMIT ${limit}`;
  const done: TranslateResult[] = [];
  let last = cursor;
  for (const row of rows) {
    if (Date.now() - started > (opts.budgetMs ?? 4 * 60_000) || shutdownSignal.signal.aborted) break;
    try {
      done.push(await translateArticle(row.article_id, "en"));
    } catch (error) {
      if (error instanceof TranslationInterruptedError || /disabled|not configured|budget/i.test((error as Error).message)) break;
      done.push({ articleId: row.article_id, status: "skipped", reason: (error as Error).message.slice(0, 200) });
    }
    last = row.article_id;
    await sql`INSERT INTO settings (key, value) VALUES ('translate_en_cursor', ${sql.json({ cursor: last })})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  }
  if (rows.length < limit && last === (rows.at(-1)?.article_id ?? cursor)) {
    last = "";
    await sql`INSERT INTO settings (key, value) VALUES ('translate_en_cursor', ${sql.json({ cursor: last })})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  }
  const left = (opts.budgetMs ?? 4 * 60_000) - (Date.now() - started);
  let quotes = 0;
  if (left > 0 && !shutdownSignal.signal.aborted) {
    try {
      quotes = await translateQuotesEnglish({ budgetMs: left });
    } catch (error) {
      if (!/disabled|not configured|budget/i.test((error as Error).message)) throw error;
    }
  }
  return { done, cursor: last, quotes };
}
