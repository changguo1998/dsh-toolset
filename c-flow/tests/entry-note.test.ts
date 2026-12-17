/**
 * 进入节点的提示形态与异常判据用例（用户 2026-12-14 裁定）。
 *
 * 判据:
 * - 叶子形态: 目标 + 阶段文案 + 验收命令/标准 + 「先判断本节点能否拆分」+ 推进顺序约束;
 * - 父节点验收轮（子任务已全部完成）: 分支行换成「现在做验收」，不再问拆分;
 * - 无阶段归属（自由分解）: 不出阶段文案; 阶段名与执行规划首条都不进提示;
 * - 异常叶子（无子节点 + `command` 后端无脚本 + 验收方式 `skipped` 且无验收标准）判 `blocked`
 *   并停 `cPush`, 提示带停住原因;
 * - 投递补两处: 建树后投根节点提示、分解后投首个子节点提示;
 * - 末行 `NODE_ORDER_LINE` 与常驻清单共用（一次只实施当前节点、不得提前实施后续节点）。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { NODE_ORDER_LINE } from "../src/checklist.ts";
import {
  ABNORMAL_ENTRY_LINE,
  LEAF_ENTRY_LINE,
  PARENT_ENTRY_LINE,
  enterNote,
  entryRoleOf,
  isAbnormalLeaf,
} from "../src/engine.ts";
import type { FlowNode } from "../src/types.ts";
import {
  activeTree,
  continueFlow,
  makeApp,
  newRoot,
  waitFor,
} from "./fake-host.ts";

/** 造一个节点（缺省是无阶段归属的 pending 叶子）。 */
function node(extra: Partial<FlowNode> = {}, id = "root/a1"): FlowNode {
  return {
    id,
    parentId: "root",
    order: 1,
    goal: "实现存续层",
    plan: ["先读 store.ts"],
    acceptKind: "mechanical",
    acceptCommand: "pnpm -C c-flow run test",
    backend: { kind: "command", script: "true" },
    status: "pending",
    retries: 0,
    createdAt: 1000,
    ...extra,
  };
}

test("叶子形态: 目标 + 阶段文案 + 验收口径 + 先判断能否拆分 + 顺序约束", () => {
  const leaf = node({
    stage: {
      name: "执行",
      order: 2,
      readonly: false,
      note: "按规划清单逐项实施。",
    },
  });
  const text = enterNote(leaf, "leaf");
  const lines = text.split("\n");
  assert.equal(lines[0], "进入节点 root/a1：实现存续层");
  assert.equal(lines[1], "按规划清单逐项实施。");
  assert.equal(lines[2], "验收命令：pnpm -C c-flow run test");
  assert.equal(lines[3], LEAF_ENTRY_LINE);
  assert.equal(lines[4], NODE_ORDER_LINE);
  assert.ok(!text.includes("（阶段 "), "阶段名不进提示");
  assert.ok(!text.includes("执行规划首条"), "执行规划首条不进提示");
});

test("父节点验收轮: 分支行换成做验收, 不问拆分, 末行仍带顺序约束", () => {
  const parent = node(
    { acceptKind: "skipped", backend: { kind: "command" } },
    "root",
  );
  const text = enterNote(parent, "parent");
  const lines = text.split("\n");
  assert.equal(lines.at(-2), PARENT_ENTRY_LINE);
  assert.equal(lines.at(-1), NODE_ORDER_LINE);
  assert.ok(!text.includes("能否拆分"));
});

test("无阶段归属: 不出阶段文案", () => {
  const text = enterNote(node(), "leaf");
  assert.deepEqual(text.split("\n"), [
    "进入节点 root/a1：实现存续层",
    "验收命令：pnpm -C c-flow run test",
    LEAF_ENTRY_LINE,
    NODE_ORDER_LINE,
  ]);
});

