/**
 * 回合末触发与活跃标志用例（TASKS 任务 5）：根会话才推进、错误回合计不推进、子代理会话忽略、
 * 暂停态不推进、缺 id 与别的根会话告警。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { makeApp, settle, subagentSession } from "./fake-host.ts";
import type { PushTrigger } from "../src/types.ts";

test("回合以错误结束时不推进：告警一次、不调判定回调、下次正常回合照常推进", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "正常回合的推进" };
  });
  app.service.advance();
  app.turnEnd(app.session, {
    turn: 1,
    reason: { kind: "error", error: { message: "boom", code: "UNKNOWN" } },
  });
  await settle();
  assert.equal(calls, 0);
  assert.deepEqual(app.agent.texts, []);
  const lines = app.host.warnings.filter((line) =>
    line.includes("回合以错误结束"),
  );
  assert.equal(lines.length, 1);
  app.turnEnd(app.session, { turn: 2, reason: { kind: "completed" } });
  await settle();
  assert.equal(calls, 1);
  assert.deepEqual(app.agent.texts, ["正常回合的推进"]);
});

test("开启后回合结束即触发：判定回调收到 turn-end 与根会话 id，注入正文原样", async () => {
  const app = makeApp();
  const calls: Array<[PushTrigger, string]> = [];
  app.service.register((trigger, sessionId) => {
    calls.push([trigger, sessionId]);
    return { inject: true, text: "继续做当前阶段" };
  });
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.deepEqual(calls, [["turn-end", "s-root"]]);
  assert.deepEqual(app.agent.texts, ["继续做当前阶段"]);
});

test("暂停态不触发：未 advance 时回合结束不调判定回调", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "不该注入" };
  });
  app.turnEnd();
  await settle();
  assert.equal(calls, 0);
  assert.deepEqual(app.agent.texts, []);
});

test("pause 之后回合结束不再触发", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "推进中" };
  });
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.equal(calls, 1);
  app.service.pause();
  app.turnEnd();
  await settle();
  assert.equal(calls, 1);
  assert.deepEqual(app.agent.texts, ["推进中"]);
});

test("子代理会话的回合结束不推进", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "不该注入" };
  });
  app.service.advance();
  app.turnStart(subagentSession());
  app.turnEnd(subagentSession());
  await settle();
  assert.equal(calls, 0);
  assert.deepEqual(app.agent.texts, []);
});

test("活跃标志：回合开始时置位，回合结束时清位", async () => {
  const app = makeApp();
  app.service.register(() => ({ inject: false }));
  app.service.advance();
  app.turnStart();
  await settle();
  // 活跃期间定时触发被跳过（详见 timer 用例），回合结束仍照常判定
  app.turnEnd();
  await settle();
  const calls: string[] = [];
  app.service.register((trigger) => {
    calls.push(trigger);
    return { inject: false };
  });
  // 清位后定时可以再次触发
  const clock = app.clock;
  assert.ok(clock !== undefined);
  app.service.schedule({ intervalMs: 1000 });
  clock.advance(1000);
  await settle();
  assert.deepEqual(calls, ["timer"]);
});

test("取不到会话 id 时告警一次并跳过", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "不该注入" };
  });
  app.service.advance();
  app.cascade?.emit("turn/end", {}, { type: "turn/end", data: {} });
  app.cascade?.emit("turn/end", {}, { type: "turn/end", data: {} });
  await settle();
  assert.equal(calls, 0);
  const lines = app.host.warnings.filter((line) =>
    line.includes("取不到会话 id"),
  );
  assert.equal(lines.length, 1);
});

test("锁定根会话后，别的根会话事件跳过并告警一次", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "推进中" };
  });
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.equal(calls, 1);
  app.turnEnd({ id: "s-second-root" });
  app.turnEnd({ id: "s-second-root" });
  await settle();
  assert.equal(calls, 1);
  const lines = app.host.warnings.filter((line) =>
    line.includes("推进状态只服务一个根会话"),
  );
  assert.equal(lines.length, 1);
});

test("会话 id 也可经事件载荷带到：session.id 缺失时退回 event.sessionId", async () => {
  const app = makeApp();
  const seen: string[] = [];
  app.service.register((_trigger, sessionId) => {
    seen.push(sessionId);
    return { inject: false };
  });
  app.service.advance();
  app.cascade?.emit(
    "turn/end",
    { header: {} },
    { type: "turn/end", sessionId: "s-from-event", data: {} },
  );
  await settle();
  assert.deepEqual(seen, ["s-from-event"]);
});
