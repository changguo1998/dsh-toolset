/**
 * c-flow 回滚与模式用例: 删后继节点、置回未验收、追加 rollback 日志, 以及 switch / select。
 *
 * 覆盖: `flow rollback` 的删键集合与重试归零、`rollback` 日志字段、当前节点等于目标;
 *   `switch <mode>` 只写 `flow-meta` / `pending-mode` 且不改 `meta`、不写日志;
 *   `select` 的候选清单与「需显式指定」; `register` 的注销与 `free` 不可重复登记;
 *   `switch` 之后起根缺省用选中模式。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { CATEGORY_LOG, CATEGORY_NODE, META_KEY } from "../src/ids.ts";
import type { CFlow } from "../src/types.ts";
import { activeTree, makeApp, newRoot } from "./fake-host.ts";
import type { App } from "./fake-host.ts";

/** 起树并展开两个子节点。 */
async function seedTree(app: App): Promise<CFlow> {
  const service = app.service;
  await newRoot(app);
  await service.decompose({
    sessionId: app.sessionId,
    nodes: [
      { goal: "子一", acceptKind: "mechanical", acceptCommand: "true" },
      { goal: "子二", acceptKind: "mechanical", acceptCommand: "true" },
    ],
  });
  return service;
}

test("回滚: 删后继节点、目标置回 pending 且重试归零、追加 rollback 日志", async () => {
  const app = makeApp();
  const service = await seedTree(app);
  assert.deepEqual(app.memory?.keys(CATEGORY_NODE, app.sessionId), [
    "node/root",
    "node/root/a1",
    "node/root/a2",
  ]);
  const before = await service.status({ sessionId: app.sessionId });
  const target = activeTree(before).nodes.find((node) => node.id === "root/a1");
  assert.ok(target !== undefined);

  const after = await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [{ goal: "孙一", acceptKind: "mechanical", acceptCommand: "true" }],
  });
  assert.equal(after.nodes[0]?.parentId, "root/a1");

  // 通过服务面没有回滚方法, 命令面才是入口
  const receipt = await app.command?.call("flow", { "node-id": "root/a1" }, [
    "rollback",
  ]);
  assert.equal((receipt as { kind?: string }).kind, "success");
  assert.deepEqual(app.memory?.keys(CATEGORY_NODE, app.sessionId), [
    "node/root",
    "node/root/a1",
  ]);
  const status = await service.status({ sessionId: app.sessionId });
  assert.equal(status.currentNodeId, "root/a1");
  const node = activeTree(status).nodes.find((item) => item.id === "root/a1");
  assert.equal(node?.status, "pending");
  assert.equal(node?.retries, 0);
  const logs = status.logs;
  const rollbackLog = logs.at(-1);
  assert.equal(rollbackLog?.action, "rollback");
  assert.equal(rollbackLog?.nodeId, "root/a1");
  assert.deepEqual(rollbackLog?.fields, [
    "nodes",
    "status",
    "retries",
    "currentNodeId",
  ]);
  assert.match(rollbackLog?.before ?? "", /nodes=4/u);
  assert.match(rollbackLog?.after ?? "", /nodes=2/u);
});

test("回滚到根: 所有子节点被删, 当前节点回根", async () => {
  const app = makeApp();
  const service = await seedTree(app);
  await app.command?.call("flow", { "node-id": "root" }, ["rollback"]);
  const status = await service.status({ sessionId: app.sessionId });
  assert.deepEqual(
    activeTree(status).nodes.map((node) => node.id),
    ["root"],
  );
  assert.equal(status.currentNodeId, "root");
  assert.equal(status.logs.at(-1)?.action, "rollback");
});

test("回滚后清单随树刷新（被删节点从清单消失）", async () => {
  const app = makeApp();
  await seedTree(app);
  await app.command?.call("flow", { "node-id": "root" }, ["rollback"]);
  const checklist = app.memory?.lastChecklist() ?? "";
  assert.ok(checklist.includes("root"));
  assert.ok(!checklist.includes("root/a1"));
  assert.ok(!checklist.includes("子一"));
});

test("回滚置中止位: 之后的回合末不再推进", async () => {
  const app = makeApp();
  await seedTree(app);
  await app.command?.call("flow", { "node-id": "root" }, ["rollback"]);
  app.turnEnd();
  await new Promise((resolve) => setImmediate(resolve));
  const status = await app.service.status({ sessionId: app.sessionId });
  assert.match(status.loop.message, /推进已中止/u);
  assert.equal(
    activeTree(status).nodes.find((node) => node.id === "root")?.status,
    "pending",
  );
});

