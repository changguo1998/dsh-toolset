/**
 * 步骤族用例（TASKS 任务 6）：`step/start` / `step/end` notify 转发；
 * hook `agent/pre-step` 收到 `(payload, next)`，调 `next()` 返回宿主判定，不调则短路。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { makeCascade, sessionEvent } from "./fake-host.ts";

test("step/start 与 step/end 经 session/event 原样转发", () => {
  const { host, cascade } = makeCascade();
  const started: unknown[] = [];
  const ended: unknown[] = [];
  cascade.subscribe("step/start", "notify", (_session, event) => {
    started.push(event);
  });
  cascade.subscribe("step/end", "notify", (_session, event) => {
    ended.push(event);
  });
  const session = { id: "s-1" };
  const start = sessionEvent("step/start", { turn: 1, step: 1 });
  const end = sessionEvent("step/end", { turn: 1, step: 1 });
  host.emit("session/event", session, start);
  host.emit("session/event", session, end);
  assert.deepEqual(started, [start]);
  assert.deepEqual(ended, [end]);
});

test("agent/pre-step 回调收到 (payload, next)", () => {
  const { host, cascade } = makeCascade();
  const seen: unknown[][] = [];
  cascade.subscribe("agent/pre-step", "hook", (...args) => {
    seen.push(args);
    return nextOf(args)();
  });
  const payload = { turn: 1, step: 1 };
  const inner = (): unknown => ({ kind: "next" });
  const decision = host.waterfall("agent/pre-step", payload, inner);
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0]?.[0], payload);
  assert.equal(typeof seen[0]?.[1], "function");
  assert.deepEqual(decision, { kind: "next" });
});

test("agent/pre-step 订阅者调 next() 时宿主判定原样返回", () => {
  const { host, cascade } = makeCascade();
  cascade.subscribe("agent/pre-step", "hook", (_payload, next) => call(next));
  const inner = (): unknown => "host-default";
  assert.equal(host.waterfall("agent/pre-step", {}, inner), "host-default");
});

test("agent/pre-step 订阅者不调 next() 时短路，宿主默认行为不再执行", () => {
  const { host, cascade } = makeCascade();
  const shortCircuit = { kind: "short-circuit" };
  cascade.subscribe("agent/pre-step", "hook", () => shortCircuit);
  let innerCalls = 0;
  const inner = (): unknown => {
    innerCalls += 1;
    return "host-default";
  };
  const decision = host.waterfall("agent/pre-step", {}, inner);
  assert.equal(decision, shortCircuit);
  assert.equal(innerCalls, 0);
});

test("agent/pre-step 两个订阅者按注册序串链，返回值原样交回", () => {
  const { host, cascade } = makeCascade();
  const order: string[] = [];
  cascade.subscribe("agent/pre-step", "hook", (_payload, next) => {
    order.push("first");
    return call(next);
  });
  cascade.subscribe("agent/pre-step", "hook", (_payload, next) => {
    order.push("second");
    return call(next);
  });
  const decision = host.waterfall("agent/pre-step", {}, () => "host-default");
  assert.deepEqual(order, ["first", "second"]);
  assert.equal(decision, "host-default");
});

/** 从回调实参末位取 `next` 并断言为函数，供用例显式调用。 */
function nextOf(args: unknown[]): () => unknown {
  const next = args.at(-1);
  assert.equal(typeof next, "function");
  return next as () => unknown;
}

/** 同上的显式调用包装（保留返回类型）。 */
function call(next: unknown): unknown {
  assert.equal(typeof next, "function");
  return (next as () => unknown)();
}
