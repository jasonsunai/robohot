// Manual, bounded article-copy backfill after the T0 inventory has been reviewed.
// Usage: node --env-file-if-exists=.env scripts/backfill-bilingual-articles.ts [afterArticleId] [limit]
import { closeDb } from "@aihot/backend/db";
import { localizePending } from "@aihot/backend/editorial/localize";

const after = process.argv[2] ?? "";
const limit = process.argv[3] === undefined ? 100 : Number(process.argv[3]);
if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new Error("limit must be 1..1000");
try {
  const result = await localizePending({ after, limit });
  process.stdout.write(`${JSON.stringify(result)}\n`);
  if (result.errors.length) process.exitCode = 1;
} finally {
  await closeDb();
}
