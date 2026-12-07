/**
 * c-flow 起根阶段骨架用例: 固定模式（有阶段表、无 build 回调）起根生成「根 + N 个阶段子节点」。
 *
 * 覆盖: 根与阶段子节点的 `container` / `acceptKind` / `acceptCriteria` / `goal` / `stage`、
 *   阶段 `order` 升序给同父顺序、父模式起根一次提交（一条 `create` 日志、同批写节点）、
 *   起根后当前节点是首个可验收节点、后序推进全树的顺序, 以及有 `build` 回调时沿用旧行为。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { CATEGORY_LOG, CATEGORY_META, CATEGORY_NODE } from "../src/ids.ts";
import type { FlowStatus } from "../src/types.ts";
import { makeApp, waitFor } from "./fake-host.ts";
import type { App } from "./fake-host.ts";

/** 取一次状态。 */
async function status(app: App): Promise<FlowStatus> {
  return await app.service.status({ sessionId: app.sessionId });
}

/** 登记一个三段模式（无 build 回调, 阶段声明故意乱序）。 */
function registerThreeStages(app: App): () => void {
  return app.service.register({
    name: "plan",
    description: "三段模式",
    stages: [
      { name: "execute", order: 2, accept: "改动全部落地并通过自测" },
      {
        name: "plan",
        order: 1,
        readonly: true,
        accept: "三份文档读完并给出结论",
      },
      { name: "accept", order: 3 },
    ],
  });
}

test("模式起根: 根 + 3 个阶段子节点, 容器与语义验收口径齐全", async () => {
  const app = makeApp();
  const dispose = registerThreeStages(app);
  const result = await app.service.decompose({
    mode: "plan",
    sessionId: app.sessionId,
    task: "把流程包实现完",
  });

  // 根记录最终任务目标, 不带阶段归属
  assert.equal(result.rootId, "root");
  assert.equal(result.parentId, null);
  assert.deepEqual(
    result.nodes.map((node) => node.id),
    ["root", "root/a1", "root/a2", "root/a3"],
  );
  const root = result.nodes[0];
  assert.equal(root?.goal, "把流程包实现完");
  assert.equal(root?.container, true);
  assert.equal(root?.acceptKind, "semantic");
  assert.equal(root?.acceptCriteria, "把流程包实现完");
  assert.equal(root?.stage, undefined);

  // 阶段子节点按阶段 order 升序给同父顺序 1..3
  const stages = result.nodes.slice(1);
  assert.deepEqual(
    stages.map((node) => [node.id, node.order, node.stage?.name]),
    [
      ["root/a1", 1, "plan"],
      ["root/a2", 2, "execute"],
      ["root/a3", 3, "accept"],
    ],
  );
  for (const node of stages) {
    assert.equal(node.container, true);
    assert.equal(node.acceptKind, "semantic");
  }
  assert.deepEqual(stages[0]?.stage, {
    name: "plan",
    order: 1,
    readonly: true,
  });
  assert.deepEqual(stages[1]?.stage, {
    name: "execute",
    order: 2,
    readonly: false,
  });
  // goal 取「任务 / 阶段名」, 验收标准取阶段 accept 文本（为空取阶段名）
  assert.equal(stages[0]?.goal, "把流程包实现完 / plan");
  assert.equal(stages[0]?.acceptCriteria, "三份文档读完并给出结论");
  assert.equal(stages[1]?.acceptCriteria, "改动全部落地并通过自测");
  assert.equal(stages[2]?.goal, "把流程包实现完 / accept");
  assert.equal(stages[2]?.acceptCriteria, "accept");

  // 起根当前节点取首个可验收节点（根是容器, 第一阶段子节点才是入口）
  const current = await status(app);
  assert.equal(current.currentNodeId, "root/a1");
  assert.equal(current.currentGoal, "把流程包实现完 / plan");
  assert.equal(current.tree.length, 4);
  assert.deepEqual(
    current.pending.map((node) => node.id),
    ["root", "root/a1", "root/a2", "root/a3"],
  );
  dispose();
});

