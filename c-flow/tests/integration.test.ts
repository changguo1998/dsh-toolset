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
import { FakeHost, makeApp, waitFor } from "./fake-host.ts";
import type { App } from "./fake-host.ts";

/** 取一次状态。 */
async function status(app: App): Promise<FlowStatus> {
  return await app.service.status({ sessionId: app.sessionId });
}

/** 建一棵「根 + 一个可验收子节点」的树。 */
async function seed(app: App): Promise<void> {
  await app.service.decompose({
    mode: "free",
    sessionId: app.sessionId,
    task: "把流程包实现完",
  });
  await app.service.decompose({
    parentId: "root",
    sessionId: app.sessionId,
    nodes: [
      {
        goal: "把存续层写完",
        plan: ["写 store.ts", "跑用例"],
        acceptCommand: "npm run check",
        acceptKind: "mechanical",
        stage: { name: "execute", order: 5, readonly: false },
      },
    ],
  });
}

test("全链路: 建树 → 推进 → 验收 → 打回 → 达上限 → 回滚", async () => {
  const app = makeApp({ config: { maxRetries: 2 } });
  await seed(app);
  assert.equal(app.memory?.keys(CATEGORY_NODE, app.sessionId).length, 2);

  // 第一次回合末: 根节点通过（无验收命令记 skipped）, 当前节点前移到 root/a1
  app.turnEnd();
  await waitFor(async () => {
    const current = await status(app);
    return current.tree.find((node) => node.id === "root")?.status === "done";
  });
  let current = await status(app);
  assert.equal(current.currentNodeId, "root/a1");
  assert.equal(current.stages.length, 1);
  assert.equal(current.stages[0]?.result, "skipped");
  assert.equal(current.logs.at(-1)?.action, "advance");
  assert.ok((app.memory?.lastChecklist() ?? "").includes("把存续层写完"));

  // 打回一次: 验收命令非 0
  app.run?.setResult("check", { code: 1, stderr: "用例没过" });
  app.turnEnd();
  await waitFor(async () => {
    const now = await status(app);
    return now.tree.find((node) => node.id === "root/a1")?.retries === 1;
  });
  current = await status(app);
  assert.equal(current.currentNodeId, "root/a1");
  assert.equal(current.stages.at(-1)?.result, "failed");
  assert.equal(current.stages.length, 2);
  assert.equal(app.push?.pauseCount, 0);
  assert.match(app.guide?.active()[0]?.text ?? "", /用例没过/u);

  // 再打回一次即达上限 2: 节点 failed, cPush.pause 调一次
  app.turnEnd();
  await waitFor(async () => {
    const now = await status(app);
    return now.tree.find((node) => node.id === "root/a1")?.status === "failed";
  });
  current = await status(app);
  assert.equal(app.push?.pauseCount, 1);
  assert.equal(current.loop.paused, true);
  assert.equal(current.tree.find((node) => node.id === "root/a1")?.retries, 2);
  assert.equal(current.stages.length, 3);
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
  assert.deepEqual(resumed.tree, before.tree);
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
  const node = rolled.tree.find((item) => item.id === "root/a1");
  assert.equal(node?.status, "pending");
  assert.equal(node?.retries, 0);
  assert.equal(rolled.logs.at(-1)?.action, "rollback");
  dispose();
});

test("status 面: 未完成任务清单与全部完成判定", async () => {
  const app = makeApp();
  await seed(app);
  // 建树后两个节点都未完成
  let current = await status(app);
  assert.deepEqual(
    current.pending.map((node) => node.id),
    ["root", "root/a1"],
  );
  assert.equal(current.allDone, false);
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
    return now.tree.find((node) => node.id === "root")?.status === "done";
  });
  current = await status(app);
  assert.deepEqual(
    current.pending.map((node) => node.id),
    ["root/a1"],
  );
  assert.equal(current.allDone, false);
  app.run?.setResult("check", { code: 0, stdout: "" });
  app.turnEnd();
  await waitFor(async () => {
    const now = await status(app);
    return now.allDone;
  });
  current = await status(app);
  assert.deepEqual(current.pending, []);
  assert.equal(current.allDone, true);
  assert.equal(app.push?.pauseCount, 1);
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
  // 心跳注入后产生新回合, 回合末推进一次
  app.turnEnd();
  await waitFor(async () => {
    const current = await status(app);
    return current.tree.find((node) => node.id === "root")?.status === "done";
  });
  const current = await status(app);
  assert.equal(current.currentNodeId, "root/a1");
});

test("一次回合末只推进一个节点", async () => {
  const app = makeApp();
  await app.service.decompose({
    mode: "free",
    sessionId: app.sessionId,
    task: "总目标",
  });
  await app.service.decompose({
    parentId: "root",
    sessionId: app.sessionId,
    nodes: [
      { goal: "子一", acceptKind: "skipped" },
      { goal: "子二", acceptKind: "skipped" },
    ],
  });
  app.turnEnd();
  await waitFor(async () => {
    const current = await status(app);
    return current.currentNodeId === "root/a1";
  });
  // 只推进了根节点, 子节点都还是 pending
  const current = await status(app);
  assert.equal(current.tree.filter((node) => node.status === "done").length, 1);
  assert.equal(current.stages.length, 1);
});

test("语义验收全链路: 子代理回执判通过后前移", async () => {
  const app = makeApp();
  await app.service.decompose({
    mode: "free",
    sessionId: app.sessionId,
    task: "总目标",
  });
  await app.service.decompose({
    parentId: "root",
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
  app.turnEnd();
  await waitFor(async () => {
    const current = await status(app);
    return current.currentNodeId === "root/a1";
  });
  // 第二次回合末: 对 root/a1 跑语义验收
  app.turnEnd();
  await waitFor(async () => {
    const current = await status(app);
    return (
      current.tree.find((node) => node.id === "root/a1")?.status === "done"
    );
  });
  const current = await status(app);
  assert.equal(current.stages.length, 2);
  assert.equal(current.stages.at(-1)?.result, "passed");
  const prompt = (
    app.subagents?.activations[0]?.input as { prompt?: string } | undefined
  )?.prompt;
  assert.match(prompt ?? "", /代码结构是否合理/u);
  assert.match(prompt ?? "", /没有跨包 import 源码/u);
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
  await app.service.decompose({
    mode: "plan",
    sessionId: app.sessionId,
    task: "先只读分析",
  });
  await app.service.status({ sessionId: app.sessionId });
  const deny = (await app.boundary?.judge("write", {}, app.sessionId)) as {
    verdict?: string;
  };
  assert.equal(deny.verdict, "deny");
  const allowRead = await app.boundary?.judge("read", {}, app.sessionId);
  assert.equal(allowRead, undefined);
  dispose();
});
