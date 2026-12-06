import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSource, updateSource } from "@aihot/backend/admin/sources";
import { closeDb, sql } from "@aihot/backend/db";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { assertSupportedConfig } from "@aihot/backend/sources/config-keys";

const prefix = `company-role-${tag()}`;
after(async () => { await stopBoss(); await closeDb(); });

test("company accounts are created at seven days and keep their cadence when edited", async () => {
  const id = `${prefix}-create`;
  const result = await createSource({ id, name: id, kind: "mp_account", config: { ghid: id, publisherRole: "company" } }, "test");
  assert.ok(result.created);
  assert.equal(result.source.interval_minutes, 10080);
  const edited = await updateSource(id, { patch: { interval_minutes: 1440, enabled: false }, version: new Date(result.source.updated_at).toISOString() }, "test");
  assert.equal(edited?.interval_minutes, 10080);
  assert.equal(edited?.enabled, false);
  const [audit] = await sql`SELECT after FROM audit_log WHERE subject=${`source:${id}`} AND action='source.update' ORDER BY id DESC LIMIT 1`;
  assert.equal(audit!.after.interval_minutes, 10080);
  await assert.rejects(sql`UPDATE sources SET interval_minutes=10081 WHERE id=${id}`, /sources_interval_minutes_company_week_check/);
});

test("changing a paused account to company preserves its pause and schedules from the successful list clock", async () => {
  const id = `${prefix}-paused`;
  const checkedAt = new Date(Date.now() - 30 * 3600_000);
  await sql`INSERT INTO sources (id,name,kind,enabled,config,interval_minutes,cursor)
    VALUES (${id},${id},'mp_account',false,${sql.json({ ghid: id, publisherRole: "organization" })},1440,
      ${sql.json({ lastCheckedAt: checkedAt.toISOString() })})`;
  const [before] = await sql`SELECT updated_at FROM sources WHERE id=${id}`;
  const result = await updateSource(id, { patch: { config: { ghid: id, publisherRole: "company" } }, version: before!.updated_at.toISOString() }, "test");
  assert.equal(result?.enabled, false);
  assert.equal(result?.interval_minutes, 10080);
  assert.equal(new Date(result!.next_fetch_at!).getTime(), +checkedAt + 7 * 24 * 3600_000);
  const changed = await updateSource(id, { patch: { config: { ghid: id, publisherRole: "organization" } }, version: new Date(result!.updated_at).toISOString() }, "test");
  assert.equal(changed?.enabled, false);
  assert.equal(changed?.interval_minutes, 4320);
  assert.equal(new Date(changed!.next_fetch_at!).getTime(), +checkedAt + 72 * 3600_000);
});

test("other source kinds retain their cadence, and admin and database reject intervals beyond 72 hours", async () => {
  const id = `${prefix}-web`;
  const result = await createSource({ id, name: id, kind: "rss", config: { feedUrl: `https://example.org/${id}`, publisherRole: "company" }, interval_minutes: 240 }, "test");
  assert.ok(result.created);
  assert.equal(result.source.interval_minutes, 240);
  await assert.rejects(createSource({ id: `${prefix}-bad`, name: "bad", kind: "mp_account", config: { ghid: "bad" }, interval_minutes: 4321 }, "test"));
  await assert.rejects(sql`UPDATE sources SET interval_minutes=4321 WHERE id=${id}`, /sources_interval_minutes_company_week_check/);
  await sql`UPDATE sources SET interval_minutes=4320 WHERE id=${id}`;
  for (const role of ["company", "organization", "person"]) assertSupportedConfig("mp_account", { publisherRole: role });
  assert.throws(() => assertSupportedConfig("mp_account", { publisherRole: "unverified" }));
});