test("模式起根一次提交: 一条 create 日志, 根与阶段子节点同批写", async () => {
  const app = makeApp();
  const dispose = registerThreeStages(app);
  await app.service.decompose({
    mode: "plan",
    sessionId: app.sessionId,
    task: "把流程包实现完",
  });
  const logs = app.memory?.keys(CATEGORY_LOG, app.sessionId) ?? [];
  assert.deepEqual(logs, ["log/1"]);
  const current = await status(app);
  assert.equal(current.logs.length, 1);
  assert.equal(current.logs[0]?.action, "create");
  assert.deepEqual(current.logs[0]?.fields, ["rootId", "goal", "nodes"]);
  assert.match(current.logs[0]?.after ?? "", /nodes=4/u);
  // 同一批写: 一条日志 → 四个节点 → 元数据
  const written = (app.memory?.calls ?? []).map(
    (call) => `${call.category}:${call.key}`,
  );
  assert.deepEqual(written, [
    `${CATEGORY_LOG}:log/1`,
    `${CATEGORY_NODE}:node/root`,
    `${CATEGORY_NODE}:node/root/a1`,
    `${CATEGORY_NODE}:node/root/a2`,
    `${CATEGORY_NODE}:node/root/a3`,
    `${CATEGORY_META}:meta`,
  ]);
  dispose();
});

test("后序推进全树: 阶段子节点依次通过, 最后才验收容器根", async () => {
  const app = makeApp();
  const dispose = registerThreeStages(app);
  await app.service.decompose({
    mode: "plan",
    sessionId: app.sessionId,
    task: "把流程包实现完",
  });
  app.subagents!.text = "通过: 满足验收标准";

  // 四次回合末依次推进 root/a1 → root/a2 → root/a3 → 容器根
  for (const expected of ["root/a1", "root/a2", "root/a3"]) {
    app.turnEnd();
    await waitFor(async () => {
      const now = await status(app);
      return now.tree.find((node) => node.id === expected)?.status === "done";
    });
    const now = await status(app);
    assert.equal(
      now.tree.find((node) => node.id === "root")?.status,
      "pending",
    );
  }
  app.turnEnd();
  await waitFor(async () => (await status(app)).allDone);
  const current = await status(app);
  assert.equal(current.tree.find((node) => node.id === "root")?.status, "done");
  assert.deepEqual(
    current.stages.map((record) => record.nodeId),
    ["root/a1", "root/a2", "root/a3", "root"],
  );
  // 全程语义验收: 根与阶段节点都有验收标准, 没有一条 blocked
  assert.ok(current.stages.every((record) => record.result === "passed"));
  assert.equal(app.push?.pauseCount, 1);
  dispose();
});

test("语义验收缺 subagents 面: 阶段节点按既有口径记 blocked", async () => {
  const app = makeApp({ subagents: false });
  const dispose = registerThreeStages(app);
  await app.service.decompose({
    mode: "plan",
    sessionId: app.sessionId,
    task: "把流程包实现完",
  });
  app.turnEnd();
  await waitFor(async () => {
    const now = await status(app);
    return now.tree.find((node) => node.id === "root/a1")?.status === "blocked";
  });
  const current = await status(app);
  assert.equal(current.currentNodeId, "root/a1");
  assert.equal(current.stages.at(-1)?.result, "blocked");
  assert.match(current.loop.message, /阻塞/u);
  dispose();
});

test("模式给了 build 回调: 沿用旧行为, 只建它返回的那个根", async () => {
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
  const result = await app.service.decompose({
    mode: "plan",
    sessionId: app.sessionId,
    task: "按三段模式做",
  });
  assert.deepEqual(
    result.nodes.map((node) => node.id),
    ["root"],
  );
  const root = result.nodes[0];
  assert.equal(root?.goal, "按三段模式做");
  assert.equal(root?.container, undefined);
  assert.equal(root?.acceptKind, "skipped");
  const current = await status(app);
  assert.equal(current.currentNodeId, "root");
  assert.equal(current.logs.length, 1);
  dispose();
});

test("decompose 建子节点支持节点声明里的 container", async () => {
  const app = makeApp();
  await app.service.decompose({
    mode: "free",
    sessionId: app.sessionId,
    task: "总目标",
  });
  const result = await app.service.decompose({
    parentId: "root",
    sessionId: app.sessionId,
    nodes: [{ goal: "先做完这一段", container: true }],
  });
  assert.equal(result.nodes[0]?.container, true);
  const stored = await status(app);
  assert.equal(
    stored.tree.find((node) => node.id === "root/a1")?.container,
    true,
  );
  // 非容器节点仍不带该字段
  const plain = await app.service.decompose({
    parentId: "root",
    sessionId: app.sessionId,
    nodes: [{ goal: "普通节点" }],
  });
  assert.equal(plain.nodes[0]?.container, undefined);
});
