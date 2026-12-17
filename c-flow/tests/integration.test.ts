/**
 * c-flow 联调用例: 建树 → 推进 → 验收 → 打回 → 达上限 → 回滚 → 清单刷新。
 *
 * 覆盖: 一次 `turn/end` 推进一个节点、阶段记录与变更日志逐条增长、打回与达上限（`cPush.pause`）、
 *   回滚删后继并刷新清单、重启后按会话恢复同一棵树、`c_flow_run continue` 驱动的心跳链路。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { apply } from "../src/index.ts";
import type { CFlow, FlowStatus } from "../src/types.ts";
import { CATEGORY_LOG, CATEGORY_NODE, CATEGORY_STAGE } from "../src/ids.ts";
import {
  FakeHost,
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

/** 建一棵「根 + 一个可验收子节点」的树。 */
async function seed(app: App): Promise<void> {
  await newRoot(app, "把流程包实现完");
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      {
        goal: "把存续层写完",
        plan: ["写 store.ts", "跑用例"],
        acceptCommand: "npm run check",
        acceptKind: "mechanical",
      },
    ],
  });
}

test("全链路: 建树 → 推进 → 验收 → 打回 → 达上限 → 回滚", async () => {
  const app = makeApp({ config: { maxRetries: 2 } });
  await seed(app);
  assert.equal(app.memory?.keys(CATEGORY_NODE, app.sessionId).length, 2);
  // 建根时暂停过一次推进
  const pausesAfterSeed = app.push?.pauseCount ?? 0;
  assert.equal(pausesAfterSeed, 1);
  // 建根后推进默认暂停: 先 continue 再跑回合末
  await continueFlow(app);

  // 第一次回合末: 当前任务是最深叶子 root/a1, 验收命令非 0 → 打回一次
  app.run?.setResult("check", { code: 1, stderr: "用例没过" });
  app.turnEnd();
  await waitFor(async () => {
    const now = await status(app);
    return (
      activeTree(now).nodes.find((node) => node.id === "root/a1")?.retries === 1
    );
  });
  let current = await status(app);
  assert.equal(current.currentNodeId, "root/a1");
  assert.equal(current.stages.length, 1);
  assert.equal(current.stages[0]?.result, "failed");
  assert.equal(current.logs.at(-1)?.action, "accept");
  assert.equal(app.push?.pauseCount, pausesAfterSeed);
  assert.match(app.guide?.active()[0]?.text ?? "", /用例没过/u);
  assert.ok((app.memory?.lastChecklist() ?? "").includes("把存续层写完"));

  // 再打回一次即达上限 2: 节点 failed, cPush.pause 调一次
  app.turnEnd();
  await waitFor(async () => {
    const now = await status(app);
    return (
      activeTree(now).nodes.find((node) => node.id === "root/a1")?.status ===
      "failed"
    );
  });
  current = await status(app);
  assert.equal(app.push?.pauseCount, pausesAfterSeed + 1);
  assert.equal(current.loop.paused, true);
  assert.equal(
    activeTree(current).nodes.find((node) => node.id === "root/a1")?.retries,
    2,
  );
  assert.equal(current.stages.length, 2);
  const stageKeys = app.memory?.keys(CATEGORY_STAGE, app.sessionId) ?? [];
  assert.equal(stageKeys.length, current.stages.length);
  const logKeys = app.memory?.keys(CATEGORY_LOG, app.sessionId) ?? [];
  assert.equal(logKeys.length, current.logs.length);
  assert.equal(logKeys[0], "log/1");
  assert.equal(logKeys.at(-1), `log/${current.logs.length}`);

  // 重启（同一个假 cMemory, 新装配, 清掉中止位）
  const before = current;
  app.dispose();
  const host = new FakeHost();
  assert.ok(app.memory !== undefined);
  host.install("cMemory", app.memory);
  host.install("cRun", app.run!);
  host.install("cPush", app.push!);
  host.install("cGuide", app.guide!);
  const dispose = apply(host, { maxRetries: 2 });
  const restarted = host.get<CFlow>("cFlow");
  assert.ok(restarted !== undefined);
  const resumed = await restarted.status({ sessionId: app.sessionId });
  assert.deepEqual(activeTree(resumed).nodes, activeTree(before).nodes);
  assert.equal(resumed.logs.length, before.logs.length);

  // 回滚到 root/a1: 节点置回 pending、重试归零、追加 rollback 日志
  host.install("cCommand", app.command!);
  host.ready();
  const receipt = (await app.command?.call("flow", { "node-id": "root/a1" }, [
    "rollback",
  ])) as { kind: string; text: string };
  assert.equal(receipt.kind, "success");
  const rolled = await restarted.status({ sessionId: app.sessionId });
  assert.equal(rolled.currentNodeId, "root/a1");
  const node = activeTree(rolled).nodes.find((item) => item.id === "root/a1");
  assert.equal(node?.status, "pending");
  assert.equal(node?.retries, 0);
  assert.equal(rolled.logs.at(-1)?.action, "rollback");
  dispose();
});

