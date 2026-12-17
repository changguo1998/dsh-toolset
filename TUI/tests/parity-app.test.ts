// TUI/tests/parity-app.test.ts — 旧代漏迁修复的 App 接线验收
//
// 覆盖：ticker 首拍与模型刷新（#10）、notify/messageGutter 缺省（#12/#13）、启动重放挂起
// 交付（#30）、审批关闭 id 守卫（#41）、问答 source（#42）、jobs 事件订阅（#43）、
// `!` 合并排队（#48）、`$` 回显/收尾丢弃（#49）、/provider /effort 带参（#52）、
// /symbol-unify 可用性提示（#60）、P5 空白分片（#64）、控制字符告警（#65）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import { enterListPanel } from "../src/app/runtime/list-panels.ts";
import { initialState, reduceState } from "../src/app/state.ts";

function settle(ms = 8): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

test("#10 ticker 首拍即落模型段；周期刷新接管 agent 侧外部切换", async () => {
  const created = createTestApp({
    agentModel: { provider: "p", model: "m" },
    tickerIntervalMs: 5,
  });
  await settle(2);
  // 首拍立即执行（不等 1s 节拍）：模型段从 Agent.model.current() 回填
  assert.equal(created.app.state.systemStatus.model, "p/m");
  // 外部切换（agent.model 变化）→ 周期刷新派发 model-selection
  created.agent.model.selection = {
    provider: "p",
    model: "m2",
    reasoningEffort: "high",
  };
  await settle(20);
  assert.equal(
    created.app.state.systemStatus.model,
    "p/m2:high",
    "周期刷新接管外部切换",
  );
  created.app.dispose({ exit: false });
});

test("#12/#13 notify 缺省开启；messageGutter 灌入状态", () => {
  const def = createTestApp();
  assert.equal(def.app.state.notifyEnabled, true, "notify 缺省开启");
  assert.equal(def.app.state.messageGutter, 4, "缺省 messageGutter=4");
  def.app.dispose({ exit: false });
  const custom = createTestApp({
    notifyEnabled: false,
    messageGutter: 6,
  });
  assert.equal(custom.app.state.notifyEnabled, false);
  assert.equal(custom.app.state.messageGutter, 6);
  custom.app.dispose({ exit: false });
});

test("#30 启动重放期间到达的 notice 先挂起，重放落定后仍可见", async () => {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const events = [
    { type: "turn/start", data: { turn: 1 } },
    {
      type: "user/message",
      data: {
        id: "u1",
        content: [{ type: "text", text: "历史提问" }],
        source: { kind: "user" },
      },
    },
    { type: "turn/end", data: { turn: 1, reason: "completed" } },
  ];
  const { app, contentText, flush } = createTestApp({
    resumedAtLaunch: true,
    sessionQuery: () => ({
      listSessions: async () => [],
      readSurface: async () => {
        await gate;
        return { events };
      },
    }),
  });
  // 重放尚在途：此刻到达的提示先挂起
  app.applyEvent({ type: "notice", text: "启动期提示", tone: "info" });
  await flush();
  assert.doesNotMatch(contentText(), /启动期提示/, "重放前不落节缓存");
  release?.();
  await settle(20);
  await flush();
  const text = contentText();
  assert.match(text, /历史提问/, "历史已重放");
  assert.match(text, /启动期提示/, "挂起提示在重放后补发，不被覆盖");
  app.dispose({ exit: false });
});

test("#41 approval-closed：只关对应 id 的面板；不误关新面板", async () => {
  const { app, flush } = createTestApp();
  app.applyEvent({ type: "approval", id: "a1", prompt: "允许?" });
  assert.equal(app.state.approval?.id, "a1");
  app.applyEvent({ type: "approval-closed", id: "other", reason: "timeout" });
  assert.equal(app.state.approval?.id, "a1", "id 不匹配不关闭");
  app.applyEvent({ type: "approval-closed", id: "a1", reason: "timeout" });
  assert.equal(app.state.approval, null, "匹配才关闭");
  await flush();
  app.dispose({ exit: false });
});

test("#42 问答面板 source = 最近一段正文", async () => {
  const { app } = createTestApp();
  app.applyEvent({ type: "turn-start", turn: 1 });
  app.applyEvent({
    type: "stream",
    sessionId: "session-1",
    text: "请在两个方案中选择",
  });
  app.applyEvent({
    type: "question",
    id: "q1",
    questions: [{ id: "q", question: "选哪个？", options: [{ label: "A" }] }],
  });
  assert.equal(app.state.question?.source, "请在两个方案中选择");
  app.dispose({ exit: false });
});

