/**
 * 定时触发用例（TASKS 任务 6）：入参校验、到点触发、活跃时跳过、pause 撤销、只给延时只触发一次、退回进程内定时器。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { makeApp, settle, sleep } from "./fake-host.ts";
import { normalizeSchedule } from "../src/timer.ts";

test("schedule 入参：延时与间隔都不给即拒绝并给出示例", () => {
  assert.throws(
    () => normalizeSchedule(undefined),
    (error: unknown) =>
      error instanceof TypeError &&
      /延时与间隔至少给一个/.test(error.message) &&
      /delayMs/.test(error.message) &&
      /intervalMs/.test(error.message),
  );
  assert.throws(() => normalizeSchedule({}), TypeError);
});

test("schedule 入参：负数与零间隔拒绝，零延时可接受", () => {
  assert.throws(() => normalizeSchedule({ delayMs: -1 }), TypeError);
  assert.throws(() => normalizeSchedule({ intervalMs: 0 }), TypeError);
  assert.throws(() => normalizeSchedule({ intervalMs: -1000 }), TypeError);
  assert.throws(
    () => normalizeSchedule({ delayMs: Number.POSITIVE_INFINITY }),
    TypeError,
  );
  assert.deepEqual(normalizeSchedule({ delayMs: 0 }), { delayMs: 0 });
  assert.deepEqual(normalizeSchedule({ intervalMs: 1000 }), {
    intervalMs: 1000,
  });
});

test("服务面 schedule 缺参直接抛明示例外，且不改已有排期", () => {
  const app = makeApp();
  assert.throws(() => app.service.schedule(), TypeError);
  assert.throws(() => app.service.schedule({}), TypeError);
  assert.equal(app.clock?.pending, 0);
});

test("定时到点触发：拨钟后判定回调收到 timer，注入一次", async () => {
  const app = makeApp();
  const calls: string[] = [];
  app.turnEnd(); // 暂停态下先走一次回合末，锁定根会话
  await settle();
  app.service.register((trigger) => {
    calls.push(trigger);
    return { inject: true, text: "定时唤醒" };
  });
  app.service.schedule({ intervalMs: 1000 });
  app.service.advance();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  assert.equal(clock.pending, 1);
  clock.advance(1000);
  await settle();
  assert.deepEqual(calls, ["timer"]);
  assert.deepEqual(app.agent.texts, ["定时唤醒"]);
});

test("只给延时只触发一次，参数不重复排期", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "只一次" };
  });
  app.service.schedule({ delayMs: 500 });
  app.service.advance();
  app.service.advance();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  assert.equal(clock.pending, 1);
  clock.advance(500);
  await settle();
  assert.equal(calls, 1);
  clock.advance(10_000);
  await settle();
  assert.equal(calls, 1);
  assert.equal(clock.pending, 0);
});

test("延时加间隔：先按延时一次，其后按间隔重复", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "重复唤醒" };
  });
  app.service.schedule({ delayMs: 100, intervalMs: 1000 });
  app.service.advance();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  clock.advance(100);
  await settle();
  assert.equal(calls, 1);
  clock.advance(1000);
  await settle();
  assert.equal(calls, 2);
});

test("会话活跃时定时触发不生效，回合结束仍照常触发", async () => {
  const app = makeApp();
  const calls: string[] = [];
  app.service.register((trigger) => {
    calls.push(trigger);
    return { inject: true, text: "推进" };
  });
  app.service.schedule({ intervalMs: 1000 });
  app.service.advance();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  app.turnStart();
  clock.advance(1000);
  await settle();
  assert.deepEqual(calls, []);
  assert.deepEqual(app.agent.texts, []);
  app.turnEnd();
  await settle();
  assert.deepEqual(calls, ["turn-end"]);
  assert.deepEqual(app.agent.texts, ["推进"]);
});

test("pause 撤销全部句柄：拨钟不再触发，待触发条目为 0", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "推进" };
  });
  app.service.schedule({ delayMs: 100, intervalMs: 1000 });
  app.service.advance();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  app.service.pause();
  assert.equal(clock.pending, 0);
  clock.advance(10_000);
  await settle();
  assert.equal(calls, 0);
});

test("暂停态下先 schedule 再 advance 才排期；重复 advance 不重复排期", async () => {
  const app = makeApp();
  app.service.schedule({ intervalMs: 1000 });
  const clock = app.clock;
  assert.ok(clock !== undefined);
  assert.equal(clock.pending, 0);
  app.service.advance();
  assert.equal(clock.pending, 1);
  app.service.advance();
  assert.equal(clock.pending, 1);
});

test("schedule 返回的注销函数只撤这次排期，不改模式", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "推进" };
  });
  const off = app.service.schedule({ intervalMs: 1000 });
  app.service.advance();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  off();
  off();
  assert.equal(clock.pending, 0);
  clock.advance(5000);
  await settle();
  assert.equal(calls, 0);
  // 模式仍是自动推进：回合结束照常触发
  app.turnEnd();
  await settle();
  assert.equal(calls, 1);
});

test("改 schedule 参数：旧句柄先撤销，新参数生效", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "推进" };
  });
  app.service.schedule({ intervalMs: 1000 });
  app.service.advance();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  app.service.schedule({ intervalMs: 500 });
  assert.equal(clock.pending, 1);
  clock.advance(500);
  await settle();
  assert.equal(calls, 1);
});

test("cSync 排期面缺面：告警一次并退回进程内定时器", async () => {
  const app = makeApp({ clock: false });
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "进程内唤醒" };
  });
  app.service.schedule({ intervalMs: 20 });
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

test("根会话未认到且 agents 也缺面：定时触发跳过并告警一次", async () => {
  const app = makeApp({ cascade: false, agents: false, agentOnSession: false });
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "无处可投" };
  });
  app.service.schedule({ intervalMs: 1000 });
  app.service.advance();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  clock.advance(1000);
  clock.advance(1000);
  await settle();
  assert.equal(calls, 0);
  const lines = app.host.warnings.filter((line) =>
    line.includes("尚未见到根会话"),
  );
  assert.equal(lines.length, 1);
});