test("status 面: 未完成任务清单与全部完成判定", async () => {
  const app = makeApp();
  await seed(app);
  await continueFlow(app);
  // 建树后两个节点都未完成
  let current = await status(app);
  assert.deepEqual(
    current.pending.map((node) => node.id),
    ["root", "root/a1"],
  );
  assert.equal(isAllDone(current), false);
  // 命令行读同一份数据: 文本列出未完成 id
  app.host.install("cCommand", app.command!);
  app.host.ready();
  const text = ((await app.command?.call("task", {}, [])) as { text: string })
    .text;
  assert.match(text, /未完成 2 个：root, root\/a1/u);
  // 推进到最后一个节点通过: pending 清空, allDone 为真, 推进循环停下
  app.turnEnd();
  await waitFor(async () => {
    const now = await status(app);
    return (
      activeTree(now).nodes.find((node) => node.id === "root/a1")?.status ===
      "done"
    );
  });
  current = await status(app);
  // 子节点通过后父节点进入待验收
  assert.deepEqual(
    current.pending.map((node) => node.id),
    ["root"],
  );
  assert.equal(isAllDone(current), false);
  app.run?.setResult("check", { code: 0, stdout: "" });
  app.turnEnd();
  await waitFor(async () => {
    const now = await status(app);
    return isAllDone(now);
  });
  current = await status(app);
  assert.deepEqual(current.pending, []);
  assert.equal(isAllDone(current), true);
  // 建根时暂停一次, 整树完成又暂停一次
  assert.equal(app.push?.pauseCount, 2);
});

test("心跳链路: c_flow_run continue 之后回合末推进一个节点", async () => {
  const app = makeApp();
  await seed(app);
  const receipt = (await app.tool?.call(
    "c_flow_run",
    { action: "continue" },
    app.sessionId,
  )) as { loop: { paused: boolean } };
  assert.equal(app.push?.advanceCount, 1);
  assert.equal(receipt.loop.paused, false);
  // 心跳注入后产生新回合, 回合末推进一次（先推进第一个未完成叶子）
  app.turnEnd();
  await waitFor(async () => {
    const current = await status(app);
    return (
      activeTree(current).nodes.find((node) => node.id === "root/a1")
        ?.status === "done"
    );
  });
  const current = await status(app);
  assert.equal(current.currentNodeId, "root");
});

test("一次回合末只推进一个节点", async () => {
  const app = makeApp();
  await newRoot(app);
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      { goal: "子一", acceptKind: "mechanical", acceptCommand: "true" },
      { goal: "子二", acceptKind: "mechanical", acceptCommand: "true" },
    ],
  });
  await continueFlow(app);
  app.turnEnd();
  await waitFor(async () => {
    const current = await status(app);
    return current.currentNodeId === "root/a2";
  });
  // 只推进了子一, 根节点与子二都还是 pending
  const current = await status(app);
  assert.equal(
    activeTree(current).nodes.filter((node) => node.status === "done").length,
    1,
  );
  assert.equal(current.stages.length, 1);
});

test("语义验收全链路: 子代理回执判通过后前移", async () => {
  const app = makeApp();
  await newRoot(app);
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      {
        goal: "代码结构是否合理",
        acceptKind: "semantic",
        acceptCriteria: "分层清楚, 没有跨包 import 源码",
      },
    ],
  });
  app.subagents!.text = "通过: 分层清楚";
  await continueFlow(app);
  // 一次回合末就轮到子节点（当前任务是先序第一个未完成叶子）
  app.turnEnd();
  await waitFor(async () => {
    const current = await status(app);
    return (
      activeTree(current).nodes.find((node) => node.id === "root/a1")
        ?.status === "done"
    );
  });
  const current = await status(app);
  assert.equal(current.stages.length, 1);
  assert.equal(current.stages.at(-1)?.result, "passed");
  assert.equal(current.currentNodeId, "root");
  const spec = app.subagents?.activations[0]?.input as
    { prompt?: ReadonlyArray<{ text: string }>; provider?: string } | undefined;
  const prompt = spec?.prompt?.map((block) => block.text).join("\n") ?? "";
  assert.match(prompt, /代码结构是否合理/u);
  assert.match(prompt, /没有跨包 import 源码/u);
  assert.equal(spec?.provider, "spawn", "语义验收须显式带 provider");
});

