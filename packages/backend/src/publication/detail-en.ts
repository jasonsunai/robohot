import { bodyTranslationState, translatedBodyLanguage } from "./body-version.ts";
// English item detail from one repeatable-read public snapshot. Missing or stale English copy never
// falls back to the Chinese publication, and unselected bodies stay behind the original mode.
import type { EnglishItemDetail } from "@aihot/contracts/site";
import { POLICY } from "@aihot/site";
import { withOutline } from "./detail.ts";
import { englishFeedItems } from "./feed-localizations.ts";
import { sql } from "../db.ts";
import { sha256 } from "../lib/ids.ts";
import { stripTagMarkup } from "../lib/text.ts";
import { textToHtml } from "../content/sanitize.ts";
import { isEmptyOrLinkOnly, xArticleBody } from "../content/posts.ts";
import { bodyToMarkdown } from "../content/markdown.ts";
import { proxyBodyImages } from "../media/imgproxy.ts";
import { ITEM_COLUMNS, ITEM_FROM, toFeedItemSummary, showsPost, xView, type ItemRow } from "./items.ts";
import { hasItemPage, publicSourceName } from "./rules.ts";
import { siteUrl } from "./links.ts";
import { englishItemState, englishText, sourceBodyIsEnglish, unchangedNonEnglish } from "./localizations.ts";
import { loadEnglishStoryDetail } from "./story-detail-en.ts";
import { topicBrowseLinks, topicMembership } from "./topics.ts";
import { selectedCondition } from "./scope.ts";

interface Row extends ItemRow {
  body_html: string | null;
  body_text: string | null;
  article_revision: number;
  zh_html: string | null;
  zh_complete: boolean | null;
  en_html: string | null;
  en_complete: boolean | null;
  topics: string[];
}

const ENGLISH_TOPIC_NAMES = new Map(topicBrowseLinks("en").map((topic) => [topic.slug, topic.name]));

