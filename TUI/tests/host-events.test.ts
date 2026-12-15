// TUI/tests/host-events.test.ts — 宿主 session/event → DshEvent 归一化（7a 子集）
//
// 覆盖：turn 边界、step、工具调用与结果、assistant/message 后缀补齐、session/title、
// goal / todo / sandbox / compaction、seq 守卫、非活跃会话丢弃、未接事件静默忽略。

import { test } from "node:test";
import assert from "node:assert/strict";
import { HostEventNormalizer } from "../src/app/adapter/host-events.ts";
import type { DshEvent } from "../src/app/adapter/types/events.ts";

const SESSION = { id: "s1" };

function make(active: string | null = "s1"): HostEventNormalizer {
  return new HostEventNormalizer({ activeSessionId: () => active });
}

function send(
  normalizer: HostEventNormalizer,
  type: string,
  data: unknown,
  seq = 1,
  time = 1000,
): readonly DshEvent[] {
  return normalizer.onSessionEvent(SESSION, { type, seq, time, data });
}

/** 过滤性能读数，只留内容事件（性能口径由 host-perf.test.ts 覆盖）。 */
function contentEvents(events: readonly DshEvent[]): DshEvent[] {
  return events.filter((event) => event.type !== "performance");
}

test("turn/start 带回合号，turn/end 带收尾原因", () => {
  const n = make();
  const begin = send(n, "turn/start", { turn: 3 }, 1);
  assert.deepEqual(begin, [{ type: "turn-start", turn: 3 }]);
  assert.equal(n.scope.turn, 3);
  const end = send(
    n,
    "turn/end",
    { turn: 3, reason: { kind: "completed" } },
    2,
  );
  assert.deepEqual(end, [{ type: "turn-end", reason: "completed" }]);
});

test("turn/end 未识别原因时不带 reason 字段", () => {
  const n = make();
  const end = send(n, "turn/end", { reason: "forked" }, 1);
  assert.deepEqual(end, [{ type: "turn-end" }]);
});

test("step/start 与 step/end 归一化并推进作用域", () => {
  const n = make();
  send(n, "turn/start", { turn: 1 }, 1);
  const start = send(n, "step/start", { turn: 1, step: 2 }, 2, 5000);
  assert.deepEqual(start, [
    {
      type: "step",
      sessionId: "s1",
      turn: 1,
      step: 2,
      phase: "start",
      time: 5000,
    },
  ]);
  assert.deepEqual(n.scope, { turn: 1, step: 2 });
  const end = send(n, "step/end", { turn: 1, step: 2 }, 3);
  assert.equal(end[0]?.type, "step");
  assert.equal((end[0] as { phase: string }).phase, "end");
});

test("tool/call 的 JSON 参数取关键字段摘要，tool/result 带成败与详情", () => {
  const n = make();
  send(n, "turn/start", { turn: 1 }, 1);
  const call = send(
    n,
    "tool/call",
    { callId: "c1", name: "read", arguments: '{"path":"/tmp/a.ts"}' },
    2,
  );
  assert.deepEqual(call, [
    {
      type: "tool-call",
      sessionId: "s1",
      name: "read",
      summary: "/tmp/a.ts",
      // 原文另带一份：回合区参数列表按 JSON 原序逐条成行
      args: '{"path":"/tmp/a.ts"}',
      callId: "c1",
    },
  ]);
  // 无 arguments（空串）时不带 args 字段，投递侧回落摘要
  const noArgs = send(n, "tool/call", { name: "bash" }, 3);
  assert.deepEqual(noArgs, [
    { type: "tool-call", sessionId: "s1", name: "bash", summary: "(无参数)" },
  ]);
  const result = send(
    n,
    "tool/result",
    { message: { content: [{ type: "text", text: "第一行\n第二行" }] } },
    4,
  );
  assert.deepEqual(result, [
    { type: "tool-result", sessionId: "s1", ok: true, detail: "第一行" },
  ]);
});

test("tool/result 失败：结构化 error 与 message.isError 都按失败", () => {
  const n = make();
  const withError = send(n, "tool/result", { error: { code: "E1" } }, 1);
  assert.equal((withError[0] as { ok: boolean }).ok, false);
  const withIsError = send(
    n,
    "tool/result",
    { message: { content: [], isError: true } },
    2,
  );
  assert.equal((withIsError[0] as { ok: boolean }).ok, false);
});

