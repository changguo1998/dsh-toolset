/**
 * c-flow 任务清单用例: 只拼当前任务、末尾附节点顺序约束、记号取值、逐字同文本与保持位刷新。
 *
 * 覆盖: `buildChecklist` 只写当前节点与执行规划条目（不下发完整任务树）并在末尾附
 *   `NODE_ORDER_LINE`, 同树同文本; `refreshChecklist` 写 `memorize("c-flow", 清单)`、
 *   无活跃工作（无树 / 整树完成）时写「开始任务时优先建任务树」、写入失败只告警不抛。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  NODE_ORDER_LINE,
  NO_TREE_CHECKLIST,
  buildChecklist,
  composeChecklist,
  refreshChecklist,
  refreshChecklistFor,
  statusMark,
} from "../src/checklist.ts";
import { createWarner } from "../src/log.ts";
import { createStore } from "../src/store.ts";
import type { FlowMeta, FlowNode } from "../src/types.ts";
import { FakeMemory } from "./fake-host.ts";

const META: FlowMeta = {
  rootId: "root",
  currentNodeId: "root",
  createdAt: 1000,
  nextStageSeq: 1,
  nextLogSeq: 1,
};

const ROOT: FlowNode = {
  id: "root",
  parentId: null,
  order: 1,
  goal: "把流程包实现完",
  plan: ["读完三份文档", "实现推进与验收"],
  acceptKind: "skipped",
  backend: { kind: "command" },
  stage: { name: "plan", order: 1, readonly: true },
  status: "pending",
  retries: 0,
  createdAt: 1000,
};

const CHILD: FlowNode = {
  id: "root/a1",
  parentId: "root",
  order: 1,
  goal: "实现存续层",
  plan: ["写 store.ts"],
  acceptKind: "mechanical",
  acceptCommand: "true",
  backend: { kind: "command", script: "true" },
  status: "pending",
  retries: 2,
  createdAt: 1000,
};

const FAILED: FlowNode = {
  ...CHILD,
  id: "root/a2",
  order: 2,
  goal: "实现工具面",
  status: "failed",
};

const BLOCKED: FlowNode = {
  ...CHILD,
  id: "root/a3",
  order: 3,
  goal: "真机联调",
  status: "blocked",
};

/** 造一棵四节点树。 */
function sampleTree(): {
  meta: FlowMeta;
  nodes: readonly FlowNode[];
} {
  return {
    meta: META,
    nodes: [ROOT, CHILD, FAILED, BLOCKED],
  };
}

test("只拼当前任务: 先序第一个未完成叶子 + 执行规划编号 + 顺序约束行", () => {
  const text = buildChecklist(sampleTree());
  const lines = text.split("\n");
  assert.equal(lines[0], "当前任务（根 root，模式 free）");
  assert.equal(lines[1], "当前节点 root/a1: 实现存续层");
  assert.equal(lines[2], "执行规划:");
  assert.equal(lines[3], "  1. 写 store.ts");
  assert.equal(lines[4], NODE_ORDER_LINE);
  assert.equal(lines.length, 5);
  assert.ok(!text.includes("未完成节点"));
});

test("同一棵树逐字同文本（不依赖时间与计数器）", () => {
  const first = buildChecklist(sampleTree());
  const second = buildChecklist(sampleTree());
  assert.equal(first, second);
});

test("记号取值: ○ 未验收 / △ 打回中 / ✗ 失败 / □ 阻塞 / ✓ 已通过", () => {
  assert.equal(statusMark({ ...CHILD, retries: 0 }), "○");
  assert.equal(statusMark({ ...CHILD, retries: 1 }), "△");
  assert.equal(statusMark({ ...CHILD, status: "failed" }), "✗");
  assert.equal(statusMark({ ...CHILD, status: "blocked" }), "□");
  assert.equal(statusMark({ ...CHILD, status: "done" }), "✓");
});

test("当前任务按树现算: 前一个叶子通过后清单换成下一个未完成节点", () => {
  const tree = sampleTree();
  const nodes = tree.nodes.map((node) =>
    node.id === "root/a1" ? { ...node, status: "done" as const } : node,
  );
  // 游标还停在 root, 清单仍按树算出的当前任务写
  const text = buildChecklist({ meta: tree.meta, nodes });
  assert.equal(text.split("\n")[1], "当前节点 root/a2: 实现工具面");
  assert.ok(text.includes("  1. 写 store.ts"));
  assert.ok(!text.includes("把流程包实现完"));
});

test("无执行规划时写「无」, 全部通过时仍只写当前任务", () => {
  const emptyPlan: FlowNode = { ...ROOT, plan: [] };
  const done: FlowNode = { ...emptyPlan, status: "done" };
  const text = buildChecklist({
    meta: META,
    nodes: [done],
  });
  assert.ok(text.includes("执行规划: 无"));
  assert.ok(!text.includes("未完成节点"));
  assert.equal(text.split("\n").length, 4);
  assert.equal(text.split("\n").at(-1), NODE_ORDER_LINE);
});

