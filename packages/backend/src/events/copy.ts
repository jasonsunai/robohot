// Keep derived event copy on the current public reports after an editorial correction.
import { type Tx } from "../db.ts";
import { enqueue, QUEUES } from "../jobs/queue.ts";

export async function syncArticleEventCopyTx(tx: Tx, articleId: string): Promise<void> {
  const memberships = await tx<{ fact_id: number; story_id: number | null; manual: boolean }[]>`
    SELECT f.id AS fact_id, f.story_id, f.manual FROM fact_articles fa JOIN facts f ON f.id = fa.fact_id
    WHERE fa.article_id = ${articleId} AND fa.role IN ('primary', 'report') ORDER BY f.id FOR UPDATE OF f`;
  for (const membership of memberships) {
    const reports = await tx<{ article_id: string; title: string; frame: { subject?: string; action?: string; object?: string; conditions?: Array<{ text?: string; quote?: string } | null> | null; evidence?: string } | null }[]>`
      SELECT p.article_id, p.title, an.output->'fact' AS frame FROM fact_articles fa
      JOIN publications p ON p.article_id = fa.article_id AND p.visibility = 'public' AND p.eligible
      JOIN articles a ON a.id = p.article_id
      LEFT JOIN analyses an ON an.id = p.analysis_id AND an.input_revision = a.revision
      WHERE fa.fact_id = ${membership.fact_id} AND fa.role IN ('primary', 'report')
      ORDER BY (fa.role = 'primary') DESC, p.first_party DESC, coalesce(p.score, 0) DESC, p.article_id`;
    const own = reports.find(r => r.article_id === articleId);
    await tx`UPDATE fact_articles SET evidence = ${own?.frame ? [own.frame.evidence, ...(own.frame.conditions ?? []).map(c => c?.quote)].filter(Boolean).join('\n') || null : null}
      WHERE article_id = ${articleId} AND fact_id = ${membership.fact_id} AND NOT manual`;
    const representative = reports[0];
    if (representative && !membership.manual) {
      const frame = representative.frame;
      await tx`UPDATE facts SET title = ${representative.title.slice(0, 60)},
        subject = ${frame?.subject ?? null}, action = ${frame?.action ?? null}, object = ${frame?.object ?? null},
        conditions = ${(frame?.conditions ?? []).map(c => c?.text ?? c?.quote).filter(Boolean).join('；') || null}, updated_at = now()
        WHERE id = ${membership.fact_id}`;
    }
    if (membership.story_id === null) continue;
    const other = await tx`SELECT 1 FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id
      JOIN publications p ON p.article_id = fa.article_id AND p.visibility = 'public' AND p.eligible
      WHERE f.story_id = ${membership.story_id} AND fa.article_id <> ${articleId} AND fa.role IN ('primary', 'report') LIMIT 1`;
    if (own && !other.length) await tx`UPDATE stories SET title = ${own.title.slice(0, 120)}, updated_at = now()
      WHERE id = ${membership.story_id} AND origin <> 'manual' AND merged_into IS NULL`;
    await tx`UPDATE stories SET digest = NULL, latest = NULL, digest_updated_at = NULL WHERE id = ${membership.story_id} AND origin <> 'manual'`;
    await enqueue(QUEUES.digest, { storyId: Number(membership.story_id) }, { singletonKey: `story:${membership.story_id}` }, tx);
  }
}
