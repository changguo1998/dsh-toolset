// TUI/tests/task-panel-tree.test.ts — `/task` 面板按整树显示（含已完成节点）
//
// 行形如 `  ✓ a4  批1 修复类…`：缩进按层级、一个状态符号、节点短名（id 末段）与目标。
// 符号口径：`●` 当前进行中 / `•` 待办 / `✓` 完成 / `✗` 失败与阻塞；`tree` 缺省时退回只列未完成节点。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import { normalizeFlowRows } from "../src/app/adapter/host-lists.ts";

/** 一棵全部完成的树：root 下两个批次节点，其中一个含子节点。 */
const DONE_TREE = {
  rootId: "root",
  currentNodeId: "root/a2",
  currentGoal: "批 2",
  pending: [],
  tree: [
    { id: "root", goal: "总目标", status: "done" },
    { id: "root/a1", goal: "批 1", status: "done" },
    { id: "root/a2", goal: "批 2", status: "done" },
    { id: "root/a2/b1", goal: "批 2 的子项", status: "failed" },
  ],
  loop: { state: "idle", retries: 0, paused: false, message: "已完成" },
};

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

test("整树模式：缩进 + 一个符号 + 短名 + 目标", () => {
  const rows = normalizeFlowRows(DONE_TREE);
  assert.equal(rows.length, 4, "已完成节点也要列出");
  assert.equal(rows[0]?.title, "✓ root  总目标");
  assert.equal(rows[1]?.title, "  ✓ a1  批 1");
  assert.equal(rows[2]?.title, "  ✓ a2  批 2");
  assert.equal(rows[3]?.title, "    ✗ b1  批 2 的子项", "二级缩进 + 失败符号");
  assert.equal(rows[0]?.detail, undefined, "行不再重复写状态词");
  assert.equal(rows[0]?.status, undefined, "行 status 不给，面板不再补画符号");
});

test("整树模式：进行中实心圆、待办小实心圆、阻塞 ✗", () => {
  const rows = normalizeFlowRows({
    currentNodeId: "root/a1",
    tree: [
      { id: "root", goal: "总目标", status: "done" },
      { id: "root/a1", goal: "进行中", status: "pending" },
      { id: "root/a2", goal: "待办", status: "pending" },
      { id: "root/a3", goal: "阻塞", status: "blocked" },
    ],
  });
  assert.equal(rows[1]?.title, "  ● a1  进行中");
  assert.equal(rows[2]?.title, "  • a2  待办");
  assert.equal(rows[3]?.title, "  ✗ a3  阻塞");
});

test("守成：`tree` 缺省时仍只列未完成节点", () => {
  const rows = normalizeFlowRows({
    currentNodeId: "root/a1",
    pending: [
      { id: "root/a1", goal: "子目标", status: "running" },
      { id: "root/a2", goal: "第二个", status: "pending" },
    ],
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0]?.title, "● a1  子目标");
  assert.equal(rows[1]?.title, "• a2  第二个");
});

test("/task 面板：整树全部完成时不再为空", async () => {
  const cFlow = (): unknown => ({ status: async () => DONE_TREE });
  const { app, press, flush } = createTestApp({ cFlow });
  typeLine(press, "/task");
  press("enter");
  await flush();
  await settle();
  const panel = app.state.commandPanel;
  assert.equal(panel?.kind, "task");
  assert.equal(panel?.rows.length, 4);
  assert.equal(panel?.rows[3]?.title, "    ✗ b1  批 2 的子项");
  app.dispose({ exit: false });
});
