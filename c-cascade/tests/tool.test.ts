/**
 * 工具族用例（TASKS 任务 7）：`tool/call` / `tool/result` notify 转发；
 * `tools/pre-execute` 按 `(exec, next)`、`tools/post-execute` 按 `(exec, result, next)` 透传，
 * 判定对象原样交回宿主。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { makeCascade, sessionEvent } from "./fake-host.ts";

test("tool/call 与 tool/result 经 session/event 原样转发", () => {
  const { host, cascade } = makeCascade();
  const calls: unknown[] = [];
  const results: unknown[] = [];
  cascade.subscribe("tool/call", "notify", (_session, event) => {
    calls.push(event);
  });
  cascade.subscribe("tool/result", "notify", (_session, event) => {
    results.push(event);
  });
  const session = { id: "s-1" };
  const call = sessionEvent("tool/call", { tool: "read", callId: "c-1" });
  const result = sessionEvent("tool/result", { callId: "c-1", ok: true });
  host.emit("session/event", session, call);
  host.emit("session/event", session, result);
  assert.deepEqual(calls, [call]);
  assert.deepEqual(results, [result]);
});

test("tools/pre-execute 回调收到 (exec, next)，判定对象原样交回", () => {
  const { host, cascade } = makeCascade();
  const seen: unknown[][] = [];
  const decision = { kind: "allow" };
  cascade.subscribe("tools/pre-execute", "hook", (...args) => {
    seen.push(args);
    return decision;
  });
  const exec = { tool: "read", args: { path: "a.md" } };
  let innerCalls = 0;
  const returned = host.waterfall("tools/pre-execute", exec, () => {
    innerCalls += 1;
    return "host-default";
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.length, 2);
  assert.equal(seen[0]?.[0], exec);
  assert.equal(typeof seen[0]?.[1], "function");
  assert.equal(returned, decision);
  assert.equal(innerCalls, 0);
});

test("tools/pre-execute 订阅者调 next() 时按宿主链路继续", () => {
  const { host, cascade } = makeCascade();
  cascade.subscribe("tools/pre-execute", "hook", (_exec, next) => {
    assert.equal(typeof next, "function");
    return (next as () => unknown)();
  });
  const returned = host.waterfall(
    "tools/pre-execute",
    { tool: "read" },
    () => ({
      kind: "host",
    }),
  );
  assert.deepEqual(returned, { kind: "host" });
});

test("tools/post-execute 回调收到 (exec, result, next)，判定原样交回", () => {
  const { host, cascade } = makeCascade();
  const seen: unknown[][] = [];
  const decision = { kind: "keep" };
  cascade.subscribe("tools/post-execute", "hook", (...args) => {
    seen.push(args);
    return decision;
  });
  const exec = { tool: "read" };
  const result = { ok: true, output: "内容" };
  const returned = host.waterfall(
    "tools/post-execute",
    exec,
    result,
    () => "host-default",
  );
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.length, 3);
  assert.equal(seen[0]?.[0], exec);
  assert.equal(seen[0]?.[1], result);
  assert.equal(typeof seen[0]?.[2], "function");
  assert.equal(returned, decision);
});

test("tools/post-execute 订阅者调 next() 时宿主判定原样返回", () => {
  const { host, cascade } = makeCascade();
  cascade.subscribe("tools/post-execute", "hook", (_exec, _result, next) => {
    assert.equal(typeof next, "function");
    return (next as () => unknown)();
  });
  const returned = host.waterfall("tools/post-execute", {}, {}, () => ({
    kind: "host-post",
  }));
  assert.deepEqual(returned, { kind: "host-post" });
});
