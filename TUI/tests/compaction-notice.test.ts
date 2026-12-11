// TUI/tests/compaction-notice.test.ts — 压缩过程提示的真机口径回归
//
// 真机渲染只认节缓存（`state.pipeline`，交付驱动），`state.local` 不参与构帧：
// 事件桥若只派发状态 action 而不投 notice 交付，压缩提示就只在缓冲里、帧上不可见
// （缺陷现象：只看到结束提示，看不到开始提示）。
// 提示文案与宿主 `/compact` 回执同口径（英文句式 + `[hh:mm:ss tui]` 前缀）。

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

/** 帧文本（去 ANSI）：按真机口径渲染——`state.pipeline` 即渲染来源 */
function frameText(state: AppState): string {
  return buildFrame(state, { rows: 16, cols: 80 })
    .map((row) => rowAnsi(row).replace(/\x1b\[[0-9;]*m/g, ""))
    .join("\n");
}

test("planEvent: compaction start/end 与摘要都投 notice 交付", () => {
  const start = planEvent(
    { type: "compaction", phase: "start", sessionId: "s1" },
    { turn: 1, step: 0 },
    0,
  );
  assert.deepEqual(start.deliveries, [
    {
      kind: "notice",
      text: formatNoticeLine("Compacting history...", 0),
      tone: "info",
    },
  ]);
  const end = planEvent(
    { type: "compaction", phase: "end", sessionId: "s1" },
    { turn: 1, step: 0 },
    0,
  );
  assert.deepEqual(end.deliveries, [
    {
      kind: "notice",
      text: formatNoticeLine("Compacted history items.", 0),
      tone: "success",
    },
  ]);
  const summary = planEvent(
    {
      type: "compaction-summary",
      sessionId: "s1",
      text: "已压缩 182 条历史消息\n第二行不入 toast",
      raw: { compactionId: "c1" },
    },
    { turn: 1, step: 0 },
    0,
  );
  assert.deepEqual(summary.actions, [
    {
      type: "compaction-summary",
      sessionId: "s1",
      text: "已压缩 182 条历史消息\n第二行不入 toast",
      raw: { compactionId: "c1" },
    },
  ]);
  assert.deepEqual(summary.deliveries, [
    {
      kind: "notice",
      text: formatNoticeLine(
        "Compacted history items: 已压缩 182 条历史消息",
        0,
      ),
      tone: "success",
    },
  ]);
});

test("桥 → 节缓存 → 帧：压缩开始与结束提示都可见", () => {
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
  });
  bridge.onEvent({ type: "compaction", phase: "start", sessionId: "s1" });
  assert.match(frameText(state), /Compacting history\.\.\./);
  bridge.onEvent({ type: "compaction", phase: "end", sessionId: "s1" });
  bridge.onEvent({
    type: "compaction-summary",
    sessionId: "s1",
    text: "已压缩 182 条历史消息",
    raw: { compactionId: "c1" },
  });
  const text = frameText(state);
  assert.match(text, /Compacted history items\./);
  // 摘要首行随宽度折行，只断言行首与尾部两段
  assert.match(text, /Compacted history items: 已压缩 182 条/);
  assert.match(text, /历史消息/);
  // 前缀与宿主 `/compact` 回执同口径：`[hh:mm:ss tui] 正文`
  assert.match(text, /\[\d{2}:\d{2}:\d{2} tui\] Compacting history\.\.\./);
});

test("无交付时提示不进帧（缺陷复现口径，守成防回退）", () => {
  let state: AppState = initialState();
  // 只走状态 action（修复前的路径）：缓冲里有行，节缓存里没有
  state = reduceState(state, { type: "compaction", phase: "start" });
  state = reduceState(state, {
    type: "pipeline-state",
    pipeline: createSections(),
  });
  assert.ok(
    state.local.some((row) => row.text === "Compacting history..."),
    "状态层仍有该行（/copy 与测试口径不变）",
  );
  assert.doesNotMatch(
    frameText(state),
    /Compacting history/,
    "无 notice 交付时节缓存不含该行 —— 故桥必须补交付",
  );
});
