// TUI/tests/local-line-delivery.test.ts — 本地行（notice / 工具辅助行）的真机口径交付回归
//
// 真机渲染只认节缓存（`state.pipeline`，交付驱动）：reducer 只写 `state.local` 的行在帧里
// 看不到。本文件逐个事件断言 `planEvent` 的交付，并按真机口径渲染确认可见，另配守成用例。

import { test } from "node:test";
import assert from "node:assert/strict";
import { formatNoticeLine } from "../src/app/adapter/notice-format.ts";
import { createEventBridge, planEvent } from "../src/app/runtime/events.ts";
import {
  applyDelivery,
  createSections,
} from "../src/app/layout/pipeline/sections.ts";
import type { SectionsState } from "../src/app/layout/pipeline/sections.ts";
import { buildFrame } from "../src/app/layout/frame-build.ts";
import { initialState } from "../src/app/state/initial.ts";
import { reduceState } from "../src/app/state.ts";
import type { AppState } from "../src/app/state.ts";
import { rowAnsi } from "./helpers/rowText.ts";

const SCOPE = { turn: 1, step: 1 };
const NOW = 0;

/** 帧文本（去 ANSI）：真机口径，`state.pipeline` 是唯一渲染来源 */
function frameText(state: AppState): string {
  return buildFrame(state, { rows: 44, cols: 100 })
    .map((row) => rowAnsi(row).replace(/\x1b\[[0-9;]*m/g, ""))
    .join("\n");
}

test("planEvent: retry 投带前缀的 warn notice（原来的分支缺失）", () => {
  const plan = planEvent(
    {
      type: "retry",
      attempt: 1,
      max: 2,
      delayMs: 1500,
      code: "TRANSPORT",
      message: "连接被重置",
    },
    SCOPE,
    NOW,
  );
  assert.deepEqual(plan.deliveries, [
    {
      kind: "notice",
      text: formatNoticeLine("重试 1/2 (1.5s): TRANSPORT 连接被重置", NOW),
      tone: "warn",
    },
  ]);
  // 状态 action 仍在（缓冲写入口径不变）
  assert.equal(plan.actions[0]?.type, "retry");
});

test("planEvent: retry-started / command / hook / workflow 投工具辅助行", () => {
  const started = planEvent(
    { type: "retry-started", sessionId: "s1", attempt: 2 },
    SCOPE,
    NOW,
    { auxIndex: 1 },
  );
  assert.deepEqual(started.deliveries, [
    {
      kind: "text",
      turn: 1,
      step: 1,
      index: 1,
      source: "tool",
      text: "↻ 重试中 (2)",
      tone: "log",
      full: true,
    },
  ]);

  const run = planEvent(
    { type: "command", sessionId: "s1", phase: "run", name: "compact" },
    SCOPE,
    NOW,
    { auxIndex: 2 },
  );
  assert.deepEqual(run.deliveries, [
    {
      kind: "text",
      turn: 1,
      step: 1,
      index: 2,
      source: "tool",
      text: "/> compact",
      tone: "log",
      full: true,
    },
  ]);

  // 成功静默（结果由命令自身 notice 呈现）
  const ok = planEvent(
    {
      type: "command",
      sessionId: "s1",
      phase: "done",
      name: "compact",
      ok: true,
      text: "Compacted 10 history items (~100 tokens).",
    },
    SCOPE,
    NOW,
  );
  assert.deepEqual(ok.deliveries, []);

  const failed = planEvent(
    {
      type: "command",
      sessionId: "s1",
      phase: "done",
      name: "compact",
      ok: false,
      text: "boom",
    },
    SCOPE,
    NOW,
    { auxIndex: 3 },
  );
  assert.deepEqual(failed.deliveries, [
    {
      kind: "text",
      turn: 1,
      step: 1,
      index: 3,
      source: "tool",
      text: "✗ /compact: boom",
      tone: "error",
      full: true,
    },
  ]);

  const hookOk = planEvent(
    {
      type: "hook",
      sessionId: "s1",
      phase: "result",
      point: "pre-step",
      decision: "allow",
      ok: true,
    },
    SCOPE,
    NOW,
    { auxIndex: 4 },
  );
  assert.deepEqual(hookOk.deliveries, [
    {
      kind: "text",
      turn: 1,
      step: 1,
      index: 4,
      source: "tool",
      text: "✓ pre-step (allow)",
      tone: "log",
      full: true,
    },
  ]);

  const workflowStart = planEvent(
    {
      type: "workflow",
      sessionId: "s1",
      phase: "run-start",
      label: "review",
      runId: "r1",
    },
    SCOPE,
    NOW,
    { auxIndex: 5 },
  );
  assert.deepEqual(workflowStart.deliveries, [
    {
      kind: "text",
      turn: 1,
      step: 1,
      index: 5,
      source: "tool",
      text: "⚑ workflow: review",
      tone: "info",
      full: true,
    },
  ]);

  const workflowEnd = planEvent(
    {
      type: "workflow",
      sessionId: "s1",
      phase: "run-end",
      label: "",
      detail: "completed",
      runId: "r1",
    },
    SCOPE,
    NOW,
  );
  assert.deepEqual(workflowEnd.deliveries, [
    {
      kind: "notice",
      text: formatNoticeLine("workflow 结束 (completed)", NOW),
      tone: "success",
    },
  ]);
});

test("planEvent: rule-injection 与 approval-closed 投带前缀 notice", () => {
  const injected = planEvent(
    { type: "rule-injection", id: "inj-1", text: "命中的规则正文\n第二行不入提示" },
    SCOPE,
    NOW,
  );
  assert.deepEqual(injected.deliveries, [
    {
      kind: "notice",
      text: formatNoticeLine("规则注入：命中的规则正文", NOW),
      tone: "info",
    },
  ]);

  const closed = planEvent(
    { type: "approval-closed", id: "ap-1", reason: "timeout" },
    SCOPE,
    NOW,
  );
  assert.deepEqual(closed.deliveries, [
    {
      kind: "notice",
      text: formatNoticeLine("审批已超时（按拒绝处理）", NOW),
      tone: "warn",
    },
  ]);
});

test("桥 → 节缓存 → 帧：辅助行与 notice 都可见，且不被并成一条", () => {
  let state: AppState = initialState();
  let sections: SectionsState = createSections();
  const bridge = createEventBridge({
    dispatch: (action): void => {
      state = reduceState(state, action);
    },
    applyDelivery: (delivery): void => {
      sections = applyDelivery(sections, delivery);
      state = reduceState(state, {
        type: "pipeline-state",
        pipeline: sections,
      });
    },
    now: () => NOW,
  });
  bridge.onEvent({ type: "turn-start", turn: 1 });
  bridge.onEvent({ type: "step", sessionId: "s1", phase: "start", turn: 1, step: 1 });
  bridge.onEvent({
    type: "retry",
    attempt: 1,
    max: 2,
    delayMs: 1500,
    code: "TRANSPORT",
    message: "连接被重置",
  });
  bridge.onEvent({ type: "retry-started", sessionId: "s1", attempt: 2 });
  bridge.onEvent({
    type: "command",
    sessionId: "s1",
    phase: "run",
    name: "compact",
  });
  bridge.onEvent({
    type: "workflow",
    sessionId: "s1",
    phase: "run-start",
    label: "review",
    runId: "r1",
  });
  bridge.onEvent({ type: "rule-injection", id: "inj-2", text: "规则正文" });
  bridge.onEvent({ type: "approval-closed", id: "ap-2", reason: "timeout" });

  const text = frameText(state);
  assert.match(
    text,
    /\[\d{2}:\d{2}:\d{2} tui\] 重试 1\/2 \(1\.5s\): TRANSPORT 连接被重置/,
  );
  assert.match(text, /↻ 重试中 \(2\)/);
  assert.match(text, /\/> compact/);
  assert.match(text, /⚑ workflow: review/);
  assert.match(text, /规则注入：规则正文/);
  assert.match(text, /审批已超时（按拒绝处理）/);
});

test("无交付时提示不进帧（守成：只写缓冲的行不参与构帧）", () => {
  let state: AppState = initialState();
  state = reduceState(state, {
    type: "retry",
    attempt: 1,
    max: 2,
    delayMs: 1500,
    code: "TRANSPORT",
  });
  state = reduceState(state, {
    type: "pipeline-state",
    pipeline: createSections(),
  });
  assert.ok(
    state.local.some((row) => row.text.startsWith("重试 1/2")),
    "状态层仍有该行（/copy 口径不变）",
  );
  assert.doesNotMatch(frameText(state), /重试 1\/2/);
});

test("作用域未知（turn = 0）时辅助行交付丢弃，不开 0/0 假节", () => {
  const plan = planEvent(
    { type: "retry-started", sessionId: "s1", attempt: 1 },
    { turn: 0, step: 0 },
    NOW,
    { auxIndex: 1 },
  );
  assert.deepEqual(plan.deliveries, []);
  // notice 类交付不带 turn/step，沿用最近归属，因此照常投递
  const notice = planEvent({ type: "rule-injection", id: "inj-3", text: "x" }, { turn: 0, step: 0 }, NOW);
  assert.equal(notice.deliveries.length, 1);
});
