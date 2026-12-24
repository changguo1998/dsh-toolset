/**
 * 默认推进消息用例（2026-12-06 口径，2026-12-24 调整）：c-push 不管任务状态，回合末与心跳触发
 * 都由推进模式同时开关；无任务树、无登记方正文时注入默认推进消息。
 *
 * 覆盖: 回合末无登记方时注入默认推进消息；心跳到点也注入默认推进消息；暂停态两者都不触发；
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

test("暂停态：回合末与心跳都不触发", async () => {
  const app = makeApp();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  app.turnEnd();
  await settle();
  clock.advance(60_000);
  await settle();
  assert.deepEqual(app.agent.texts, []);
});

test("自动推进态：心跳按缺省 10 秒到点注入默认推进消息", async () => {
  const app = makeApp();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  app.service.advance();
  clock.advance(9_999);
  await settle();
  assert.deepEqual(app.agent.texts, []);
  clock.advance(1);
  await settle();
  assert.deepEqual(app.agent.texts, [PUSH_TEXT]);
  clock.advance(10_000);
  await settle();
  assert.deepEqual(app.agent.texts, [PUSH_TEXT, PUSH_TEXT]);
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
