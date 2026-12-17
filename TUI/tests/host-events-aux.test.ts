// TUI/tests/host-events-aux.test.ts — 宿主辅助事件归一：重试记账与工作流运行
//
// 覆盖 `llm/retry` → 重试 toast、`llm/retry-started` → 重试辅助行、
// `tool-workflow/*` → 工作流四相（run-start / agent-start / agent-end / run-end）。
// 这些归一此前缺失，导致事件桥补了交付也上不了屏（BACKLOG「事件桥的 notice / 本地行
// 分支仍未投节缓存交付」）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { HostEventNormalizer } from "../src/app/adapter/host-events.ts";

const SESSION = { id: "s1" };

function make(): HostEventNormalizer {
  return new HostEventNormalizer({ activeSessionId: () => "s1" });
}

function send(
  normalizer: HostEventNormalizer,
  type: string,
  data: unknown,
  seq = 1,
): readonly unknown[] {
  return normalizer.onSessionEvent(SESSION, { type, seq, time: 1000, data });
}

test("llm/retry：退避轮次与失败事实归成重试 toast（消费 maxRetries）", () => {
  const n = make();
  const events = send(n, "llm/retry", {
    retryId: "r1",
    turn: 1,
    step: 2,
    provider: "tg",
    mode: "normal",
    policyKey: "default",
    retry: 1,
    maxRetries: 3,
    delayMs: 2500,
    failure: { code: "TRANSPORT", message: "连接被重置" },
  });
  assert.deepEqual(events, [
    {
      type: "retry",
      attempt: 1,
      max: 3,
      delayMs: 2500,
      code: "TRANSPORT",
      message: "连接被重置",
      seq: 1,
    },
  ]);
});

test("llm/retry：mode=always 无 maxRetries 时 max 退一格为 attempt + 1", () => {
  const n = make();
  const events = send(n, "llm/retry", {
    retryId: "r2",
    turn: 1,
    step: 2,
    provider: "tg",
    mode: "always",
    policyKey: "default",
    retry: 2,
    delayMs: 0,
    failure: { code: "NETWORK" },
  });
  assert.deepEqual(events, [
    { type: "retry", attempt: 2, max: 3, delayMs: 0, code: "NETWORK", seq: 1 },
  ]);
});

test("llm/retry-started：轮次归成 retry-started 事件", () => {
  const n = make();
  const events = send(n, "llm/retry-started", {
    retryId: "r1",
    turn: 1,
    step: 2,
    retry: 1,
  });
  assert.deepEqual(events, [
    { type: "retry-started", sessionId: "s1", attempt: 1, seq: 1 },
  ]);
});

test("tool-workflow/*：四相归成 workflow 事件（run 名称 / 成员 label / 序号 / 停止原因）", () => {
  const n = make();
  assert.deepEqual(
    send(n, "tool-workflow/run-start", { runId: "w1", name: "review" }, 1),
    [
      {
        type: "workflow",
        sessionId: "s1",
        phase: "run-start",
        label: "review",
        runId: "w1",
        seq: 1,
      },
    ],
  );
  assert.deepEqual(
    send(
      n,
      "tool-workflow/agent-start",
      { runId: "w1", seq: 2, label: "impl", childId: "c1" },
      2,
    ),
    [
      {
        type: "workflow",
        sessionId: "s1",
        phase: "agent-start",
        label: "impl",
        detail: "2",
        runId: "w1",
        seq: 2,
      },
    ],
  );
  assert.deepEqual(
    send(
      n,
      "tool-workflow/agent-end",
      { runId: "w1", seq: 2, outcome: "completed" },
      3,
    ),
    [
      {
        type: "workflow",
        sessionId: "s1",
        phase: "agent-end",
        label: "",
        detail: "2 completed",
        runId: "w1",
        seq: 3,
      },
    ],
  );
  assert.deepEqual(
    send(n, "tool-workflow/run-end", { runId: "w1", stopReason: "done" }, 4),
    [
      {
        type: "workflow",
        sessionId: "s1",
        phase: "run-end",
        label: "",
        detail: "done",
        runId: "w1",
        seq: 4,
      },
    ],
  );
});
