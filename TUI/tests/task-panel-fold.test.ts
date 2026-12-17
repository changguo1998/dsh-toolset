/**
 * `/task` 面板的多树与折叠用例。
 *
 * 判据（用户 2026-12-14 裁定）:
 * - 面板显示会话里的全部树, 含已完成的树（树头行 + 节点行）；
 * - 活跃树默认展开, 已完成的树与已完成节点默认折叠；
 * - 空格切换高亮行的折叠, 折叠后该节点的所有子节点不再显示；
 * - 提示行给出「空格 展开/折叠」。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { normalizeFlowRows } from "../src/app/adapter/host-lists.ts";
import { buildCommandListPanelBox } from "../src/app/components/CommandListPanel.ts";
import { commandPanelHint } from "../src/app/layout/hints.ts";
import type { CommandPanelRow } from "../src/app/adapter/types.ts";
import {
  defaultCollapsedOf,
  visiblePanelIndexes,
} from "../src/app/state/panel-fold.ts";
import { reduceState } from "../src/app/state/reducer.ts";
import { initialState } from "../src/app/state/initial.ts";
import type { AppState } from "../src/app/state/types.ts";

/** 多树回执（第一棵已完成, 第二棵活跃）。 */
function multiTreeReceipt(): unknown {
  return {
    trees: [
      {
        rootId: "root2",
        goal: "第二棵树",
        status: "pending",
        active: true,
        createdAt: 2,
        nodeCount: 2,
        doneCount: 0,
        nodes: [
          { id: "root2", parentId: null, goal: "第二棵树", status: "pending" },
          {
            id: "root2/a1",
            parentId: "root2",
            goal: "子一",
            status: "pending",
          },
        ],
      },
      {
        rootId: "root",
        goal: "第一棵树",
        status: "done",
        active: false,
        createdAt: 1,
        nodeCount: 2,
        doneCount: 2,
        nodes: [
          { id: "root", parentId: null, goal: "第一棵树", status: "done" },
          { id: "root/a1", parentId: "root", goal: "旧子一", status: "done" },
        ],
      },
    ],
    currentNodeId: "root2",
    currentGoal: "第二棵树",
    pending: [{ id: "root2", goal: "第二棵树", status: "pending" }],
    loop: { state: "idle", retries: 0, paused: true, message: "空闲" },
    mode: "free",
  };
}

/** 造一个 `/task` 面板状态（含默认折叠集合）。 */
function panelOf(): AppState {
  const rows = normalizeFlowRows(multiTreeReceipt());
  let state = reduceState(initialState(), {
    type: "command-panel-open",
    kind: "task",
  });
  state = reduceState(state, {
    type: "command-panel-data",
    kind: "task",
    rows,
  });
  return state;
}

test("多树：树头行在前, 已完成树与已完成节点默认折叠", () => {
  const rows = normalizeFlowRows(multiTreeReceipt());
  // 树头行 + 节点行: 活跃树 3 行、已完成树 3 行
  assert.equal(rows.length, 6);
  assert.match(rows[0]?.title ?? "", /root2\s+第二棵树/u);
  assert.match(rows[1]?.title ?? "", /a1|root2/u);
  assert.match(rows[3]?.title ?? "", /root\s+第一棵树/u);
  // 树头行可折叠; 已完成树默认折叠; 已完成节点默认折叠
  assert.equal(rows[0]?.foldable, true);
  assert.equal(rows[0]?.foldDefault, false);
  assert.equal(rows[3]?.foldable, true);
  assert.equal(rows[3]?.foldDefault, true);
  assert.deepEqual(defaultCollapsedOf(rows), ["tree:root", "node:root"]);
});

test("折叠：已完成树默认隐藏其节点, 活跃树节点可见", () => {
  const rows = normalizeFlowRows(multiTreeReceipt());
  const collapsed = defaultCollapsedOf(rows);
  const visible = visiblePanelIndexes(rows, collapsed);
  // 可见：活跃树树头 + 两个节点 + 已完成树树头
  assert.equal(visible.length, 4);
  assert.deepEqual(visible, [0, 1, 2, 3]);
});

test("折叠：空格折叠活跃树树头后其节点全部隐藏", () => {
  const state = panelOf();
  const panel = state.commandPanel;
  assert.ok(panel !== null);
  // 打开后默认折叠已完成树, 高亮行在第 0 行（活跃树树头）
  assert.deepEqual(panel.collapsed, ["tree:root", "node:root"]);
  const afterFold = reduceState(state, { type: "command-panel-fold" });
  assert.ok(afterFold.commandPanel !== null);
  assert.ok(afterFold.commandPanel.collapsed?.includes("tree:root2"));
  // 折叠后只剩两个树头行
  const visible = visiblePanelIndexes(
    afterFold.commandPanel.rows,
    afterFold.commandPanel.collapsed,
  );
  assert.equal(visible.length, 2);
  // 再按一次展开
  const reExpanded = reduceState(afterFold, { type: "command-panel-fold" });
  assert.ok(reExpanded.commandPanel !== null);
  assert.equal(
    (reExpanded.commandPanel.collapsed ?? []).includes("tree:root2"),
    false,
  );
});

