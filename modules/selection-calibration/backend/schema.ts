import { z } from "zod";
import type { Case, DatasetKind } from "../contracts.ts";
export const kindSchema = z.enum(["prefilter", "selection", "relation_pair"]);
export const taskSchema = z.enum(["prefilter", "score", "selection", "relation_pair"]);
export const stageSchema = z.enum(["prefilter", "score", "relation_pair"]);
export const datasetSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(4000).default(""),
  kind: kindSchema,
});
const date = z
  .string()
  .refine((v) => /(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v)), "日期必须含时区")
  .nullable();
const input = z.object({
  id: z.string(),
  revision: z.number().int().positive(),
  title: z.string().min(1),
  url: z.string(),
  author: z.string().nullable(),
  publishedAt: date,
  discoveredAt: date.optional(),
  bodyText: z.string().nullable(),
  excerpt: z.string().nullable(),
  bodyStatus: z.string().optional(),
  xPost: z.record(z.string(), z.any()).nullable(),
  media: z.array(z.record(z.string(), z.any())),
  source: z.object({
    name: z.string(),
    kind: z.string(),
    tier: z.string(),
    firstParty: z.boolean(),
    tags: z.array(z.string()).optional(),
    ownerEntityId: z.string().nullable().optional(),
    fetchesBody: z.boolean().optional(),
  }),
  translationZh: z.string().nullable().optional(),
});
const report = z.object({
  title: z.string().trim().min(1),
  source: z.string(),
  firstParty: z.boolean(),
  at: date,
  summary: z.string().nullable(),
  frame: z
    .object({
      subject: z.string().nullable().optional(),
      action: z.string().nullable().optional(),
      object: z.string().nullable().optional(),
      occurredAt: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  sourceText: z.string().nullable().optional(),
  scope: z.string().optional(),
});
const common = z.object({
  caseId: z.string().trim().min(1).max(160),
  provenance: z
    .array(
      z.object({
        id: z.string(),
        revision: z.number().int().positive(),
        analysisId: z.number().int().nullable().optional(),
      }),
    )
    .default([]),
  notes: z.string().max(10000).default(""),
  split: z.enum(["development", "holdout"]).default("development"),
  stratum: z.string().max(200).default(""),
  eventGroup: z.string().max(200).default(""),
  version: z.number().int().positive().default(1),
});
export function caseSchema(kind: DatasetKind) {
  const gold =
    kind === "prefilter"
      ? z.object({ label: z.enum(["PASS", "BLOCK", "UNKNOWN"]) })
      : kind === "selection"
        ? z.object({ decision: z.enum(["select", "reject", "either"]) })
        : z.object({ relation: z.enum(["SAME_OCCURRENCE", "SAME_STORY", "ROUNDUP", "UNRELATED"]) });
  return common.extend({
    material: kind === "relation_pair" ? z.object({ a: report, b: report }) : input,
    gold: gold.nullable(),
  });
}
export function validateCase(kind: DatasetKind, value: unknown): Case {
  return caseSchema(kind).parse(value) as Case;
}
export function invalid(message: string): never {
  throw Object.assign(new Error(message), { statusCode: 400 });
}
export function conflict(message: string): never {
  throw Object.assign(new Error(message), { code: "conflict" });
}
