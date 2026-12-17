/**
 * c-flow 起根与分解用例: `c_flow_run new` 建自由根, 固定模式按阶段表在根下建骨架。
 *
 * 覆盖: 起根只建一个自由根并暂停推进、模式分解建「根 + N 个阶段子节点」、阶段 `order` 升序
 *   给同父顺序、分解一次提交（一条 `expand` 日志、同批写节点）、分解后当前任务前移到第一个
 *   新子节点、推进全树的顺序、子任务验收声明与当前任务校验、阶段归属继承、`switch` 的待用
 *   模式作分解缺省。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { CATEGORY_LOG, CATEGORY_META, CATEGORY_NODE } from "../src/ids.ts";
import type { FlowStatus } from "../src/types.ts";
import {
  activeTree,
  continueFlow,
  isAllDone,
  makeApp,
  newRoot,
  waitFor,
} from "./fake-host.ts";
import type { App } from "./fake-host.ts";

/** 取一次状态。 */
async function status(app: App): Promise<FlowStatus> {
  return await app.service.status({ sessionId: app.sessionId });
}

/** 登记一个三段模式（阶段声明故意乱序）。 */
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

test("起根: 只建自由根, 建完即暂停推进", async () => {
  const app = makeApp();
  await newRoot(app, "把流程包实现完");
  const current = await status(app);
  assert.equal(activeTree(current).nodes.length, 1);
  assert.equal(current.currentNodeId, "root");
  assert.equal(current.currentGoal, "把流程包实现完");
  assert.equal(current.mode, undefined);
  const root = activeTree(current).nodes[0];
  assert.equal(root?.parentId, null);
  // 自由根没有验收声明, 落到 skipped（视为通过）
  assert.equal(root?.acceptKind, "skipped");
  // 推进状态: 建根后暂停, 模型 continue 才开
  assert.equal(current.loop.state, "paused");
  assert.equal(current.loop.paused, true);
  assert.equal(app.push?.pauseCount, 1);
});

test("模式分解: 在根下建三段骨架, 阶段归属与语义验收齐全", async () => {
  const app = makeApp();
  const dispose = registerThreeStages(app);
  await newRoot(app, "把流程包实现完");
  const result = await app.service.decompose({
    mode: "plan",
    sessionId: app.sessionId,
  });

  // 分解挂在当前任务（根）下, 不再建根
  assert.equal(result.rootId, "root");
  assert.equal(result.parentId, "root");
  assert.deepEqual(
    result.nodes.map((node) => node.id),
    ["root/a1", "root/a2", "root/a3"],
  );
  // 阶段子节点按阶段 order 升序给同父顺序 1..3
  assert.deepEqual(
    result.nodes.map((node) => [node.id, node.order, node.stage?.name]),
    [
      ["root/a1", 1, "plan"],
      ["root/a2", 2, "execute"],
      ["root/a3", 3, "accept"],
    ],
  );
  for (const node of result.nodes) {
    assert.equal(node.acceptKind, "semantic");
  }
  assert.deepEqual(result.nodes[0]?.stage, {
    name: "plan",
    order: 1,
    readonly: true,
  });
  assert.deepEqual(result.nodes[1]?.stage, {
    name: "execute",
    order: 2,
    readonly: false,
  });
  // goal 取「父节点目标 / 阶段名」, 验收标准取阶段 accept 文本（为空取阶段名）
  assert.equal(result.nodes[0]?.goal, "把流程包实现完 / plan");
  assert.equal(result.nodes[0]?.acceptCriteria, "三份文档读完并给出结论");
  assert.equal(result.nodes[1]?.acceptCriteria, "改动全部落地并通过自测");
  assert.equal(result.nodes[2]?.goal, "把流程包实现完 / accept");
  assert.equal(result.nodes[2]?.acceptCriteria, "accept");

  // 分解后当前任务前移到第一个新子节点
  const current = await status(app);
  assert.equal(current.currentNodeId, "root/a1");
  assert.equal(current.currentGoal, "把流程包实现完 / plan");
  assert.equal(current.mode, "plan");
  assert.equal(activeTree(current).nodes.length, 4);
  assert.deepEqual(
    current.pending.map((node) => node.id),
    ["root", "root/a1", "root/a2", "root/a3"],
  );
  dispose();
});