test("#43 jobs.events.subscribe：推送快照更新 state.jobs，dispose 时退订", async () => {
  let cb: (() => void) | undefined;
  let unsubscribed = 0;
  let jobs = [{ id: "j1", kind: "bash", label: "cmd", status: "running" }];
  const service = {
    list: () => jobs,
    events: {
      subscribe: (filter: { owner?: string }, listener: () => void) => {
        assert.equal(filter.owner, "session-1");
        cb = listener;
        return () => {
          unsubscribed += 1;
        };
      },
    },
  };
  const { app, flush } = createTestApp({ jobs: () => service });
  await flush();
  assert.ok(cb !== undefined, "已订阅");
  assert.equal(app.state.jobs.length, 1);
  jobs = [
    { id: "j1", kind: "bash", label: "cmd", status: "completed" },
    { id: "j2", kind: "bash", label: "cmd2", status: "running" },
  ];
  cb?.();
  await flush();
  assert.equal(app.state.jobs.length, 2);
  assert.equal(app.state.jobs[0]?.status, "completed");
  app.dispose({ exit: false });
  assert.equal(unsubscribed, 1, "dispose 退订");
});

test("#48 `!` 打断提交把已排队内容按提交顺序并入后再直发", async () => {
  const { app, press, flush, agent } = createTestApp();
  app.applyEvent({
    type: "agent-status",
    sessionId: "session-1",
    status: "thinking",
  });
  // 运行中先以 `>` 排队一条 steer
  typeLine(press, "排队的甲");
  press("enter");
  await flush();
  assert.equal(app.state.queued.length, 1, "已入排队块");
  // 切 `!` 模式（光标在开头）提交新内容 → 排队文本 + 新文本合并直发
  press("!");
  typeLine(press, "打断乙");
  press("enter");
  await flush();
  assert.equal(app.state.queued.length, 0, "排队清空");
  assert.equal(agent.cancels.length, 1, "忙时先打断");
  const sent = JSON.stringify(agent.followups.at(-1)?.content ?? "");
  assert.match(sent, /排队的甲/);
  assert.match(sent, /打断乙/);
  assert.ok(sent.indexOf("排队的甲") < sent.indexOf("打断乙"), "顺序保持");
  app.dispose({ exit: false });
});

test("#49 `$` 回显先上屏；dispose 后迟到结果不再上屏/落文件", async () => {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const logs: unknown[] = [];
  const { app, press, contentText, flush } = createTestApp({
    shellRunner: async () => {
      await gate;
      return {
        code: 0,
        signal: null,
        stdout: "输出",
        stderr: "",
        timedOut: false,
        truncated: false,
      };
    },
    shellLog: (_id, record) => {
      logs.push(record);
      return { ok: true, path: "/tmp/x/shell.log", startLine: 1, endLine: 2 };
    },
  });
  press("$");
  typeLine(press, "echo hi");
  press("enter");
  await flush();
  assert.match(contentText(), /\$ echo hi/, "执行前先回显命令");
  assert.doesNotMatch(contentText(), /输出/, "结果尚未到达");
  app.dispose({ exit: false });
  release?.();
  await settle(20);
  assert.equal(logs.length, 0, "dispose 后不落文件");
});

test("#52 /provider 保留 model/effort 并校验组合；/effort 校验等级", async () => {
  const llm = {
    listProviders: () => [{ id: "p1" }, { id: "p2" }],
    listModels: (provider: string) =>
      provider === "p1" ? [{ id: "m1" }, { id: "m2" }] : [{ id: "m1" }],
    resolveModelInfo: async (_provider: string, model: string) => ({
      reasoning:
        model === "m1"
          ? {
              efforts: [
                { id: "low", name: "Low" },
                { id: "high", name: "High" },
              ],
            }
          : { efforts: [{ id: "low", name: "Low" }] },
    }),
  };
  const { app, press, contentText, flush, agent } = createTestApp({
    llm: () => llm,
    agentModel: { provider: "p1", model: "m1", reasoningEffort: "high" },
  });
  typeLine(press, "/provider p2");
  press("enter");
  await settle(15);
  await flush();
  assert.deepEqual(agent.model.selections.at(-1), {
    provider: "p2",
    model: "m1",
    reasoningEffort: "high",
  });
  assert.match(contentText(), /已切换模型：p2\/m1:high/);
  // 非法 provider → 只告警不切
  const count = agent.model.selections.length;
  typeLine(press, "/provider nope");
  press("enter");
  await settle(10);
  await flush();
  assert.match(contentText(), /provider "nope" not found/);
  assert.equal(agent.model.selections.length, count, "非法 provider 不写选择");
  // 已在该 provider：按 already-on 重新提交当前选择（不报未命中）
  typeLine(press, "/provider p2");
  press("enter");
  await settle(10);
  await flush();
  assert.equal(agent.model.selections.length, count + 1);
  typeLine(press, "/effort low");
  press("enter");
  await settle(15);
  await flush();
  assert.equal(agent.model.selections.at(-1)?.reasoningEffort, "low");
  typeLine(press, "/effort max");
  press("enter");
  await settle(15);
  await flush();
  assert.match(contentText(), /effort "max" not available/);
  app.dispose({ exit: false });
});

