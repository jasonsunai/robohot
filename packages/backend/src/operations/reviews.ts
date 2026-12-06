// Operator acknowledgements belong to one result, not to future failures of the same task.
// Keep them in the existing audit trail; recording a review never retries or changes work.
import { z } from "zod";
import type { AdminOperationReview } from "@aihot/contracts/admin";
import { sql } from "../db.ts";
import { audit, Conflict } from "../audit.ts";

type Kind = AdminOperationReview["kind"];
const definitions = {
  receipt: { table: "receipts", state: "status", time: "updated_at" },
  delivery: { table: "deliveries", state: "status", time: "updated_at" },
  job: { table: "job_runs", state: "status", time: "finished_at" },
  queue: { table: "pgboss.job", state: "state", time: "completed_on" },
} as const;

function versionSql(kind: Kind, alias: string) {
  const d = definitions[kind];
  return sql`concat(${sql(`${alias}.${d.state}`)}::text, ':', extract(epoch from ${sql(`${alias}.${d.time}`)})::text)`;
}

/** The same snapshot is used by the list, badge and command, including sub-millisecond precision. */
export function operationReviewSql(kind: Kind, alias: string) {
  const id = sql(`${alias}.id`);
  const version = versionSql(kind, alias);
  return sql`jsonb_build_object('kind', ${kind}::text, 'id', ${id}::text, 'version', ${version}, 'completed',
    (SELECT jsonb_build_object('at', a.created_at, 'actor', a.actor, 'note', a.reason)
     FROM audit_log a WHERE a.action = 'operation.review'
       AND a.subject = concat('operation:', ${kind}::text, ':', ${id}::text)
       AND a.after->>'version' = ${version}
     ORDER BY a.id DESC LIMIT 1))`;
}

export function operationUnreviewedSql(kind: Kind, alias: string) {
  return sql`NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.action = 'operation.review'
    AND a.subject = concat('operation:', ${kind}::text, ':', ${sql(`${alias}.id`)}::text)
    AND a.after->>'version' = ${versionSql(kind, alias)})`;
}

export async function reviewOperation(input: unknown, actor: string) {
  const b = z.object({ kind: z.enum(["receipt", "delivery", "job", "queue"]), id: z.string().min(1), version: z.string().min(1), note: z.string().trim().min(1) }).parse(input);
  const d = definitions[b.kind];
  return sql.begin(async (tx) => {
    const [row] = await tx<{ version: string; status: string }[]>`
      SELECT ${versionSql(b.kind, "r")} AS version, ${sql(`r.${d.state}`)}::text AS status
      FROM ${sql(d.table)} r WHERE r.id = ${b.id} FOR UPDATE`;
    if (!row) return null;
    if (row.version !== b.version) throw new Conflict("这项结果已变化，请刷新后重新核对");
    if (!["unknown", "failed"].includes(row.status)) throw new Conflict("这项结果无需核对");
    await audit(actor, "operation.review", `operation:${b.kind}:${b.id}`, b.note,
      { status: row.status }, { version: row.version, status: row.status }, { db: tx });
    return { reviewed: true };
  });
}