export async function loadEnglishItemDetail(id: string, originalMode = false, now = new Date(), feedImageSeconds: number | null = null, translatedMode = false): Promise<EnglishItemDetail | null> {
  return sql.begin(async (tx) => {
    await tx`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
    const state = await englishItemState(id, now, tx);
    if (state.status !== "ready") return null;
    const [row] = await tx<Row[]>`
      SELECT ${ITEM_COLUMNS}, a.body_html, a.body_text, a.revision AS article_revision,
        ${topicMembership()} AS topics,
        en.body_html AS en_html, en.complete AS en_complete, tr.body_html AS zh_html, tr.complete AS zh_complete
      ${ITEM_FROM}
      LEFT JOIN translations en ON en.article_id = a.id AND en.lang = 'en' AND en.revision = a.revision
      WHERE p.article_id = ${id}`;
    if (!row || !hasItemPage({ visibility: row.visibility, sourceMode: row.source_mode })) return null;
    const editorial = row.visibility !== "summary-only";
    const sourceText = String(row.x_article?.text ? row.body_text ?? row.x_article.text : row.x_post?.text ?? row.body_text ?? stripTagMarkup(row.body_html ?? "", ""));
    const sourceHtml = showsPost(row) ? (row.x_article?.text ? xArticleBody(String(row.x_post?.text ?? ""), row.x_article) : sourceText.trim() ? textToHtml(sourceText) : null) : row.body_html;
    const hasOriginalBody = editorial && row.body_mode === "full" && row.site_fulltext && (!POLICY.selectedFulltextOnly || row.selected);
    const mayShowBody = hasOriginalBody && (row.selected || originalMode);
    const target = translatedBodyLanguage(row.language, sourceText, "en");
    let complete = true;
    let html: string | null = null;
    let kind: "original" | "translation" | null = null;
    if (mayShowBody) {
      if (!originalMode && translatedMode && target === "zh") {
        html = row.zh_html; kind = html ? "translation" : null; complete = !!row.zh_complete;
      } else if (originalMode || (!translatedMode && sourceBodyIsEnglish(row.language, sourceText, sourceHtml ?? ""))) {
        html = sourceHtml;
        kind = html ? "original" : null;
      } else if (row.selected && row.en_complete && row.en_html
        && englishText(stripTagMarkup(row.en_html, ""))
        && !unchangedNonEnglish(sourceText, stripTagMarkup(row.en_html, ""), !!row.language && row.language !== "en")) {
        html = row.en_html;
        kind = "translation";
      }
    }
    if (!html) complete = false;
    const bodyTranslation = mayShowBody && sourceHtml ? await bodyTranslationState(tx, id, row.article_revision, target,
      target === "en" ? !!row.en_complete && !!row.en_html && englishText(stripTagMarkup(row.en_html, "")) : !!row.zh_complete && !!row.zh_html,
      target === "en" ? !!row.en_html : !!row.zh_html) : undefined;
    const post = editorial && mayShowBody && showsPost(row) ? xView(row, false, true) : null;
    let englishQuote = post?.quoted ?? null;
    if (englishQuote && !originalMode && !isEmptyOrLinkOnly(englishQuote.text)) {
      const tweetId = /\/status\/(\d+)/.exec(englishQuote.url)?.[1];
      const [saved] = tweetId ? await tx<{ text_hash: string; text_en: string }[]>`
        SELECT text_hash, text_en FROM quote_translations_en
        WHERE tweet_id = ${tweetId} AND source_text = ${englishQuote.text}` : [];
      const [languages] = tweetId ? await tx<{ all_english: boolean; has_non_english: boolean }[]>`
        SELECT bool_and(coalesce(a.x_post->'quoted'->>'lang' = 'en', false)) AS all_english,
          bool_or(a.x_post->'quoted'->>'lang' IS NOT NULL AND a.x_post->'quoted'->>'lang' <> 'en') AS has_non_english
        FROM publications p JOIN articles a ON a.id = p.article_id JOIN sources s ON s.id = p.source_id
        WHERE p.channel = 'x' AND ${selectedCondition(now)} AND p.body_mode = 'full'
          AND s.site_fulltext AND s.participation_mode = 'editorial'
          AND substring(a.x_post->'quoted'->>'url' from '/status/([0-9]+)') = ${tweetId}
          AND a.x_post->'quoted'->>'text' = ${englishQuote.text}` : [];
      if (saved?.text_hash === sha256(englishQuote.text) && sourceBodyIsEnglish("en", saved.text_en)
        && !unchangedNonEnglish(englishQuote.text, saved.text_en, !!languages?.has_non_english)) {
        englishQuote = { ...englishQuote, text: saved.text_en, translation: null };
      } else if (!(languages?.all_english && sourceBodyIsEnglish("en", englishQuote.text))) {
        englishQuote = null;
      }
    }
    const x = post ? (({ text: _text, translation: _translation, ...media }) => ({
      ...media,
      media: media.media.map((item) => ({ ...item,
        alt: originalMode || !item.alt || sourceBodyIsEnglish("en", item.alt)
          ? item.alt : item.kind === "video" ? "Post video" : "Post image" })),
      quoted: englishQuote ? { ...englishQuote, translation: null } : null,
    }))(post) : null;
    const related: Array<{ id: number; public_id: string }> = editorial ? await tx`
      SELECT DISTINCT st.id, st.public_id::text
      FROM fact_articles fa JOIN facts f ON f.id = fa.fact_id JOIN stories st ON st.id = f.story_id
      WHERE fa.article_id = ${id} AND fa.role <> 'mention' AND st.merged_into IS NULL
      ORDER BY st.id LIMIT 6` : [];
    const readyStories = [];
    for (const candidate of related) {
      const story = await loadEnglishStoryDetail(candidate.id, now, tx);
      if (story) readyStories.push({ publicId: candidate.public_id, title: story.title });
    }
    const story = readyStories.find((candidate) => candidate.publicId === row.story_public_id) ?? null;
    const reading = html ? withOutline(proxyBodyImages(html, feedImageSeconds !== null, feedImageSeconds ?? undefined)) : { html: null, outline: [] };
    const feed = (await englishFeedItems([toFeedItemSummary(row)], now, tx)).get(id)!;
    return {
      ...(bodyTranslation ? { bodyVersion: originalMode ? "original" as const : translatedMode || kind !== "original" ? "translation" as const : "original" as const, bodyTranslation } : {}),
      display: { timelineAt: row.timeline_at.toISOString(), category: feed.category, tags: feed.tags,
        score: feed.score, author: null, outline: reading.outline, group: null, sameEvent: feed.sameEvent },
      id, channel: row.channel, title: state.copy.title, summary: state.copy.summary,
      reason: editorial && row.selected && row.seat ? state.copy.reason : null,
      source: { name: publicSourceName(row.source_name) }, links: { original: row.url },
      publishedAt: row.published_at?.toISOString() ?? null, discoveredAt: row.discovered_at.toISOString(),
      selected: editorial && row.selected, readingMode: hasOriginalBody ? "full" : "summary-only",
      body: mayShowBody ? { html: reading.html, kind, complete } : null,
      bodyLanguage: html ? (originalMode ? "original" : translatedMode ? target : "en") : null,
      indexable: editorial && row.indexable && !originalMode,
      x, story, relatedStories: readyStories.filter((candidate) => candidate.publicId !== story?.publicId),
      topics: editorial ? row.topics.flatMap((slug) => {
        const name = ENGLISH_TOPIC_NAMES.get(slug);
        return name ? [{ slug, name }] : [];
      }) : [],
    } satisfies EnglishItemDetail;
  });
}

/** Download exactly the English edition's permitted text, with no Chinese fallback. */
export async function exportEnglishMarkdown(id: string): Promise<{ filename: string; body: string } | null> {
  const item = await loadEnglishItemDetail(id);
  if (!item) return null;
  const lines = [
    `# ${item.title}`, "",
    `- Source: ${item.source.name}`,
    `- ${item.publishedAt ? "Published" : "Collected"}: ${item.publishedAt ?? item.discoveredAt}`,
    `- RoboHot: ${siteUrl(`/en/items/${id}`)}`,
    `- Original: ${item.links.original}`, "",
  ];
  if (item.summary) lines.push("## Summary", "", item.summary, "");
  if (item.reason) lines.push("## Why it matters", "", item.reason, "");
  if (item.body?.html) lines.push("## Full text", "", bodyToMarkdown(item.body.html, siteUrl("/")), "");
  for (const media of item.x?.media ?? []) {
    const url = media.url.startsWith("/") ? siteUrl(media.url) : media.url;
    lines.push(media.kind === "image" ? `![${media.alt ?? ""}](${url})` : `[Video](${url})`, "");
  }
  if (item.x?.quoted?.text) lines.push(`## Quoted post @${item.x.quoted.handle ?? ""}`, "", ...item.x.quoted.text.split("\n").map((line) => `> ${line}`), "");
  return { filename: `robohot-en-${id}.md`, body: `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n` };
}
