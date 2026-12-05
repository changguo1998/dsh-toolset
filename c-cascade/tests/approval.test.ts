/**
 * 审批族用例（TASKS 任务 8）：`approval/asked` / `approval/decided` notify 转发；
 * hook `approval/request` 按 `(request, next)` 透传，订阅者直接返回 `rejected` 时裁定生效。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { makeCascade, sessionEvent } from "./fake-host.ts";

test("approval/asked 与 approval/decided 原样转发", () => {
  const { host, cascade } = makeCascade();
  const asked: unknown[] = [];
  const decided: unknown[] = [];
  cascade.subscribe("approval/asked", "notify", (_session, event) => {
    asked.push(event);
  });
  cascade.subscribe("approval/decided", "notify", (_session, event) => {
    decided.push(event);
  });
  const session = { id: "s-1" };
  const askEvent = sessionEvent("approval/asked", {
    id: "a-1",
    toolName: "write",
  });
  const decidedEvent = sessionEvent("approval/decided", {
    id: "a-1",
    outcome: "allowed-once",
  });
  host.emit("session/event", session, askEvent);
  host.emit("session/event", session, decidedEvent);
  assert.deepEqual(asked, [askEvent]);
  assert.deepEqual(decided, [decidedEvent]);
});

test("approval/request 回调收到 (request, next)", () => {
  const { host, cascade } = makeCascade();
  const seen: unknown[][] = [];
  cascade.subscribe("approval/request", "hook", (...args) => {
    seen.push(args);
    return "allowed-once";
  });
  const request = { id: "a-1", toolName: "write", reason: "改文件" };
  const returned = host.waterfall(
    "approval/request",
    request,
    () => "unavailable",
  );
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.[0], request);
  assert.equal(typeof seen[0]?.[1], "function");
  assert.equal(returned, "allowed-once");
});

test("approval/request 订阅者不调 next() 直接返回 rejected 时裁定生效", () => {
  const { host, cascade } = makeCascade();
  let laterSubscriberCalls = 0;
  cascade.subscribe("approval/request", "hook", () => "rejected");
  cascade.subscribe("approval/request", "hook", (_request, next) => {
    laterSubscriberCalls += 1;
    return (next as () => unknown)();
  });
  let innerCalls = 0;
  const returned = host.waterfall("approval/request", { id: "a-1" }, () => {
    innerCalls += 1;
    return "allowed-once";
  });
  assert.equal(returned, "rejected");
  assert.equal(laterSubscriberCalls, 0);
  assert.equal(innerCalls, 0);
});

test("approval/request 订阅者调 next() 时交给宿主 fail-closed 判定", () => {
  const { host, cascade } = makeCascade();
  cascade.subscribe("approval/request", "hook", (_request, next) => {
    assert.equal(typeof next, "function");
    return (next as () => unknown)();
  });
  const returned = host.waterfall("approval/request", { id: "a-1" }, () => {
    return "unavailable";
  });
  assert.equal(returned, "unavailable");
});
