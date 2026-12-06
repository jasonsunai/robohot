import "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { invalidateModelCache, stepsOnService, modelFor, modelSources } from "@aihot/backend/editorial/models";
import { providerStops } from "@aihot/backend/operations/alerts";

after(() => closeDb());

test("model outage impact follows environment and admin routing", async () => {
  const previous = process.env.SCORE_MODEL;
  process.env.SCORE_MODEL = "deepseek-flash";
  try {
    await sql`DELETE FROM settings WHERE key = 'models.score'`;
    invalidateModelCache();
    assert.ok((await stepsOnService("deepseek")).includes("精选评分"));
    await sql`INSERT INTO settings (key, value) VALUES ('models.score', ${sql.json({ model: "glm-5.3-flash" })})`;
    invalidateModelCache();
    assert.ok((await providerStops("zhipu")).includes("精选评分"));
    assert.ok(!(await stepsOnService("deepseek")).includes("精选评分"));
    assert.match(await providerStops("socialdata"), /X/);
    await sql`UPDATE settings SET value = ${sql.json({ model: "missing-model" })} WHERE key = 'models.score'`;
    invalidateModelCache();
    assert.equal(await modelFor("score"), "deepseek-flash");
    assert.deepEqual((await modelSources()).score, { model: "deepseek-flash", source: "env", invalid: "missing-model" });
  } finally {
    await sql`DELETE FROM settings WHERE key = 'models.score'`;
    if (previous === undefined) delete process.env.SCORE_MODEL;
    else process.env.SCORE_MODEL = previous;
    invalidateModelCache();
  }
});
