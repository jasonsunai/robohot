import assert from "node:assert/strict";
import { test } from "node:test";
import type { TopicMember } from "../../../packages/backend/src/publication/topics.ts";
import { topicOverview } from "../overview.ts";
import { reportShare } from "../sharing.ts";
import type { ReportCitation, ReportDetail } from "../../../packages/contracts/src/site.ts";
const now = new Date("2026-11-14T00:00:00Z");
function member(id: string, days: number, story: string | null = null): TopicMember {
  return {
    id, story, at: new Date(now.getTime() - days * 86400000), released: now, title: id,
    summary: "公开摘要", sourceName: "来源", sourceUrl: "https://example.com/report", topics: ["embodied"],
    originalTitle: null, category: null, tags: [], score: null, publishedAt: null, firstParty: false,
    factId: null, factSubject: null, factAction: null, factOccurredAt: null, factPublishedAt: null, scope: null,
  };
}
test("overview groups current stories, respects exact windows, and omits withdrawn or retagged members", () => {
  const merged = [member("latest", 1, "merged"), member("old-report", 3, "merged"), member("month", 8), member("expired", 30), member("future", -1), { ...member("retagged", 2), topics: ["papers"] }];
  const overview = topicOverview(merged, "embodied", now);
  assert.deepEqual(overview.week.map((entry) => entry.id), ["latest"]);
  assert.deepEqual(overview.month.map((entry) => entry.id), ["latest", "month"]);
  assert.equal(overview.week[0].href, "/story/merged");
  assert.equal(overview.week[0].sourceUrl, "https://example.com/report");
  assert.deepEqual(topicOverview([], "embodied", now), { week: [], month: [], history: [] });
  assert.equal(topicOverview([member("old-report", 3)], "embodied", now).week[0].href, "/items/old-report");
});
test("fact identity deduplicates reports without a story", () => {
  const overview = topicOverview([ { ...member("a", 1), factId: 7 }, { ...member("b", 2), factId: 7 } ], "embodied", now);
  assert.equal(overview.week.length, 1);
});
test("paginated event links retain old public stories and deduplicate events", () => {
  const members = [member("old", 60, "archive"), member("duplicate", 61, "archive"), member("plain", 70),
    { ...member("retagged", 80, "other"), topics: ["papers"] }];
  const overview = topicOverview(members, "embodied", now, members.map((entry) => entry.id));
  assert.deepEqual(overview.week, []);
  assert.deepEqual(overview.month, []);
  assert.deepEqual(overview.history.map((entry) => entry.href), ["/story/archive"]);
  assert.deepEqual(topicOverview(members, "embodied", now, []).history, []);
});
test("share text includes only public citations once, at most five, and attributed links", () => {
  const citation = (id: string, available = true) => ({ itemId: id, title: id, sourceUrl: `https://example.com/${id}`, available }) as ReportCitation;
  const report = { kind: "weekly", key: "2026-W46", highlights: [citation("a"), citation("removed", false)], sections: [{ items: [citation("a"), ...["b", "c", "d", "e", "f"].map((id) => citation(id))] }], flashes: [] } as unknown as ReportDetail;
  const text = reportShare(report, "https://robohot.news");
  assert.doesNotMatch(text, /removed|\/items\/f/);
  assert.equal(text.match(/\/items\/a\?/g)?.length, 1);
  assert.match(text, /utm_campaign=weekly-2026-W46/);
  assert.match(text, /\/weekly\/2026-W46\?/);
});
