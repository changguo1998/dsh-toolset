/**
 * 压缩族用例（TASKS 任务 9）：`compaction/end` 经 `session/event` 分派，
 * 载荷含 `error` 时原样转发，两次压缩各回调一次。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { makeCascade, sessionEvent } from "./fake-host.ts";

test("compaction/end 按 (session, event) 原样转发", () => {
  const { host, cascade } = makeCascade();
  const received: unknown[][] = [];
  cascade.subscribe("compaction/end", "notify", (...args) => {
    received.push(args);
  });
  const session = { id: "s-1" };
  const event = sessionEvent("compaction/end", {
    compactionId: "c-1",
    shadowedTokenCount: 1200,
  });
  host.emit("session/event", session, event);
  assert.equal(received.length, 1);
  assert.deepEqual(received[0], [session, event]);
});

test("compaction/end 载荷含 error 时原样转发", () => {
  const { host, cascade } = makeCascade();
  let payload: unknown;
  cascade.subscribe("compaction/end", "notify", (_session, event) => {
    payload = event;
  });
  const event = sessionEvent("compaction/end", { error: "压缩失败" });
  host.emit("session/event", { id: "s-1" }, event);
  assert.equal(payload, event);
  assert.equal((payload as { data: { error: string } }).data.error, "压缩失败");
});

test("两次压缩各回调一次，不去重不合并", () => {
  const { host, cascade } = makeCascade();
  const received: unknown[] = [];
  cascade.subscribe("compaction/end", "notify", (_session, event) => {
    received.push(event);
  });
  const session = { id: "s-1" };
  const first = sessionEvent("compaction/end", { compactionId: "c-1" });
  const second = sessionEvent("compaction/end", { compactionId: "c-2" });
  host.emit("session/event", session, first);
  host.emit("session/event", session, second);
  assert.equal(received.length, 2);
  assert.equal(received[0], first);
  assert.equal(received[1], second);
});
