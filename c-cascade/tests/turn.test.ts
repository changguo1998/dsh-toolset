/**
 * 回合族用例（TASKS 任务 5）：`turn/start` / `turn/end` 经 `session/event` 分派；
 * 同一事件多次到达各回调一次（不去重、不合并），载荷原样。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { makeCascade, sessionEvent } from "./fake-host.ts";

test("turn/start 按 (session, event) 转发", () => {
  const { host, cascade } = makeCascade();
  const received: unknown[][] = [];
  cascade.subscribe("turn/start", "notify", (...args) => {
    received.push(args);
  });
  const session = { id: "s-1" };
  const event = sessionEvent("turn/start", { turn: 1 });
  host.emit("session/event", session, event);
  assert.equal(received.length, 1);
  assert.deepEqual(received[0], [session, event]);
});

test("turn/end 按 (session, event) 转发，载荷对象原样", () => {
  const { host, cascade } = makeCascade();
  let payload: unknown;
  cascade.subscribe("turn/end", "notify", (_session, event) => {
    payload = event;
  });
  const session = { id: "s-1" };
  const event = sessionEvent("turn/end", {
    reason: "completed",
    turn: 1,
  });
  host.emit("session/event", session, event);
  assert.equal(payload, event);
});

test("同一 turn/end 两次到达各回调一次，不合并也不去重", () => {
  const { host, cascade } = makeCascade();
  const received: unknown[] = [];
  cascade.subscribe("turn/end", "notify", (_session, event) => {
    received.push(event);
  });
  const session = { id: "s-1" };
  const event = sessionEvent("turn/end", { reason: "completed", turn: 1 });
  host.emit("session/event", session, event);
  host.emit("session/event", session, event);
  assert.equal(received.length, 2);
  assert.equal(received[0], event);
  assert.equal(received[1], event);
});

test("turn/start 与 turn/end 各自分派，互不串台", () => {
  const { host, cascade } = makeCascade();
  let starts = 0;
  let ends = 0;
  cascade.subscribe("turn/start", "notify", () => {
    starts += 1;
  });
  cascade.subscribe("turn/end", "notify", () => {
    ends += 1;
  });
  const session = { id: "s-1" };
  host.emit("session/event", session, sessionEvent("turn/start", { turn: 1 }));
  host.emit("session/event", session, sessionEvent("turn/end", { turn: 1 }));
  host.emit("session/event", session, sessionEvent("turn/start", { turn: 2 }));
  assert.equal(starts, 2);
  assert.equal(ends, 1);
});
