/**
 * c-flow 存续层用例: 四条存续键、写顺序、会话隔离、畸形条目与节点 id 分派。
 *
 * 覆盖: `createStore` 的四组读写删、`commit` 的写顺序（记录 → 日志 → 删节点 → 写节点 → 元数据）、
 *   会话 id 归一、`ids.ts` 的层级节点 id（`root` / `root/a1`）与键名、节点 `container` 字段的
 *   存取与旧条目兼容。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CATEGORY_LOG,
  CATEGORY_META,
  CATEGORY_NODE,
  CATEGORY_STAGE,
  META_KEY,
  PENDING_MODE_KEY,
  ROOT_NODE_ID,
  childIdFor,
  depthLetter,
  depthOfId,
  logKey,
  nodeKey,
  stageKey,
} from "../src/ids.ts";
import { createStore, normalizeSessionId } from "../src/store.ts";
import type {
  FlowChangeLog,
  FlowMeta,
  FlowNode,
  FlowStageRecord,
} from "../src/types.ts";
import { FakeMemory } from "./fake-host.ts";

const META: FlowMeta = {
  rootId: "root",
  currentNodeId: "root",
  createdAt: 1000,
  nextStageSeq: 2,
  nextLogSeq: 3,
};

const NODE: FlowNode = {
  id: "root",
  parentId: null,
  order: 1,
  goal: "把任务树跑起来",
  plan: ["先读文档", "再写实现"],
  acceptCommand: "true",
  acceptKind: "mechanical",
  backend: { kind: "command", script: "true" },
  status: "pending",
  retries: 0,
  createdAt: 1000,
};

const STAGE: FlowStageRecord = {
  seq: 1,
  nodeId: "root",
  stage: "plan",
  result: "passed",
  command: "true",
  code: 0,
  stdoutSummary: "ok",
  stderrSummary: "",
  at: 2000,
  retries: 0,
};

const LOG: FlowChangeLog = {
  seq: 2,
  at: 2000,
  action: "advance",
  nodeId: "root",
  fields: ["status", "currentNodeId"],
  before: "status=pending",
  after: "status=done",
};

test("节点 id 分派: 根 root, 子节点按父与同父顺序推出层级路径", () => {
  assert.equal(ROOT_NODE_ID, "root");
  assert.equal(childIdFor("root", 1), "root/a1");
  assert.equal(childIdFor("root", 2), "root/a2");
  assert.equal(childIdFor("root/a1", 2), "root/a1/b2");
  assert.equal(depthOfId("root"), 0);
  assert.equal(depthOfId("root/a1"), 1);
  assert.equal(depthOfId("root/a1/b2"), 2);
  assert.equal(depthLetter(1), "a");
  assert.equal(depthLetter(26), "z");
  assert.equal(depthLetter(27), "aa");
  assert.throws(() => childIdFor("root", 0), /同父顺序不合法/u);
  assert.throws(() => depthOfId("x"), /节点 id 不合法/u);
});

test("四类存续键的键名与分类", () => {
  assert.equal(nodeKey("root"), "node/root");
  assert.equal(stageKey(2), "stage/2");
  assert.equal(logKey(7), "log/7");
  assert.equal(CATEGORY_META, "flow-meta");
  assert.equal(CATEGORY_NODE, "flow-node");
  assert.equal(CATEGORY_STAGE, "flow-stage");
  assert.equal(CATEGORY_LOG, "flow-log");
});

test("写与读逐字段往返", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory);
  await store.saveMeta(META);
  await store.saveNode(NODE);
  await store.saveStage(STAGE);
  await store.saveLog(LOG);
  assert.deepEqual(await store.readMeta(), META);
  assert.deepEqual(await store.readNodes(), [NODE]);
  assert.deepEqual(await store.readStages(), [STAGE]);
  assert.deepEqual(await store.readLogs(), [LOG]);
  assert.deepEqual(memory.keys(CATEGORY_META), [META_KEY]);
  assert.deepEqual(memory.keys(CATEGORY_NODE), ["node/root"]);
  assert.deepEqual(memory.keys(CATEGORY_STAGE), ["stage/1"]);
  assert.deepEqual(memory.keys(CATEGORY_LOG), ["log/2"]);
});

test("读树只读 flow-meta 与 flow-node 两个分类", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory);
  await store.saveMeta(META);
  await store.saveNode(NODE);
  await store.saveStage(STAGE);
  const tree = await store.readTree();
  assert.ok(tree !== undefined);
  assert.deepEqual(tree.meta, META);
  assert.deepEqual(tree.nodes, [NODE]);
  // 记录不随读树返回: 只有两条（meta 与 node）
  assert.equal(memory.calls.length, 3);
});

test("commit 的写顺序是记录 → 日志 → 删节点 → 写节点 → 元数据", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory);
  await store.commit({
    stage: STAGE,
    log: LOG,
    deleteNodeIds: ["root/a9"],
    nodes: [NODE],
    meta: META,
  });
  assert.deepEqual(
    memory.calls.map((call) => `${call.op}:${call.category}:${call.key}`),
    [
      "write:flow-stage:stage/1",
      "write:flow-log:log/2",
      "delete:flow-node:node/root/a9",
      "write:flow-node:node/root",
      "write:flow-meta:meta",
    ],
  );
});

test("会话 id 归一与按会话隔离", async () => {
  assert.equal(normalizeSessionId("  s-1  "), "s-1");
  assert.equal(normalizeSessionId("   "), undefined);
  assert.equal(normalizeSessionId(42), undefined);
  const memory = new FakeMemory();
  const store = createStore(memory);
  await store.saveMeta(META, "s-1");
  assert.deepEqual(await store.readMeta("s-1"), META);
  assert.equal(await store.readMeta("s-2"), undefined);
  assert.equal(memory.calls[0]?.sessionId, "s-1");
});

test("畸形条目跳过, 不打断读树", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory);
  await memory.write({
    level: "S",
    category: CATEGORY_NODE,
    key: "node/broken",
    text: "{不是 JSON",
  });
  await memory.write({
    level: "S",
    category: CATEGORY_NODE,
    key: "node/no-goal",
    text: JSON.stringify({ id: "root/a1" }),
  });
  await store.saveNode(NODE);
  const nodes = await store.readNodes();
  assert.deepEqual(
    nodes.map((node) => node.id),
    ["root"],
  );
});

test("待用模式只写 flow-meta / pending-mode, 不动 meta", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory);
  await store.saveMeta(META);
  await store.savePendingMode("plan");
  assert.equal(await store.readPendingMode(), "plan");
  assert.deepEqual(await store.readMeta(), META);
  assert.deepEqual([...memory.keys(CATEGORY_META)].sort(), [
    META_KEY,
    PENDING_MODE_KEY,
  ]);
});

test("清单写保持位走 memorize('c-flow', …)", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory);
  await store.memorizeChecklist("清单正文");
  assert.deepEqual(memory.memorizeCalls, [
    { owner: "c-flow", text: "清单正文" },
  ]);
});

test("memorize 缺面时抛明示例外", async () => {
  const memory = new FakeMemory();
  const store = createStore({
    read: async () => [],
    write: async () => undefined,
    delete: async () => 0,
  });
  await assert.rejects(store.memorizeChecklist("清单"), /缺 memorize/u);
  void memory;
});

test("container 字段存取: 带 container 往返, 旧条目缺省按非容器", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory);
  const containerNode: FlowNode = {
    ...NODE,
    id: "root/a1",
    parentId: "root",
    container: true,
  };
  await store.saveNode(containerNode);
  assert.deepEqual(await store.readNodes(), [containerNode]);
  // 旧条目（没有 container 字段）反序列化后不带该字段, 判定为缺省 false
  await memory.write({
    level: "S",
    category: CATEGORY_NODE,
    key: "node/root/a2",
    text: JSON.stringify({ ...NODE, id: "root/a2", parentId: "root" }),
  });
  const nodes = await store.readNodes();
  const legacy = nodes.find((node) => node.id === "root/a2");
  assert.equal(legacy?.container, undefined);
  assert.equal(legacy?.container === true, false);
});

test("deleteNode 按 node/<id> 删单条", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory);
  await store.saveNode(NODE);
  await store.deleteNode("root");
  assert.equal(memory.calls.at(-1)?.key, "node/root");
  assert.deepEqual(await store.readNodes(), []);
});
