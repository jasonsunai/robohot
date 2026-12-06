import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseCopyFile } from "../app/lib/markdown.ts";

for (const [name, title] of [["terms", "Terms of Use"], ["privacy", "Privacy Notice"]] as const) {
  test(`${name} English page parses title, introduction, metadata, and sections`, () => {
    const text = readFileSync(new URL(`../../../site/pages/${name}.en.md`, import.meta.url), "utf8");
    const doc = parseCopyFile(text);
    assert.equal(doc.title, title);
    assert.ok(doc.meta.Version);
    assert.ok(doc.meta["Effective date"]);
    assert.ok(doc.meta.Operator);
    assert.ok(doc.meta.Contact);
    assert.ok(doc.intro?.length);
    assert.match(doc.body, /^## 1\. /);
    assert.doesNotMatch(doc.body, /^\| Item /m);
  });
}
