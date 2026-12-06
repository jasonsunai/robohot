import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

export const Target = z.object({ kind: z.enum(["article", "story", "report"]), id: z.string(), version: z.string() });
export type Target = z.infer<typeof Target>;
const Manifest = z.object({ format: z.literal(1), database: z.string(), t0: z.string().datetime(), targets: z.array(Target) });
export type Manifest = z.infer<typeof Manifest>;
const Entry = z.object({ key: z.string(), status: z.enum(["done", "removed", "deferred", "blocked", "pending"]), reason: z.string(), at: z.string().datetime() });
export type Entry = z.infer<typeof Entry>;
export const targetKey = (target: Target) => `${target.kind}:${target.id}`;

export function readState(directory: string) {
  const manifestPath = path.join(directory, "manifest.json");
  if (!existsSync(manifestPath)) return null;
  const manifest = Manifest.parse(JSON.parse(readFileSync(manifestPath, "utf8")));
  const keys = new Set(manifest.targets.map(targetKey));
  if (keys.size !== manifest.targets.length) throw new Error("Duplicate targets in backfill manifest");
  const entries = new Map<string, Entry>();
  const journalPath = path.join(directory, "progress.jsonl");
  if (existsSync(journalPath)) {
    const journal = readFileSync(journalPath, "utf8");
    // Refuse damaged progress rather than silently skipping or overwriting a partial record.
    if (journal && !journal.endsWith("\n")) throw new Error("Incomplete backfill journal: inspect its last record before resuming");
    for (const line of journal.split("\n").filter(Boolean)) {
      const entry = Entry.parse(JSON.parse(line));
      if (!keys.has(entry.key)) throw new Error("Journal target is outside the manifest");
      entries.set(entry.key, entry);
    }
  }
  return { manifest, entries };
}

export function createState(directory: string, manifest: Manifest) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  writeFileSync(path.join(directory, "manifest.json"), JSON.stringify(Manifest.parse(manifest), null, 2) + "\n", { flag: "wx", mode: 0o600, flush: true });
}

export function recordState(directory: string, entries: Map<string, Entry>, entry: Entry) {
  const previous = entries.get(entry.key);
  if (previous?.status === entry.status && previous.reason === entry.reason) return;
  appendFileSync(path.join(directory, "progress.jsonl"), JSON.stringify(Entry.parse(entry)) + "\n", { mode: 0o600, flush: true });
  entries.set(entry.key, entry);
}

export function summarize(manifest: Manifest, entries: Map<string, Entry>) {
  const counts = { done: 0, removed: 0, deferred: 0, blocked: 0, pending: 0 };
  const blockers: Entry[] = [];
  for (const target of manifest.targets) {
    const entry = entries.get(targetKey(target));
    counts[entry?.status ?? "pending"]++;
    if (entry?.status === "blocked") blockers.push(entry);
  }
  return { t0: manifest.t0, total: manifest.targets.length, counts, blockers,
    complete: counts.pending === 0 && counts.blocked === 0 };
}

export function writeSummary(directory: string, manifest: Manifest, entries: Map<string, Entry>) {
  const summary = summarize(manifest, entries);
  const temporary = path.join(directory, "status.json.tmp");
  writeFileSync(temporary, JSON.stringify({ ...summary, checkedAt: new Date().toISOString() }, null, 2) + "\n", { mode: 0o600, flush: true });
  renameSync(temporary, path.join(directory, "status.json"));
  return summary;
}
