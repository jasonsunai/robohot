import { z } from "zod";
import { sql } from "../db.ts";
import { chatJson } from "../providers/llm.ts";
import { completeReceipt } from "../providers/receipts.ts";
import { modelFor } from "./models.ts";
import { promptText, promptVersion } from "./prompts.ts";
import { storyEnglishHash, storyEnglishInput, validEnglishStoryCopy, type StoryEnglishCopy } from "../publication/story-localizations.ts";
import { englishGlossaryPrompt, englishGlossaryVersion } from "./english-glossary.ts";

const Schema = z.object({ title: z.string(), summary: z.string().nullable(), digest: z.string().nullable() });
const system = `${promptText("localize-story")}\n${englishGlossaryPrompt}`;
const version = `${promptVersion("localize-story")}:names-${englishGlossaryVersion}`;
const english = (s: string) => /[A-Za-z]{2}/.test(s) && !/[一-鿿ぁ-ゟ゠-ヿ가-힣]/u.test(s);

export async function localizeStory(storyId: number): Promise<"ready" | "source" | "model" | "stale" | "needs_human_review" | "not_found" | "invalid"> {
  const input = await storyEnglishInput(storyId);
  if (!input) return "not_found";
  const hash = storyEnglishHash(input);
  const [saved] = await sql<(StoryEnglishCopy & { display_hash: string; origin: string })[]>`
    SELECT title, summary, digest, display_hash, origin FROM story_localizations WHERE story_id = ${storyId} AND lang = 'en'`;
  if (saved?.display_hash === hash && validEnglishStoryCopy(input, saved)) return "ready";
  if (saved?.origin === "manual") return "needs_human_review";
  const reuse = [input.title, input.summary, input.digest].every((s) => !s || english(s));
  let answer = reuse ? null : await chatJson({
    model: await modelFor("translate"), purpose: "localize_story", subject: `story:${storyId}:en:${hash}`,
    promptVersion: version, system,
    user: JSON.stringify({ title: input.title, summary: input.summary, digest: input.digest }),
    schema: Schema, temperature: 0.1, maxTokens: 2400, timeoutMs: 120_000,
  });
  let copy: StoryEnglishCopy = reuse
    ? { title: input.title, summary: input.summary, digest: input.digest }
    : { title: answer!.data.title.trim(), summary: answer!.data.summary?.trim() || null, digest: answer!.data.digest?.trim() || null };
  if (answer && !validEnglishStoryCopy(input, copy)) {
    await completeReceipt(sql, answer.receiptId);
    answer = await chatJson({
      model: await modelFor("translate"), purpose: "localize_story", subject: `story:${storyId}:en:${hash}:correction`,
      promptVersion: `${version}:english-only-correction-v1`,
      system: `${system}\nThe previous answer failed English validation. Translate every remaining non-English name, citation and parenthetical phrase into English or romanization. Preserve null source fields as null. Return exactly title, summary and digest, with no Chinese characters.`,
      user: JSON.stringify({ title: input.title, summary: input.summary, digest: input.digest, previous: copy }),
      schema: Schema, temperature: 0.1, maxTokens: 2400, timeoutMs: 120_000,
    });
    copy = { title: answer.data.title.trim(), summary: answer.data.summary?.trim() || null, digest: answer.data.digest?.trim() || null };
  }
  if (!validEnglishStoryCopy(input, copy)) {
    if (answer) await completeReceipt(sql, answer.receiptId);
    return "invalid";
  }
  return sql.begin(async (tx) => {
    await tx`SELECT id FROM stories WHERE id = ${storyId} FOR SHARE`;
    const current = await storyEnglishInput(storyId, new Date(), tx);
    if (!current || storyEnglishHash(current) !== hash) {
      if (answer) await completeReceipt(tx, answer.receiptId);
      return "stale";
    }
    const written = await tx`
      INSERT INTO story_localizations (story_id, lang, title, summary, digest, story_version, digest_inputs_hash, display_hash, origin)
      VALUES (${storyId}, 'en', ${copy.title}, ${copy.summary}, ${copy.digest}, ${input.version}, ${input.digestInputsHash}, ${hash}, ${reuse ? "source" : "model"})
      ON CONFLICT (story_id, lang) DO UPDATE SET title = EXCLUDED.title, summary = EXCLUDED.summary,
        digest = EXCLUDED.digest, story_version = EXCLUDED.story_version,
        digest_inputs_hash = EXCLUDED.digest_inputs_hash, display_hash = EXCLUDED.display_hash,
        origin = EXCLUDED.origin, updated_at = now()
      WHERE story_localizations.origin <> 'manual' RETURNING story_id`;
    if (answer) await completeReceipt(tx, answer.receiptId);
    return written.length ? (reuse ? "source" : "model") : "needs_human_review";
  });
}
