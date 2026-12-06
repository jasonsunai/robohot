import assert from "node:assert/strict";
import { test } from "node:test";
import { ENGLISH_TOPIC_GROUPS, TOPICS, englishTopic, topicBrowseLinks } from "../packages/backend/src/publication/topics.ts";

test("every configured topic has English display copy without changing its slug or group", () => {
  assert.deepEqual(ENGLISH_TOPIC_GROUPS.map((group) => group.key), ["company", "field", "genre"]);
  assert.equal(topicBrowseLinks("en").length, TOPICS.length);
  for (const topic of TOPICS) {
    const copy = englishTopic(topic);
    assert.ok(copy.name.trim(), topic.slug);
    assert.ok(copy.definition.trim(), topic.slug);
    // The source only supplies a Chinese proper name for this company; do not invent an English brand.
    if (topic.slug !== "tlibot") assert.doesNotMatch(copy.definition, /[\u3400-\u9fff]/u, topic.slug);
    assert.equal(topicBrowseLinks("en").find((link) => link.slug === topic.slug)?.group, topic.group);
  }
});
