// TUI/tests/runtime-events.test.ts — 事件桥：DshEvent → 状态 action + 块交付
//
// 覆盖：turn 边界、step、工具、正文/思考增量、通知、用量、审批面板开关；
// 桥侧块身份（正文/思考分开成条、工具调用后换块）与作用域推进。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createEventBridge, planEvent } from "../src/app/runtime/events.ts";
import type { DshEvent } from "../src/app/adapter/types/events.ts";
import type { StateAction } from "../src/app/state.ts";
import type { BlockDelivery } from "../src/app/layout/pipeline/types.ts";

test("turn-start：开回合 + turn-start 交付；turn-end：定稿 + 收尾交付", () => {
  const begin = planEvent(
    { type: "turn-start", turn: 2 },
    { turn: 0, step: 0 },
    100,
  );
  assert.equal(begin.scope.turn, 2);
  assert.deepEqual(begin.actions, [
    { type: "turn-begin", clearActivity: false, time: 100, turn: 2 },
    { type: "input-status", status: "running" },
  ]);
  assert.deepEqual(begin.deliveries, [
    { kind: "turn-start", turn: 2, time: 100 },
  ]);
  const end = planEvent(
    { type: "turn-end", reason: "completed" },
    { turn: 2, step: 1 },
    200,
  );
  assert.deepEqual(end.actions, [{ type: "turn-end", reason: "completed" }]);
  assert.deepEqual(end.deliveries, [
    { kind: "finalize", turn: 2, step: 1 },
    { kind: "turn-end", turn: 2, step: 1, reason: "completed" },
  ]);
});

test("step：状态 action 总是发，块交付只在 start", () => {
  const start = planEvent(
    {
      type: "step",
      sessionId: "s1",
      turn: 1,
      step: 3,
      phase: "start",
      time: 7,
    },
    { turn: 1, step: 0 },
    0,
  );
  assert.deepEqual(start.scope, { turn: 1, step: 3 });
  assert.deepEqual(start.deliveries, [
    { kind: "step-start", turn: 1, step: 3, time: 7 },
  ]);
  const end = planEvent(
    { type: "step", sessionId: "s1", turn: 1, step: 3, phase: "end" },
    { turn: 1, step: 3 },
    0,
  );
  assert.deepEqual(end.deliveries, []);
});

test("正文/思考各走自己的块身份，工具调用推进正文块", () => {
  const ctx = { turn: 1, step: 2 };
  const text = planEvent(
    { type: "stream", sessionId: "s1", text: "甲" },
    ctx,
    0,
    {
      assistantIndex: 0,
      reasoningIndex: 0,
    },
  );
  assert.deepEqual(text.actions, [{ type: "append", text: "甲", time: 0 }]);
  assert.deepEqual(text.deliveries, [
    {
      kind: "text",
      turn: 1,
      step: 2,
      index: 0,
      source: "assistant",
      text: "甲",
    },
  ]);
  const thinking = planEvent(
    { type: "thinking", sessionId: "s1", text: "想" },
    ctx,
    0,
    { assistantIndex: 1, reasoningIndex: 0 },
  );
  assert.deepEqual(thinking.deliveries, [
    {
      kind: "text",
      turn: 1,
      step: 2,
      index: 0,
      source: "reasoning",
      text: "想",
    },
  ]);
});

test("工具调用与结果：交付成组，缺 callId 用兜底键", () => {
  const ctx = { turn: 1, step: 1 };
  const call = planEvent(
    { type: "tool-call", sessionId: "s1", name: "read", summary: "/tmp/a" },
    ctx,
    0,
    { callIdFallback: "call-0" },
  );
  assert.deepEqual(call.deliveries, [
    {
      kind: "tool-call",
      turn: 1,
      step: 1,
      callId: "call-0",
      name: "read",
      args: "/tmp/a",
      full: true,
    },
  ]);
  const result = planEvent(
    { type: "tool-result", sessionId: "s1", ok: false, detail: "失败" },
    ctx,
    0,
  );
  assert.deepEqual(result.deliveries, [
    {
      kind: "tool-result",
      turn: 1,
      step: 1,
      ok: false,
      detail: "失败",
    },
  ]);
});

