/**
 * c-flow 树操作用例: 建根、展开（同父顺序）、先序 / 后序、未完成列表、后继集合与当前节点前移。
 *
 * 覆盖: `buildNode` 的 id、缺省验收方式与后端, `preorder` / `postorder` / `unfinished`
 *   的遍历, `currentTaskOf` 的当前任务选择（含父节点待验收优先、停住的节点仍算当前）、
 *   `successorsOf` 的回滚范围、`advanceCurrent` 与 `isTreeComplete` 的终态,
 *   以及节点声明校验。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  advanceCurrent,
  assertNodeSpec,
  buildNode,
  childrenOf,
  currentTaskOf,
  findNode,
  isTreeComplete,
  maxChildOrder,
  postorder,
  preorder,
  resolveAcceptKind,
  resolveBackend,
  rollbackMeta,
  rootNode,
  successorsOf,
  toNodeStage,
  withStatus,
} from "../src/tree.ts";
import type { FlowMeta, FlowNode } from "../src/types.ts";

/** 建一棵「根 + 两个子节点」的树（root/a1 下再挂 root/a1/b1）。 */
function sampleTree(): { meta: FlowMeta; nodes: readonly FlowNode[] } {
  const createdAt = 1000;
  const root = buildNode(
    { goal: "总目标", plan: ["第一件事"] },
    null,
    1,
    createdAt,
  );
  const first = buildNode({ goal: "子一" }, root.id, 1, createdAt);
  const second = buildNode({ goal: "子二" }, root.id, 2, createdAt);
  const grand = buildNode({ goal: "孙一" }, first.id, 1, createdAt);
  const nodes = [root, first, second, grand];
  const meta: FlowMeta = {
    rootId: root.id,
    currentNodeId: root.id,
    createdAt,
    nextStageSeq: 1,
    nextLogSeq: 1,
  };
  return { meta, nodes };
}

test("建根: id 为 root, 缺省验收方式与后端", () => {
  const built = buildNode({ goal: " 把任务树跑起来 " }, null, 1, 1000);
  assert.equal(built.id, "root");
  assert.equal(built.parentId, null);
  assert.equal(built.order, 1);
  assert.equal(built.goal, "把任务树跑起来");
  assert.equal(built.status, "pending");
  assert.equal(built.retries, 0);
  assert.equal(built.createdAt, 1000);
  assert.equal(built.acceptKind, "skipped");
  assert.deepEqual(built.backend, { kind: "command" });
});

test("验收方式缺省: 有命令即 mechanical, 显式声明优先", () => {
  assert.equal(
    resolveAcceptKind({ goal: "g", acceptCommand: "true" }),
    "mechanical",
  );
  assert.equal(resolveAcceptKind({ goal: "g" }), "skipped");
  assert.equal(
    resolveAcceptKind({
      goal: "g",
      acceptCommand: "true",
      acceptKind: "semantic",
    }),
    "semantic",
  );
  assert.deepEqual(
    resolveBackend({
      goal: "g",
      backend: { kind: "subagent", prompt: "看代码" },
    }),
    { kind: "subagent", prompt: "看代码" },
  );
  assert.deepEqual(
    resolveBackend({ goal: "g", backend: { kind: "command" } }),
    {
      kind: "command",
    },
  );
});

test("展开: 同父顺序从 1 起算并接在已有子节点之后", () => {
  const { nodes } = sampleTree();
  assert.equal(childrenOf(nodes, "root").length, 2);
  assert.equal(maxChildOrder(nodes, "root"), 2);
  assert.equal(maxChildOrder(nodes, "root/a1"), 1);
  assert.equal(maxChildOrder(nodes, null), 1);
  const extraBuilt = buildNode(
    { goal: "子三" },
    "root",
    maxChildOrder(nodes, "root") + 1,
    2000,
  );
  assert.equal(extraBuilt.order, 3);
  assert.equal(extraBuilt.id, "root/a3");
});

test("层级 id 由父与同父顺序推出: 同父异序不同, 异父同序也不同", () => {
  const { nodes } = sampleTree();
  // 同父两个子节点: 顺序不同则 id 不同
  assert.equal(findNode(nodes, "root/a1")?.goal, "子一");
  assert.equal(findNode(nodes, "root/a2")?.goal, "子二");
  assert.notEqual(
    findNode(nodes, "root/a1")?.id,
    findNode(nodes, "root/a2")?.id,
  );
  // 不同父的同号子节点: 深度字母不同, id 仍不同
  assert.equal(findNode(nodes, "root/a1/b1")?.goal, "孙一");
  assert.notEqual(
    findNode(nodes, "root/a1")?.id,
    findNode(nodes, "root/a1/b1")?.id,
  );
});

