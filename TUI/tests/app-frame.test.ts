// TUI/tests/app-frame.test.ts — 绘制节律：标脏 + 一 tick 一帧
//
// 覆盖：启动出首帧、同 tick 多次标脏合并成一帧、Ctrl+L 走 renderer.refresh、
// 事件到达只标脏不立即写屏。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";

test("start 出一帧（首帧同步出）", () => {
  const { renderer } = createTestApp();
  assert.equal(renderer.frames.length, 1);
});

test("同一 tick 多次标脏合并为一帧", async () => {
  const { app, renderer, flush } = createTestApp();
  const before = renderer.frames.length;
  app.dispatch({ type: "input", text: "a", cursor: 1 });
  app.dispatch({ type: "input", text: "ab", cursor: 2 });
  app.dispatch({ type: "input", text: "abc", cursor: 3 });
  assert.equal(renderer.frames.length, before);
  await flush();
  assert.equal(renderer.frames.length, before + 1);
});

test("Ctrl+L 走全帧重绘（renderer.refresh）", async () => {
  const { renderer, press } = createTestApp();
  press("l", { ctrl: true });
  const last = renderer.frames.at(-1);
  assert.equal(last?.refresh, true);
});

test("帧里能读到输入区文本", async () => {
  const { press, renderer, flush } = createTestApp();
  press("h");
  press("i");
  await flush();
  const frame = renderer.frameTexts();
  assert.ok(frame.some((line) => line.includes("hi")));
});

test("宿主事件只标脏：事件洪峰内不出帧", async () => {
  const { app, renderer, flush } = createTestApp();
  const before = renderer.frames.length;
  app.onSessionEvent(
    { id: "session-1" },
    {
      type: "turn/start",
      seq: 1,
      time: 1000,
      data: { turn: 1 },
    },
  );
  app.onSessionEvent(
    { id: "session-1" },
    {
      type: "step/start",
      seq: 2,
      time: 1000,
      data: { turn: 1, step: 1 },
    },
  );
  app.onAssistantFrame({
    agent: { session: { id: "session-1" } },
    frame: { type: "start", attemptId: "a1", turn: 1, step: 1 },
  });
  assert.equal(renderer.frames.length, before);
  await flush();
  assert.equal(renderer.frames.length, before + 1);
});
