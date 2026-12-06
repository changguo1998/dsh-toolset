/**
 * c-flow 树操作用例: 建根、展开（同父顺序）、先序、未完成列表、后继集合与当前节点前移。
 *
 * 覆盖: `buildNode` 的 id 与缺省验收方式、`preorder` / `unfinished` 的先序、`nextPendingAfter`
 *   的前移序列（含空树与单节点）、`successorsOf` 的回滚范围、`advanceCurrent` 与
 *   `isTreeComplete` 的终态, 以及节点声明校验。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  advanceCurrent,
  assertNodeSpec,
  buildNode,
  childrenOf,
  findNode,
  isTreeComplete,
  maxChildOrder,
  nextPendingAfter,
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
  // root/a1 已通过, 先序下一个待验收节点是它的子节点 root/a1/b1
  const pending = nextPendingAfter(after, meta.rootId, "root");
  assert.equal(pending?.id, "root/a1/b1");
});

test("当前节点前移序列: root → root/a1 → root/a1/b1 → root/a2 → 取不到即完成", () => {
  const { nodes, meta } = sampleTree();
  // 先序是 root, root/a1, root/a1/b1, root/a2
  assert.equal(nextPendingAfter(nodes, meta.rootId, "root")?.id, "root/a1");
  assert.equal(
    nextPendingAfter(nodes, meta.rootId, "root/a1")?.id,
    "root/a1/b1",
  );
  assert.equal(
    nextPendingAfter(nodes, meta.rootId, "root/a1/b1")?.id,
    "root/a2",
  );
  assert.equal(nextPendingAfter(nodes, meta.rootId, "root/a2"), undefined);

  let current = meta;
  const allDone = nodes.map((node) => withStatus(node, "done"));
  assert.equal(
    advanceCurrent(current, allDone).currentNodeId,
    meta.currentNodeId,
  );
  const firstDone = nodes.map((node) =>
    node.id === "root" ? withStatus(node, "done") : node,
  );
  current = advanceCurrent(current, firstDone);
  assert.equal(current.currentNodeId, "root/a1");
  assert.equal(isTreeComplete(allDone, meta.rootId), true);
  assert.equal(isTreeComplete(nodes, meta.rootId), false);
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
  assert.equal(nextPendingAfter(done, "root", "root"), undefined);
  assert.equal(advanceCurrent(meta, done).currentNodeId, "root");
  assert.equal(isTreeComplete(done, "root"), true);
  assert.equal(isTreeComplete([], "root"), true);
});

test("空树: 先序、未完成与前移都为空", () => {
  assert.deepEqual(preorder([], "root"), []);
  assert.equal(nextPendingAfter([], "root", "root"), undefined);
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