test("assistant/message 只补实时增量未上屏的后缀", () => {
  const n = make();
  send(n, "turn/start", { turn: 1 }, 1);
  n.onAssistantFrame({
    agent: { session: SESSION },
    frame: { type: "start", attemptId: "a1", turn: 1, step: 1 },
  });
  const live = n.onAssistantFrame({
    agent: { session: SESSION },
    frame: {
      type: "chunk",
      attemptId: "a1",
      chunk: { type: "text-delta", index: 0, text: "你好" },
    },
  });
  assert.deepEqual(contentEvents(live), [
    { type: "stream", sessionId: "s1", text: "你好" },
  ]);
  const settled = send(
    n,
    "assistant/message",
    {
      turn: 1,
      step: 1,
      message: { content: [{ type: "text", text: "你好，世界" }] },
    },
    2,
  );
  assert.deepEqual(contentEvents(settled), [
    { type: "stream", sessionId: "s1", text: "，世界" },
  ]);
});

test("assistant/message 带 usage 时另出 usage 事件，interrupted 另出 notice", () => {
  const n = make();
  const events = send(
    n,
    "assistant/message",
    {
      turn: 1,
      step: 1,
      interrupted: true,
      usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 2 },
      message: { content: [{ type: "text", text: "半句" }] },
    },
    1,
  );
  assert.deepEqual(events, [
    {
      type: "usage",
      sessionId: "s1",
      input: 10,
      output: 5,
      cacheRead: 2,
    },
    { type: "stream", sessionId: "s1", text: "半句" },
    { type: "notice", text: "（模型输出已中断）", tone: "info" },
  ]);
});

test("user/message 不产事件（本地回显覆盖），seq 游标仍推进", () => {
  const n = make();
  assert.deepEqual(send(n, "user/message", { id: "m1" }, 5), []);
  // 同 seq 再来被守卫挡掉：说明游标已推进到 5
  assert.deepEqual(send(n, "user/message", { id: "m2" }, 5), []);
  assert.equal(send(n, "user/message", { id: "m3" }, 4).length, 0);
});

test("seq 守卫：重复 / 倒序丢弃，间隙接受", () => {
  const n = make();
  const first = send(n, "session/title", { title: "标题一" }, 7);
  assert.equal(first.length, 1);
  assert.deepEqual(send(n, "session/title", { title: "重复" }, 7), []);
  assert.deepEqual(send(n, "session/title", { title: "倒序" }, 3), []);
  const gap = send(n, "session/title", { title: "标题二" }, 20);
  assert.deepEqual(gap, [
    { type: "session-title", sessionId: "s1", title: "标题二" },
  ]);
});

test("非活跃会话的事件一律丢弃", () => {
  const n = make("s2");
  const events = n.onSessionEvent(SESSION, {
    type: "session/title",
    seq: 1,
    time: 1,
    data: { title: "别的会话" },
  });
  assert.deepEqual(events, []);
});

test("活跃会话未确定（null）时不按会话过滤", () => {
  const n = make(null);
  const events = n.onSessionEvent(SESSION, {
    type: "session/title",
    seq: 1,
    time: 1,
    data: { title: "首条" },
  });
  assert.equal(events.length, 1);
});

test("goal/change 快照与 clear 两支分别归一化", () => {
  const n = make();
  const set = send(
    n,
    "goal/change",
    {
      kind: "goal/change",
      operation: "create",
      goal: { id: "g1", objective: "目标", phase: "active" },
      roundsStarted: 1,
    },
    1,
  );
  assert.equal(set[0]?.type, "goal-change");
  assert.equal((set[0] as { operation: string }).operation, "create");
  const clear = send(
    n,
    "goal/change",
    { kind: "goal/change", operation: "clear", cleared: { id: "g1" } },
    2,
  );
  assert.deepEqual(clear, [
    {
      type: "goal-change",
      sessionId: "s1",
      operation: "clear",
      cleared: { id: "g1" },
    },
  ]);
});

test("todo/write、sandbox/mode、compaction 归一化", () => {
  const n = make();
  const todo = send(
    n,
    "todo/write",
    { todos: [{ content: "写用例", status: "in_progress" }] },
    1,
  );
  assert.deepEqual(todo, [
    {
      type: "todo-write",
      sessionId: "s1",
      todos: [{ content: "写用例", status: "in_progress" }],
    },
  ]);
  assert.deepEqual(send(n, "sandbox/mode", { mode: "workspace-write" }, 2), [
    {
      type: "mode",
      sessionId: "s1",
      kind: "sandbox",
      value: "workspace-write",
    },
  ]);
  assert.deepEqual(send(n, "compaction/start", {}, 3), [
    { type: "compaction", phase: "start", sessionId: "s1" },
  ]);
  assert.deepEqual(send(n, "compaction/end", {}, 4), [
    { type: "compaction", phase: "end", sessionId: "s1" },
  ]);
});

test("子集外的事件类型静默忽略", () => {
  const n = make();
  assert.deepEqual(send(n, "deliverables/presented", {}, 1), []);
  assert.deepEqual(send(n, "plan/mode", { active: true }, 2), []);
});
