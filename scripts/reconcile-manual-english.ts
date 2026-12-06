// Reconcile one manually edited English article with the public selected ledger; no model calls.
// Usage: node --env-file-if-exists=.env scripts/reconcile-manual-english.ts <articleId>
import { closeDb, sql } from "@aihot/backend/db";
import { syncEnglishLedger } from "@aihot/backend/publication/english-ledger";
import { englishItemState } from "@aihot/backend/publication/localizations";

const articleId = process.argv[2];
if (!articleId || !/^[a-zA-Z0-9_-]{1,80}$/.test(articleId) || process.argv.length !== 3) {
  throw new Error("Usage: reconcile-manual-english.ts <articleId>");
}

try {
  const result = await sql.begin(async (tx) => {
    const [copy] = await tx<{ origin: string }[]>`
      SELECT origin FROM publication_localizations WHERE article_id = ${articleId} AND lang = 'en'`;
    if (copy?.origin !== "manual") throw new Error(`No manual English copy exists for ${articleId}`);
    const op = await syncEnglishLedger(tx, articleId);
    const state = await englishItemState(articleId, new Date(), tx);
    return { articleId, status: state.status, ledger: op ?? "unchanged" };
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
} finally {
  await closeDb();
}
