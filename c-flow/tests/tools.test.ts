/**
 * c-flow 三个模型工具用例: 入参校验、回执结构、cPush 两种调用与缺面 ready 重试。
 *
 * 覆盖: `c_flow_run` 的 new / continue / pause 与非法 action、`c_flow_decompose` 的起根与分解、
 *   `c_flow_status` 的四段回执与 rootId 校验、缺 cTool 时告警一次并在 `ready` 后重登记。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DECOMPOSE_TOOL,
  FLOW_TOOL_NAMES,
  RUN_TOOL,
  STATUS_TOOL,
  buildToolSpecs,
} from "../src/tools.ts";
import type { FlowStatus, FlowTreeStatus } from "../src/types.ts";
import { FakeTool, activeTree, makeApp, newRoot } from "./fake-host.ts";
import type { App } from "./fake-host.ts";

/** 起一棵「根 + 一个子节点」的树。 */
async function seed(app: App): Promise<void> {
  await newRoot(app, "把流程包实现完");
  await app.tool?.call(
    DECOMPOSE_TOOL,
    {
      nodes: [
        { goal: "实现存续层", acceptKind: "mechanical", acceptCommand: "true" },
      ],
    },
    app.sessionId,
  );
}

test("三个工具都登记, 参数 schema 标 action 必填", () => {
  const app = makeApp();
  assert.deepEqual(
    app.tool?.specs.map((spec) => spec.name),
    [...FLOW_TOOL_NAMES],
  );
  assert.equal(app.tool?.specs[0]?.source, "c-flow");
  const runParams = app.tool?.find(RUN_TOOL)?.parameters as {
    required?: readonly string[];
    properties?: Record<string, unknown>;
  };
  assert.deepEqual(runParams.required, ["action"]);
  assert.ok(runParams.properties?.["goal"] !== undefined);
  const decomposeParams = app.tool?.find(DECOMPOSE_TOOL)?.parameters as {
    properties?: Record<string, unknown>;
  };
  for (const key of ["parentId", "mode", "nodes"]) {
    assert.ok(
      decomposeParams.properties?.[key] !== undefined,
      `decompose 参数缺 ${key}`,
    );
  }
});

test("c_flow_decompose 说明写明语义证据命令与仓库内核对口径", () => {
  const app = makeApp();
  const description = app.tool?.find(DECOMPOSE_TOOL)?.description ?? "";
  assert.match(description, /semantic 可另带 acceptCommand/u);
  assert.match(description, /仓库内核对/u);
  assert.match(description, /flow set/u);
});

test("c_flow_run new 只建自由根, 回执给根与循环状态", async () => {
  const app = makeApp();
  const receipt = (await app.tool?.call(
    RUN_TOOL,
    { action: "new", goal: "先建自由根" },
    app.sessionId,
  )) as {
    root: string;
    rootNode: { goal: string };
    currentNode: { id: string };
    loop: { state: string };
  };
  assert.equal(receipt.root, "root");
  assert.equal(receipt.rootNode.goal, "先建自由根");
  assert.equal(receipt.currentNode.id, "root");
  // 建根后一律暂停推进, 等模型 continue
  assert.equal(receipt.loop.state, "paused");
  const status = (await app.tool?.call(STATUS_TOOL, {}, app.sessionId)) as {
    trees: readonly FlowTreeStatus[];
  };
  assert.deepEqual(
    activeTree(status).nodes.map((node) => node.id),
    ["root"],
  );
});

test("c_flow_run 非法 action 抛明示例外", async () => {
  const app = makeApp();
  await assert.rejects(
    app.tool!.call(RUN_TOOL, { action: "rollback" }, app.sessionId),
    /action 必须是 new \/ continue \/ pause/u,
  );
  await assert.rejects(
    app.tool!.call(RUN_TOOL, {}, app.sessionId),
    /action 必须是/u,
  );
});

test("c_flow_run continue / pause 分别调 cPush.advance / cPush.pause", async () => {
  const app = makeApp();
  await seed(app);
  const pausesAfterSeed = app.push?.pauseCount ?? 0;
  const continued = (await app.tool?.call(
    RUN_TOOL,
    { action: "continue" },
    app.sessionId,
  )) as { loop: { paused: boolean } };
  assert.equal(app.push?.advanceCount, 1);
  assert.equal(continued.loop.paused, false);
  const paused = (await app.tool?.call(
    RUN_TOOL,
    { action: "pause" },
    app.sessionId,
  )) as { loop: { paused: boolean; state: string } };
  assert.equal(app.push?.pauseCount, pausesAfterSeed + 1);
  assert.equal(paused.loop.paused, true);
  assert.equal(paused.loop.state, "paused");
});