test("先序遍历: 根 → 子一 → 孙一 → 子二", () => {
  const { nodes, meta } = sampleTree();
  assert.deepEqual(
    preorder(nodes, meta.rootId).map((node) => node.goal),
    ["总目标", "子一", "孙一", "子二"],
  );
  assert.equal(rootNode(nodes)?.id, "root");
  assert.equal(findNode(nodes, "root/a2")?.goal, "子二");
  assert.equal(findNode(nodes, "nope"), undefined);
});

test("未完成列表: 状态非 done 的节点按先序", () => {
  const { nodes, meta } = sampleTree();
  const after = nodes.map((node) =>
    node.id === "root/a1" ? withStatus(node, "done") : node,
  );
  assert.deepEqual(
    preorder(after, meta.rootId).map((node) => node.id),
    ["root", "root/a1", "root/a1/b1", "root/a2"],
  );
  // root/a1 已通过, 它下面的孙节点成为当前任务
  assert.equal(currentTaskOf(after, meta.rootId)?.id, "root/a1/b1");
});

test("当前任务选择: 取第一个未完成叶子, 父节点待验收时优先于后面的兄弟", () => {
  const { nodes, meta } = sampleTree();
  // 后序是 root/a1/b1, root/a1, root/a2, root
  assert.equal(currentTaskOf(nodes, meta.rootId)?.id, "root/a1/b1");
  const markDone = (
    list: readonly FlowNode[],
    id: string,
  ): readonly FlowNode[] =>
    list.map((node) => (node.id === id ? withStatus(node, "done") : node));
  // 孙一 done 后子一进入待验收（子节点全 done）, 排在子二之前
  const grandDone = markDone(nodes, "root/a1/b1");
  assert.equal(currentTaskOf(grandDone, meta.rootId)?.id, "root/a1");
  // 子一 done 后轮到子二
  const firstDone = markDone(grandDone, "root/a1");
  assert.equal(currentTaskOf(firstDone, meta.rootId)?.id, "root/a2");
  // 子二 done 后根进入待验收
  const secondDone = markDone(firstDone, "root/a2");
  assert.equal(currentTaskOf(secondDone, meta.rootId)?.id, "root");
  // 全部 done: 没有当前任务
  assert.equal(
    currentTaskOf(markDone(secondDone, "root"), meta.rootId),
    undefined,
  );
});

test("当前节点前移: 取新的当前任务, 整树完成时保留末值", () => {
  const { nodes, meta } = sampleTree();
  const allDone = nodes.map((node) => withStatus(node, "done"));
  assert.equal(advanceCurrent(meta, allDone).currentNodeId, meta.currentNodeId);
  const grandDone = nodes.map((node) =>
    node.id === "root/a1/b1" ? withStatus(node, "done") : node,
  );
  // 叶子通过后当前任务前移到它的父节点（待验收父节点优先）
  assert.equal(advanceCurrent(meta, grandDone).currentNodeId, "root/a1");
  const firstDone = grandDone.map((node) =>
    node.id === "root/a1" ? withStatus(node, "done") : node,
  );
  assert.equal(advanceCurrent(meta, firstDone).currentNodeId, "root/a2");
  assert.equal(isTreeComplete(allDone, meta.rootId), true);
  assert.equal(isTreeComplete(nodes, meta.rootId), false);
});

test("父节点验收: 子节点全部 done 之后才轮到父节点", () => {
  // root/a1 下挂 b1 / b2, 根另有子节点 root/a2
  const root = buildNode({ goal: "总目标" }, null, 1, 1000);
  const first = buildNode({ goal: "子一" }, root.id, 1, 1000);
  const second = buildNode({ goal: "子二" }, root.id, 2, 1000);
  const grandOne = buildNode({ goal: "孙一" }, first.id, 1, 1000);
  const grandTwo = buildNode({ goal: "孙二" }, first.id, 2, 1000);
  let nodes: readonly FlowNode[] = [root, first, second, grandOne, grandTwo];
  const rootId = root.id;

  const current = (): string | undefined => currentTaskOf(nodes, rootId)?.id;
  const markDone = (id: string): void => {
    nodes = nodes.map((node) =>
      node.id === id ? withStatus(node, "done") : node,
    );
  };

  // 当前任务是先序第一个未完成叶子; 子一还有未完成子节点, 不是当前任务
  assert.equal(current(), "root/a1/b1");
  markDone("root/a1/b1");
  assert.equal(current(), "root/a1/b2");
  // 孙二 done 后子一进入待验收, 且排在同级 root/a2 之前
  markDone("root/a1/b2");
  assert.equal(current(), "root/a1");
  // 子一 done 后才轮到子二
  markDone("root/a1");
  assert.equal(current(), "root/a2");
  // 子二 done 后根进入待验收
  markDone("root/a2");
  assert.equal(current(), "root");
  // 根 done 后没有当前任务
  markDone("root");
  assert.equal(current(), undefined);
});

