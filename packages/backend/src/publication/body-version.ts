import type { BodyTranslation } from "@aihot/contracts/site";
import type { Db } from "../db.ts";
import { sourceBodyIsEnglish } from "./localizations.ts";

/** Body choice is independent of navigation/copy language. Other source languages use the edition. */
export function translatedBodyLanguage(language: string | null, text: string, edition: "zh" | "en"): "zh" | "en" {
  if (language === "zh" || (!language && /[一-鿿]/u.test(text))) return "en";
  if (sourceBodyIsEnglish(language, text)) return "zh";
  return edition;
}

export async function bodyTranslationState(db: Db, articleId: string, revision: number,
  language: "zh" | "en", ready: boolean, partial: boolean): Promise<BodyTranslation> {
  if (ready) return { language, status: "ready" };
  const [attempt] = await db<{ outcome: string; attempts: number; error_count: number }[]>`
    SELECT outcome, attempts, error_count FROM translation_attempts
    WHERE task_kind = 'body' AND article_id = ${articleId} AND lang = ${language} AND revision = ${revision}`;
  const failed = attempt?.outcome === "failed" && (attempt.attempts >= 3 || attempt.error_count >= 3);
  return { language, status: failed ? "failed" : partial ? "partial" : "pending" };
}
