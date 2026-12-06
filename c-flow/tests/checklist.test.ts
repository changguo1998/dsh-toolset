/**
 * c-flow 任务清单用例: 三段机械拼装、记号取值、逐字同文本与保持位刷新。
 *
 * 覆盖: `buildChecklist` 的三段（当前节点 + 执行规划条目 + 未完成节点列表）与 `○` / `△` /
 *   `✗` / `□` / `▶` 记号, 同树同文本; `refreshChecklist` 写 `memorize("c-flow", 清单)`、
 *   无树写空串撤销、写入失败只告警不抛。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildChecklist,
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
  nextNodeSeq: 3,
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
  id: "n1",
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
  id: "n2",
  order: 2,
  goal: "实现工具面",
  status: "failed",
};

const BLOCKED: FlowNode = {
  ...CHILD,
  id: "n3",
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
    meta: { ...META, nextNodeSeq: 4 },
    nodes: [ROOT, CHILD, FAILED, BLOCKED],
  };
}

test("三段拼装: 当前节点 + 执行规划编号 + 未完成节点列表", () => {
  const text = buildChecklist(sampleTree());
  const lines = text.split("\n");
  assert.equal(lines[0], "任务清单（根 root，模式 free）");
  assert.equal(lines[1], "当前节点 root（阶段 plan）: 把流程包实现完");
  assert.equal(lines[2], "执行规划:");
  assert.equal(lines[3], "  1. 读完三份文档");
  assert.equal(lines[4], "  2. 实现推进与验收");
  assert.equal(lines[5], "未完成节点:");
  assert.equal(lines[6], "  ▶ ○ root 把流程包实现完");
  assert.equal(lines[7], "  △ n1 实现存续层");
  assert.equal(lines[8], "  ✗ n2 实现工具面");
  assert.equal(lines[9], "  □ n3 真机联调");
  assert.equal(lines.length, 10);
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

test("当前节点前移后清单换节点与记号", () => {
  const tree = sampleTree();
  const moved: FlowMeta = { ...tree.meta, currentNodeId: "n1" };
  const text = buildChecklist({ meta: moved, nodes: tree.nodes });
  assert.equal(text.split("\n")[1], "当前节点 n1: 实现存续层");
  assert.ok(text.includes("  ▶ △ n1 实现存续层"));
  assert.ok(!text.includes("▶ ○ root"));
});

test("无执行规划时写「无」, 全部通过时写「无（全部已通过）」", () => {
  const emptyPlan: FlowNode = { ...ROOT, plan: [] };
  const done: FlowNode = { ...emptyPlan, status: "done" };
  const text = buildChecklist({
    meta: { ...META, nextNodeSeq: 2 },
    nodes: [done],
  });
  assert.ok(text.includes("执行规划: 无"));
  assert.ok(text.includes("未完成节点: 无（全部已通过）"));
});

test("无阶段归属时当前节点行不写阶段", () => {
  const root: FlowNode = { ...ROOT, stage: undefined };
  const text = buildChecklist({
    meta: { ...META, nextNodeSeq: 2 },
    nodes: [root],
  });
  assert.equal(text.split("\n")[1], "当前节点 root: 把流程包实现完");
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

test("无树时写空串撤销保持位", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory);
  const warner = createWarner(() => {});
  await refreshChecklist(store, undefined, warner);
  assert.deepEqual(memory.memorizeCalls, [{ owner: "c-flow", text: "" }]);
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
  // 无树时写空串
  await refreshChecklistFor(store, "s-1", warner);
  assert.deepEqual(memory.memorizeCalls.at(-1), { owner: "c-flow", text: "" });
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