test("模式分解一次提交: 一条 expand 日志, 三个子节点同批写", async () => {
  const app = makeApp();
  const dispose = registerThreeStages(app);
  await newRoot(app, "把流程包实现完");
  await app.service.decompose({ mode: "plan", sessionId: app.sessionId });
  const logs = app.memory?.keys(CATEGORY_LOG, app.sessionId) ?? [];
  assert.deepEqual(logs, ["log/1", "log/2"]);
  const current = await status(app);
  assert.equal(current.logs[1]?.action, "expand");
  assert.deepEqual(current.logs[1]?.fields, ["children", "currentNodeId"]);
  assert.match(current.logs[1]?.after ?? "", /children=3/u);
  // 分解这一批: 一条日志 → 三个节点 → 元数据
  const written = (app.memory?.calls ?? []).map(
    (call) => `${call.category}:${call.key}`,
  );
  assert.deepEqual(written.slice(-5), [
    `${CATEGORY_LOG}:log/2`,
    `${CATEGORY_NODE}:node/root/a1`,
    `${CATEGORY_NODE}:node/root/a2`,
    `${CATEGORY_NODE}:node/root/a3`,
    `${CATEGORY_META}:meta`,
  ]);
  dispose();
});

test("推进全树: 阶段子节点依次通过, 最后才验收根", async () => {
  const app = makeApp();
  const dispose = registerThreeStages(app);
  await newRoot(app, "把流程包实现完");
  await app.service.decompose({ mode: "plan", sessionId: app.sessionId });
  await app.tool?.call("c_flow_run", { action: "continue" }, app.sessionId);
  const push = app.push;
  const pausesBefore = push?.pauseCount ?? 0;
  app.subagents!.text = "通过: 满足验收标准";

  // 三次回合末依次推进 root/a1 → root/a2 → root/a3
  for (const expected of ["root/a1", "root/a2", "root/a3"]) {
    app.turnEnd();
    await waitFor(async () => {
      const now = await status(app);
      return (
        activeTree(now).nodes.find((node) => node.id === expected)?.status ===
        "done"
      );
    });
    const now = await status(app);
    assert.equal(
      activeTree(now).nodes.find((node) => node.id === "root")?.status,
      "pending",
    );
  }
  // 子节点全 done 之后才轮到根: 自由根没有验收声明, 记 skipped 即通过
  app.turnEnd();
  await waitFor(async () => isAllDone(await status(app)));
  const current = await status(app);
  assert.equal(
    activeTree(current).nodes.find((node) => node.id === "root")?.status,
    "done",
  );
  assert.deepEqual(
    current.stages.map((record) => record.nodeId),
    ["root/a1", "root/a2", "root/a3", "root"],
  );
  // 三个阶段节点走语义验收, 根走 skipped
  assert.deepEqual(
    current.stages.map((record) => record.result),
    ["passed", "passed", "passed", "skipped"],
  );
  // 整树完成后停掉推进（建根时的暂停 + 完成时的一次）
  assert.equal(push?.pauseCount, pausesBefore + 1);
  dispose();
});

test("语义验收缺 subagents 面: 阶段节点按既有口径记 blocked", async () => {
  const app = makeApp({ subagents: false });
  const dispose = registerThreeStages(app);
  await newRoot(app, "把流程包实现完");
  await app.service.decompose({ mode: "plan", sessionId: app.sessionId });
  await continueFlow(app);
  app.turnEnd();
  await waitFor(async () => {
    const now = await status(app);
    return (
      activeTree(now).nodes.find((node) => node.id === "root/a1")?.status ===
      "blocked"
    );
  });
  const current = await status(app);
  assert.equal(current.currentNodeId, "root/a1");
  assert.equal(current.stages.at(-1)?.result, "blocked");
  assert.match(current.loop.message, /阻塞/u);
  dispose();
});

