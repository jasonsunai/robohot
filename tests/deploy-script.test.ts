import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// Docker is replaced in PATH so these checks cannot deploy or touch a real database.
function run(args: string[], failure = "") {
  const root = mkdtempSync(path.join(os.tmpdir(), "robohot-deploy-test-"));
  try {
    mkdirSync(path.join(root, "scripts"));
    mkdirSync(path.join(root, "bin"));
    copyFileSync(path.resolve(import.meta.dirname, "../scripts/deploy.sh"), path.join(root, "scripts/deploy.sh"));
    writeFileSync(path.join(root, "docker-compose.yml"), "name: test\n");
    // An env file is data for Compose, never shell code to source.
    writeFileSync(path.join(root, ".env"), "SECRET=$(touch SHOULD_NOT_EXIST)\n");
    writeFileSync(path.join(root, "bin/docker"), `#!/usr/bin/env node
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.DEPLOY_TEST_LOG, JSON.stringify(args) + '\\n');
const failure = process.env.DEPLOY_TEST_FAILURE;
const action = args.find(a => ['version', 'config', 'build', 'up', 'stop', 'exec', 'run', 'ps'].includes(a));
const script = args.at(-1);
if ((failure === 'build' && action === 'build') ||
    (failure === 'dump' && script.includes('pg_dump')) ||
    (failure === 'dump-invalid' && args.includes('pg_restore')) ||
    (failure === 'files' && script.includes('feedback-screenshots')) ||
    (failure === 'setup' && action === 'run' && args.at(-1) === 'setup') ||
    (failure === 'health' && args.includes('node'))) process.exit(42);
if (script.includes('printf "%s"')) process.stdout.write('deploy_test');
if (script.includes('pg_dump')) process.stdout.write('PGDMP fixture');
if (script.includes('feedback-screenshots')) process.stdout.write(execFileSync('tar', ['-czf', '-', '--files-from', '/dev/null']));
if (action === 'ps' && args.includes('-q') && failure !== 'worker') process.stdout.write('worker-container');
`, { mode: 0o700 });
    const log = path.join(root, "docker.jsonl");
    const result = spawnSync("bash", [path.join(root, "scripts/deploy.sh"), ...args], {
      env: { ...process.env, PATH: `${root}/bin:${process.env.PATH}`, DEPLOY_TEST_LOG: log, DEPLOY_TEST_FAILURE: failure },
      encoding: "utf8", timeout: 10_000, stdio: ["pipe", "pipe", "pipe"],
    });
    const calls: string[][] = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line)) : [];
    const backupDir = path.join(root, ".data/deploy-backups");
    const backup = existsSync(backupDir) ? path.join(backupDir, readdirSync(backupDir)[0]!) : null;
    return {
      ...result, calls, output: result.stdout + result.stderr,
      backupFiles: backup ? readdirSync(backup) : [],
      backupMode: backup ? statSync(backup).mode & 0o777 : null,
      sideEffect: existsSync(path.join(root, "SHOULD_NOT_EXIST")),
    };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

const index = (calls: string[][], predicate: (call: string[]) => boolean) => calls.findIndex(predicate);
const reset = (call: string[]) => call.some(arg => arg.includes("dropdb "));
const start = (call: string[]) => call.includes("up") && call.includes("api");
const setup = (call: string[]) => call.includes("run") && call.at(-1) === "setup";

test("default deploy builds before downtime and backs up before setup, without resetting", () => {
  const result = run([]);
  assert.equal(result.status, 0, result.output);
  assert.ok(index(result.calls, c => c.includes("build")) < index(result.calls, c => c.includes("stop")));
  assert.ok(index(result.calls, c => c.some(a => a.includes("pg_dump"))) < index(result.calls, setup));
  assert.ok(index(result.calls, setup) < index(result.calls, start));
  assert.equal(result.calls.some(reset), false);
  assert.deepEqual(result.backupFiles, ["database.dump", "files.tar.gz", "info.txt"]);
  assert.equal(result.backupMode, 0o700);
  assert.equal(result.sideEffect, false);
  assert.equal(result.calls.find(c => c.includes("stop"))?.includes("--timeout"), false,
    "deployment must preserve each service's Compose stop_grace_period");
});

test("confirmed reset verifies both backups before deleting and recreating the database", () => {
  const result = run(["reset-db", "--confirm-reset", "--https"]);
  assert.equal(result.status, 0, result.output);
  const resetIndex = index(result.calls, reset);
  assert.ok(resetIndex > index(result.calls, c => c.includes("pg_restore")));
  assert.ok(resetIndex > index(result.calls, c => c.some(a => a.includes("feedback-screenshots"))));
  assert.ok(resetIndex < index(result.calls, setup));
  assert.match(result.calls[resetIndex]!.at(-1)!, /createdb/);
  assert.ok(result.calls.some(c => c.includes("up") && c.includes("caddy")));
});

test("noninteractive reset without explicit confirmation cannot build, stop or delete", () => {
  const result = run(["reset-db"]);
  assert.notEqual(result.status, 0);
  assert.match(result.output, /--confirm-reset/);
  assert.equal(result.calls.some(c => c.includes("build") || c.includes("stop") || reset(c)), false);
});

test("dry run makes no Docker calls and creates no backup", () => {
  const result = run(["reset-db", "--dry-run"]);
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(result.calls, []);
  assert.deepEqual(result.backupFiles, []);
});

for (const failure of ["build", "dump", "dump-invalid", "files", "setup"]) {
  test(`${failure} failure prevents database reset or service restart after the failure`, () => {
    const result = run(["reset-db", "--confirm-reset"], failure);
    assert.equal(result.status, 42, result.output);
    assert.equal(result.calls.some(start), false);
    if (failure !== "setup") assert.equal(result.calls.some(reset), false);
    if (failure === "build") assert.equal(result.calls.some(c => c.includes("stop")), false);
    if (["dump", "dump-invalid", "files"].includes(failure)) assert.match(result.output, /备份未完成/);
  });
}

for (const failure of ["health", "worker"]) {
  test(`${failure} failure does not report a successful deployment`, () => {
    const result = run([], failure);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.output, /部署完成/);
  });
}

test("project name and registry are passed as arguments without shell evaluation", () => {
  const registry = 'https://mirror.example/$(touch SHOULD_NOT_EXIST)';
  const result = run(["--project-name", "test-project", "--npm-registry", registry]);
  assert.equal(result.status, 0, result.output);
  assert.ok(result.calls.every(c => c.includes("test-project")));
  assert.ok(result.calls.find(c => c.includes("build"))?.includes(`NPM_REGISTRY=${registry}`));
  assert.equal(result.sideEffect, false);
});

test("invalid options fail before invoking Docker", () => {
  for (const args of [["--npm-registry"], ["--unknown"], ["deploy", "--confirm-reset"], ["--project-name", "Bad Name"]]) {
    const result = run(args);
    assert.notEqual(result.status, 0);
    assert.deepEqual(result.calls, []);
  }
});
