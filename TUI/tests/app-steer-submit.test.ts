// TUI/tests/app-steer-submit.test.ts — 提交通道分流（steer / followup / interrupt）与降级
//
// 口径（7c）：
//   - `>`（默认）：空闲直发（followup，立即起一轮）；运行中走宿主 `steer`（next-step）；
//   - `<`：运行中走宿主 `followup`（next-turn 排队）；空闲直发；
//   - `!`：忙时先 `agent.cancel({kind:'user'})` 再直发（打断并发送）；空闲只直发；
//   - 宿主无 `steer`（旧宿主）→ 降级 followup 并提示一次，排队块按实际通道记 followup。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

function makeBusy(app: { onAgentStatus(payload: unknown): void }): void {
  app.onAgentStatus({
    agent: { session: { id: "session-1" } },
    status: "thinking",
  });
}

test("默认 `>`：空闲直发走 followup（新回合），不走 steer", async () => {
  const { app, press, flush, agent } = createTestApp();
  typeLine(press, "直接发送");
  press("enter");
  await flush();
  assert.equal(agent.followups.length, 1);
  assert.equal(agent.steers.length, 0);
  assert.equal(app.state.queued.length, 0);
  app.dispose({ exit: false });
});

test("默认 `>`：运行中走 steer（next-step）并登记 steer 排队块", async () => {
  const { app, press, flush, agent } = createTestApp();
  makeBusy(app);
  typeLine(press, "插队");
  press("enter");
  await flush();
  assert.equal(agent.steers.length, 1);
  assert.equal(agent.followups.length, 0);
  assert.equal(app.state.queued[0]?.kind, "steer");
  app.dispose({ exit: false });
});

test("`<`：运行中走 followup（next-turn），排队块类型 followup", async () => {
  const { app, press, flush, agent } = createTestApp();
  makeBusy(app);
  press("<");
  typeLine(press, "下一回合");
  press("enter");
  await flush();
  assert.equal(agent.followups.length, 1);
  assert.equal(agent.steers.length, 0);
  assert.equal(app.state.queued[0]?.kind, "followup");
  app.dispose({ exit: false });
});

test("宿主无 steer：降级 followup，排队块按实际通道记，只提示一次", async () => {
  const { app, press, flush, agent } = createTestApp({ noSteer: true });
  makeBusy(app);
  typeLine(press, "第一条");
  press("enter");
  await flush();
  assert.equal(agent.followups.length, 1, "降级走 followup");
  assert.equal(app.state.queued[0]?.kind, "followup", "排队块按实际通道记");
  const notices = app.state.local.filter((line) =>
    line.text.includes("宿主不支持 steer"),
  );
  assert.equal(notices.length, 1);
  // 第二条不再重复提示
  typeLine(press, "第二条");
  press("enter");
  await flush();
  assert.equal(agent.followups.length, 2);
  assert.equal(
    app.state.local.filter((line) => line.text.includes("宿主不支持 steer"))
      .length,
    1,
  );
  app.dispose({ exit: false });
});

test("`!` 打断：忙时先 cancel 再直发，提交后回落默认 `>`", async () => {
  const { app, press, flush, agent } = createTestApp();
  makeBusy(app);
  press("!");
  assert.equal(app.state.inputMode, "interrupt");
  typeLine(press, "打断并发送");
  press("enter");
  await flush();
  assert.equal(agent.cancels.length, 1);
  assert.deepEqual(agent.cancels[0], { kind: "user" });
  assert.equal(agent.followups.length, 1, "打断后直发走 followup");
  assert.equal(app.state.queued.length, 0, "直发不登记排队块");
  assert.equal(app.state.inputMode, "steer");
  app.dispose({ exit: false });
});

test("`!` 打断：空闲时不 cancel（无可打断回合），直接发", async () => {
  const { app, press, flush, agent } = createTestApp();
  press("!");
  typeLine(press, "只发送");
  press("enter");
  await flush();
  assert.equal(agent.cancels.length, 0);
  assert.equal(agent.followups.length, 1);
  app.dispose({ exit: false });
});

test("`!` 空输入：忙时只打断（不发消息）", async () => {
  const { app, press, flush, agent } = createTestApp();
  makeBusy(app);
  press("!");
  press("enter");
  await flush();
  assert.equal(agent.cancels.length, 1);
  assert.equal(agent.messages.length, 0);
  assert.equal(app.state.inputMode, "steer", "只打断也回落默认模式");
  app.dispose({ exit: false });
});
