/**
 * 批 7 用例：订阅注销随调用方 ctx 释放。
 *
 * 判据（`IMPLEMENTATION.md` 5.5 第 4 条「订阅随调用方 ctx 释放」）:
 * - `subscribe(..., { ctx })` 里 ctx 带 `effect` 时，本包把注销挂到它上面：
 *   ctx 析构（effect 回调执行）时订阅自动撤销；
 * - 不给 ctx、或 ctx 没有 `effect` 时行为不变（仍返回注销函数）；
 * - 显式注销与 ctx 注销双路径幂等。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { makeCascade, sessionEvent } from "./fake-host.ts";

/** 造一个只会收集 effect 回调的调用方 ctx。 */
function fakeCallerCtx(): { ctx: Record<string, unknown>; run(): void } {
  const effects: Array<() => () => void> = [];
  return {
    ctx: {
      effect: (execute: () => () => void): void => {
        effects.push(execute);
      },
    },
    run(): void {
      for (const execute of effects) {
        const disposer = execute();
        disposer();
      }
    },
  };
}

test("给 ctx.effect：调用方析构时订阅自动撤销", () => {
  const { host, cascade } = makeCascade();
  const caller = fakeCallerCtx();
  let seen = 0;
  cascade.subscribe(
    "turn/start",
    "notify",
    () => {
      seen += 1;
    },
    { ctx: caller.ctx },
  );
  host.emit("session/event", { id: "s-1" }, sessionEvent("turn/start", undefined));
  assert.equal(seen, 1);
  caller.run();
  host.emit("session/event", { id: "s-1" }, sessionEvent("turn/start", undefined));
  assert.equal(seen, 1, "ctx 析构后不再收到事件");
});

test("不给 ctx：行为不变（靠返回的注销函数）", () => {
  const { host, cascade } = makeCascade();
  let seen = 0;
  const dispose = cascade.subscribe("turn/start", "notify", () => {
    seen += 1;
  });
  host.emit("session/event", { id: "s-1" }, sessionEvent("turn/start", undefined));
  assert.equal(seen, 1);
  dispose();
  host.emit("session/event", { id: "s-1" }, sessionEvent("turn/start", undefined));
  assert.equal(seen, 1);
});

test("显式注销与 ctx 注销双路径幂等", () => {
  const { host, cascade } = makeCascade();
  const caller = fakeCallerCtx();
  let seen = 0;
  const dispose = cascade.subscribe(
    "turn/start",
    "notify",
    () => {
      seen += 1;
    },
    { ctx: caller.ctx },
  );
  dispose();
  caller.run(); // 再跑一次 ctx 析构：不应抛错、不应影响他人
  host.emit("session/event", { id: "s-1" }, sessionEvent("turn/start", undefined));
  assert.equal(seen, 0);
});

test("ctx 没有 effect：不挂载、不抛错，注销函数照常", () => {
  const { host, cascade } = makeCascade();
  let seen = 0;
  const dispose = cascade.subscribe(
    "turn/start",
    "notify",
    () => {
      seen += 1;
    },
    { ctx: {} },
  );
  host.emit("session/event", { id: "s-1" }, sessionEvent("turn/start", undefined));
  assert.equal(seen, 1);
  dispose();
  host.emit("session/event", { id: "s-1" }, sessionEvent("turn/start", undefined));
  assert.equal(seen, 1);
});
