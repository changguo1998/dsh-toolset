/**
 * 会话族用例（TASKS 任务 4）：`session/created` / `session/disposed` 按 `(session)` 转发；
 * `user/message` / `assistant/message` / `developer/message` 按 `(session, event)` 原样转发。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { makeCascade, sessionEvent } from "./fake-host.ts";

test("session/created 按 (session) 原样转发", () => {
  const { host, cascade } = makeCascade();
  const received: unknown[][] = [];
  cascade.subscribe("session/created", "notify", (...args) => {
    received.push(args);
  });
  const session = { id: "s-1" };
  host.emit("session/created", session);
  assert.equal(received.length, 1);
  assert.equal(received[0]?.length, 1);
  assert.equal(received[0]?.[0], session);
});

test("session/disposed 按 (session) 原样转发", () => {
  const { host, cascade } = makeCascade();
  let calls = 0;
  let payload: unknown;
  cascade.subscribe("session/disposed", "notify", (session) => {
    calls += 1;
    payload = session;
  });
  const session = { id: "s-2" };
  host.emit("session/disposed", session);
  assert.equal(calls, 1);
  assert.equal(payload, session);
});

test("user/message 按 (session, event) 原样转发且载荷不改", () => {
  const { host, cascade } = makeCascade();
  const received: unknown[][] = [];
  cascade.subscribe("user/message", "notify", (...args) => {
    received.push(args);
  });
  const session = { id: "s-1" };
  const event = sessionEvent("user/message", { text: "你好", turn: 1 });
  host.emit("session/event", session, event);
  assert.deepEqual(received.length, 1);
  assert.deepEqual(received[0], [session, event]);
  assert.equal(received[0]?.[1], event);
});

test("assistant/message 与 developer/message 各自分派，互不串台", () => {
  const { host, cascade } = makeCascade();
  const assistant: unknown[] = [];
  const developer: unknown[] = [];
  cascade.subscribe("assistant/message", "notify", (_session, event) => {
    assistant.push(event);
  });
  cascade.subscribe("developer/message", "notify", (_session, event) => {
    developer.push(event);
  });
  const session = { id: "s-1" };

  const first = sessionEvent("assistant/message", { content: "答复" });
  const second = sessionEvent("developer/message", { text: "工具注册公告" });
  host.emit("session/event", session, first);
  host.emit("session/event", session, second);

  assert.deepEqual(assistant, [first]);
  assert.deepEqual(developer, [second]);
});

test("event.type 不匹配时不回调", () => {
  const { host, cascade } = makeCascade();
  let calls = 0;
  cascade.subscribe("user/message", "notify", () => {
    calls += 1;
  });
  host.emit(
    "session/event",
    { id: "s-1" },
    sessionEvent("assistant/message", { content: "答复" }),
  );
  assert.equal(calls, 0);
});

test("同类事件多次到达各回调一次，不合并也不去重", () => {
  const { host, cascade } = makeCascade();
  const received: unknown[] = [];
  cascade.subscribe("user/message", "notify", (_session, event) => {
    received.push(event);
  });
  const session = { id: "s-1" };
  const first = sessionEvent("user/message", { text: "一" });
  const second = sessionEvent("user/message", { text: "二" });
  host.emit("session/event", session, first);
  host.emit("session/event", session, first);
  host.emit("session/event", session, second);
  assert.equal(received.length, 3);
  assert.equal(received[0], first);
  assert.equal(received[1], first);
  assert.equal(received[2], second);
});

test("session/event 形状不符（无 type）时不抛错也不回调", () => {
  const { host, cascade } = makeCascade();
  let calls = 0;
  cascade.subscribe("user/message", "notify", () => {
    calls += 1;
  });
  host.emit("session/event", { id: "s-1" }, { seq: 1, data: {} });
  assert.equal(calls, 0);
});
