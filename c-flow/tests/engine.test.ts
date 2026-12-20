/**
 * c-flow 推进任务用例: 状态机八条迁移、串行标记、中止路径与两条终态。
 *
 * 覆盖: 回合末触发只认根会话与子代理 / side 会话跳过、`inFlight` 期间后到的触发跳过、一次
 *   推进一个节点、通过后前移（后序验收, 父节点要等子节点全部 `done`）、打回与达上限
 *   （`cPush.pause`）、执行后端运行失败（含 workflow 非正常结束不进入验收）、可选面缺失标
 *   `blocked`、中止位（记录与日志保留, 节点与元数据不写）、写盘失败只告警。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { resolveConfig } from "../src/config.ts";
import { createEngine } from "../src/engine.ts";
import type { EngineDeps, FlowEngine } from "../src/engine.ts";
import type { RunFace } from "../src/executor.ts";
import { createWarner } from "../src/log.ts";
import { CATEGORY_LOG, CATEGORY_NODE, CATEGORY_STAGE } from "../src/ids.ts";
import { createStore } from "../src/store.ts";
import type { FlowStore } from "../src/store.ts";
import type { FlowConfig, FlowMeta, FlowNode } from "../src/types.ts";
import {
  FakeCascade,
  FakeGuide,
  FakeMemory,
  FakePush,
  FakeRun,
  FakeSubagents,
  FakeWorkflow,
  rewindSession,
  sideSession,
  subagentSession,
} from "./fake-host.ts";

const ROOT: FlowNode = {
  id: "root",
  parentId: null,
  order: 1,
  goal: "总目标",
  plan: ["总规划"],
  acceptKind: "skipped",
  backend: { kind: "command" },
  status: "pending",
  retries: 0,
  createdAt: 1000,
};

const CHILD: FlowNode = {
  id: "root/a1",
  parentId: "root",
  order: 1,
  goal: "子目标",
  plan: ["子规划"],
  acceptCommand: "check",
  acceptKind: "mechanical",
  backend: { kind: "command", script: "work" },
  status: "pending",
  retries: 0,
  createdAt: 1000,
};

const META: FlowMeta = {
  rootId: "root",
  currentNodeId: "root",
  createdAt: 1000,
  nextStageSeq: 1,
  nextLogSeq: 1,
};

/** 用例用的会话 id（推进任务按它读树）。 */
const SESSION_ID = "s-root";

/** 造一层推进任务环境（假面齐全, 树可选）。 */
interface EngineApp {
  readonly engine: FlowEngine;
  readonly store: FlowStore;
  readonly memory: FakeMemory;
  readonly run: FakeRun;
  readonly push: FakePush;
  readonly guide: FakeGuide;
  readonly cascade: FakeCascade;
  readonly workflow: FakeWorkflow;
  readonly warnings: string[];
  /** 当前会话实参（带 agent）。 */
  readonly session: Record<string, unknown>;
}

/** 起一层推进任务环境。 */
async function makeEngine(
  options: {
    readonly config?: FlowConfig;
    readonly seed?: boolean;
    readonly run?: RunFace | undefined;
    readonly seedMeta?: FlowMeta;
    readonly push?: false;
    /** 覆盖种子里的子节点（缺省为 command 后端的 `CHILD`）。 */
    readonly child?: FlowNode;
  } = {},
): Promise<EngineApp> {
  const memory = new FakeMemory();
  const store = createStore(memory);
  const run = new FakeRun();
  const push = new FakePush();
  const guide = new FakeGuide();
  const cascade = new FakeCascade();
  const subagents = new FakeSubagents();
  const workflow = new FakeWorkflow();
  const warnings: string[] = [];
  const warner = createWarner((message) => warnings.push(message));
  let clock = 5000;
  const deps: EngineDeps = {
    warner,
    config: resolveConfig(options.config),
    getStore: () => store,
    getRun: () => ("run" in options ? options.run : run),
    getHosts: () => ({ subagents, workflowEngine: workflow }),
    getPush: () => ("push" in options ? undefined : push),
    getGuide: () => guide,
    now: () => {
      clock += 1000;
      return clock;
    },
  };
  if (options.seed !== false) {
    const meta = options.seedMeta ?? META;
    await store.saveMeta(meta, SESSION_ID);
    await store.saveNode(
      meta.currentNodeId === "root/a1" ? { ...ROOT, status: "done" } : ROOT,
      SESSION_ID,
    );
    await store.saveNode(options.child ?? CHILD, SESSION_ID);
  }
  return {
    engine: createEngine(deps),
    store,
    memory,
    run,
    push,
    guide,
    cascade,
    workflow,
    warnings,
    session: { id: "s-root", agent: { name: "root-agent" } },
  };
}

