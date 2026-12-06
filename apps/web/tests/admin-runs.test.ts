import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { chromium, webkit, expect } from "@playwright/test";
import type { AdminOperationReview, AdminRuns, BeforeJson } from "@aihot/contracts/admin";
import { startWebServer } from "./web-server.ts";

for (const engine of [chromium, webkit]) {
  test(`${engine.name()}: failed and unknown results can be opened, reviewed without retry, and separately released`, async () => {
    let released = false;
    let reads = 0;
    const reviewed = new Set<string>();
    const at = "2026-10-17T07:52:29Z";
    const review = (kind: AdminOperationReview["kind"], id: string): BeforeJson<AdminOperationReview> => ({
      kind, id, version: "fixture-version",
      completed: reviewed.has(`${kind}:${id}`) ? { at, actor: "Fixture", note: "已检查，暂不重试" } : null,
    });
    const api = createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      const send = (data: unknown) => res.end(JSON.stringify(data));
      if (req.url === "/api/admin/me") return send({ name: "Fixture", csrf: "fixture-csrf", dev: true });
      if (req.url === "/api/admin/nav-counts") return send({ runs: released || reviewed.has("receipt:10313") ? 0 : 1 });
      if (req.url === "/api/admin/runs") {
        reads++;
        return send({
          checkedAt: new Date().toISOString(), processes: [], queues: [], timeline: [],
          failedJobs: [{ name: "cron.fixture", failed: 1, last: at, last_output: "queue error detail", review: review("queue", "queue-id") }],
          jobs: [{ job: "reports.compose", status: "failed", started_at: at, finished_at: at, error: "monthly: no daily entries", failed_24h: 1, runs_24h: 1, review: review("job", "1") }],
          grouping: { waiting: 0, needsAttention: 0, items: [] }, lagging: [],
          receipts: { counts: {}, issues: [
            ...released ? [] : [{ id: 10313, service: "llm", model: "mimo", purpose: "structure_article", subject: "article:fixture-article@1", status: "unknown", attempts: 2, error: "TimeoutError", created_at: at, updated_at: at, review: review("receipt", "10313") }],
            { id: 10314, service: "llm", model: "mimo", purpose: "score_article", subject: "article:failed-article@1", status: "failed", attempts: 1, error: "Failure detail at the end of the response", created_at: at, updated_at: at, review: review("receipt", "10314") },
          ] },
          deliveries: [{ id: 2, target_key: "fixture", subject_kind: "selected", subject_id: "fixture-article", status: "failed", attempts: 1, response: "failed delivery response", created_at: at, updated_at: at, review: review("delivery", "2") }],
          errors: [], retrying: { count: 0, next: null }, ingest: [], modules: {},
        } satisfies BeforeJson<AdminRuns>);
      }
      if (req.method === "POST") {
        const chunks: Buffer[] = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          assert.equal(req.headers["x-csrf-token"], "fixture-csrf");
          const b = JSON.parse(Buffer.concat(chunks).toString());
          if (req.url === "/api/admin/runs/review") {
            assert.equal(b.version, "fixture-version");
            assert.ok(b.note.trim());
            reviewed.add(`${b.kind}:${b.id}`);
            return send({ reviewed: true });
          }
          if (req.url === "/api/admin/receipts/10313/release") {
            released = true;
            return send({ id: 10313, status: "failed" });
          }
          res.statusCode = 404;
          send({ detail: "missing" });
        });
        return;
      }
      if (req.url === "/api/health" || req.url === "/api/site/meta") return send({});
      res.statusCode = 404;
      send({ detail: "missing" });
    });
    const web = await startWebServer(api);
    const browser = await engine.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: engine === chromium ? 390 : 1440, height: 844 } });
      page.setDefaultTimeout(10_000);
      await page.goto(web.origin + "/admin/runs");
      await page.getByRole("link", { name: /查看付费回执/ }).click();
      await expect(page.locator("#receipt-issues")).toBeInViewport();
      await expect(page.getByRole("link", { name: /structure_article · 查看文章/ })).toHaveAttribute("href", "/admin/content/fixture-article");
      const before = reads;
      await expect.poll(() => reads, { timeout: 25_000 }).toBeGreaterThan(before);
      assert.equal(released, false);
      assert.equal(reviewed.size, 0, "reading and polling must not acknowledge or retry work");

      const row = (id: number) => page.locator("#receipt-issues tbody tr").filter({ hasText: `#${id}` });
      await expect(row(10314).getByRole("button", { name: "查看 / 核对", exact: true })).toBeInViewport();
      await row(10314).getByRole("button").click();
      let dialog = page.getByRole("dialog");
      await expect(dialog).toContainText("Failure detail at the end of the response");
      // The dialog clears its reason before its delayed autofocus.
      await expect(dialog.locator("textarea")).toBeFocused();
      await dialog.locator("textarea").fill("已检查，暂不重试");
      await dialog.getByRole("button", { name: "标记核对完成", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(row(10314)).toContainText("已核对");
      assert.equal(released, false);
      await row(10313).getByRole("button").click();
      await expect(dialog).toContainText("TimeoutError");
      await expect(dialog.locator("textarea")).toBeFocused();
      await dialog.locator("textarea").fill("已检查，暂不重试");
      await dialog.getByRole("button", { name: "标记核对完成", exact: true }).click();
      await expect(page.getByRole("heading", { name: "运行红点：0 项待核对" })).toBeVisible();
      await expect(row(10313)).toContainText("结果未知");
      assert.equal(released, false, "acknowledging an unknown request must not release it");
      await page.reload();
      await expect(row(10314)).toContainText("已核对");
      await row(10313).getByRole("button", { name: "查看核对记录" }).click();
      await expect(dialog).toContainText("已检查，暂不重试");
      await dialog.getByRole("button", { name: "核对并放行重试" }).click();
      dialog = page.getByRole("dialog").filter({ hasText: "供应商是否计费" });
      await expect(dialog.locator("textarea")).toBeFocused();
      await dialog.locator("textarea").fill("本地假服务：确认未计费，允许重试");
      await dialog.getByRole("button", { name: "记录并放行" }).click();
      await expect(row(10313)).toHaveCount(0);
      assert.equal(released, true);

      for (const [scope, text] of [["#scheduled-jobs", "monthly: no daily entries"], ["#delivery-issues", "failed delivery response"]]) {
        await page.locator(scope!).getByRole("button", { name: "查看 / 核对", exact: true }).click();
        dialog = page.getByRole("dialog").filter({ hasText: text! });
        await expect(dialog).toBeVisible();
        await expect(dialog.locator("textarea")).toBeFocused();
        await dialog.locator("textarea").fill("已检查，暂不重试");
        await dialog.getByRole("button", { name: "标记核对完成", exact: true }).click();
        await expect(page.locator(scope!)).toContainText("已核对");
      }
      await page.close();
    } finally {
      await browser.close();
      await web.stop();
    }
  });
}
