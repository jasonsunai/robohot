// Read-only, consistent T0 inventory for the bilingual backfill gate.
// Usage: node --env-file-if-exists=.env scripts/bilingual-inventory.ts > /tmp/bilingual-inventory-YYYY-MM-DD.json
import { closeDb, sql } from "@aihot/backend/db";
import { englishItemStates, englishText, unchangedNonEnglish } from "@aihot/backend/publication/localizations";
import { loadEnglishStory } from "@aihot/backend/publication/story-localizations";
import { loadEnglishReport } from "@aihot/backend/publication/report-localizations";
import { releasedCondition, storyReportCondition } from "@aihot/backend/publication/scope";
import { CAPABILITIES } from "@aihot/backend/editorial/models";
import { MODELS } from "@aihot/backend/providers/llm";
import { sha256 } from "@aihot/backend/lib/ids";
import { isEmptyOrLinkOnly } from "@aihot/backend/content/posts";

type Readiness = "ready" | "pending" | "stale" | "needs_human_review" | "not_found";
const counts = (): Record<Readiness, number> => ({ ready: 0, pending: 0, stale: 0, needs_human_review: 0, not_found: 0 });
const blockedAge = (since: Date | null, at: Date) => ({
  oldestBlockedAt: since?.toISOString() ?? null,
  oldestBlockedSeconds: since ? Math.max(0, Math.floor((at.getTime() - since.getTime()) / 1000)) : 0,
});