test("折叠：无子节点的行空格不改变状态", () => {
  const rows: CommandPanelRow[] = [
    { title: "独立行", payload: "" },
    { title: "根", foldKey: "node:x", foldable: false },
  ];
  let state = reduceState(initialState(), {
    type: "command-panel-open",
    kind: "task",
  });
  state = reduceState(state, {
    type: "command-panel-data",
    kind: "task",
    rows,
  });
  const next = reduceState(state, { type: "command-panel-fold" });
  assert.deepEqual(next.commandPanel?.collapsed, []);
});

test("渲染：折叠符号与隐藏行", () => {
  const state = panelOf();
  assert.ok(state.commandPanel !== null);
  const box = buildCommandListPanelBox(state.commandPanel, 12, 80);
  const text = JSON.stringify(box);
  assert.match(text, /▽/u, "活跃树树头画展开符号");
  assert.match(text, /▷/u, "已完成树树头画折叠符号");
  assert.doesNotMatch(text, /旧子一/u, "已完成树的节点默认不显示");
});

test("提示行：/task 面板给出空格键说明", () => {
  assert.match(commandPanelHint("task"), /空格/u);
  assert.doesNotMatch(commandPanelHint("tools"), /空格/u);
});

test("按键路径：空格（字符 ` `）经面板键位切换折叠", async () => {
  const { createTestApp } = await import("./helpers/appHarness.ts");
  const cFlow = (): unknown => ({ status: async () => multiTreeReceipt() });
  const { app, press, flush } = createTestApp({ cFlow });
  for (const ch of "/task") press(ch);
  press("enter");
  await flush();
  await new Promise((resolve) => setTimeout(resolve, 5));
  const before = app.state.commandPanel;
  assert.ok(before !== null);
  assert.equal(before.kind, "task");
  assert.deepEqual(before.collapsed, ["tree:root", "node:root"]);
  // 高亮第 0 行（活跃树树头），按空格应折叠它
  press(" ");
  await flush();
  const after = app.state.commandPanel;
  assert.ok(after !== null);
  assert.deepEqual(after.collapsed, ["tree:root", "node:root", "tree:root2"]);
  app.dispose({ exit: false });
});

test("灰字：已完成树与已完成节点标 muted, 活跃树不标", () => {
  const rows = normalizeFlowRows(multiTreeReceipt());
  // 6 行: 活跃树（头 + 2 节点）+ 已完成树（头 + 2 节点）
  assert.equal(rows[0]?.muted ?? false, false, "活跃树头不灰");
  assert.equal(rows[1]?.muted ?? false, false, "活跃树未完成节点不灰");
  assert.equal(rows[3]?.muted, true, "已完成树头灰");
  assert.equal(rows[4]?.muted, true, "已完成节点灰");
});

test("灰字：渲染层用 gray 上色（状态色优先）", () => {
  const state = panelOf();
  assert.ok(state.commandPanel !== null);
  const text = JSON.stringify(
    buildCommandListPanelBox(state.commandPanel, 12, 80),
  );
  assert.match(text, /gray/u, "已完成行带 gray 前景色");
});

test("保鲜重拉（command-panel-data）保持用户折叠选择，新行沿用默认值", () => {
  const rows: CommandPanelRow[] = [
    { title: "活跃树", foldKey: "tree:a", foldable: true, foldDefault: false },
    {
      title: "活跃子",
      foldKey: "node:a1",
      foldParent: "tree:a",
      foldable: false,
      foldDefault: false,
    },
    { title: "已完成树", foldKey: "tree:b", foldable: true, foldDefault: true },
    {
      title: "已完成子",
      foldKey: "node:b1",
      foldParent: "tree:b",
      foldable: false,
      foldDefault: true,
    },
  ];
  let state = reduceState(initialState(), {
    type: "command-panel-open",
    kind: "task",
  });
  state = reduceState(state, {
    type: "command-panel-data",
    kind: "task",
    rows,
  });
  assert.deepEqual(state.commandPanel?.collapsed, ["tree:b"]);
  // 用户折叠活跃树（当前高亮第 0 行）
  state = reduceState(state, { type: "command-panel-fold" });
  assert.deepEqual(state.commandPanel?.collapsed, ["tree:b", "tree:a"]);
  // 保鲜重拉：用户折叠态保持
  state = reduceState(state, {
    type: "command-panel-data",
    kind: "task",
    rows: rows.map((r) => ({ ...r })),
  });
  assert.deepEqual(state.commandPanel?.collapsed, ["tree:b", "tree:a"]);
  // 用户展开已完成树（重拉后两棵树都折叠，可见行为 0/2，高亮移到第 2 行）
  state = reduceState(state, {
    type: "command-panel-move",
    delta: 1,
  });
  state = reduceState(state, { type: "command-panel-fold" });
  assert.deepEqual(state.commandPanel?.collapsed, ["tree:a"]);
  // 再次重拉：展开态不被默认值重新折叠
  state = reduceState(state, {
    type: "command-panel-data",
    kind: "task",
    rows: rows.map((r) => ({ ...r })),
  });
  assert.deepEqual(state.commandPanel?.collapsed, ["tree:a"]);
  // 新出现、之前不存在的默认折叠键才采用默认
  const nextRows: CommandPanelRow[] = [
    ...rows,
    { title: "新树", foldKey: "tree:c", foldable: true, foldDefault: true },
  ];
  state = reduceState(state, {
    type: "command-panel-data",
    kind: "task",
    rows: nextRows,
  });
  assert.deepEqual(state.commandPanel?.collapsed, ["tree:a", "tree:c"]);
});
