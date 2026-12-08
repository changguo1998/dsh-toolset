// TUI/tests/app-queued.test.ts — 繁忙排队块：登记 / 显示 / 认领转正 / 切换清空
//
// 口径（7c 起按输入模式分流）：`>`（默认）忙时走宿主 `steer`（next-step，step 边界认领）；
// `<` 忙时走宿主 `followup`（next-turn，回合开始认领）。两条路径都在 `state.queued` 登记
// 一条排队项（会话区底部由 `renderQueuedBlocks` 钉住显示，右缘竖线按类型着色）；
// 认领后转成用户块进节缓存；切换会话 / 新建会话清空登记。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import { buildFrame } from "../src/app/layout.ts";
import type { FrameRow } from "../src/renderer/screen.ts";

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

/** 整帧纯文本行（看某段文字落在哪一行）。 */
function frameLines(state: Parameters<typeof buildFrame>[0]): string[] {
  return buildFrame(state, { rows: 24, cols: 80 }).map((row: FrameRow) =>
    row.segments.map((seg) => seg.text).join(""),
  );
}

test("忙时提交（默认 `>`）：走 steer 并登记 steer 排队块，不立刻上屏用户块", async () => {
  const { app, press, flush, agent, contentText } = createTestApp();
  // 宿主 agent 状态 = thinking（忙）
  app.onAgentStatus({
    agent: { session: { id: "session-1" } },
    status: "thinking",
  });
  assert.equal(app.state.agentStatus, "thinking");
  typeLine(press, "排队一");
  press("enter");
  await flush();
  assert.equal(agent.steers.length, 1, "默认模式忙时走宿主 steer");
  assert.equal(agent.followups.length, 0, "不走 followup");
  assert.deepEqual(
    app.state.queued.map((q) => q.text),
    ["排队一"],
  );
  assert.equal(app.state.queued[0]?.kind, "steer");
  assert.doesNotMatch(contentText(), /排队一/, "尚未认领，不写用户块");
  app.dispose({ exit: false });
});

test("忙时提交（`<` followup）：走 followup 并登记 followup 排队块", async () => {
  const { app, press, flush, agent } = createTestApp();
  app.onAgentStatus({
    agent: { session: { id: "session-1" } },
    status: "thinking",
  });
  press("<");
  assert.equal(app.state.inputMode, "followup");
  typeLine(press, "排队一");
  press("enter");
  await flush();
  assert.equal(agent.followups.length, 1);
  assert.equal(agent.steers.length, 0);
  assert.equal(app.state.queued[0]?.kind, "followup");
  assert.equal(app.state.inputMode, "steer", "提交后回落默认 `>`");
  app.dispose({ exit: false });
});

test("回合开始认领一条 followup 排队项并转正为用户块", async () => {
  const { app, press, flush, contentText } = createTestApp();
  app.onAgentStatus({
    agent: { session: { id: "session-1" } },
    status: "thinking",
  });
  press("<");
  typeLine(press, "排队一");
  press("enter");
  await flush();
  assert.equal(app.state.queued.length, 1);

  // 宿主回合开始（turn/start 带回合号）→ 认领 + 交付用户块
  app.applyEvent({ type: "turn-start", turn: 1 });
  await flush();
  assert.equal(app.state.queued.length, 0);
  assert.match(contentText(), /排队一/);
  app.dispose({ exit: false });
});

test("step 开始认领整批 steer 排队项并转正为用户块", async () => {
  const { app, press, flush, contentText } = createTestApp();
  app.onAgentStatus({
    agent: { session: { id: "session-1" } },
    status: "thinking",
  });
  typeLine(press, "插队一");
  press("enter");
  await flush();
  assert.equal(app.state.queued[0]?.kind, "steer");
  // 宿主先开回合（turn/start 不带 steer 认领），再进下一个 step
  app.applyEvent({ type: "turn-start", turn: 1 });
  await flush();
  assert.equal(
    app.state.queued.length,
    1,
    "steer 等 step 边界，不随回合开始认领",
  );
  app.applyEvent({
    type: "step",
    sessionId: "session-1",
    turn: 1,
    step: 1,
    phase: "start",
    time: 1,
  });
  await flush();
  assert.equal(app.state.queued.length, 0);
  assert.match(contentText(), /插队一/);
  app.dispose({ exit: false });
});

test("多条排队按提交顺序逐回合认领", async () => {
  const { app, press, flush } = createTestApp();
  app.onAgentStatus({
    agent: { session: { id: "session-1" } },
    status: "thinking",
  });
  for (const line of ["第一条", "第二条"]) {
    press("<");
    typeLine(press, line);
    press("enter");
    await flush();
  }
  assert.deepEqual(
    app.state.queued.map((q) => q.text),
    ["第一条", "第二条"],
  );
  app.applyEvent({ type: "turn-start", turn: 1 });
  await flush();
  assert.deepEqual(
    app.state.queued.map((q) => q.text),
    ["第二条"],
    "每回合只认领最早一条",
  );
  app.applyEvent({ type: "turn-start", turn: 2 });
  await flush();
  assert.equal(app.state.queued.length, 0);
  app.dispose({ exit: false });
});

test("排队块在会话区底部钉住显示（右缘竖线为排队标记）", async () => {
  const { app, press, flush } = createTestApp();
  app.onAgentStatus({
    agent: { session: { id: "session-1" } },
    status: "thinking",
  });
  typeLine(press, "排队一");
  press("enter");
  await flush();
  const lines = frameLines(app.state);
  const queuedRow = lines.findIndex((text) => text.includes("排队一"));
  assert.ok(queuedRow >= 0, "排队块进了帧");
  // 块右缘收在一条竖线上（`renderQueuedBlocks` 的排队边缘标记）
  assert.match(lines[queuedRow] ?? "", /排队一\s*[┃│]/);
  app.dispose({ exit: false });
});

test("空闲提交不登记排队块（直接开回合、用户块即时上屏）", async () => {
  const { app, press, flush, contentText } = createTestApp();
  typeLine(press, "直接发送");
  press("enter");
  await flush();
  assert.equal(app.state.queued.length, 0);
  assert.match(contentText(), /直接发送/);
  app.dispose({ exit: false });
});

test("切换会话清空排队登记", async () => {
  const { app, press, flush } = createTestApp({ agents: () => ({}) });
  app.onAgentStatus({
    agent: { session: { id: "session-1" } },
    status: "thinking",
  });
  typeLine(press, "排队一");
  press("enter");
  await flush();
  assert.equal(app.state.queued.length, 1);
  app.dispatch({ type: "session-switch", id: "session-2", title: "" });
  await settle();
  assert.equal(app.state.queued.length, 0);
  app.dispose({ exit: false });
});