/** 读当前树（用例断言用）。 */
async function readTree(
  store: FlowStore,
): Promise<{ meta: FlowMeta; nodes: readonly FlowNode[] }> {
  const tree = await store.readTree(SESSION_ID);
  assert.ok(tree !== undefined);
  return tree;
}

test("无树时回合末跳过并记一行原因, 不告警", async () => {
  const app = await makeEngine({ seed: false });
  app.engine.onTurnEnd([app.session]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(app.engine.loop().message, /没有任务树/u);
  assert.equal(app.warnings.length, 0);
  assert.equal(app.engine.inFlight(), false);
});

test("子代理会话的回合末跳过（推进只服务根会话）", async () => {
  const app = await makeEngine();
  app.engine.onTurnEnd([subagentSession()]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(app.engine.loop().message, /子代理会话/u);
  assert.equal(app.engine.inFlight(), false);
  const tree = await readTree(app.store);
  assert.equal(tree.meta.currentNodeId, "root");
});

test("side 会话的回合末跳过且不锁根会话", async () => {
  const app = await makeEngine();
  app.engine.onTurnEnd([sideSession("s-side")]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(app.engine.loop().message, /side 会话/u);
  assert.equal(app.engine.inFlight(), false);
  assert.equal(app.warnings.length, 0);
  const before = await readTree(app.store);
  assert.equal(before.meta.currentNodeId, "root");
  assert.equal(
    before.nodes.every((node) => node.status === "pending"),
    true,
  );
  // side 会话没有占用根会话锁: 随后根会话的回合末仍正常推进
  app.engine.onTurnEnd([app.session]);
  await app.engine.whenSettled();
  const tree = await readTree(app.store);
  assert.equal(
    tree.nodes.find((node) => node.id === "root/a1")?.status,
    "done",
  );
  assert.equal(app.warnings.length, 0, "根会话未被 side 锁走, 不告警");
  // 根会话锁定后 side 再到仍按 side 跳过, 不按「别的根会话」告警
  app.engine.onTurnEnd([sideSession("s-side-2")]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(app.engine.loop().message, /side 会话/u);
  assert.equal(app.warnings.length, 0);
});

test("rewind 会话不是 side: 回合末仍按普通根会话处理", async () => {
  const app = await makeEngine({ seed: false });
  app.engine.onTurnEnd([rewindSession()]);
  await app.engine.whenSettled();
  assert.match(app.engine.loop().message, /没有任务树/u);
  assert.equal(app.engine.inFlight(), false);
});

test("别的根会话的回合末跳过并告警一次", async () => {
  const app = await makeEngine();
  app.engine.onTurnEnd([app.session]);
  await new Promise((resolve) => setImmediate(resolve));
  app.engine.onTurnEnd([{ id: "s-other", agent: {} }]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(app.engine.loop().message, /别的根会话/u);
  assert.ok(app.warnings.some((line) => line.includes("推进只服务一个根会话")));
});

test("通过: 执行后端 → 验收 mechanical → 节点 done → 当前节点前移 → 清单刷新", async () => {
  const app = await makeEngine();
  const result = await app.engine.advance("s-root", { name: "root-agent" });

  // 当前任务是先序第一个未完成叶子 root/a1（root 要等子节点全部 done 才验收）
  assert.equal(result.kind, "advanced");
  assert.equal(result.kind === "advanced" ? result.nodeId : "?", "root/a1");
  assert.equal(result.kind === "advanced" ? result.nextNodeId : "?", "root");
  const tree = await readTree(app.store);
  assert.equal(
    tree.nodes.find((node) => node.id === "root/a1")?.status,
    "done",
  );
  assert.equal(
    tree.nodes.find((node) => node.id === "root")?.status,
    "pending",
  );
  assert.equal(tree.meta.currentNodeId, "root");
  assert.equal(tree.meta.nextStageSeq, 2);
  assert.equal(tree.meta.nextLogSeq, 2);
  const stages = await app.store.readStages(SESSION_ID);
  assert.equal(stages.length, 1);
  assert.equal(stages[0]?.result, "passed");
  assert.equal(stages[0]?.nodeId, "root/a1");
  const logs = await app.store.readLogs(SESSION_ID);
  assert.equal(logs.length, 1);
  assert.equal(logs[0]?.action, "advance");
  // 写顺序: 阶段记录 → 日志 → 节点 → 元数据
  const order = app.memory.calls.map((call) => `${call.category}:${call.key}`);
  assert.deepEqual(order.slice(-4), [
    `${CATEGORY_STAGE}:stage/1`,
    "flow-log:log/1",
    `${CATEGORY_NODE}:node/root/a1`,
    "flow-meta:meta",
  ]);
  // 清单刷新了两次（进入 running 一次, 通过后一次）
  assert.ok(app.memory.memorizeCalls.length >= 2);
  assert.equal(app.engine.loop().retries, 0);
  assert.equal(app.engine.loop().state, "idle");
  // 进入下一个节点的一次性提示
  const active = app.guide.active();
  assert.equal(active.length, 1);
  assert.match(active[0]?.text ?? "", /进入节点 root/u);
});

test("打回: 重试计数 +1, 节点仍 pending, 清单保持原样, 不暂停心跳", async () => {
  const app = await makeEngine({
    seedMeta: { ...META, currentNodeId: "root/a1" },
  });
  app.run.setResult("check", { stderr: "检查不过", code: 1 });
  const result = await app.engine.advance("s-root", { name: "root-agent" });
  assert.equal(result.kind, "retried");
  const tree = await readTree(app.store);
  const child = tree.nodes.find((node) => node.id === "root/a1");
  assert.equal(child?.status, "pending");
  assert.equal(child?.retries, 1);
  assert.equal(tree.meta.currentNodeId, "root/a1");
  const stages = await app.store.readStages(SESSION_ID);
  assert.equal(stages[0]?.result, "failed");
  assert.equal(stages[0]?.code, 1);
  assert.equal(app.push.pauseCount, 0);
  assert.match(app.engine.loop().message, /打回第 1 次/u);
  // 打回提示含原因与重试次数
  assert.match(app.guide.active()[0]?.text ?? "", /检查不过/u);
});

test("达上限: 节点 failed 并调 cPush.pause 一次", async () => {
  const app = await makeEngine({
    config: { maxRetries: 2 },
    seedMeta: { ...META, currentNodeId: "root/a1" },
  });
  app.run.setResult("check", { code: 1, stderr: "还不过" });
  const first = await app.engine.advance("s-root", { name: "root-agent" });
  assert.equal(first.kind, "retried");
  const second = await app.engine.advance("s-root", { name: "root-agent" });
  assert.equal(second.kind, "failed");
  const tree = await readTree(app.store);
  assert.equal(
    tree.nodes.find((node) => node.id === "root/a1")?.status,
    "failed",
  );
  assert.equal(tree.nodes.find((node) => node.id === "root/a1")?.retries, 2);
  assert.equal(app.push.pauseCount, 1);
  assert.equal(app.engine.loop().paused, true);
  assert.equal(app.engine.loop().state, "paused");
});

test("执行后端运行失败: 节点 failed 并暂停, 不占重试计数", async () => {
  const app = await makeEngine({
    seedMeta: { ...META, currentNodeId: "root/a1" },
  });
  app.run.setResult("work", { code: 3, stderr: "后端挂了" });
  const result = await app.engine.advance("s-root", { name: "root-agent" });
  assert.equal(result.kind, "failed");
  const tree = await readTree(app.store);
  const child = tree.nodes.find((node) => node.id === "root/a1");
  assert.equal(child?.status, "failed");
  assert.equal(child?.retries, 0);
  assert.equal(app.push.pauseCount, 1);
  const stages = await app.store.readStages(SESSION_ID);
  assert.equal(stages[0]?.result, "failed");
  assert.equal(stages[0]?.code, 3);
});

test("workflow 非正常结束: 节点 failed、阶段记录 failed、暂停一次、不进入验收", async () => {
  const app = await makeEngine({
    seedMeta: { ...META, currentNodeId: "root/a1" },
    child: {
      ...CHILD,
      backend: { kind: "workflow", script: "throw new Error('boom');" },
    },
  });
  app.workflow.stopReason = "error";
  app.workflow.error = "脚本抛出异常: boom";
  const result = await app.engine.advance("s-root", { name: "root-agent" });
  assert.equal(result.kind, "failed");
  const reason = result.kind === "failed" ? result.reason : "";
  assert.match(reason, /stopReason=error/u);
  assert.match(reason, /脚本抛出异常: boom/u);
  const tree = await readTree(app.store);
  const child = tree.nodes.find((node) => node.id === "root/a1");
  assert.equal(child?.status, "failed");
  assert.equal(child?.retries, 0, "执行失败不占重试计数");
  assert.equal(tree.meta.currentNodeId, "root/a1");
  const stages = await app.store.readStages(SESSION_ID);
  assert.equal(stages.length, 1);
  assert.equal(stages[0]?.result, "failed");
  assert.equal(stages[0]?.nodeId, "root/a1");
  assert.match(stages[0]?.stderrSummary ?? "", /stopReason=error/u);
  const logs = await app.store.readLogs(SESSION_ID);
  assert.equal(logs.length, 1);
  assert.equal(logs[0]?.action, "advance");
  assert.match(logs[0]?.after ?? "", /status=failed/u);
  assert.equal(app.push.pauseCount, 1, "失败终态只暂停一次");
  assert.equal(app.engine.loop().paused, true);
  assert.equal(app.workflow.runs.length, 1);
  assert.equal(app.workflow.runs[0]?.disposed, true, "失败也释放运行体");
  assert.deepEqual(app.run.calls, [], "失败不进入验收, 机械验收命令不执行");
  assert.equal(app.guide.active().length, 0, "终态停住不登记一次性提示");
  assert.match(app.memory.lastChecklist() ?? "", /执行失败，推进已暂停/u);
});

test("可选面缺失: 节点 blocked、暂停推进, 停住提示写保持位", async () => {
  const app = await makeEngine({
    run: undefined,
    seedMeta: { ...META, currentNodeId: "root/a1" },
  });
  const result = await app.engine.advance("s-root", { name: "root-agent" });
  assert.equal(result.kind, "blocked");
  const tree = await readTree(app.store);
  assert.equal(
    tree.nodes.find((node) => node.id === "root/a1")?.status,
    "blocked",
  );
  assert.equal(tree.meta.currentNodeId, "root/a1");
  assert.equal(app.push.pauseCount, 1, "执行后端 blocked 也停住推进");
  assert.equal(app.engine.loop().paused, true);
  const stages = await app.store.readStages(SESSION_ID);
  assert.equal(stages[0]?.result, "blocked");
  assert.equal(app.guide.active().length, 0, "终态停住不登记一次性提示");
  assert.match(app.memory.lastChecklist() ?? "", /阻塞，推进已停住/u);
});

test("inFlight 期间后到的回合末跳过, 不排队", async () => {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const slowRun: RunFace = {
    exec: async (input) => {
      await gate;
      return { stdout: input.script, stderr: "", code: 0 };
    },
  };
  const app = await makeEngine({
    run: slowRun,
    seedMeta: { ...META, currentNodeId: "root/a1" },
  });
  const running = app.engine.advance("s-root", { name: "root-agent" });
  assert.equal(app.engine.inFlight(), true);
  assert.equal(app.engine.loop().state, "running");
  app.engine.onTurnEnd([app.session]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(app.engine.loop().message, /正在跑/u);
  release?.();
  const result = await running;
  assert.equal(result.kind, "advanced");
  assert.equal(app.engine.inFlight(), false);
});

test("中止路径: 记录与日志保留, 节点与元数据不写", async () => {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const slowRun: RunFace = {
    exec: async () => {
      await gate;
      return { stdout: "", stderr: "", code: 0 };
    },
  };
  const app = await makeEngine({
    run: slowRun,
    seedMeta: { ...META, currentNodeId: "root/a1" },
  });
  const running = app.engine.advance("s-root", { name: "root-agent" });
  app.engine.abort("回滚到节点 root/a1");
  release?.();
  const result = await running;
  assert.equal(result.kind, "aborted");
  // 记录已写（验收阶段记录先落）, 节点仍 pending, 当前节点未动
  const stages = await app.store.readStages(SESSION_ID);
  const tree = await readTree(app.store);
  assert.equal(
    tree.nodes.find((node) => node.id === "root/a1")?.status,
    "pending",
  );
  assert.equal(tree.meta.currentNodeId, "root/a1");
  assert.ok(stages.length <= 1);
  const logKeys = app.memory.keys(CATEGORY_LOG, SESSION_ID);
  assert.ok(logKeys.length <= 1);
  // 另外: 中止后新的回合末也跳过
  app.engine.onTurnEnd([app.session]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(app.engine.loop().message, /推进已中止/u);
});

test("写盘失败: 告警一次, 不改节点与元数据", async () => {
  const app = await makeEngine({
    seedMeta: { ...META, currentNodeId: "root/a1" },
  });
  app.memory.failOnWrite = new Error("S 级写失败");
  const result = await app.engine.advance("s-root", { name: "root-agent" });
  assert.equal(result.kind, "skipped");
  assert.ok(app.warnings.some((line) => line.includes("推进任务中止")));
  const tree = await readTree(app.store);
  assert.equal(
    tree.nodes.find((node) => node.id === "root/a1")?.status,
    "pending",
  );
  assert.equal(tree.meta.currentNodeId, "root/a1");
});

test("cMemory 缺面: 回合末跳过并告警一次", async () => {
  const memory = new FakeMemory();
  const run = new FakeRun();
  const warnings: string[] = [];
  const engine = createEngine({
    warner: createWarner((message) => warnings.push(message)),
    config: resolveConfig(),
    getStore: () => undefined,
    getRun: () => run,
    getHosts: () => ({ subagents: undefined, workflowEngine: undefined }),
    getPush: () => new FakePush(),
    getGuide: () => new FakeGuide(),
    now: () => 1000,
  });
  engine.onTurnEnd([{ id: "s-root" }]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(warnings.some((line) => line.includes("cMemory 不可用")));
  assert.equal(engine.inFlight(), false);
  void memory;
});

test("后序验收: 父节点未满足时不验收, 子节点全部 done 后才验收", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory);
  await store.saveMeta(META, SESSION_ID);
  await store.saveNode(ROOT, SESSION_ID);
  await store.saveNode(CHILD, SESSION_ID);
  const engine = createEngine({
    warner: createWarner(() => {}),
    config: resolveConfig(),
    getStore: () => store,
    getRun: () => new FakeRun(),
    getHosts: () => ({ subagents: undefined, workflowEngine: undefined }),
    getPush: () => new FakePush(),
    getGuide: () => new FakeGuide(),
    now: () => 1000,
  });

  // 当前节点是父节点: 子节点未完成即不可验收, 先推进子节点 root/a1
  const first = await engine.advance("s-root", { agent: {} });
  assert.equal(first.kind, "advanced");
  assert.equal(first.kind === "advanced" ? first.nodeId : "?", "root/a1");
  assert.equal(first.kind === "advanced" ? first.nextNodeId : "?", "root");
  let tree = await readTree(store);
  assert.equal(
    tree.nodes.find((node) => node.id === "root")?.status,
    "pending",
  );
  assert.equal(
    tree.nodes.find((node) => node.id === "root/a1")?.status,
    "done",
  );
  assert.equal(tree.meta.currentNodeId, "root");

  // 子节点全部 done 后父节点才可验收, 通过即整树完成并暂停心跳
  const second = await engine.advance("s-root", { agent: {} });
  assert.equal(second.kind, "advanced");
  assert.equal(second.kind === "advanced" ? second.nextNodeId : "?", null);
  tree = await readTree(store);
  assert.equal(tree.nodes.find((node) => node.id === "root")?.status, "done");
  assert.match(engine.loop().message, /整树推进完成/u);
});

test("整树完成: 没有待验收节点时跳过并写明完成", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory);
  await store.saveMeta({ ...META, currentNodeId: "root/a1" }, SESSION_ID);
  await store.saveNode({ ...ROOT, status: "done" }, SESSION_ID);
  await store.saveNode({ ...CHILD, status: "done" }, SESSION_ID);
  const engine = createEngine({
    warner: createWarner(() => {}),
    config: resolveConfig(),
    getStore: () => store,
    getRun: () => new FakeRun(),
    getHosts: () => ({ subagents: undefined, workflowEngine: undefined }),
    getPush: () => new FakePush(),
    getGuide: () => new FakeGuide(),
    now: () => 1000,
  });
  const result = await engine.advance("s-root", { agent: {} });
  assert.equal(result.kind, "skipped");
  assert.match(engine.loop().message, /整树推进完成/u);
});

test("推进已暂停: 回合末不推进, 只记一行原因", async () => {
  const app = await makeEngine();
  app.push.mode = "paused";
  app.engine.onTurnEnd([app.session]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(app.engine.loop().message, /推进已暂停/u);
  const tree = await readTree(app.store);
  assert.equal(tree.meta.currentNodeId, "root");
  assert.equal(
    tree.nodes.every((node) => node.status === "pending"),
    true,
  );
  assert.equal(app.engine.inFlight(), false);
});

test("cPush 缺面: 回合末按暂停处理", async () => {
  const app = await makeEngine({ push: false });
  app.engine.onTurnEnd([app.session]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(app.engine.loop().message, /cPush 不可用/u);
  const tree = await readTree(app.store);
  assert.equal(tree.meta.currentNodeId, "root");
});

test("cPush.status 抛错: 按暂停处理并告警一次", async () => {
  const app = await makeEngine();
  app.push.throwOnStatus = new Error("状态面坏了");
  app.engine.onTurnEnd([app.session]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(app.engine.loop().message, /按暂停处理/u);
  assert.ok(app.warnings.some((line) => line.includes("cPush.status")));
});

test("停住: 当前任务 failed 时推进停下并 pause, 节点与阶段记录都不动", async () => {
  const app = await makeEngine({
    seedMeta: { ...META, currentNodeId: "root/a1" },
  });
  const failedChild: FlowNode = { ...CHILD, status: "failed", retries: 1 };
  await app.store.saveNode(failedChild, SESSION_ID);
  const result = await app.engine.advance("s-root", { name: "root-agent" });
  assert.equal(result.kind, "skipped");
  assert.equal(
    result.kind === "skipped" ? result.reason : "",
    "当前任务已 failed",
  );
  const tree = await readTree(app.store);
  const node = tree.nodes.find((item) => item.id === "root/a1");
  assert.equal(node?.status, "failed");
  assert.equal(node?.retries, 1);
  assert.equal(tree.meta.currentNodeId, "root/a1");
  assert.deepEqual(await app.store.readStages(SESSION_ID), []);
  assert.equal(app.push.pauseCount, 1);
  assert.equal(app.guide.active().length, 0, "终态停住不登记一次性提示");
  const checklist = app.memory.lastChecklist() ?? "";
  assert.match(checklist, /推进已停住/u);
  assert.match(checklist, /c_flow_run continue/u);
});

test("停住: 当前任务 blocked 时同样停下", async () => {
  const app = await makeEngine({
    seedMeta: { ...META, currentNodeId: "root/a1" },
  });
  await app.store.saveNode({ ...CHILD, status: "blocked" }, SESSION_ID);
  const result = await app.engine.advance("s-root", { name: "root-agent" });
  assert.equal(result.kind, "skipped");
  assert.equal(
    result.kind === "skipped" ? result.reason : "",
    "当前任务已 blocked",
  );
  assert.equal(app.push.pauseCount, 1);
});

test("whenSettled: 空闲时立即 resolve, advance 在跑时等它结算", async () => {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const slowRun: RunFace = {
    exec: async () => {
      await gate;
      return { stdout: "work", stderr: "", code: 0 };
    },
  };
  const app = await makeEngine({
    run: slowRun,
    seedMeta: { ...META, currentNodeId: "root/a1" },
  });
  // 空闲：立即 resolve
  let idleSettled = false;
  const idleWait = app.engine.whenSettled().then(() => {
    idleSettled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(idleSettled, true);
  await idleWait;
  // 有推进在跑：结算前不 resolve，放行后才 resolve
  const running = app.engine.advance("s-root", { name: "root-agent" });
  let workingSettled = false;
  const workWait = app.engine.whenSettled().then(() => {
    workingSettled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(workingSettled, false);
  release?.();
  await workWait;
  assert.equal(workingSettled, true);
  const result = await running;
  assert.equal(result.kind, "advanced");
  assert.equal(app.engine.inFlight(), false);
});