test("当前任务: failed 与 blocked 的叶子仍是当前任务, 不跳过", () => {
  const root = buildNode({ goal: "总目标" }, null, 1, 1);
  const first = buildNode({ goal: "子一" }, root.id, 1, 1);
  const second = buildNode({ goal: "子二" }, root.id, 2, 1);
  const nodes = [root, first, second];
  assert.equal(currentTaskOf(nodes, root.id)?.id, "root/a1");
  // 子一 failed: 仍是当前任务, 推进停在这一步等指令
  const failed = nodes.map((node) =>
    node.id === "root/a1" ? withStatus(node, "failed") : node,
  );
  assert.equal(currentTaskOf(failed, root.id)?.id, "root/a1");
  // 子一 blocked: 同样仍是当前任务
  const blocked = nodes.map((node) =>
    node.id === "root/a1" ? withStatus(node, "blocked") : node,
  );
  assert.equal(currentTaskOf(blocked, root.id)?.id, "root/a1");
  // 子一 done 后才轮到子二
  const done = nodes.map((node) =>
    node.id === "root/a1" ? withStatus(node, "done") : node,
  );
  assert.equal(currentTaskOf(done, root.id)?.id, "root/a2");
});

test("单节点树: 前移取不到, 当前节点保留最后一个", () => {
  const built = buildNode({ goal: "只有一个" }, null, 1, 1000);
  const meta: FlowMeta = {
    rootId: "root",
    currentNodeId: "root",
    createdAt: 1000,
    nextStageSeq: 1,
    nextLogSeq: 1,
  };
  const done = [withStatus(built, "done")];
  assert.equal(currentTaskOf(done, "root"), undefined);
  assert.equal(advanceCurrent(meta, done).currentNodeId, "root");
  assert.equal(isTreeComplete(done, "root"), true);
  assert.equal(isTreeComplete([], "root"), true);
});

test("空树: 先序、后序、未完成与当前任务都为空", () => {
  assert.deepEqual(preorder([], "root"), []);
  assert.deepEqual(postorder([], "root"), []);
  assert.equal(currentTaskOf([], "root"), undefined);
  assert.deepEqual(successorsOf([], "root", "root"), []);
  assert.equal(isTreeComplete([], "root"), true);
});

test("后继集合: 目标之后的先序全部（子孙与其后同级）", () => {
  const { nodes, meta } = sampleTree();
  assert.deepEqual(
    successorsOf(nodes, meta.rootId, "root").map((node) => node.id),
    ["root/a1", "root/a1/b1", "root/a2"],
  );
  assert.deepEqual(
    successorsOf(nodes, meta.rootId, "root/a1").map((node) => node.id),
    ["root/a1/b1", "root/a2"],
  );
  assert.deepEqual(successorsOf(nodes, meta.rootId, "root/a2"), []);
  assert.deepEqual(successorsOf(nodes, meta.rootId, "nope"), []);
});

test("回滚元数据: 当前节点置回目标", () => {
  const { meta } = sampleTree();
  const moved: FlowMeta = { ...meta, currentNodeId: "root/a2" };
  assert.equal(rollbackMeta(moved, "root/a1").currentNodeId, "root/a1");
  // 三个游标不动
  assert.equal(rollbackMeta(moved, "root/a1").nextStageSeq, meta.nextStageSeq);
  assert.equal(rollbackMeta(moved, "root/a1").nextLogSeq, meta.nextLogSeq);
});

test("阶段归属与节点声明校验", () => {
  assert.deepEqual(toNodeStage({ name: "plan", order: 1, readonly: true }), {
    name: "plan",
    order: 1,
    readonly: true,
  });
  assert.equal(toNodeStage({ name: "plan", order: 1 }).readonly, false);
  assert.throws(() => assertNodeSpec(null, 0), /不是对象/u);
  assert.throws(() => assertNodeSpec({}, 1), /缺少非空 goal/u);
  assert.throws(
    () => assertNodeSpec({ goal: "g", plan: "x" }, 0),
    /plan 必须是/u,
  );
  assert.throws(
    () => assertNodeSpec({ goal: "g", acceptKind: "human" }, 0),
    /acceptKind 不合法/u,
  );
  assert.throws(
    () => assertNodeSpec({ goal: "g", backend: { kind: "magic" } }, 0),
    /backend\.kind 不合法/u,
  );
  assert.deepEqual(assertNodeSpec({ goal: "ok" }, 0), { goal: "ok" });
});
