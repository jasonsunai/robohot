import assert from "node:assert/strict";
import { test } from "node:test";
import { englishCopyState, publicationCopyHash, unchangedNonEnglish, type PublicationCopyInput } from "../packages/backend/src/publication/localizations.ts";

const input: PublicationCopyInput = {
  articleRevision: 2, publicationRevision: 3, title: "新的中文标题", originalTitle: "Original title",
  summary: "一段摘要", reason: "值得关注", sourceTitle: "Original title", sourceExcerpt: "Source summary",
  sourceLanguage: "en", visibility: "public", bodyMode: "full",
};

test("English copy is ready only for the exact published revision and nonempty fields", () => {
  const saved = { title: "New headline", summary: "A summary", reason: "Why it matters", origin: "model" as const, inputHash: publicationCopyHash(input) };
  assert.equal(englishCopyState(input, saved).status, "ready");
  assert.equal(englishCopyState({ ...input, title: "更正标题" }, saved).status, "stale");
  assert.equal(englishCopyState(input, { ...saved, summary: null }).status, "pending");
  assert.equal(englishCopyState(input, { ...saved, origin: "manual", inputHash: "old" }).status, "needs_human_review");
  assert.equal(englishCopyState(input, { ...saved, title: "仍是中文标题", origin: "manual" }).status, "needs_human_review");
  assert.equal(englishCopyState(input, { ...saved, summary: "中文摘要", origin: "manual" }).status, "needs_human_review");
  assert.equal(englishCopyState(input, { ...saved, reason: "中文理由" }).status, "pending");
});

test("structurally empty summary and reason require no invented English copy", () => {
  const post = { ...input, summary: null, reason: null };
  assert.equal(englishCopyState(post, { title: "Link post", summary: null, reason: null, origin: "source", inputHash: publicationCopyHash(post) }).status, "ready");
  assert.equal(englishCopyState(post, { title: "Link post", summary: "Invented English summary", reason: null,
    origin: "manual", inputHash: publicationCopyHash(post) }).status, "needs_human_review");
});

test("an unchanged Latin-language answer is not accepted as an English translation", () => {
  assert.equal(unchangedNonEnglish("Hola robots", "Hola robots", true), true);
  assert.equal(unchangedNonEnglish("Hola robots", "Hola  robots", true), true);
  assert.equal(unchangedNonEnglish("Hola robots", "Hello robots", true), false);
  assert.equal(unchangedNonEnglish("Hello robots", "Hello robots", false), false);
  assert.equal(unchangedNonEnglish("Hola robots", null, true), false);
});

test("public readiness accepts unchanged neutral fields with the current source hash", () => {
  for (const title of ["／", "🎃", "3C"]) {
    const post = { ...input, title, summary:"🤝", reason:null };
    const saved = { title, summary:"🤝", reason:null, origin:"model" as const, inputHash:publicationCopyHash(post) };
    assert.equal(englishCopyState(post, saved).status, "ready");
    assert.equal(englishCopyState(post, { ...saved, summary:"🔥" }).status, "pending");
    assert.equal(englishCopyState(post, { ...saved, title:"中文" }).status, "pending");
  }
});
