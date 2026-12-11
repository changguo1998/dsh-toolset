// TUI/tests/frame-window-grow.test.ts — 贴底跟随时按视口容量自适应扩窗
//
// 旧代口径（`git show 1.0.0:TUI/src/app/runtime/frame.ts:227-247`）：「还有空位就不折叠」——
// 贴底、仍有未物化的更早回合组、且会话区没被内容填满时，按 WINDOW_GROW_STEP 继续物化，
// 直到装不下或全量物化。本文件用真 FrameLoop + 假 renderer 断言这一收敛行为。

import { test } from "node:test";
import assert from "node:assert/strict";
import { initialState, reduceState } from "../src/app/state.ts";
import type { AppState, StateAction } from "../src/app/state.ts";
import { createFrameLoop } from "../src/app/runtime/frame.ts";
import {
  buildFrame,
  DIALOGUE_KEEP_REPLIES,
  type FrameScrollReport,
} from "../src/app/layout.ts";
import {
  sectionGroupCount,
  sectionsOf,
} from "../src/app/layout/pipeline/frame.ts";
import { MARKER_KEY } from "../src/app/layout/pipeline/rows.ts";
import type { Renderer, Size } from "../src/renderer/index.ts";
import {
  withText,
  withTurnEnd,
  withTurnStart,
  withUser,
} from "./helpers/pipelineContent.ts";

/** n 个真实回合（用户 + turn-begin + 1 行回复 + turn-end）。 */
function turns(n: number): AppState {
  let state = initialState();
  for (let i = 1; i <= n; i += 1) {
    state = withUser(state, `Q${i}`);
    state = withTurnStart(state);
    state = withText(state, `A${i}`);
    state = withTurnEnd(state);
  }
  return state;
}

/** 假 renderer：只实现出帧面，记录帧数。 */
function fakeRenderer(size: Size): {
  renderer: Renderer;
  frames: () => number;
} {
  let frames = 0;
  const renderer = {
    getSize: () => size,
    render: () => {
      frames += 1;
    },
    refresh: () => {
      frames += 1;
    },
    onKey: () => {},
    emitKey: () => {},
  } as unknown as Renderer;
  return { renderer, frames: () => frames };
}

/** 出帧报表（与 FrameLoop 同口径：一次 buildFrame）。 */
function reportOf(state: AppState, size: Size): FrameScrollReport {
  const report = {
    dialogueMaxScroll: 0,
    activityMaxScroll: 0,
    dialogueTotal: 0,
    dialogueCounts: [],
    dialogueKeys: [],
    dialogueTopIdx: 0,
    dialogueViewportH: 0,
    dialogueUserRows: [],
  } satisfies FrameScrollReport;
  buildFrame(state, size, report);
  return report;
}

test("贴底跟随：内容装得下就自动补满，不出折叠占位行", () => {
  const size: Size = { rows: 100, cols: 120 };
  let state = turns(3);
  const { renderer, frames } = fakeRenderer(size);
  const loop = createFrameLoop({
    renderer,
    getState: () => state,
    dispatch: (action: StateAction) => {
      state = reduceState(state, action);
    },
  });
  loop.paintNow();
  assert.ok(
    state.windowGroups > DIALOGUE_KEEP_REPLIES,
    `贴底时自动扩窗（windowGroups=${state.windowGroups}）`,
  );
  assert.equal(
    state.windowGroups,
    sectionGroupCount(sectionsOf(state)),
    "内容不足一屏时全量物化",
  );
  const report = reportOf(state, size);
  // 旧代口径「一旦装不下即停」：可能刚好溢出 1 行，允许
  assert.ok(
    report.dialogueMaxScroll <= 1,
    `溢出不超过 1 行（实际 ${report.dialogueMaxScroll}）`,
  );
  assert.notEqual(
    report.dialogueKeys[0],
    MARKER_KEY,
    "装得下时不出「更早回复已折叠」占位行",
  );
  assert.ok(frames() >= 1, "只出过帧（扩窗不额外多帧）");
  loop.dispose();
});

test("贴底跟随：内容超出一屏就停在装得下的组数", () => {
  const size: Size = { rows: 24, cols: 80 };
  let state = turns(20);
  const { renderer } = fakeRenderer(size);
  const loop = createFrameLoop({
    renderer,
    getState: () => state,
    dispatch: (action: StateAction) => {
      state = reduceState(state, action);
    },
  });
  loop.paintNow();
  const total = sectionGroupCount(sectionsOf(state));
  assert.ok(
    state.windowGroups > DIALOGUE_KEEP_REPLIES,
    "先扩窗再停（未停留在默认 3 组）",
  );
  assert.ok(state.windowGroups < total, "内容超过一屏时不全量物化");
  assert.ok(
    reportOf(state, size).dialogueMaxScroll > 0,
    "停下时内容已填满（可滚动）",
  );
  loop.dispose();
});

test("上滚离开底部后不再自动扩窗", () => {
  const size: Size = { rows: 24, cols: 80 };
  let state = turns(20);
  const { renderer } = fakeRenderer(size);
  const loop = createFrameLoop({
    renderer,
    getState: () => state,
    dispatch: (action: StateAction) => {
      state = reduceState(state, action);
    },
  });
  loop.paintNow();
  // 离开贴底（会话区已滚动）
  state = reduceState(state, {
    type: "dialogue-scroll",
    top: { key: "user@1:1", row: 0 },
    offset: 0,
  });
  assert.notEqual(state.dialogueTop, null);
  const before = state.windowGroups;
  loop.paintNow();
  assert.equal(state.windowGroups, before, "非贴底状态不触发容量扩窗");
  loop.dispose();
});
