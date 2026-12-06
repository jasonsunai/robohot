// A daily's front-page picture comes from the item its lead is about: the editors' lead matched to an
// item by title, never simply the first highlight.
import "./setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReportCitation } from "@aihot/contracts/site";
import { leadItemOf } from "@aihot/backend/publication/reports";

const cite = (itemId: string, title: string, available = true) => ({ itemId, title, available }) as ReportCitation;
const benchmark = cite("a", "Figure AI 的机器人操作模型以 90% 成功率完成仓储分拣评测");
const unitree = cite("b", "宇树科技暂停机器人测试与自主运行，披露控制系统故障及人员受伤等安全事件");

test("an editors' lead is matched to the item it is written about", () => {
  assert.equal(leadItemOf("宇树科技暂停机器人测试与自主运行，披露控制系统安全事件", [benchmark, unitree], [benchmark, unitree])?.itemId, "b");
});

test("a lead that matches no item clearly has no item", () => {
  assert.equal(leadItemOf("多家公司发布新机器人，行业竞争加剧", [benchmark], [benchmark, unitree]), undefined);
});

test("without an editors' lead the first highlight leads", () => {
  assert.equal(leadItemOf(undefined, [benchmark], [unitree, benchmark])?.itemId, "a");
});

test("a withdrawn highlight never leads the front page", () => {
  const withdrawn = cite("w", "已下架", false);
  assert.equal(leadItemOf(undefined, [withdrawn, benchmark], [withdrawn, benchmark, unitree])?.itemId, "a");
});
