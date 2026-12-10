/**
 * 任务 3 用例：进程内底座与手控时钟。
 *
 * 判据: 真实定时器可撤销且撤销动作挂到 ctx 的 `effect`; 手控时钟按到期顺序触发（同刻按插入序）;
 * 撤销句柄幂等; interval 自我撤销后不再触发。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { ManualClock, createTimers } from "../src/timers.ts";

test("手控时钟：按到期顺序触发", () => {
  const clock = new ManualClock(1000);
  const fired: string[] = [];
  clock.schedule(30, () => fired.push("late"));
  clock.schedule(10, () => fired.push("early"));
  clock.schedule(20, () => fired.push("middle"));
  assert.equal(clock.pending, 3);
  clock.advance(15);
  assert.deepEqual(fired, ["early"]);
  assert.equal(clock.now(), 1015);
  clock.advance(15);
  // 第三次推进到 1030, 正好落在 "late" 的到期时刻, 一并触发。
  assert.deepEqual(fired, ["early", "middle", "late"]);
  clock.advance(15);
  assert.deepEqual(fired, ["early", "middle", "late"]);
  assert.equal(clock.now(), 1045);
  assert.equal(clock.pending, 0);
});

test("手控时钟：同刻到期的按插入序触发", () => {
  const clock = new ManualClock(0);
  const fired: number[] = [];
  clock.schedule(5, () => fired.push(1));
  clock.schedule(5, () => fired.push(2));
  clock.schedule(5, () => fired.push(3));
  clock.advance(5);
  assert.deepEqual(fired, [1, 2, 3]);
});

test("手控时钟：interval 重复触发, 自我撤销后不再触发", () => {
  const clock = new ManualClock(0);
  let ticks = 0;
  const stop = clock.interval(10, () => {
    ticks += 1;
    if (ticks === 2) stop();
  });
  clock.advance(10);
  clock.advance(10);
  assert.equal(ticks, 2);
  clock.advance(100);
  assert.equal(ticks, 2);
  assert.equal(clock.pending, 0);
});

test("手控时钟：撤销幂等, 非法推进报错", () => {
  const clock = new ManualClock(0);
  let fired = 0;
  const stop = clock.schedule(5, () => {
    fired += 1;
  });
  stop();
  stop();
  clock.advance(100);
  assert.equal(fired, 0);
  assert.throws(() => clock.advance(-1), /只接受非负有限毫秒/);
  assert.throws(
    () => clock.advance(Number.POSITIVE_INFINITY),
    /只接受非负有限毫秒/,
  );
  assert.throws(() => clock.schedule(Number.NaN, () => {}), /有限数字/);
});

test("手控时钟：回调里再排期按当下状态生效", () => {
  const clock = new ManualClock(0);
  const fired: string[] = [];
  clock.schedule(10, () => {
    fired.push("outer");
    clock.schedule(0, () => fired.push("inner"));
  });
  clock.advance(10);
  assert.deepEqual(fired, ["outer", "inner"]);
});

test("真实定时器：到点触发, 撤销后不再触发", async () => {
  const timers = createTimers();
  let fired = 0;
  const stop = timers.schedule(5, () => {
    fired += 1;
  });
  stop();
  stop();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(fired, 0);

  let second = 0;
  const done = new Promise<void>((resolve) => {
    timers.schedule(5, () => {
      second += 1;
      resolve();
    });
  });
  await done;
  assert.equal(second, 1);
});

test("真实定时器：撤销动作挂到 ctx.effect, 卸载即清", async () => {
  const disposers: Array<() => void> = [];
  const ctx = {
    // cordis 语义：立即执行回调，保存其返回值作为撤销函数
    effect(execute: () => () => void) {
      disposers.push(execute());
    },
  };
  const timers = createTimers({ ctx });
  let fired = 0;
  timers.schedule(5, () => {
    fired += 1;
  });
  timers.interval(5, () => {
    fired += 1;
  });
  assert.equal(disposers.length, 2);
  for (const dispose of disposers) dispose();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(fired, 0);
});

test("真实定时器：readNow 可注入, interval 可撤销", async () => {
  const timers = createTimers({ now: () => 42 });
  assert.equal(timers.now(), 42);
  let ticks = 0;
  const stop = timers.interval(5, () => {
    ticks += 1;
    if (ticks >= 2) stop();
  });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.ok(ticks >= 2);
  assert.ok(ticks < 10, `自我撤销后应停止触发（实际 ${String(ticks)} 次）`);
});