test("工具调用交付：有原始入参时整块投递原文，缺失才回落摘要", () => {
  const raw = planEvent(
    {
      type: "tool-call",
      sessionId: "s1",
      name: "read",
      summary: "/tmp/a",
      args: '{"path":"/tmp/a","limit":10}',
    },
    { turn: 1, step: 1 },
    0,
  );
  const delivery = raw.deliveries.find(
    (item): item is Extract<typeof item, { kind: "tool-call" }> =>
      item.kind === "tool-call",
  );
  assert.equal(
    delivery?.args,
    '{"path":"/tmp/a","limit":10}',
    "原文整块投递（回合区参数列表据此逐条成行）",
  );
  assert.equal(delivery?.full, true);
});

test("作用域未知（turn=0）时内容交付丢弃，状态 action 照发", () => {
  const plan = planEvent(
    { type: "stream", sessionId: "s1", text: "甲" },
    { turn: 0, step: 0 },
    0,
  );
  assert.deepEqual(plan.deliveries, []);
  assert.equal(plan.actions.length, 1);
});

test("notice 双写：状态事实 + 回合区内容（统一前缀）", () => {
  const plan = planEvent(
    { type: "notice", text: "提示", tone: "warn" },
    { turn: 1, step: 0 },
    0,
  );
  assert.deepEqual(plan.actions, [
    { type: "notice", text: "[08:00:00 tui] 提示", tone: "warn" },
  ]);
  assert.deepEqual(plan.deliveries, [
    { kind: "notice", text: "[08:00:00 tui] 提示", tone: "warn" },
  ]);
});

test("usage / 模式 / goal / todo / compaction 映射到既有 action", () => {
  const usage = planEvent(
    { type: "usage", sessionId: "s1", input: 1, output: 2, cacheRead: 3 },
    { turn: 1, step: 0 },
    0,
  );
  assert.deepEqual(usage.actions, [
    {
      type: "usage",
      sessionId: "s1",
      input: 1,
      output: 2,
      cacheRead: 3,
    },
  ]);
  const mode = planEvent(
    {
      type: "mode",
      sessionId: "s1",
      kind: "sandbox",
      value: "workspace-write",
    },
    { turn: 0, step: 0 },
    0,
  );
  assert.deepEqual(mode.actions, [
    {
      type: "mode",
      sessionId: "s1",
      kind: "sandbox",
      value: "workspace-write",
    },
  ]);
  const compaction = planEvent(
    { type: "compaction", phase: "start", sessionId: "s1" },
    { turn: 0, step: 0 },
    0,
  );
  assert.deepEqual(compaction.actions, [
    { type: "compaction", phase: "start", sessionId: "s1" },
  ]);
});

test("审批：打开面板带倒计时起点，失效则关面板并提示", () => {
  const open = planEvent(
    { type: "approval", id: "a1", prompt: "批准?" },
    { turn: 0, step: 0 },
    0,
    { approvalDeadline: 60_000 },
  );
  assert.deepEqual(open.actions, [
    {
      type: "approval",
      approval: { id: "a1", prompt: "批准?" },
      deadline: 60_000,
    },
  ]);
  const closed = planEvent(
    { type: "approval-closed", id: "a1", reason: "timeout" },
    { turn: 0, step: 0 },
    0,
  );
  assert.equal(closed.actions[0]?.type, "approval");
  assert.equal(closed.actions[1]?.type, "notice");
});