test("回滚未知节点回明确错误回执", async () => {
  const app = makeApp();
  await seedTree(app);
  const receipt = await app.command?.call("flow", { "node-id": "nope" }, [
    "rollback",
  ]);
  assert.equal((receipt as { kind?: string }).kind, "error");
  assert.match((receipt as { text?: string }).text ?? "", /不在会话/u);
});

test("switch 只写 pending-mode, 不改 meta、不写日志", async () => {
  const app = makeApp();
  const service = await seedTree(app);
  const metaBefore = app.memory?.text("flow-meta", META_KEY, app.sessionId);
  const logBefore = app.memory?.keys(CATEGORY_LOG, app.sessionId).length ?? 0;
  const receipt = await app.command?.call("switch", { mode: "free" });
  assert.equal((receipt as { kind?: string }).kind, "success");
  assert.equal(
    app.memory?.text("flow-meta", META_KEY, app.sessionId),
    metaBefore,
  );
  assert.equal(app.memory?.keys(CATEGORY_LOG, app.sessionId).length, logBefore);
  const status = await service.status({ sessionId: app.sessionId });
  // 当前任务按树现算（先序第一个未完成叶子）, switch 前后不变
  assert.equal(status.currentNodeId, "root/a1");
});

test("switch 未登记模式回错误回执", async () => {
  const app = makeApp();
  await seedTree(app);
  const receipt = await app.command?.call("switch", { mode: "pipeline8" });
  assert.equal((receipt as { kind?: string }).kind, "error");
  assert.match((receipt as { text?: string }).text ?? "", /未登记/u);
});

test("register 注销后模式从候选消失, free 不可重复登记", async () => {
  const app = makeApp();
  const dispose = app.service.register({
    name: "plan",
    description: "三段模式",
    stages: [
      { name: "plan", order: 1, readonly: true },
      { name: "execute", order: 2 },
      { name: "accept", order: 3 },
    ],
  });
  const withMode = await app.service.select({ type: "plan" });
  assert.deepEqual(
    withMode.candidates.map((view) => view.name),
    ["plan"],
  );
  dispose();
  dispose();
  const without = await app.service.select({ type: "plan" });
  assert.deepEqual(without.candidates, []);
  assert.throws(() => app.service.register({ name: "free" }), /内置模式/u);
});

test("select: 无描述回候选清单, 有描述唯一候选才选定", async () => {
  const app = makeApp();
  const none = await app.service.select();
  assert.equal(none.kind, "candidates");
  assert.deepEqual(
    none.candidates.map((view) => view.name),
    ["free"],
  );
  assert.match(none.reason, /未给任务描述/u);
  const selected = await app.service.select({ task: "把包实现完" });
  assert.equal(selected.kind, "selected");
  assert.equal(selected.mode?.name, "free");
  app.service.register({ name: "plan", description: "三段" });
  const multiple = await app.service.select({ task: "把包实现完" });
  assert.equal(multiple.kind, "candidates");
  assert.equal(multiple.candidates.length, 2);
  assert.match(multiple.reason, /需显式指定/u);
});

test("switch 之后起根缺省用选中模式", async () => {
  const app = makeApp();
  const dispose = app.service.register({
    name: "plan",
    description: "三段模式",
    stages: [
      { name: "plan", order: 1, readonly: true },
      { name: "execute", order: 2 },
    ],
    build: ({ task }) => ({
      goal: task,
      stage: { name: "plan", order: 1, readonly: true },
    }),
  });
  await app.service.select({ sessionId: app.sessionId });
  await newRoot(app, "按三段模式做");
  const switched = await app.command?.call("switch", { mode: "plan" });
  assert.equal((switched as { kind?: string }).kind, "success");
  // 不给 mode 时取待用模式: 在当前任务（根）下建阶段骨架
  const result = await app.service.decompose({ sessionId: app.sessionId });
  assert.deepEqual(
    result.nodes.map((node) => node.stage?.name),
    ["plan", "execute"],
  );
  assert.equal(result.nodes[0]?.stage?.readonly, true);
  const status = await app.service.status({ sessionId: app.sessionId });
  assert.equal(status.mode, "plan");
  dispose();
});

test("已有树时再起根回明确错误", async () => {
  const app = makeApp();
  await seedTree(app);
  await assert.rejects(newRoot(app), /已有活跃任务树/u);
});

test("分解既不给模式也不给节点即拒绝", async () => {
  const app = makeApp();
  await newRoot(app);
  await assert.rejects(
    app.service.decompose({ sessionId: app.sessionId }),
    /要么给 mode/u,
  );
  await assert.rejects(
    app.service.decompose({ sessionId: app.sessionId, nodes: [] }),
    /要么给 mode/u,
  );
});