test("语义验收全链路: 证据命令先跑, 输出进提示词与阶段记录", async () => {
  const app = makeApp();
  await newRoot(app);
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      {
        goal: "证据核对",
        acceptKind: "semantic",
        acceptCriteria: "证据输出满足要求",
        acceptCommand: "evidence-probe",
      },
    ],
  });
  app.run?.setResult("evidence-probe", {
    stdout: "证据输出 E",
    stderr: "",
    code: 0,
  });
  app.subagents!.text = "通过: 证据满足";
  await continueFlow(app);
  app.turnEnd();
  await waitFor(async () => {
    const current = await status(app);
    return (
      activeTree(current).nodes.find((node) => node.id === "root/a1")
        ?.status === "done"
    );
  });
  const current = await status(app);
  const stage = current.stages.at(-1);
  assert.equal(stage?.result, "passed");
  assert.equal(stage?.command, "evidence-probe");
  assert.equal(stage?.code, 0);
  assert.match(stage?.stdoutSummary ?? "", /证据输出 E/u);
  assert.match(stage?.stdoutSummary ?? "", /证据满足/u);
  const spec = app.subagents?.activations[0]?.input as
    { prompt?: ReadonlyArray<{ text: string }> } | undefined;
  const prompt = spec?.prompt?.map((block) => block.text).join("\n") ?? "";
  assert.match(prompt, /证据输出 E/u);
});

test("阶段门禁在只读阶段拦写面（装配后的判别链）", async () => {
  const app = makeApp();
  const dispose = app.service.register({
    name: "plan",
    description: "三段模式",
    stages: [
      { name: "plan", order: 1, readonly: true },
      { name: "execute", order: 2 },
    ],
  });
  await newRoot(app, "先只读分析");
  await app.service.decompose({ mode: "plan", sessionId: app.sessionId });
  await app.service.status({ sessionId: app.sessionId });
  const deny = (await app.boundary?.judge("write", {}, app.sessionId)) as {
    verdict?: string;
  };
  assert.equal(deny.verdict, "deny");
  const allowRead = await app.boundary?.judge("read", {}, app.sessionId);
  assert.equal(allowRead, undefined);
  dispose();
});

test("停住的当前任务: 自动推进停下, continue 置回 pending 并重跑一次", async () => {
  const app = makeApp({ config: { maxRetries: 1 } });
  await seed(app);
  await continueFlow(app);
  app.run?.setResult("check", { code: 1, stderr: "不过" });
  app.turnEnd();
  await waitFor(async () => {
    const now = await status(app);
    return (
      activeTree(now).nodes.find((node) => node.id === "root/a1")?.status ===
      "failed"
    );
  });
  const stopped = await status(app);
  assert.equal(stopped.currentNodeId, "root/a1");
  assert.equal(stopped.loop.paused, true);
  const stagesBefore = stopped.stages.length;
  const logsBefore = stopped.logs.length;

  // 再走一次回合末: 停住的节点不再自动推进（阶段记录与日志都不增长）
  app.turnEnd();
  await waitFor(async () => (await status(app)).loop.paused);
  const quiet = await status(app);
  assert.equal(quiet.stages.length, stagesBefore);
  assert.equal(quiet.logs.length, logsBefore);

  // continue: 当前任务置回 pending、重试计数清零, 再跑一次
  const receipt = (await app.tool?.call(
    "c_flow_run",
    { action: "continue" },
    app.sessionId,
  )) as { loop: { paused: boolean } };
  assert.equal(receipt.loop.paused, false);
  const reset = await status(app);
  assert.equal(
    activeTree(reset).nodes.find((node) => node.id === "root/a1")?.status,
    "pending",
  );
  assert.equal(
    activeTree(reset).nodes.find((node) => node.id === "root/a1")?.retries,
    0,
  );
  assert.equal(reset.logs.at(-1)?.action, "advance");
  // 验收命令仍非 0, 这一次再打回一次（上限 1 即 failed）
  app.turnEnd();
  await waitFor(async () => {
    const now = await status(app);
    return (
      activeTree(now).nodes.find((node) => node.id === "root/a1")?.status ===
      "failed"
    );
  });
  const again = await status(app);
  assert.equal(again.stages.length, stagesBefore + 1);
});
