// Translate the issue's saved JSON in place. Its article citations remain the original frozen text.
import { z } from "zod";
import { sql } from "../db.ts";
import { chatJson } from "../providers/llm.ts";
import { completeReceipt } from "../providers/receipts.ts";
import { shutdownSignal } from "../jobs/queue.ts";
import { modelFor } from "./models.ts";
import { promptText, promptVersion } from "./prompts.ts";
import { reportEnglishHash, reportEnglishInput, reportTexts, validEnglishReportContent } from "../publication/report-localizations.ts";
import { englishGlossaryPrompt, englishGlossaryVersion } from "./english-glossary.ts";
export { reportTexts } from "../publication/report-localizations.ts";

const Schema = z.object({ t: z.array(z.string()) });
const system = `${promptText("localize-report")}\n${englishGlossaryPrompt}`;
const version = `${promptVersion("localize-report")}:names-${englishGlossaryVersion}`;
const english = (s: string) => /[A-Za-z]{2}/.test(s) && !/[一-鿿ぁ-ゟ゠-ヿ가-힣]/u.test(s);
type Text = ReturnType<typeof reportTexts>[number];
type Path = Text["path"];

function replaceAt(root: Record<string, unknown>, path: Path, text: string) {
  let value: any = root;
  for (const part of path.slice(0, -1)) value = value[part];
  value[path.at(-1)!] = text;
}

function batches(items: Text[], maxChars = 3000): Text[][] {
  const out: Text[][] = [];
  let batch: Text[] = [];
  let chars = 0;
  for (const item of items) {
    if (batch.length && chars + item.value.length > maxChars) { out.push(batch); batch = []; chars = 0; }
    batch.push(item); chars += item.value.length;
  }
  if (batch.length) out.push(batch);
  return out;
}

export async function localizeReport(id: number): Promise<"ready" | "source" | "model" | "stale" | "needs_human_review" | "not_found" | "invalid"> {
  const input = await reportEnglishInput(id);
  if (!input) return "not_found";
  if (input.unavailableCitations.length) return "needs_human_review";
  const hash = reportEnglishHash(input);
  const [saved] = await sql<{ source_hash: string; origin: string; content: Record<string, unknown> }[]>`
    SELECT source_hash, origin, content FROM report_localizations WHERE report_id = ${id} AND lang = 'en'`;
  if (saved?.source_hash === hash && validEnglishReportContent(input.content, saved.content)) return "ready";
  if (saved?.origin === "manual") return "needs_human_review";
  const translated = structuredClone(input.content);
  const pending = reportTexts(translated).filter((item) => /\p{L}/u.test(item.value) && !english(item.value));
  const receiptIds: number[] = [];
  let batchIndex = 0;
  for (const batch of batches(pending)) {
    const res = await chatJson({
      model: await modelFor("translate"), purpose: "localize_report", subject: `report:${id}@${input.revision}:en#${batchIndex++}`,
      promptVersion: version, system, user: JSON.stringify({ texts: batch.map((item) => item.value) }),
      schema: Schema, temperature: 0.1, maxTokens: 6500, timeoutMs: 180_000,
    });
    receiptIds.push(res.receiptId);
    if (res.data.t.length !== batch.length || res.data.t.some((s) => !english(s))) {
      for (const receiptId of receiptIds) await completeReceipt(sql, receiptId);
      return "invalid";
    }
    batch.forEach((item, index) => replaceAt(translated, item.path, res.data.t[index]!.trim()));
  }
  return sql.begin(async (tx) => {
    await tx`SELECT id FROM reports WHERE id = ${id} FOR SHARE`;
    const current = await reportEnglishInput(id, tx);
    if (!current || reportEnglishHash(current) !== hash || current.unavailableCitations.length) {
      for (const receiptId of receiptIds) await completeReceipt(tx, receiptId);
      return "stale";
    }
    const written = await tx`
      INSERT INTO report_localizations (report_id, lang, report_revision, source_hash, content, origin)
      VALUES (${id}, 'en', ${input.revision}, ${hash}, ${tx.json(translated as never)}, ${pending.length ? "model" : "source"})
      ON CONFLICT (report_id, lang) DO UPDATE SET report_revision = EXCLUDED.report_revision,
        source_hash = EXCLUDED.source_hash, content = EXCLUDED.content, origin = EXCLUDED.origin, updated_at = now()
      WHERE report_localizations.origin <> 'manual' RETURNING report_id`;
    for (const receiptId of receiptIds) await completeReceipt(tx, receiptId);
    return written.length ? (pending.length ? "model" : "source") : "needs_human_review";
  });
}

export async function localizeReportsScheduled(limit = 20) {
  const [setting] = await sql<{ after: number | null }[]>`
    SELECT (value->>'after')::bigint AS after FROM settings WHERE key = 'localize_report_en_cursor'`;
  const rows = await sql<{ id: number }[]>`SELECT id FROM reports WHERE id > ${setting?.after ?? 0} ORDER BY id LIMIT ${limit}`;
  let after = setting?.after ?? 0;
  const outcomes: Array<{ id: number; status: string }> = [];
  for (const row of rows) {
    if (shutdownSignal.signal.aborted) break;
    try { outcomes.push({ id: row.id, status: await localizeReport(row.id) }); }
    catch (error) {
      if (/disabled|not configured|budget/i.test((error as Error).message)) break;
      outcomes.push({ id: row.id, status: "failed" });
    }
    after = row.id;
    await sql`INSERT INTO settings (key, value) VALUES ('localize_report_en_cursor', ${sql.json({ after })})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  }
  if (rows.length < limit && after === (rows.at(-1)?.id ?? after)) {
    after = 0;
    await sql`INSERT INTO settings (key, value) VALUES ('localize_report_en_cursor', ${sql.json({ after })})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  }
  return { after, outcomes };
}
