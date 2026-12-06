import { randomUUID } from "node:crypto";
import { z } from "zod";
import { sha256, stableJson } from "@aihot/backend/lib/ids";
import { credential } from "@aihot/backend/config";
import { sql } from "@aihot/backend/db";
import { promptBundle, promptText, bundleVersion } from "@aihot/backend/editorial/prompts";
import { MODELS } from "@aihot/backend/providers/llm";
import { scoreCall } from "@aihot/backend/editorial/analyze";
import { stageSchema, invalid } from "./schema.ts";
import type { Stage, PromptVersion, CallConfig } from "../contracts.ts";
export const ROOTS: Record<Stage, string> = {
  prefilter: "prefilter",
  score: "selection-score",
  relation_pair: "group-pair",
};
export const hash = (v: unknown) => sha256(typeof v === "string" ? v : stableJson(v));
export function roots() {
  const bundles = Object.fromEntries(Object.entries(ROOTS).map(([s, r]) => [s, promptBundle(r)])) as Record<
    Stage,
    Record<string, string>
  >;
  const consumers = Object.entries({
    精选预筛: "prefilter",
    精选评分: "selection-score",
    内容理解: "understand",
    事件归组: "group-batch",
    成对归组复核: "group-pair",
  }).map(([label, root]) => ({ label, files: promptBundle(root) }));
  return Object.fromEntries(
    Object.entries(ROOTS).map(([stage, root]) => [
      stage,
      {
        root,
        bundle: bundles[stage as Stage],
        system: promptText(root),
        version: bundleVersion(root, bundles[stage as Stage]),
        baseHashes: Object.fromEntries(Object.entries(bundles[stage as Stage]).map(([f, t]) => [f, hash(t)])),
        affected: Object.fromEntries(
          Object.keys(bundles[stage as Stage]).map((file) => [
            file,
            consumers.filter((c) => file in c.files).map((c) => c.label),
          ]),
        ),
      },
    ]),
  ) as Record<
    Stage,
    {
      root: string;
      bundle: Record<string, string>;
      system: string;
      version: string;
      baseHashes: Record<string, string>;
      affected: Record<string, string[]>;
    }
  >;
}
export function validateBundle(stage: Stage, bundle: Record<string, string>) {
  const allowed = Object.keys(promptBundle(ROOTS[stage]));
  if (Object.keys(bundle).some((k) => !allowed.includes(k))) invalid("只允许编辑当前阶段的主文件和已知依赖");
  try {
    const system = promptText(ROOTS[stage], {}, bundle);
    return { system, version: bundleVersion(ROOTS[stage], bundle) };
  } catch (error) {
    invalid((error as Error).message);
  }
}
export async function savePrompt(value: unknown, actor: string) {
  const b = z
    .object({
      stage: stageSchema,
      name: z.string().trim().min(1).max(120),
      bundle: z.record(z.string(), z.string().max(200000)),
    })
    .parse(value);
  const { system, version } = validateBundle(b.stage, b.bundle);
  const baseHashes = Object.fromEntries(Object.entries(promptBundle(ROOTS[b.stage])).map(([f, t]) => [f, hash(t)]));
  const [row] =
    await sql`INSERT INTO calibration_prompt_versions (id,stage,name,bundle,base_hashes,hash,system,created_by) VALUES (${randomUUID()},${b.stage},${b.name},${sql.json(b.bundle)},${sql.json(baseHashes)},${version},${system},${actor}) RETURNING id,stage,name,bundle,base_hashes AS "baseHashes",hash,system,created_by,created_at`;
  return row as PromptVersion;
}
export function modelFingerprint(model: string) {
  const spec = MODELS[model];
  if (!spec) invalid("未知模型");
  // Store registry names and effective non-secret fields; credentials and endpoints never leave backend.
  return hash({ spec, baseUrl: credential("models", spec.baseUrlEnv) ?? null });
}
export async function freezeCall(stage: Stage, model: string, promptId?: string): Promise<CallConfig> {
  const spec = MODELS[model];
  if (!spec) invalid("未知模型");
  let bundle = promptBundle(ROOTS[stage]);
  let baseHashes = Object.fromEntries(Object.entries(bundle).map(([f, t]) => [f, hash(t)]));
  if (promptId) {
    const [p] = await sql`SELECT stage,bundle,base_hashes FROM calibration_prompt_versions WHERE id=${promptId}`;
    if (!p || p.stage !== stage) invalid("Prompt 版本不属于当前阶段");
    bundle = p.bundle;
    baseHashes = p.base_hashes;
  }
  const { system, version } = validateBundle(stage, bundle);
  const parameters =
    stage === "score"
      ? scoreCall(model)
      : { temperature: 0, maxTokens: stage === "prefilter" ? 512 : 400, timeoutMs: 120000 };
  return {
    model,
    system,
    version,
    purpose: stage === "relation_pair" ? "eval_relation_pair" : `eval_selection_${stage}`,
    bundle,
    baseHashes,
    fingerprint: modelFingerprint(model),
    identity: hash({ fingerprint: modelFingerprint(model), parameters }),
    effectiveModel: {
      service: spec.service,
      model: spec.model,
      jsonMode: spec.jsonMode,
      extra: spec.extra ?? null,
      reasoningTokens: spec.reasoningTokens ?? 0,
      vision: spec.vision ?? false,
      requestParameters: {
        temperature: parameters.temperature,
        max_tokens: Math.max(parameters.maxTokens, 512) + (spec.reasoningTokens ?? 0),
        ...(spec.jsonMode ? { response_format: { type: "json_object" } } : {}),
        ...(spec.extra ?? {}),
      },
    },
    parameters,
  };
}