test("验收标准与验收命令按有无出现", () => {
  const criteriaOnly = node({
    acceptKind: "semantic",
    acceptCommand: undefined,
    acceptCriteria: "改动通过检查",
  });
  const text = enterNote(criteriaOnly, "leaf");
  assert.ok(text.includes("验收标准：改动通过检查"));
  assert.ok(!text.includes("验收命令："));
});

test("进入形态按子节点数判: 无子节点是叶子, 有子节点是父节点验收轮", () => {
  const root = node({ id: "root", parentId: null, order: 1 });
  const child = node({}, "root/a1");
  assert.equal(entryRoleOf([root], root), "leaf");
  assert.equal(entryRoleOf([root, child], root), "parent");
  assert.equal(entryRoleOf([root, child], child), "leaf");
});

test("异常判据: 叶子 + command 无脚本 + skipped 无标准", () => {
  const abnormal = node({
    acceptKind: "skipped",
    acceptCommand: undefined,
    backend: { kind: "command" },
  });
  const root = node({ id: "root", parentId: null, order: 1 });
  assert.equal(isAbnormalLeaf([root, abnormal], abnormal), true);
  assert.equal(
    isAbnormalLeaf([root, abnormal], root),
    false,
    "有子节点不算异常",
  );
  assert.equal(
    isAbnormalLeaf(
      [root, node({ backend: { kind: "subagent", prompt: "干活" } })],
      abnormal,
    ),
    true,
  );
  const withBackendScript = node({ acceptKind: "skipped" });
  assert.equal(
    isAbnormalLeaf([root, withBackendScript], withBackendScript),
    false,
    "后端有脚本即算有执行内容",
  );
  const withCriteria = node({
    acceptKind: "skipped",
    acceptCommand: undefined,
    acceptCriteria: "看着行",
  });
  assert.equal(isAbnormalLeaf([root, withCriteria], withCriteria), false);
});

test("建树后投根节点提示（含「先判断本节点能否拆分」）", async () => {
  const app = makeApp();
  await newRoot(app, "总目标");
  const texts = app.guide?.active().map((rule) => rule.text) ?? [];
  assert.equal(texts.length, 1);
  assert.match(texts[0] ?? "", /进入节点 root：总目标/u);
  assert.match(texts[0] ?? "", /先判断本节点能否拆分/u);
});

test("分解后投首个子节点提示", async () => {
  const app = makeApp();
  await newRoot(app, "总目标");
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      { goal: "子一", acceptKind: "mechanical", acceptCommand: "true" },
      { goal: "子二", acceptKind: "mechanical", acceptCommand: "true" },
    ],
  });
  const texts = app.guide?.active().map((rule) => rule.text) ?? [];
  assert.equal(texts.length, 1, "提示只留一条现行规则");
  assert.match(texts[0] ?? "", /进入节点 root\/a1：子一/u);
  assert.match(texts[0] ?? "", /先判断本节点能否拆分/u);
});

test("异常叶子: 回合末判 blocked、停推进并把停住说明写保持位", async () => {
  const app = makeApp();
  await newRoot(app, "总目标");
  await continueFlow(app);
  app.turnEnd();
  await waitFor(async () => {
    const status = await app.service.status({ sessionId: app.sessionId });
    return activeTree(status).nodes[0]?.status === "blocked";
  });
  const status = await app.service.status({ sessionId: app.sessionId });
  assert.equal(status.loop.paused, true);
  assert.match(status.loop.message, /异常停住/u);
  assert.equal(status.stages.at(-1)?.result, "blocked");
  assert.equal(status.logs.at(-1)?.action, "advance");
  assert.equal(activeTree(status).nodes[0]?.retries, 0, "重试计数不动");
  // 终态零收尾回合: 停住说明写保持位, 不登记一次性提示（进入节点规则也一并摘掉）。
  const texts = app.guide?.active().map((rule) => rule.text) ?? [];
  assert.equal(texts.length, 0, "终态停住不登记一次性提示");
  const checklist = app.memory?.lastChecklist() ?? "";
  assert.match(checklist, /既未拆分也无执行内容/u);
  assert.ok(checklist.includes(ABNORMAL_ENTRY_LINE));
});
