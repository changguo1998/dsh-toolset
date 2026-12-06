/**
 * 默认推进消息用例（2026-12-06 口径）：c-push 默认只在回合末注入一条推进消息，定时（心跳）
 * 需由上层经 `schedule` 显式设定，默认不轮询。
 *
 * 覆盖: 回合末无登记方时注入默认推进消息；未设定 `schedule` 时不会自己起定时器；设定后到点注入；
 *   登记方给出正文时以其正文为准；登记方返回空正文时跳过本轮且不混用默认消息。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { PUSH_TEXT } from "../src/cycle.ts";
import { makeApp, settle } from "./fake-host.ts";

test("回合末无登记方：注入默认推进消息", async () => {
  const app = makeApp();
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.deepEqual(app.agent.texts, [PUSH_TEXT]);
});

test("未设定 schedule：默认不轮询，只有回合末注入", async () => {
  const app = makeApp();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.equal(app.agent.texts.length, 1);
  // 拨时间不会有定时触发（没有 schedule 就没有排期）
  clock.advance(60_000);
  await settle();
  assert.equal(app.agent.texts.length, 1);
});

test("显式设定 schedule 后：定时到点注入默认推进消息", async () => {
  const app = makeApp();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  app.service.advance();
  app.service.schedule({ delayMs: 1000 });
  clock.advance(1000);
  await settle();
  assert.deepEqual(app.agent.texts, [PUSH_TEXT]);
});

test("有登记方且给出正文：以登记方正文为准，不用默认消息", async () => {
  const app = makeApp();
  app.service.register(() => ({ inject: true, text: "上层给的正文" }));
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.deepEqual(app.agent.texts, ["上层给的正文"]);
});

test("登记方返回空正文：跳过本轮并告警一次，不混用默认消息", async () => {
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