try {
  const inventory = await sql.begin(async (tx) => {
    await tx`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
    const [{ t0, database_name }] = await tx<{ t0: Date; database_name: string }[]>`
      SELECT now() AS t0, current_database() AS database_name`;
    const publicScope = tx`p.visibility IN ('public', 'summary-only') AND s.participation_mode = 'editorial' AND ${releasedCondition(t0)}`;

    const articles = await tx<{
      visibility: string; language: string; selected: boolean; body_mode: string;
      count: number; missing_summary: number; fulltext_licensed: number;
      over_60000: number; longest_body: number; zh_complete: number; en_complete: number;
    }[]>`
      SELECT p.visibility, coalesce(nullif(a.language, ''), 'unknown') AS language,
        p.selected, p.body_mode, count(*)::int AS count,
        count(*) FILTER (WHERE nullif(btrim(p.summary), '') IS NULL)::int AS missing_summary,
        count(*) FILTER (WHERE p.selected AND p.visibility = 'public' AND p.body_mode = 'full' AND s.site_fulltext)::int AS fulltext_licensed,
        count(*) FILTER (WHERE length(coalesce(a.body_html, '')) > 60000)::int AS over_60000,
        max(length(coalesce(a.body_html, '')))::int AS longest_body,
        count(*) FILTER (WHERE zh.complete AND zh.revision >= a.revision)::int AS zh_complete,
        count(*) FILTER (WHERE en.complete AND en.revision >= a.revision)::int AS en_complete
      FROM publications p JOIN articles a ON a.id = p.article_id JOIN sources s ON s.id = p.source_id
      LEFT JOIN translations zh ON zh.article_id = p.article_id AND zh.lang = 'zh'
      LEFT JOIN translations en ON en.article_id = p.article_id AND en.lang = 'en'
      WHERE ${publicScope}
      GROUP BY p.visibility, coalesce(nullif(a.language, ''), 'unknown'), p.selected, p.body_mode
      ORDER BY p.visibility, language, p.selected, p.body_mode`;

    const quoteRows = await tx<{ tweet_id: string; text: string; all_english: boolean; has_non_english: boolean;
      text_hash: string | null; text_en: string | null }[]>`
      SELECT DISTINCT ON (q.tweet_id, q.text) q.tweet_id, q.text,
        bool_and(coalesce(q.lang = 'en', false)) OVER (PARTITION BY q.tweet_id, q.text) AS all_english,
        bool_or(q.lang IS NOT NULL AND q.lang <> 'en') OVER (PARTITION BY q.tweet_id, q.text) AS has_non_english,
        qt.text_hash, qt.text_en
      FROM publications p JOIN articles a ON a.id = p.article_id JOIN sources s ON s.id = p.source_id
      CROSS JOIN LATERAL (SELECT substring(a.x_post->'quoted'->>'url' from '/status/([0-9]+)') AS tweet_id,
        a.x_post->'quoted'->>'text' AS text, a.x_post->'quoted'->>'lang' AS lang) q
      LEFT JOIN quote_translations_en qt ON qt.tweet_id = q.tweet_id AND qt.source_text = q.text
      WHERE p.channel = 'x' AND p.selected AND p.visibility = 'public' AND p.body_mode = 'full'
        AND s.site_fulltext AND s.participation_mode = 'editorial' AND ${releasedCondition(t0)}
        AND q.tweet_id IS NOT NULL AND q.text IS NOT NULL AND q.text <> ''
      ORDER BY q.tweet_id, q.text, p.discovered_at DESC`;
    const quotedPosts = { variants: quoteRows.length, sourceEnglish: 0, savedReady: 0, structuralEmpty: 0,
      pending: 0, longestChars: 0 };
    for (const row of quoteRows) {
      quotedPosts.longestChars = Math.max(quotedPosts.longestChars, Array.from(row.text).length);
      if (isEmptyOrLinkOnly(row.text)) quotedPosts.structuralEmpty += 1;
      else if (row.all_english && englishText(row.text)) quotedPosts.sourceEnglish += 1;
      else if (row.text_hash === sha256(row.text) && englishText(row.text_en ?? "")
        && !unchangedNonEnglish(row.text, row.text_en, row.has_non_english)) quotedPosts.savedReady += 1;
      else quotedPosts.pending += 1;
    }

    const [stories] = await tx<{ count: number; with_digest: number }[]>`
      SELECT count(*)::int AS count, count(*) FILTER (WHERE st.digest IS NOT NULL)::int AS with_digest
      FROM stories st WHERE st.merged_into IS NULL AND EXISTS (
        SELECT 1 FROM publications p JOIN sources s ON s.id = p.source_id WHERE p.story_id = st.id AND ${storyReportCondition(t0)})`;
    const reports = await tx<{ kind: string; count: number; frozen_items: number }[]>`
      SELECT kind, count(*)::int AS count,
        sum(jsonb_array_length(jsonb_path_query_array(content, '$.sections[*].items[*]'))
          + jsonb_array_length(jsonb_path_query_array(content, '$.themes[*].storyRefs[*]'))
          + jsonb_array_length(jsonb_path_query_array(content, '$.flashes[*]')))::int AS frozen_items
      FROM reports GROUP BY kind ORDER BY kind`;
    const modelServices = [...new Set(Object.values(MODELS).map((model) => model.service))];
    const receipts = await tx<{ service: string; model: string | null; purpose: string; count: number;
      usage_count: number; priced_count: number; input_tokens: number; output_tokens: number;
      cost: string | null; currency: string | null }[]>`
      SELECT service, model, purpose, count(*)::int AS count,
        count(*) FILTER (WHERE usage IS NOT NULL)::int AS usage_count,
        count(*) FILTER (WHERE cost IS NOT NULL)::int AS priced_count,
        sum(coalesce((usage->>'input_tokens')::numeric, (usage->>'prompt_tokens')::numeric, 0))::bigint AS input_tokens,
        sum(coalesce((usage->>'output_tokens')::numeric, (usage->>'completion_tokens')::numeric, 0))::bigint AS output_tokens,
        sum(cost) AS cost, currency
      FROM receipts WHERE status = 'completed' AND service = ANY(${modelServices}::text[])
      GROUP BY service, model, purpose, currency ORDER BY service, model, purpose, currency`;
    const [translateSetting] = await tx<{ model: string | null }[]>`
      SELECT value->>'model' AS model FROM settings WHERE key = 'models.translate'`;
    const translateCapability = CAPABILITIES.translate;
    const override = translateSetting?.model && MODELS[translateSetting.model] ? translateSetting.model : null;
    const envModel = process.env[translateCapability.env];
    const translateKey = override ?? (envModel && MODELS[envModel] ? envModel : translateCapability.default);
    const translateModel = MODELS[translateKey]!;
    const articleRows = await tx<{ article_id: string; visibility: string; indexable: boolean; updated_at: Date }[]>`
      SELECT p.article_id, p.visibility, p.indexable, p.updated_at FROM publications p JOIN sources s ON s.id = p.source_id
      WHERE ${publicScope} ORDER BY p.article_id`;
    const articleReadiness = counts();
    const articleBlockers: Array<{ id: string; status: Exclude<Readiness, "ready"> }> = [];
    let oldestArticleBlockedAt: Date | null = null;
    let indexableChineseArticles = 0;
    let indexableEnglishArticles = 0;
    for (let i = 0; i < articleRows.length; i += 500) {
      const states = await englishItemStates(articleRows.slice(i, i + 500).map((row) => row.article_id), t0, tx);
      for (const row of articleRows.slice(i, i + 500)) {
        const status = states.get(row.article_id)?.status ?? "not_found";
        articleReadiness[status] += 1;
        if (status !== "ready") {
          articleBlockers.push({ id: row.article_id, status });
          if (!oldestArticleBlockedAt || row.updated_at < oldestArticleBlockedAt) oldestArticleBlockedAt = row.updated_at;
        }
        if (row.visibility === "public" && row.indexable) {
          indexableChineseArticles += 1;
          if (status === "ready") indexableEnglishArticles += 1;
        }
      }
    }

    const storyRows = await tx<{ id: number; updated_at: Date }[]>`
      SELECT st.id, st.updated_at FROM stories st WHERE st.merged_into IS NULL AND EXISTS (
        SELECT 1 FROM publications p JOIN sources s ON s.id = p.source_id
        WHERE p.story_id = st.id AND ${storyReportCondition(t0)}) ORDER BY st.id`;
    const storyReadiness = counts();
    const storyBlockers: Array<{ id: number; status: Exclude<Readiness, "ready"> }> = [];
    let oldestStoryBlockedAt: Date | null = null;
    for (const row of storyRows) {
      const status = (await loadEnglishStory(row.id, tx, t0)).status;
      storyReadiness[status] += 1;
      if (status !== "ready") {
        storyBlockers.push({ id: row.id, status });
        if (!oldestStoryBlockedAt || row.updated_at < oldestStoryBlockedAt) oldestStoryBlockedAt = row.updated_at;
      }
    }

    const reportRows = await tx<{ id: number; kind: string; key: string; generated_at: Date }[]>`SELECT id, kind, key, generated_at FROM reports ORDER BY id`;
    const reportReadiness = counts();
    const reportBlockers: Array<{ id: number; kind: string; key: string; status: Exclude<Readiness, "ready"> }> = [];
    let oldestReportBlockedAt: Date | null = null;
    for (const row of reportRows) {
      const status = (await loadEnglishReport(row.id, tx, t0)).status;
      reportReadiness[status] += 1;
      if (status !== "ready") {
        reportBlockers.push({ id: row.id, kind: row.kind, key: row.key, status });
        if (!oldestReportBlockedAt || row.generated_at < oldestReportBlockedAt) oldestReportBlockedAt = row.generated_at;
      }
    }
    return {
      t0: t0.toISOString(), databaseName: database_name,
      scope: "released public and summary-only article pages from editorial sources; publicly reported unmerged stories; all retained reports",
      articles, quotedPosts, stories, reports, receipts,
      sitemapCapacity: {
        maxUrlsPerShard: 45_000,
        indexableArticleUrls: { zh: indexableChineseArticles, enReady: indexableEnglishArticles },
        articleOnlyShardLowerBound: {
          zh: Math.max(1, Math.ceil(indexableChineseArticles / 45_000)),
          en: Math.max(1, Math.ceil(indexableEnglishArticles / 45_000)),
        },
        note: "Shard lower bounds include indexable article URLs only; topics, reports, stories, and static pages add URLs at T_open.",
      },
      translateModel: { key: translateKey, service: translateModel.service, model: translateModel.model },
      readiness: {
        articles: { counts: articleReadiness, blockers: articleBlockers, ...blockedAge(oldestArticleBlockedAt, t0) },
        stories: { counts: storyReadiness, blockers: storyBlockers, ...blockedAge(oldestStoryBlockedAt, t0) },
        reports: { counts: reportReadiness, blockers: reportBlockers, ...blockedAge(oldestReportBlockedAt, t0) },
      },
    };
  });
  process.stdout.write(`${JSON.stringify(inventory, null, 2)}\n`);
} finally {
  await closeDb();
}