test("cPush 缺面时 continue 抛明示例外", async () => {
  const app = makeApp({ push: false });
  await assert.rejects(
    app.tool!.call(RUN_TOOL, { action: "continue" }, app.sessionId),
    /cPush 不可用/u,
  );
});

test("c_flow_decompose 在当前任务下分解, 回执给新建节点与父节点 id", async () => {
  const app = makeApp();
  await newRoot(app, "总目标");
  const childReceipt = (await app.tool?.call(
    DECOMPOSE_TOOL,
    {
      nodes: [
        { goal: "子一", acceptKind: "mechanical", acceptCommand: "true" },
        { goal: "子二", acceptKind: "mechanical", acceptCommand: "true" },
      ],
    },
    app.sessionId,
  )) as { parentId: string; nodes: Array<{ id: string; order: number }> };
  assert.equal(childReceipt.parentId, "root");
  assert.deepEqual(
    childReceipt.nodes.map((node) => [node.id, node.order]),
    [
      ["root/a1", 1],
      ["root/a2", 2],
    ],
  );
});

test("c_flow_decompose 缺树或缺入参即拒绝", async () => {
  const app = makeApp();
  await assert.rejects(
    app.tool!.call(DECOMPOSE_TOOL, {}, app.sessionId),
    /还没有任务树/u,
  );
  await newRoot(app);
  await assert.rejects(
    app.tool!.call(DECOMPOSE_TOOL, {}, app.sessionId),
    /要么给 mode/u,
  );
  await assert.rejects(
    app.tool!.call(DECOMPOSE_TOOL, { nodes: [{ goal: "" }] }, app.sessionId),
    /缺少非空 goal/u,
  );
});

test("c_flow_status 回执四段, 条数与存续键一一对应", async () => {
  const app = makeApp();
  await seed(app);
  const receipt = (await app.tool?.call(STATUS_TOOL, {}, app.sessionId)) as {
    trees: Parameters<typeof activeTree>[0]["trees"];
    loop: { state: string };
    stages: readonly unknown[];
    logs: readonly unknown[];
  };
  assert.equal(activeTree(receipt).nodes.length, 2);
  assert.deepEqual(receipt.stages, []);
  assert.equal(receipt.logs.length, 2);
  assert.equal(receipt.loop.state, "paused");
});

test("c_flow_status 的 rootId 不符时抛明示例外", async () => {
  const app = makeApp();
  await seed(app);
  await assert.rejects(
    app.tool!.call(STATUS_TOOL, { rootId: "other" }, app.sessionId),
    /不是会话 .* 的活跃树/u,
  );
  await assert.rejects(
    app.tool!.call(STATUS_TOOL, {}, "s-empty"),
    /还没有任务树/u,
  );
});

test("取不到会话 id 时抛明示例外, 不静默取默认树", async () => {
  const app = makeApp();
  await assert.rejects(app.tool!.call(STATUS_TOOL, {}), /未定位到会话 id/u);
});

test("缺 cTool: 告警一次, ready 后重登记三个工具", async () => {
  const tool = new FakeTool();
  const app = makeApp({ tool: false });
  assert.equal(app.tool, undefined);
  assert.ok(app.host.warnings.some((line) => line.includes("cTool 未就绪")));
  // 装配后才挂上工具面
  app.host.install("cTool", tool);
  app.host.ready();
  assert.deepEqual(
    tool.specs.map((spec) => spec.name),
    [...FLOW_TOOL_NAMES],
  );
});

test("工具登记抛错只告警, 不抛到宿主", () => {
  const tool = new FakeTool();
  tool.throwOnRegister = new Error("工具面已冻结");
  const app = makeApp({ tool });
  assert.equal(tool.specs.length, 0);
  assert.ok(app.host.warnings.some((line) => line.includes("工具登记失败")));
});

test("回执不套信封: 直接是数据对象", () => {
  const specs = buildToolSpecs({
    run: async () => ({ root: "root" }),
    decompose: async () => ({ nodes: [] }),
    status: async () => ({ tree: [] }),
  });
  assert.equal(specs.length, 3);
  for (const spec of specs) {
    assert.equal(typeof spec.execute, "function");
    assert.equal(spec.initial, true, "三个流程工具登记声明为初始工具");
    assert.equal((spec as { ok?: unknown }).ok, undefined);
  }
  void ({} as FlowStatus);
});