test("顺序约束: 清单末尾写明一次只做当前节点、不得提前实施后续节点", () => {
  const text = buildChecklist(sampleTree());
  assert.equal(text.split("\n").at(-1), NODE_ORDER_LINE);
  assert.ok(text.includes("一次只实施当前节点"));
  assert.ok(text.includes("不得提前实施后续节点"));
  assert.ok(text.includes("不得直接提交"));
});

test("阶段名不进清单: 有阶段归属也不写阶段", () => {
  const root: FlowNode = {
    ...ROOT,
    stage: { name: "规划", order: 1, readonly: true, note: "读代码与文档。" },
  };
  const text = buildChecklist({
    meta: META,
    nodes: [root],
  });
  assert.equal(text.split("\n")[1], "当前节点 root: 把流程包实现完");
  assert.ok(!text.includes("阶段 "), "阶段名与阶段文案都不进保持位");
});

test("刷新写 memorize('c-flow', 清单)", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory);
  const warner = createWarner(() => {});
  await refreshChecklist(store, sampleTree(), warner);
  assert.equal(memory.memorizeCalls.length, 1);
  assert.equal(memory.memorizeCalls[0]?.owner, "c-flow");
  assert.equal(memory.memorizeCalls[0]?.text, buildChecklist(sampleTree()));
});

test("无树与整树完成时都写「开始任务时优先建任务树」", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory);
  const warner = createWarner(() => {});
  // 从未建树
  await refreshChecklist(store, undefined, warner);
  assert.deepEqual(memory.memorizeCalls.at(-1), {
    owner: "c-flow",
    text: NO_TREE_CHECKLIST,
  });
  // 活跃树已整棵完成（没有未完成节点, 也没有活可干）
  const allDone = {
    meta: META,
    nodes: [ROOT, CHILD, FAILED, BLOCKED].map((node) => ({
      ...node,
      status: "done" as const,
    })),
  };
  await refreshChecklist(store, allDone, warner);
  assert.deepEqual(memory.memorizeCalls.at(-1), {
    owner: "c-flow",
    text: NO_TREE_CHECKLIST,
  });
});

test("终态提示写保持位: 有活跃树附在清单末尾, 无活跃树放提示在前、常驻提示在后", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory);
  const warner = createWarner(() => {});
  const activeNotice = "节点 root/a1 阻塞，推进已停住：缺 cRun";
  await refreshChecklist(store, sampleTree(), warner, activeNotice);
  assert.equal(
    memory.memorizeCalls.at(-1)?.text,
    `${buildChecklist(sampleTree())}\n\n${activeNotice}`,
  );
  // 整树完成（无活跃工作）: 完成提示在前, 常驻的「开始任务时优先建任务树」在后
  const allDone = {
    meta: META,
    nodes: [ROOT, CHILD, FAILED, BLOCKED].map((node) => ({
      ...node,
      status: "done" as const,
    })),
  };
  const doneNotice = "整树推进完成：最后一个节点 root 已通过验收。";
  await refreshChecklist(store, allDone, warner, doneNotice);
  assert.equal(
    memory.memorizeCalls.at(-1)?.text,
    `${doneNotice}\n\n${NO_TREE_CHECKLIST}`,
  );
  // 空 / 纯空白提示按无提示处理
  assert.equal(
    composeChecklist(sampleTree(), "   "),
    buildChecklist(sampleTree()),
  );
});

test("写入失败只告警一次, 不抛", async () => {
  const memory = new FakeMemory();
  memory.failOnMemorize = new Error("落盘失败");
  const store = createStore(memory);
  const warnings: string[] = [];
  const warner = createWarner((message) => warnings.push(message));
  await refreshChecklist(store, sampleTree(), warner);
  await refreshChecklist(store, sampleTree(), warner);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /清单写入保持位失败/u);
});

test("refreshChecklistFor 现读树后刷新", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory);
  const warner = createWarner(() => {});
  // 无活跃工作（无树）时写「开始任务时优先建任务树」
  await refreshChecklistFor(store, "s-1", warner);
  assert.deepEqual(memory.memorizeCalls.at(-1), {
    owner: "c-flow",
    text: NO_TREE_CHECKLIST,
  });
  // 有树时写清单
  await store.saveMeta(sampleTree().meta, "s-1");
  for (const node of sampleTree().nodes) await store.saveNode(node, "s-1");
  await refreshChecklistFor(store, "s-1", warner);
  assert.equal(memory.memorizeCalls.at(-1)?.text, buildChecklist(sampleTree()));
});

test("存续层缺面时刷新直接跳过", async () => {
  const warner = createWarner(() => {});
  await refreshChecklist(undefined, sampleTree(), warner);
  await refreshChecklistFor(undefined, undefined, warner);
});
