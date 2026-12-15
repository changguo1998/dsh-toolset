// TUI/tests/host-stream.test.ts — agent/assistant-stream 实时帧与 agent/status
//
// 覆盖：start 建立 attempt 归属、text-delta → stream、reasoning-delta → thinking、
// 未登记 attempt 的 chunk 丢弃、end 之后丢弃、agent/status 状态词映射。
// 流帧同时会投递状态行性能读数（见 host-perf.test.ts），本文件只断言内容事件。

import { test } from "node:test";
import assert from "node:assert/strict";
import { HostEventNormalizer } from "../src/app/adapter/host-events.ts";
import type { DshEvent } from "../src/app/adapter/types/events.ts";

const AGENT = { session: { id: "s1" } };

/** 过滤性能读数，只留内容事件（性能口径由 host-perf.test.ts 覆盖）。 */
function contentEvents(events: readonly DshEvent[]): DshEvent[] {
  return events.filter((event) => event.type !== "performance");
}

function make(): HostEventNormalizer {
  return new HostEventNormalizer({ activeSessionId: () => "s1" });
}

test("start 之后 text-delta 逐片归一为 stream，reasoning-delta 归一为 thinking", () => {
  const n = make();
  n.onAssistantFrame({
    agent: AGENT,
    frame: { type: "start", attemptId: "a1", turn: 2, step: 1 },
  });
  assert.deepEqual(n.scope, { turn: 2, step: 1 });
  assert.deepEqual(
    contentEvents(
      n.onAssistantFrame({
        agent: AGENT,
        frame: {
          type: "chunk",
          attemptId: "a1",
          chunk: { type: "text-delta", index: 0, text: "正文" },
        },
      }),
    ),
    [{ type: "stream", sessionId: "s1", text: "正文" }],
  );
  assert.deepEqual(
    contentEvents(
      n.onAssistantFrame({
        agent: AGENT,
        frame: {
          type: "chunk",
          attemptId: "a1",
          chunk: { type: "reasoning-delta", index: 1, text: "思考" },
        },
      }),
    ),
    [{ type: "thinking", sessionId: "s1", text: "思考" }],
  );
});

test("未登记 attempt 的 chunk 被丢弃（归属不可知）", () => {
  const n = make();
  assert.deepEqual(
    n.onAssistantFrame({
      agent: AGENT,
      frame: {
        type: "chunk",
        attemptId: "missing",
        chunk: { type: "text-delta", index: 0, text: "孤立" },
      },
    }),
    [],
  );
});

test("end 之后同一 attempt 的 chunk 被丢弃", () => {
  const n = make();
  n.onAssistantFrame({
    agent: AGENT,
    frame: { type: "start", attemptId: "a1", turn: 1, step: 0 },
  });
  n.onAssistantFrame({ agent: AGENT, frame: { type: "end", attemptId: "a1" } });
  assert.deepEqual(
    n.onAssistantFrame({
      agent: AGENT,
      frame: {
        type: "chunk",
        attemptId: "a1",
        chunk: { type: "text-delta", index: 0, text: "迟到" },
      },
    }),
    [],
  );
});

test("usage / finish 一类的块级 chunk 不产生事件", () => {
  const n = make();
  n.onAssistantFrame({
    agent: AGENT,
    frame: { type: "start", attemptId: "a1", turn: 1, step: 0 },
  });
  assert.deepEqual(
    n.onAssistantFrame({
      agent: AGENT,
      frame: {
        type: "chunk",
        attemptId: "a1",
        chunk: { type: "usage", usage: { inputTokens: 1 } },
      },
    }),
    [],
  );
});

test("agent/status：running → thinking，tool 保留，未知按 idle", () => {
  const n = make();
  assert.deepEqual(n.onAgentStatus({ agent: AGENT, status: "running" }), {
    type: "agent-status",
    sessionId: "s1",
    status: "thinking",
  });
  assert.deepEqual(n.onAgentStatus({ agent: AGENT, status: "tool" }), {
    type: "agent-status",
    sessionId: "s1",
    status: "tool",
  });
  assert.deepEqual(n.onAgentStatus({ agent: AGENT, status: "什么" }), {
    type: "agent-status",
    sessionId: "s1",
    status: "idle",
  });
});

test("非活跃会话的流帧与状态都丢弃", () => {
  const n = new HostEventNormalizer({ activeSessionId: () => "other" });
  assert.deepEqual(
    n.onAssistantFrame({
      agent: AGENT,
      frame: { type: "start", attemptId: "a1", turn: 1, step: 0 },
    }),
    [],
  );
  assert.equal(n.onAgentStatus({ agent: AGENT, status: "idle" }), undefined);
});
