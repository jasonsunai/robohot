import assert from "node:assert/strict";
import { test } from "node:test";
import { loadChangelog } from "../packages/backend/src/site/meta.ts";

test("English changelog covers every published Chinese release", () => {
  const chinese = loadChangelog();
  const english = loadChangelog("en");
  assert.equal(english.latestVersion, chinese.latestVersion);
  assert.deepEqual(english.releases.map(({ date, time, kind }) => [date, time, kind]),
    chinese.releases.map(({ date, time, kind }) => [date, time, kind]));
  for (const release of english.releases) {
    assert.ok(release.title.trim());
    assert.ok(release.body.length > 0);
    assert.ok(release.body.every((line) => line.trim() && !/[\u3400-\u9fff]/u.test(line)));
  }
});