test("事件桥：正文块身份随步骤重置、随工具调用递增", () => {
  const actions: StateAction[] = [];
  const deliveries: BlockDelivery[] = [];
  const bridge = createEventBridge({
    dispatch: (action) => actions.push(action),
    applyDelivery: (delivery) => deliveries.push(delivery),
    now: () => 1000,
  });
  const send = (event: DshEvent): void => bridge.onEvent(event);
  send({ type: "turn-start", turn: 1 });
  send({ type: "step", sessionId: "s1", turn: 1, step: 1, phase: "start" });
  send({ type: "stream", sessionId: "s1", text: "甲" });
  send({ type: "stream", sessionId: "s1", text: "乙" });
  send({ type: "tool-call", sessionId: "s1", name: "read", summary: "a" });
  send({ type: "stream", sessionId: "s1", text: "丙" });
  const indexes = deliveries
    .filter(
      (delivery): delivery is Extract<BlockDelivery, { kind: "text" }> =>
        delivery.kind === "text",
    )
    .map((delivery) => delivery.index);
  assert.deepEqual(indexes, [0, 0, 1]);
  assert.equal(deliveries[0]?.kind, "turn-start");
  assert.equal(deliveries[1]?.kind, "step-start");
  assert.equal(
    deliveries.filter((delivery) => delivery.kind === "tool-call").length,
    1,
  );
});

test("事件桥：同一宿主事件号的多条交付带递增 seqPart，后续同 seq 事件续号", () => {
  const deliveries: BlockDelivery[] = [];
  const bridge = createEventBridge({
    dispatch: () => {},
    applyDelivery: (delivery) => deliveries.push(delivery),
    now: () => 1,
  });
  bridge.onEvent({ type: "turn-start", turn: 1, seq: 1 });
  bridge.onEvent({
    type: "step",
    sessionId: "s1",
    turn: 1,
    step: 1,
    phase: "start",
    time: 1,
    seq: 2,
  });
  bridge.onEvent({ type: "turn-end", reason: "completed", seq: 3 });
  bridge.onEvent({ type: "notice", text: "收尾提示", seq: 3 });
  assert.deepEqual(
    deliveries
      .filter((delivery) => delivery.seq === 3)
      .map((delivery) => [delivery.kind, delivery.seqPart]),
    [
      ["finalize", 0],
      ["turn-end", 1],
      ["notice", 2],
    ],
  );
});

test("事件桥：用户提交预测回合号并开新回合", () => {
  const actions: StateAction[] = [];
  const deliveries: BlockDelivery[] = [];
  const bridge = createEventBridge({
    dispatch: (action) => actions.push(action),
    applyDelivery: (delivery) => deliveries.push(delivery),
    now: () => 42,
  });
  bridge.onEvent({ type: "turn-start", turn: 3 });
  bridge.onEvent({ type: "turn-end", reason: "completed" });
  bridge.onUserSubmit("你好");
  assert.equal(bridge.scope.turn, 4);
  assert.deepEqual(deliveries.slice(-2), [
    { kind: "turn-start", turn: 4, time: 42 },
    { kind: "user", turn: 4, step: 0, text: "你好" },
  ]);
  assert.deepEqual(actions.slice(-3), [
    { type: "turn-begin", clearActivity: true, time: 42, turn: 4 },
    { type: "user-line", text: "你好" },
    { type: "input-status", status: "running" },
  ]);
});

test("事件桥：syncTurn 对齐恢复历史的宿主末回合号，下一次提交按 +1 预测", () => {
  const deliveries: BlockDelivery[] = [];
  const bridge = createEventBridge({
    dispatch: () => {},
    applyDelivery: (delivery) => deliveries.push(delivery),
    now: () => 42,
  });
  bridge.syncTurn(75);
  assert.equal(bridge.scope.turn, 75, "作用域同步到宿主末回合号");
  bridge.onUserSubmit("续问");
  assert.equal(bridge.scope.turn, 76, "下一次提交预测为宿主末回合号 + 1");
  assert.deepEqual(deliveries.slice(-2), [
    { kind: "turn-start", turn: 76, time: 42 },
    { kind: "user", turn: 76, step: 0, text: "续问" },
  ]);
  bridge.syncTurn(0);
  assert.equal(bridge.scope.turn, 0, "复位后无已知回合");
  bridge.onUserSubmit("新会话首问");
  assert.equal(bridge.scope.turn, 1, "新会话首次提交预测为 1");
});
