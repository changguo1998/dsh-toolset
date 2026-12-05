/**
 * 订阅表用例（TASKS 任务 3）：注册序、幂等注销、注销后其他人仍收到实参、组空摘监听。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { SubscriptionRegistry } from "../src/registry.ts";
import { sessionEvent, makeCascade } from "./fake-host.ts";

test("同一组的回调按注册序排列", () => {
  const registry = new SubscriptionRegistry();
  const first = (): void => undefined;
  const second = (): void => undefined;
  registry.add("session/created", false, first);
  registry.add("session/created", false, second);
  assert.deepEqual(registry.callbacks("session/created", false), [
    first,
    second,
  ]);
  assert.equal(registry.count("session/created", false), 2);
  assert.equal(registry.size, 2);
});

test("置前组与常规组分开登记", () => {
  const registry = new SubscriptionRegistry();
  const normal = (): void => undefined;
  const prepend = (): void => undefined;
  registry.add("tools/pre-execute", false, normal);
  registry.add("tools/pre-execute", true, prepend);
  assert.deepEqual(registry.callbacks("tools/pre-execute", true), [prepend]);
  assert.deepEqual(registry.callbacks("tools/pre-execute", false), [normal]);
});

test("注销幂等：首次摘除返回 true，重复注销返回 false 且不动他人", () => {
  const registry = new SubscriptionRegistry();
  const kept = (): void => undefined;
  const dropped = (): void => undefined;
  registry.add("turn/end", false, kept);
  const registration = registry.add("turn/end", false, dropped);
  assert.equal(registry.remove(registration), true);
  assert.equal(registry.remove(registration), false);
  assert.equal(registry.size, 1);
  assert.deepEqual(registry.callbacks("turn/end", false), [kept]);
});

test("两组都空时整组摘除，表不随订阅进出增长", () => {
  const registry = new SubscriptionRegistry();
  const registration = registry.add("agent/pre-step", true, () => undefined);
  assert.equal(registry.remove(registration), true);
  assert.equal(registry.count("agent/pre-step", true), 0);
  assert.equal(registry.count("agent/pre-step", false), 0);
  assert.equal(registry.size, 0);
});

test("clear 清空全部登记并置为非活动", () => {
  const registry = new SubscriptionRegistry();
  const registration = registry.add("tool/call", false, () => undefined);
  registry.clear();
  assert.equal(registry.size, 0);
  assert.equal(registration.active, false);
  assert.deepEqual(registry.callbacks("tool/call", false), []);
});

test("服务面：注销后同事件其他订阅者仍收到实参", () => {
  const { host, cascade } = makeCascade();
  const received: unknown[][] = [];
  const unsubscribe = cascade.subscribe(
    "session/created",
    "notify",
    (session) => {
      received.push([session]);
    },
  );
  cascade.subscribe("session/created", "notify", (session) => {
    received.push(["kept", session]);
  });
  const session = { id: "s-1" };

  host.emit("session/created", session);
  unsubscribe();
  host.emit("session/created", session);

  assert.equal(received.length, 3);
  assert.deepEqual(received[0], [session]);
  assert.deepEqual(received[1], ["kept", session]);
  assert.deepEqual(received[2], ["kept", session]);
});

test("服务面：最后一个订阅者注销后摘掉宿主监听，再订阅重新挂上", () => {
  const { host, cascade } = makeCascade();
  const unsubscribe = cascade.subscribe(
    "user/message",
    "notify",
    () => undefined,
  );
  assert.equal(host.activeCount("session/event"), 1);

  unsubscribe();
  assert.equal(host.activeCount("session/event"), 0);

  const received: unknown[][] = [];
  cascade.subscribe("user/message", "notify", (...args) => {
    received.push(args);
  });
  assert.equal(host.activeCount("session/event"), 1);
  const event = sessionEvent("user/message", { text: "hi" });
  host.emit("session/event", { id: "s-1" }, event);
  assert.equal(received.length, 1);
});

test("服务面：重复注销不影响其他订阅者的回调次数", () => {
  const { host, cascade } = makeCascade();
  const unsubscribe = cascade.subscribe(
    "turn/start",
    "notify",
    () => undefined,
  );
  let calls = 0;
  cascade.subscribe("turn/start", "notify", () => {
    calls += 1;
  });
  const event = sessionEvent("turn/start", { turn: 1 });
  host.emit("session/event", { id: "s-1" }, event);
  unsubscribe();
  unsubscribe();
  host.emit("session/event", { id: "s-1" }, event);
  assert.equal(calls, 2);
  assert.equal(host.activeCount("session/event"), 1);
});