test("模式的 build 回调不参与建根: 模式分解只按阶段表建骨架", async () => {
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
  await newRoot(app, "按三段模式做");
  await app.service.decompose({ mode: "plan", sessionId: app.sessionId });
  const current = await status(app);
  // 根仍是 new 建的自由根, 骨架是两个阶段子节点
  assert.deepEqual(
    activeTree(current).nodes.map((node) => [node.id, node.stage?.name]),
    [
      ["root", undefined],
      ["root/a1", "plan"],
      ["root/a2", "execute"],
    ],
  );
  assert.equal(activeTree(current).nodes[0]?.goal, "按三段模式做");
  assert.equal(current.logs.length, 2);
  dispose();
});

test("子任务缺验收声明: 整次分解被拒, 树不变", async () => {
  const app = makeApp();
  await newRoot(app, "总目标");
  await assert.rejects(
    app.service.decompose({
      sessionId: app.sessionId,
      nodes: [{ goal: "没写验收" }],
    }),
    /必须显式声明 acceptKind/u,
  );
  await assert.rejects(
    app.service.decompose({
      sessionId: app.sessionId,
      nodes: [{ goal: "只给机械", acceptKind: "mechanical" }],
    }),
    /没有 acceptCommand/u,
  );
  await assert.rejects(
    app.service.decompose({
      sessionId: app.sessionId,
      nodes: [{ goal: "只给语义", acceptKind: "semantic" }],
    }),
    /没有 acceptCriteria/u,
  );
  await assert.rejects(
    app.service.decompose({
      sessionId: app.sessionId,
      nodes: [{ goal: "声明跳过", acceptKind: "skipped" }],
    }),
    /必须显式声明 acceptKind/u,
  );
  const current = await status(app);
  assert.equal(activeTree(current).nodes.length, 1);
  assert.equal(current.currentNodeId, "root");
});

test("语义验收可带 acceptCommand 作证据命令: 分解保留两个验收字段", async () => {
  const app = makeApp();
  await newRoot(app, "总目标");
  const result = await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      {
        goal: "语义核对证据",
        acceptKind: "semantic",
        acceptCriteria: "改动与文档一致",
        acceptCommand: "sed -n '1,20p' docs/DESIGN.md",
      },
    ],
  });
  assert.equal(result.nodes[0]?.acceptKind, "semantic");
  assert.equal(result.nodes[0]?.acceptCriteria, "改动与文档一致");
  assert.equal(result.nodes[0]?.acceptCommand, "sed -n '1,20p' docs/DESIGN.md");
});

test("分解只能针对当前任务: 指向别的节点被拒且树不变", async () => {
  const app = makeApp();
  await newRoot(app, "总目标");
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      { goal: "子一", acceptKind: "mechanical", acceptCommand: "true" },
      { goal: "子二", acceptKind: "mechanical", acceptCommand: "true" },
    ],
  });
  const before = await status(app);
  assert.equal(before.currentNodeId, "root/a1");
  // parentId 指向根（非当前任务）即拒绝
  await assert.rejects(
    app.service.decompose({
      parentId: "root",
      sessionId: app.sessionId,
      nodes: [
        { goal: "偷挂", acceptKind: "mechanical", acceptCommand: "true" },
      ],
    }),
    /只能分解当前任务 root\/a1/u,
  );
  // 缺省 parentId 即当前任务: 挂在 root/a1 下
  const result = await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [{ goal: "孙一", acceptKind: "mechanical", acceptCommand: "true" }],
  });
  assert.equal(result.parentId, "root/a1");
  const after = await status(app);
  assert.equal(activeTree(after).nodes.length, 4);
  assert.equal(after.currentNodeId, "root/a1/b1");
});

