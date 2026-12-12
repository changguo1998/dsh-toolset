/**
 * c-flow 当前任务选择的可运行样例（用户 2026-12-13 裁定第 2 / 20 条）。
 *
 * 口径: 当前任务 = 后序第一个「状态非 `done` 且（无子节点或子节点全部 `done`）」的节点,
 *   也就是先序 DFS 的第一个未完成叶子; 子节点全 `done` 的父节点排在其后序位置, 因此上一
 *   阶段验完才轮到它自己验收。`failed` / `blocked` 的节点照旧算当前任务（停点, 不跳过）。
 *
 * 单独运行: `pnpm -C c-flow exec node --experimental-transform-types --test c-flow/tests/current-task.test.ts`
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildNode,
  currentTaskOf,
  postorder,
  withStatus,
} from "../src/tree.ts";
import type { FlowNode, FlowNodeStatus } from "../src/types.ts";

/** 一棵「根 → 三个阶段 → 第一阶段再分解成两个子任务」的树。 */
function planTree(): readonly FlowNode[] {
  const root = buildNode({ goal: "把流程包实现完" }, null, 1, 1000);
  const stageOne = buildNode(
    {
      goal: "把流程包实现完 / plan",
      stage: { name: "plan", order: 1, readonly: true },
    },
    root.id,
    1,
    1000,
  );
  const stageTwo = buildNode(
    {
      goal: "把流程包实现完 / execute",
      stage: { name: "execute", order: 2, readonly: false },
    },
    root.id,
    2,
    1000,
  );
  // 第一阶段分解出的两个子任务继承父节点的只读阶段
  const subtaskOne = buildNode(
    {
      goal: "读 DESIGN.md",
      stage: { name: "plan", order: 1, readonly: true },
    },
    stageOne.id,
    1,
    1000,
  );
  const subtaskTwo = buildNode(
    {
      goal: "读 PLAN.md",
      stage: { name: "plan", order: 1, readonly: true },
    },
    stageOne.id,
    2,
    1000,
  );
  return [root, stageOne, stageTwo, subtaskOne, subtaskTwo];
}

/** 把若干节点置为指定状态（其余原样）。 */
function mark(
  nodes: readonly FlowNode[],
  statuses: Readonly<Record<string, FlowNodeStatus>>,
): readonly FlowNode[] {
  return nodes.map((node) => {
    const status = statuses[node.id];
    return status === undefined ? node : withStatus(node, status);
  });
}

test("后序: 子先父, 深度优先", () => {
  const nodes = planTree();
  assert.deepEqual(
    postorder(nodes, "root").map((node) => node.id),
    ["root/a1/b1", "root/a1/b2", "root/a1", "root/a2", "root"],
  );
});

test("当前任务: 先序 DFS 的第一个未完成叶子", () => {
  const nodes = planTree();
  assert.equal(currentTaskOf(nodes, "root")?.id, "root/a1/b1");
  // 第一个子任务 done 后取第二个子任务
  const first = mark(nodes, { "root/a1/b1": "done" });
  assert.equal(currentTaskOf(first, "root")?.id, "root/a1/b2");
});

test("当前任务: 子节点全 done 的父节点优先于后面的兄弟", () => {
  const nodes = planTree();
  // 两个子任务都 done 后, 第一阶段进入待验收, 排在第二阶段之前
  const stageOneReady = mark(nodes, {
    "root/a1/b1": "done",
    "root/a1/b2": "done",
  });
  assert.equal(currentTaskOf(stageOneReady, "root")?.id, "root/a1");
  // 第一阶段 done 后才轮到第二阶段
  const stageOneDone = mark(stageOneReady, { "root/a1": "done" });
  assert.equal(currentTaskOf(stageOneDone, "root")?.id, "root/a2");
});

test("当前任务: 整树完成时没有当前任务", () => {
  const nodes = planTree();
  const allDone = nodes.map((node) => withStatus(node, "done"));
  assert.equal(currentTaskOf(allDone, "root"), undefined);
});

test("当前任务: failed 与 blocked 的节点仍是当前任务", () => {
  const nodes = planTree();
  assert.equal(
    currentTaskOf(mark(nodes, { "root/a1/b1": "failed" }), "root")?.id,
    "root/a1/b1",
  );
  assert.equal(
    currentTaskOf(mark(nodes, { "root/a1/b1": "blocked" }), "root")?.id,
    "root/a1/b1",
  );
});

test("当前任务: 父节点 failed 且子节点全 done 时仍是当前任务", () => {
  const nodes = mark(planTree(), {
    "root/a1/b1": "done",
    "root/a1/b2": "done",
    "root/a1": "failed",
  });
  assert.equal(currentTaskOf(nodes, "root")?.id, "root/a1");
});
