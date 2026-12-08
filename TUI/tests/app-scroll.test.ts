// TUI/tests/app-scroll.test.ts — 滚动：PgUp/PgDn 与会话区锚点
//
// 覆盖：内容超屏后 PgUp 上滚置 dialogueTop、PgDn 回到底部（跟随最新）、
// 空内容时滚动是无操作（不产生虚假偏移）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";

function fillDialogue(app: ReturnType<typeof createTestApp>["app"]): void {
  for (let i = 1; i <= 12; i++) {
    app.applyEvent({
      type: "turn-start",
      turn: i,
    });
    app.applyEvent({
      type: "step",
      sessionId: "session-1",
      turn: i,
      step: 1,
      phase: "start",
    });
    app.applyEvent({
      type: "stream",
      sessionId: "session-1",
      text: `第 ${i} 段回复正文，用于把会话区撑过一屏。`,
    });
    app.applyEvent({ type: "turn-end", reason: "completed" });
  }
}

test("会话区上滚后位置锚定到段键，下滚到底回到跟随最新", async () => {
  const { app, press, flush } = createTestApp({ size: { cols: 80, rows: 16 } });
  fillDialogue(app);
  await flush();
  // 翻页与滚动键只在区域聚焦时生效（无焦点时 ↑/↓ 与 PgUp/PgDn 归编辑键）
  press("e", { ctrl: true });
  assert.equal(app.state.focusedPanel, "history");
  for (let i = 0; i < 5; i += 1) press("up");
  await flush();
  assert.notEqual(app.state.dialogueTop, null);
  assert.equal(app.state.followBottom, false);
  for (let i = 0; i < 40; i += 1) press("down");
  await flush();
  assert.equal(app.state.followBottom, true);
  assert.equal(app.state.dialogueTop, null);
});

test("内容不足一屏时 PgUp 不产生偏移", async () => {
  const { app, press, flush } = createTestApp({ size: { cols: 80, rows: 24 } });
  app.applyEvent({ type: "turn-start", turn: 1 });
  app.applyEvent({
    type: "step",
    sessionId: "session-1",
    turn: 1,
    step: 1,
    phase: "start",
  });
  app.applyEvent({
    type: "stream",
    sessionId: "session-1",
    text: "短内容",
  });
  await flush();
  press("pageup");
  await flush();
  assert.equal(app.state.dialogueTop, null);
  assert.equal(app.state.followBottom, true);
});

test("↑ / ↓ 滚回合区：内容不足时保持跟随最新", async () => {
  const { app, press, flush } = createTestApp();
  press("up");
  await flush();
  assert.equal(app.state.activityScroll, 0);
  press("down");
  await flush();
  assert.equal(app.state.activityScroll, 0);
});
