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

/** 建一棵「根 + 两个子节点」的树（n1 下再挂 n3）。 */
function sampleTree(): { meta: FlowMeta; nodes: readonly FlowNode[] } {
  const createdAt = 1000;
  const rootBuilt = buildNode({ goal: "总目标", plan: ["第一件事"] }, null, 1, {
    createdAt,
    nextNodeSeq: 1,
  });
  const root = rootBuilt.node;
  const firstBuilt = buildNode({ goal: "子一" }, root.id, 1, rootBuilt.cursor);
  const secondBuilt = buildNode(
    { goal: "子二" },
    root.id,
    2,
    firstBuilt.cursor,
  );
  const grandBuilt = buildNode(
    { goal: "孙一" },
    firstBuilt.node.id,
    1,
    secondBuilt.cursor,
  );
  const nodes = [root, firstBuilt.node, secondBuilt.node, grandBuilt.node];
  const meta: FlowMeta = {
    rootId: root.id,
    currentNodeId: root.id,
    createdAt,
    nextNodeSeq: grandBuilt.cursor.nextNodeSeq,
    nextStageSeq: 1,
    nextLogSeq: 1,
  };
  return { meta, nodes };
}

test("建根: id 为 root, 缺省验收方式与后端", () => {
  const built = buildNode({ goal: " 把任务树跑起来 " }, null, 1, {
    createdAt: 1000,
    nextNodeSeq: 1,
  });
  assert.equal(built.node.id, "root");
  assert.equal(built.node.parentId, null);
  assert.equal(built.node.order, 1);
  assert.equal(built.node.goal, "把任务树跑起来");
  assert.equal(built.node.status, "pending");
  assert.equal(built.node.retries, 0);
  assert.equal(built.node.acceptKind, "skipped");
  assert.deepEqual(built.node.backend, { kind: "command" });
  assert.equal(built.cursor.nextNodeSeq, 2);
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
  assert.equal(maxChildOrder(nodes, "n1"), 1);
  assert.equal(maxChildOrder(nodes, null), 1);
  const extraBuilt = buildNode(
    { goal: "子三" },
    "root",
    maxChildOrder(nodes, "root") + 1,
    { createdAt: 2000, nextNodeSeq: 5 },
  );
  assert.equal(extraBuilt.node.order, 3);
  assert.equal(extraBuilt.node.id, "n4");
});

test("先序遍历: 根 → 子一 → 孙一 → 子二", () => {
  const { nodes, meta } = sampleTree();
  assert.deepEqual(
    preorder(nodes, meta.rootId).map((node) => node.goal),
    ["总目标", "子一", "孙一", "子二"],
  );
  assert.equal(rootNode(nodes)?.id, "root");
  assert.equal(findNode(nodes, "n2")?.goal, "子二");
  assert.equal(findNode(nodes, "nope"), undefined);
});

test("未完成列表: 状态非 done 的节点按先序", () => {
  const { nodes, meta } = sampleTree();
  const after = nodes.map((node) =>
    node.id === "n1" ? withStatus(node, "done") : node,
  );
  assert.deepEqual(
    preorder(after, meta.rootId).map((node) => node.id),
    ["root", "n1", "n3", "n2"],
  );
  // n1 已通过, 先序下一个待验收节点是它的子节点 n3
  const pending = nextPendingAfter(after, meta.rootId, "root");
  assert.equal(pending?.id, "n3");
});

test("当前节点前移序列: root → n1 → n3 → n2 → 取不到即完成", () => {
  const { nodes, meta } = sampleTree();
  // 先序是 root, n1, n3, n2
  assert.equal(nextPendingAfter(nodes, meta.rootId, "root")?.id, "n1");
  assert.equal(nextPendingAfter(nodes, meta.rootId, "n1")?.id, "n3");
  assert.equal(nextPendingAfter(nodes, meta.rootId, "n3")?.id, "n2");
  assert.equal(nextPendingAfter(nodes, meta.rootId, "n2"), undefined);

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
  assert.equal(current.currentNodeId, "n1");
  assert.equal(isTreeComplete(allDone, meta.rootId), true);
  assert.equal(isTreeComplete(nodes, meta.rootId), false);
});

test("单节点树: 前移取不到, 当前节点保留最后一个", () => {
  const built = buildNode({ goal: "只有一个" }, null, 1, {
    createdAt: 1000,
    nextNodeSeq: 1,
  });
  const meta: FlowMeta = {
    rootId: "root",
    currentNodeId: "root",
    createdAt: 1000,
    nextNodeSeq: 2,
    nextStageSeq: 1,
    nextLogSeq: 1,
  };
  const done = [withStatus(built.node, "done")];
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
    ["n1", "n3", "n2"],
  );
  assert.deepEqual(
    successorsOf(nodes, meta.rootId, "n1").map((node) => node.id),
    ["n3", "n2"],
  );
  assert.deepEqual(successorsOf(nodes, meta.rootId, "n2"), []);
  assert.deepEqual(successorsOf(nodes, meta.rootId, "nope"), []);
});

test("回滚元数据: 当前节点置回目标", () => {
  const { meta } = sampleTree();
  const moved: FlowMeta = { ...meta, currentNodeId: "n2" };
  assert.equal(rollbackMeta(moved, "n1").currentNodeId, "n1");
  assert.equal(rollbackMeta(moved, "n1").nextNodeSeq, meta.nextNodeSeq);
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
