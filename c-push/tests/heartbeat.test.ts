/**
 * 心跳语义用例（2026-12-06 口径）：c-push 只负责不让会话停下来。
 *
 * 覆盖: 无任何登记方时仍注入固定推进消息（回合末与定时两条时机各一次）；登记方返回空正文仍按
 *   原有口径跳过并告警一次（不混用心跳正文）；登记方给出正文时以登记方正文为准。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { HEARTBEAT_TEXT } from "../src/cycle.ts";
import { makeApp, settle } from "./fake-host.ts";

test("无登记方：回合结束仍注入固定推进消息", async () => {
  const app = makeApp();
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.deepEqual(app.agent.texts, [HEARTBEAT_TEXT]);
});

test("无登记方：定时到点仍注入固定推进消息", async () => {
  const app = makeApp();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  app.service.advance();
  app.service.schedule({ delayMs: 1000 });
  clock.advance(1000);
  await settle();
  assert.deepEqual(app.agent.texts, [HEARTBEAT_TEXT]);
});

test("有登记方且给出正文：以登记方正文为准，不改用心跳消息", async () => {
  const app = makeApp();
  app.service.register(() => ({ inject: true, text: "上层给的正文" }));
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.deepEqual(app.agent.texts, ["上层给的正文"]);
});

test("登记方返回空正文：跳过本轮并告警一次，不混用心跳消息", async () => {
  const app = makeApp();
  app.service.register(() => ({ inject: true, text: "" }));
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.deepEqual(app.agent.texts, []);
  assert.equal(
    app.host.warnings.filter((line) => line.includes("空")).length,
    1,
  );
});
