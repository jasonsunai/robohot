// Textless and link-only posts keep their own text and media instead of model-written copy.
import { collapseWhitespace } from "../lib/text.ts";
import { textToHtml } from "./sanitize.ts";

export const isEmptyOrLinkOnly = (text: string) => !text.replace(/https?:\/\/\S+/giu, "").trim();

/** Render the saved X Article together with the post's own introduction. */
export function xArticleBody(postText: string, article: { title?: string | null; text?: string | null }): string {
  const intro = postText.replace(/https?:\/\/(?:www\.)?(?:x|twitter)\.com\/i\/article\/\d+/gi, "").trim();
  return textToHtml([intro, article.title ? `# ${article.title}` : "", article.text ?? ""].filter(Boolean).join("\n\n"));
}

/** A fetched long article supplies real material; otherwise there is nothing here to translate. */
export function originalPostCopy(post: { text?: unknown } | null | undefined, url: string, article?: { text?: string } | null): { title: string; summary: string | null } | null {
  if (!post || article?.text?.trim()) return null;
  const text = String(post.text ?? "");
  if (!isEmptyOrLinkOnly(text)) return null;
  return { title: collapseWhitespace(text) || url, summary: text.trim() ? text : null };
}
