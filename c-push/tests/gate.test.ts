// c-push/tests/gate.test.ts — 回合末前置门闸（等待 c-flow 等上层本轮推进结算）
//
// 覆盖：门闸未完成前不判定、不等宿主空闲、不注入；门闸结束后复查模式（等待期间暂停则跳过）；
// 同一 turn/end 后登记的订阅者先登记待决工作、门闸能等到它；多门闸按注册序且单个抛错告警后继续；
// 定时触发不等待门闸；注销后不再等待。

import assert from "node:assert/strict";
import test from "node:test";

import { makeApp, settle, sleep } from "./fake-host.ts";

test("回合末门闸：门闸未放行前不判定、不等待空闲、不注入；放行后注入默认推进消息", async () => {
  const app = makeApp();
  let release!: () => void;
  let gateCalls = 0;
  app.service.registerTurnEndGate(() => {
    gateCalls += 1;
    return new Promise<void>((resolve) => {
      release = resolve;
    });
  });
  let judgeCalls = 0;
  app.service.register(() => {
    judgeCalls += 1;
    return { inject: false };
  });
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.equal(gateCalls, 1);
  assert.equal(judgeCalls, 0, "门闸未完成前不跑判定链");
  assert.equal(app.agent.whenIdleCalls, 0, "门闸未完成前不等空闲");
  assert.deepEqual(app.agent.texts, []);
  release();
  await settle();
  assert.equal(judgeCalls, 1);
  assert.equal(app.agent.whenIdleCalls, 1);
  assert.deepEqual(app.agent.texts, ["继续当前任务：查询并完成正在进行的任务"]);
});

test("回合末门闸：等待期间 c-flow 暂停 → 门闸结束后复查模式跳过注入（零收尾回合）", async () => {
  const app = makeApp();
  let release!: () => void;
  app.service.registerTurnEndGate(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  app.service.advance();
  app.turnEnd();
  await settle();
  app.service.pause();
  release();
  await settle();
  assert.deepEqual(app.agent.texts, [], "门闸期间暂停后不再注入");
  app.turnEnd();
  await settle();
  assert.deepEqual(app.agent.texts, [], "暂停后后续回合末也不注入");
});

test("回合末门闸：同事件后登记的订阅者先登记待决工作，门闸能等到本轮结算", async () => {
  const app = makeApp();
  let releaseWork!: () => void;
  let pending: Promise<void> | undefined;
  // 模拟 c-flow：在 c-push 之后订阅同一 turn/end，并在回调里同步登记本轮待决工作。
  app.cascade?.subscribe("turn/end", "notify", () => {
    pending = new Promise<void>((resolve) => {
      releaseWork = resolve;
    });
  });
  let sawPending: Promise<void> | undefined;
  app.service.registerTurnEndGate(async () => {
    sawPending = pending;
    await pending;
  });
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.ok(sawPending !== undefined, "门闸应看到同事件后登记订阅者的待决工作");
  assert.deepEqual(app.agent.texts, [], "待决工作未结算前不注入");
  releaseWork();
  await settle();
  assert.deepEqual(app.agent.texts, ["继续当前任务：查询并完成正在进行的任务"]);
});

test("回合末门闸：按注册序逐个等待，单个抛错告警一次后继续", async () => {
  const app = makeApp();
  const order: string[] = [];
  app.service.registerTurnEndGate(async () => {
    order.push("g1-start");
    await new Promise((resolve) => setTimeout(resolve, 5));
    order.push("g1-end");
  });
  app.service.registerTurnEndGate(() => {
    order.push("g2");
    throw new Error("闸坏了");
  });
  app.service.registerTurnEndGate(() => {
    order.push("g3");
  });
  app.service.advance();
  app.turnEnd();
  await sleep(30);
  assert.deepEqual(order, ["g1-start", "g1-end", "g2", "g3"]);
  assert.deepEqual(app.agent.texts, ["继续当前任务：查询并完成正在进行的任务"]);
  const lines = app.host.warnings.filter((line) =>
    line.includes("回合末门闸抛错"),
  );
  assert.equal(lines.length, 1);
});

test("定时触发不等待门闸：门闸未完成时定时仍注入", async () => {
  const app = makeApp();
  let gateCalls = 0;
  app.service.registerTurnEndGate(() => {
    gateCalls += 1;
    return new Promise<void>(() => {});
  });
  app.service.advance();
  app.service.schedule({ intervalMs: 1000 });
  app.clock?.advance(1000);
  await settle();
  assert.equal(gateCalls, 0, "定时触发不调用回合末门闸");
  assert.deepEqual(app.agent.texts, ["继续当前任务：查询并完成正在进行的任务"]);
});

test("门闸注销与卸载：注销后不再等待，卸载清空登记", async () => {
  const app = makeApp();
  let gateCalls = 0;
  const disposeGate = app.service.registerTurnEndGate(() => {
    gateCalls += 1;
  });
  disposeGate();
  disposeGate(); // 幂等
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.equal(gateCalls, 0);
  assert.deepEqual(app.agent.texts, ["继续当前任务：查询并完成正在进行的任务"]);
  app.dispose();
});
