import { type Tx } from "../db.ts";
import { enqueue, promoteQueued, QUEUES } from "./queue.ts";

/** Register current publication work in the transaction that changed it. */
export async function enqueueArticleTranslations(tx: Tx, articleId: string, bodyOnly = false, bodyPriority = 10): Promise<void> {
  const [row] = await tx<{ selected: boolean; visibility: string; body_mode: string; visible_after: Date | null;
    site_fulltext: boolean; participation_mode: string }[]>`
    SELECT p.selected, p.visibility, p.body_mode, p.visible_after, s.site_fulltext, s.participation_mode
    FROM publications p JOIN sources s ON s.id = p.source_id WHERE p.article_id = ${articleId}`;
  if (!row || row.participation_mode !== "editorial" || row.visibility === "withdrawn") return;
  const startAfter = row.visible_after && row.visible_after > new Date() ? row.visible_after : undefined;
  if (!bodyOnly && process.env.ENGLISH_PUBLIC_ENABLED === "true") {
    const key = `${articleId}:en`;
    const job = await enqueue(QUEUES.translateCopy, { articleId, lang: "en" }, { singletonKey: key, startAfter, priority: row.selected ? 10 : 0 }, tx);
    if (!job && row.selected) await promoteQueued(QUEUES.translateCopy, key, 10, tx);
  }
  if (!row.selected || row.visibility !== "public" || row.body_mode !== "full" || !row.site_fulltext) return;
  const zhKey = `${articleId}:zh`;
  if (!await enqueue(QUEUES.translateBody, { articleId, lang: "zh" }, { singletonKey: zhKey, startAfter, priority: bodyPriority }, tx) && bodyPriority > 0) {
    await promoteQueued(QUEUES.translateBody, zhKey, bodyPriority, tx);
  }
  if (process.env.ENGLISH_PUBLIC_ENABLED === "true") {
    const enKey = `${articleId}:en`;
    if (!await enqueue(QUEUES.translateBody, { articleId, lang: "en" }, { singletonKey: enKey, startAfter, priority: bodyPriority }, tx) && bodyPriority > 0) {
      await promoteQueued(QUEUES.translateBody, enKey, bodyPriority, tx);
    }
  }
}
