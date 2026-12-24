/**
 * 心跳触发用例：间隔校验、默认 10 秒到点触发、改间隔重排、活跃时跳过、pause 撤销、
 * 心跳与回合末同开同关、退回进程内定时器与根会话补认。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { makeApp, settle, sleep } from "./fake-host.ts";
import {
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  normalizeHeartbeatInterval,
} from "../src/timer.ts";

test("心跳间隔校验：非有限数、0 与不足 1 毫秒拒绝，1 毫秒及以上接受", () => {
  assert.equal(DEFAULT_HEARTBEAT_INTERVAL_MS, 10_000);
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 0, -1, 0.5]) {
    assert.throws(
      () => normalizeHeartbeatInterval(bad),
      (error: unknown) =>
        error instanceof TypeError && /心跳间隔/.test(error.message),
      `应拒绝 ${String(bad)}`,
    );
  }
  assert.throws(() => normalizeHeartbeatInterval("1000"), TypeError);
  assert.equal(normalizeHeartbeatInterval(1), 1);
  assert.equal(normalizeHeartbeatInterval(1000), 1000);
  assert.equal(normalizeHeartbeatInterval(30_000), 30_000);
});

test("setHeartbeatInterval 非法值直接抛错，且不改间隔与已有排期", () => {
  const app = makeApp();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  app.service.advance();
  assert.equal(clock.pending, 1);
  const before = app.service.status();
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => app.service.setHeartbeatInterval(bad), TypeError);
  }
  assert.deepEqual(app.service.status(), before);
  assert.equal(clock.pending, 1);
  app.service.pause();
  assert.equal(clock.pending, 0);
});

test("默认 10 秒心跳：advance 后到点触发，回调收到 heartbeat，注入一次", async () => {
  const app = makeApp();
  const calls: string[] = [];
  app.turnEnd(); // 暂停态下先走一次回合末，锁定根会话
  await settle();
  app.service.register((trigger) => {
    calls.push(trigger);
    return { inject: true, text: "心跳唤醒" };
  });
  app.service.advance();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  assert.equal(clock.pending, 1);
  assert.deepEqual(app.service.status(), {
    mode: "automatic",
    heartbeatIntervalMs: 10_000,
  });
  clock.advance(9_999);
  await settle();
  assert.deepEqual(calls, []);
  clock.advance(1);
  await settle();
  assert.deepEqual(calls, ["heartbeat"]);
  assert.deepEqual(app.agent.texts, ["心跳唤醒"]);
  clock.advance(10_000);
  await settle();
  assert.deepEqual(calls, ["heartbeat", "heartbeat"]);
});

test("自动推进态改间隔：旧句柄先撤销，新间隔生效并重复触发", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "推进" };
  });
  app.service.advance();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  const status = app.service.setHeartbeatInterval(500);
  assert.deepEqual(status, { mode: "automatic", heartbeatIntervalMs: 500 });
  assert.equal(clock.pending, 1);
  clock.advance(500);
  await settle();
  assert.equal(calls, 1);
  clock.advance(500);
  await settle();
  assert.equal(calls, 2);
});

test("会话活跃时心跳触发不生效，回合结束仍照常触发", async () => {
  const app = makeApp();
  const calls: string[] = [];
  app.service.register((trigger) => {
    calls.push(trigger);
    return { inject: true, text: "推进" };
  });
  app.service.advance();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  app.turnStart();
  clock.advance(10_000);
  await settle();
  assert.deepEqual(calls, []);
  assert.deepEqual(app.agent.texts, []);
  app.turnEnd();
  await settle();
  assert.deepEqual(calls, ["turn-end"]);
  assert.deepEqual(app.agent.texts, ["推进"]);
});

test("心跳与回合末同开同关：暂停时都停，恢复后都开", async () => {
  const app = makeApp();
  const calls: string[] = [];
  app.service.register((trigger) => {
    calls.push(trigger);
    return { inject: true, text: "推进" };
  });
  const clock = app.clock;
  assert.ok(clock !== undefined);
  // 暂停态：回合末与心跳都不触发
  app.turnEnd();
  clock.advance(10_000);
  await settle();
  assert.deepEqual(calls, []);
  assert.equal(clock.pending, 0);
  // 自动态：两者都触发
  app.service.advance();
  assert.equal(clock.pending, 1);
  app.turnEnd();
  await settle();
  assert.deepEqual(calls, ["turn-end"]);
  clock.advance(10_000);
  await settle();
  assert.deepEqual(calls, ["turn-end", "heartbeat"]);
  // 暂停：两者都停
  app.service.pause();
  assert.equal(clock.pending, 0);
  app.turnEnd();
  clock.advance(10_000);
  await settle();
  assert.deepEqual(calls, ["turn-end", "heartbeat"]);
});

test("暂停态设间隔只记录不排期；advance 后按新间隔开始计时", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "心跳" };
  });
  const clock = app.clock;
  assert.ok(clock !== undefined);
  assert.deepEqual(app.service.setHeartbeatInterval(500), {
    mode: "paused",
    heartbeatIntervalMs: 500,
  });
  assert.equal(clock.pending, 0);
  clock.advance(10_000);
  await settle();
  assert.equal(calls, 0);
  app.service.advance();
  assert.equal(clock.pending, 1);
  clock.advance(500);
  await settle();
  assert.equal(calls, 1);
});

test("重复 advance 不重复排期", () => {
  const app = makeApp();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  app.service.advance();
  app.service.advance();
  assert.equal(clock.pending, 1);
});

test("cSync 排期面缺面：告警一次并退回进程内定时器", async () => {
  const app = makeApp({ clock: false });
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "进程内唤醒" };
  });
  app.service.setHeartbeatInterval(20);
  app.service.advance();
  const lines = app.host.warnings.filter((line) =>
    line.includes("退回进程内定时器"),
  );
  assert.equal(lines.length, 1);
  await sleep(80);
  assert.ok(calls >= 1);
  app.service.pause();
  await settle();
  const after = calls;
  await sleep(80);
  assert.equal(calls, after);
});

test("根会话未认到且 agents 也缺面：心跳触发跳过并告警一次", async () => {
  const app = makeApp({ cascade: false, agents: false, agentOnSession: false });
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "无处可投" };
  });
  app.service.advance();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  clock.advance(10_000);
  clock.advance(10_000);
  await settle();
  assert.equal(calls, 0);
  const lines = app.host.warnings.filter((line) =>
    line.includes("尚未见到根会话"),
  );
  assert.equal(lines.length, 1);
});
