import { sql, type Db } from "../db.ts";
import { sha256, stableJson } from "../lib/ids.ts";
import { storyTexts } from "./story-text.ts";
import { evidenceCondition, storyReportCondition } from "./scope.ts";
import { englishText } from "./localizations.ts";

export interface StoryEnglishInput {
  id: number;
  publicId: string;
  version: number;
  title: string;
  summary: string | null;
  digest: string | null;
  latestArticleId: string;
  latestTitle: string;
  digestInputsHash: string | null;
  memberHash: string;
}

export const storyEnglishHash = (input: StoryEnglishInput) => sha256(stableJson(input));

export async function storyEnglishInputs(storyIds: number[], now = new Date(), db: Db = sql): Promise<Map<number, StoryEnglishInput>> {
  if (!storyIds.length) return new Map();
  const rows = await db<{ id: number; public_id: string; version: number; title: string; inputs_hash: string | null }[]>`
    SELECT s.id, s.public_id::text, s.version, s.title, d.inputs_hash
    FROM stories s LEFT JOIN LATERAL (
      SELECT inputs_hash FROM story_digests WHERE story_id = s.id ORDER BY version DESC LIMIT 1
    ) d ON true WHERE s.id = ANY(${storyIds}::bigint[]) AND s.merged_into IS NULL`;
  const texts = await storyTexts(storyIds, now, db);
  const members = await db<{ story_id: number; article_id: string; article_revision: number; publication_revision: number; title: string; summary: string | null; role: string }[]>`
    SELECT f.story_id, p.article_id, a.revision AS article_revision, p.revision AS publication_revision,
      p.title, p.summary, fa.role
    FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id
    JOIN publications p ON p.article_id = fa.article_id JOIN articles a ON a.id = p.article_id
    JOIN sources s ON s.id = p.source_id
    WHERE f.story_id = ANY(${storyIds}::bigint[]) AND ${evidenceCondition()} AND ${storyReportCondition(now)}
    ORDER BY f.story_id, p.article_id, fa.role`;
  const byStory = new Map<number, Array<Omit<typeof members[number], "story_id">>>();
  for (const { story_id, ...member } of members) {
    const id = Number(story_id);
    if (!byStory.has(id)) byStory.set(id, []);
    byStory.get(id)!.push(member);
  }
  const inputs = new Map<number, StoryEnglishInput>();
  for (const row of rows) {
    const id = Number(row.id), text = texts.get(id);
    if (!text?.latest) continue;
    inputs.set(id, {
      id, publicId: row.public_id, version: row.version, title: row.title,
      summary: text.summary, digest: text.digest,
      latestArticleId: text.latest.id, latestTitle: text.latest.title,
      digestInputsHash: text.digest ? row.inputs_hash : null,
      memberHash: sha256(stableJson(byStory.get(id) ?? [])),
    });
  }
  return inputs;
}

export async function storyEnglishInput(storyId: number, now = new Date(), db: Db = sql): Promise<StoryEnglishInput | null> {
  return (await storyEnglishInputs([storyId], now, db)).get(storyId) ?? null;
}

export interface StoryEnglishCopy { title: string; summary: string | null; digest: string | null }
export type StoryEnglishState = { status: "ready"; copy: StoryEnglishCopy } | { status: "pending" | "stale" | "needs_human_review" | "not_found" };

export function validEnglishStoryCopy(input: StoryEnglishInput, saved: StoryEnglishCopy): boolean {
  const matches = (source: string | null, translated: string | null) =>
    source?.trim() ? !!translated?.trim() && englishText(translated) : !translated?.trim();
  return englishText(saved.title) && saved.title.length <= 300
    && matches(input.summary, saved.summary) && matches(input.digest, saved.digest);
}

export async function loadEnglishStories(storyIds: number[], db: Db = sql, now = new Date()): Promise<Map<number, StoryEnglishState>> {
  if (!storyIds.length) return new Map();
  const inputs = await storyEnglishInputs(storyIds, now, db);
  const rows = await db<(StoryEnglishCopy & { story_id: number; story_version: number; digest_inputs_hash: string | null; display_hash: string; origin: string })[]>`
    SELECT story_id, title, summary, digest, story_version, digest_inputs_hash, display_hash, origin
    FROM story_localizations WHERE story_id = ANY(${storyIds}::bigint[]) AND lang = 'en'`;
  const savedByStory = new Map(rows.map((row) => [Number(row.story_id), row]));
  const states = new Map<number, StoryEnglishState>();
  for (const id of storyIds) {
    const input = inputs.get(id), saved = savedByStory.get(id);
    if (!input) states.set(id, { status: "not_found" });
    else if (!saved) states.set(id, { status: "pending" });
    else if (saved.story_version !== input.version || saved.digest_inputs_hash !== input.digestInputsHash || saved.display_hash !== storyEnglishHash(input)) {
      states.set(id, { status: saved.origin === "manual" ? "needs_human_review" : "stale" });
    } else if (!validEnglishStoryCopy(input, saved)) {
      states.set(id, { status: saved.origin === "manual" ? "needs_human_review" : "pending" });
    } else states.set(id, { status: "ready", copy: { title: saved.title, summary: saved.summary, digest: saved.digest } });
  }
  return states;
}

export async function loadEnglishStory(storyId: number, db: Db = sql, now = new Date()): Promise<StoryEnglishState> {
  return (await loadEnglishStories([storyId], db, now)).get(storyId)!;
}