test("分解出的子节点继承父节点阶段（含只读）", async () => {
  const app = makeApp();
  const dispose = registerThreeStages(app);
  await newRoot(app, "把流程包实现完");
  await app.service.decompose({ mode: "plan", sessionId: app.sessionId });
  // 当前任务是第一阶段子节点（只读阶段）
  const current = await status(app);
  assert.equal(current.currentNodeId, "root/a1");
  assert.equal(current.currentNode?.stage?.readonly, true);
  const result = await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      { goal: "读 DESIGN.md", acceptKind: "mechanical", acceptCommand: "true" },
      { goal: "读 PLAN.md", acceptKind: "mechanical", acceptCommand: "true" },
    ],
  });
  for (const node of result.nodes) {
    assert.deepEqual(node.stage, { name: "plan", order: 1, readonly: true });
  }
  // 显式声明阶段一律拒绝
  await assert.rejects(
    app.service.decompose({
      sessionId: app.sessionId,
      nodes: [
        {
          goal: "自造阶段",
          acceptKind: "mechanical",
          acceptCommand: "true",
          stage: { name: "execute", order: 2, readonly: false },
        },
      ],
    }),
    /不接受显式 stage/u,
  );
  dispose();
});

test("分解 failed 的当前任务: 父节点状态保持原样", async () => {
  const app = makeApp({ config: { maxRetries: 1 } });
  await newRoot(app, "总目标");
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      { goal: "会失败", acceptKind: "mechanical", acceptCommand: "check" },
    ],
  });
  app.run?.setResult("check", { code: 1, stderr: "不过" });
  await continueFlow(app);
  app.turnEnd();
  await waitFor(async () => {
    const now = await status(app);
    return (
      activeTree(now).nodes.find((node) => node.id === "root/a1")?.status ===
      "failed"
    );
  });
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      { goal: "补救一步", acceptKind: "mechanical", acceptCommand: "true" },
    ],
  });
  const current = await status(app);
  // 父节点仍 failed（不置回 pending）, 当前任务前移到新子节点
  assert.equal(
    activeTree(current).nodes.find((node) => node.id === "root/a1")?.status,
    "failed",
  );
  assert.equal(current.currentNodeId, "root/a1/b1");
});

test("decompose 缺树与参数冲突: 都回明确错误", async () => {
  const app = makeApp();
  await assert.rejects(
    app.service.decompose({
      sessionId: app.sessionId,
      nodes: [
        { goal: "子一", acceptKind: "mechanical", acceptCommand: "true" },
      ],
    }),
    /还没有任务树/u,
  );
  const dispose = app.service.register({
    name: "empty",
    description: "没有阶段声明的模式",
  });
  await newRoot(app, "总目标");
  await assert.rejects(
    app.service.decompose({ mode: "empty", sessionId: app.sessionId }),
    /没有阶段声明/u,
  );
  await assert.rejects(
    app.service.decompose({
      mode: "free",
      sessionId: app.sessionId,
      nodes: [
        { goal: "子一", acceptKind: "mechanical", acceptCommand: "true" },
      ],
    }),
    /不能同时给 nodes/u,
  );
  await assert.rejects(
    app.service.decompose({ sessionId: app.sessionId }),
    /要么给 mode/u,
  );
  dispose();
});

test("switch 的待用模式作分解缺省模式", async () => {
  const app = makeApp();
  const dispose = registerThreeStages(app);
  await newRoot(app, "总目标");
  const receipt = await app.command?.call("switch", { mode: "plan" });
  assert.equal((receipt as { kind?: string }).kind, "success");
  // 不给 mode 也不给 nodes: 取待用模式建阶段骨架
  const result = await app.service.decompose({ sessionId: app.sessionId });
  assert.equal(result.parentId, "root");
  assert.deepEqual(
    result.nodes.map((node) => node.stage?.name),
    ["plan", "execute", "accept"],
  );
  dispose();
});