test("#60 /symbol-unify：未挂载服务时提示原文透传；挂载后不告警", async () => {
  const absent = createTestApp();
  typeLine(absent.press, "/symbol-unify on");
  absent.press("enter");
  await settle();
  await absent.flush();
  assert.match(
    absent.contentText(),
    /未挂载 symbol-normalizer 服务，输出原文透传/,
  );
  absent.app.dispose({ exit: false });

  const present = createTestApp({
    symbolNormalizer: () => ({ normalize: (t: string) => ({ text: t }) }),
  });
  typeLine(present.press, "/symbol-unify on");
  present.press("enter");
  await settle();
  await present.flush();
  assert.match(present.contentText(), /符号统一：on/);
  assert.doesNotMatch(present.contentText(), /未挂载/);
  present.app.dispose({ exit: false });
});

test("#64 P5 空白分片：跨来源纯空白丢弃；同来源保留", async () => {
  const { app } = createTestApp();
  app.applyEvent({ type: "turn-start", turn: 1 });
  app.applyEvent({
    type: "step",
    sessionId: "session-1",
    turn: 1,
    step: 1,
    phase: "start",
  });
  app.applyEvent({ type: "thinking", sessionId: "session-1", text: "想" });
  app.applyEvent({ type: "stream", sessionId: "session-1", text: "\n\n" });
  const afterDrop = app.sections;
  const allItems = [
    ...afterDrop.sections,
    ...(afterDrop.current === undefined ? [] : [afterDrop.current]),
  ].flatMap((s) => s.items);
  assert.equal(
    allItems.some(
      (item) => item.source === "assistant" && item.text === "\n\n",
    ),
    false,
    "思考后的纯空白不落节",
  );
  app.applyEvent({ type: "stream", sessionId: "session-1", text: "答" });
  app.applyEvent({ type: "stream", sessionId: "session-1", text: " \n" });
  const afterKeep = app.sections;
  const items = [
    ...afterKeep.sections,
    ...(afterKeep.current === undefined ? [] : [afterKeep.current]),
  ].flatMap((s) => s.items);
  assert.ok(
    items.some(
      (item) => item.source === "assistant" && (item.text ?? "").includes("\n"),
    ),
    "同来源内部空白保留",
  );
  app.dispose({ exit: false });
});

test("#65 控制字符剔除计数在 turn/end 时告警一次并清零", async () => {
  const { app, contentText, flush } = createTestApp();
  app.applyEvent({ type: "turn-start", turn: 1 });
  app.applyEvent({
    type: "step",
    sessionId: "session-1",
    turn: 1,
    step: 1,
    phase: "start",
  });
  app.applyEvent({ type: "stream", sessionId: "session-1", text: "a\u0001b" });
  assert.ok(app.state.strippedChars > 0, "记录剔除数");
  app.applyEvent({ type: "turn-end", reason: "completed" });
  await flush();
  assert.match(contentText(), /已过滤 1 个非打印控制字符/);
  assert.equal(app.state.strippedChars, 0, "计数清零");
  app.dispose({ exit: false });
});

test("#61 列表面板 Enter 遇 blockedReason：先关面板再给提示", () => {
  const calls: string[] = [];
  const state = reduceState(initialState(), {
    type: "command-panel-open",
    kind: "jobs",
  });
  const withRows = reduceState(state, {
    type: "command-panel-data",
    kind: "jobs",
    rows: [{ title: "任务", payload: "j1", blockedReason: "当前不可操作" }],
  });
  const host = {
    getState: () => withRows,
    dispatch: (action: { type: string }) =>
      calls.push(`dispatch:${action.type}`),
    notice: (text: string) => calls.push(`notice:${text}`),
    pageRows: () => 5,
    available: () => true,
    load: async () => [],
  };
  enterListPanel(host);
  assert.deepEqual(calls, [
    "dispatch:command-panel-close",
    "notice:当前不可操作",
  ]);
});
