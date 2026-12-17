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
  assert.deepEqual(begin, [{ type: "turn-start", turn: 3, seq: 1 }]);
  assert.equal(n.scope.turn, 3);
  const end = send(
    n,
    "turn/end",
    { turn: 3, reason: { kind: "completed" } },
    2,
  );
  assert.deepEqual(end, [{ type: "turn-end", reason: "completed", seq: 2 }]);
});

test("turn/end 未识别原因时不带 reason 字段", () => {
  const n = make();
  const end = send(n, "turn/end", { reason: "forked" }, 1);
  assert.deepEqual(end, [{ type: "turn-end", seq: 1 }]);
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
      seq: 2,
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
      seq: 2,
    },
  ]);
  // 无 arguments（空串）时不带 args 字段，投递侧回落摘要
  const noArgs = send(n, "tool/call", { name: "bash" }, 3);
  assert.deepEqual(noArgs, [
    {
      type: "tool-call",
      sessionId: "s1",
      name: "bash",
      summary: "(无参数)",
      seq: 3,
    },
  ]);
  const result = send(
    n,
    "tool/result",
    { message: { content: [{ type: "text", text: "第一行\n第二行" }] } },
    4,
  );
  assert.deepEqual(result, [
    {
      type: "tool-result",
      sessionId: "s1",
      ok: true,
      detail: "第一行",
      seq: 4,
    },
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
    { type: "stream", sessionId: "s1", text: "，世界", seq: 2 },
    { type: "finalize", sessionId: "s1", turn: 1, step: 1, seq: 2 },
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
      seq: 1,
    },
    { type: "stream", sessionId: "s1", text: "半句", seq: 1 },
    { type: "notice", text: "（模型输出已中断）", tone: "info", seq: 1 },
    {
      type: "finalize",
      sessionId: "s1",
      turn: 1,
      step: 1,
      interrupted: true,
      seq: 1,
    },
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
    { type: "session-title", sessionId: "s1", title: "标题二", seq: 20 },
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
      seq: 2,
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
      seq: 1,
    },
  ]);
  assert.deepEqual(send(n, "sandbox/mode", { mode: "workspace-write" }, 2), [
    {
      type: "mode",
      sessionId: "s1",
      kind: "sandbox",
      value: "workspace-write",
      seq: 2,
    },
  ]);
  assert.deepEqual(send(n, "compaction/start", {}, 3), [
    { type: "compaction", phase: "start", sessionId: "s1", seq: 3 },
  ]);
  assert.deepEqual(send(n, "compaction/end", {}, 4), [
    { type: "compaction", phase: "end", sessionId: "s1", seq: 4 },
  ]);
});

test("子集外的事件类型静默忽略", () => {
  const n = make();
  assert.deepEqual(send(n, "deliverables/presented", {}, 1), []);
  assert.deepEqual(send(n, "unknown/event", { active: true }, 2), []);
});

test("turn/end 失败类原因另出分级 notice（error / max-tokens / aborted / interrupted / blocked）", () => {
  const n = make();
  const err = send(
    n,
    "turn/end",
    { reason: { kind: "error", error: { code: "E1", message: "boom" } } },
    1,
  );
  assert.deepEqual(err, [
    { type: "turn-end", reason: "error", seq: 1 },
    {
      type: "notice",
      text: "✗ E1: boom",
      error: true,
      tone: "error",
      seq: 1,
    },
  ]);
  const max = send(n, "turn/end", { reason: { kind: "max-tokens" } }, 2);
  assert.deepEqual(max[1], {
    type: "notice",
    text: "输出达 token 上限",
    tone: "warn",
    seq: 2,
  });
  const aborted = send(n, "turn/end", { reason: { kind: "aborted" } }, 3);
  assert.deepEqual(aborted[1], {
    type: "notice",
    text: "已取消",
    tone: "info",
    seq: 3,
  });
  const blocked = send(n, "turn/end", { reason: { kind: "blocked" } }, 4);
  assert.deepEqual(blocked[1], {
    type: "notice",
    text: "已阻塞（等待审批）",
    tone: "warn",
    seq: 4,
  });
});

test("plan/mode 布尔与 permission/preset 归一为 mode 事件", () => {
  const n = make();
  assert.deepEqual(send(n, "plan/mode", { active: true }, 1), [
    { type: "mode", sessionId: "s1", kind: "plan", value: "on", seq: 1 },
  ]);
  assert.deepEqual(send(n, "plan/mode", { active: false }, 2), [
    { type: "mode", sessionId: "s1", kind: "plan", value: "off", seq: 2 },
  ]);
  assert.deepEqual(send(n, "permission/preset", { preset: "review" }, 3), [
    {
      type: "mode",
      sessionId: "s1",
      kind: "permission",
      value: "review",
      seq: 3,
    },
  ]);
});

test("todo/write 非数组清空；goal clear 带 clearedAt；tool/result 带 callId", () => {
  const n = make();
  assert.deepEqual(send(n, "todo/write", { todos: "坏" }, 1), [
    { type: "todo-write", sessionId: "s1", todos: [], seq: 1 },
  ]);
  const clear = send(
    n,
    "goal/change",
    {
      kind: "goal/change",
      operation: "clear",
      cleared: { id: "g1" },
      clearedAt: 123,
    },
    2,
  );
  assert.equal((clear[0] as { clearedAt?: number }).clearedAt, 123);
  const result = send(
    n,
    "tool/result",
    {
      message: { callId: "c9", content: [{ type: "text", text: "ok" }] },
    },
    3,
  );
  assert.equal((result[0] as { callId?: string }).callId, "c9");
});

test("assistant/attempt：实时帧缺失时补全正文/思考，已输出块不重复", () => {
  const n = make();
  send(n, "turn/start", { turn: 1 }, 1);
  n.onAssistantFrame({
    agent: { session: SESSION },
    frame: { type: "start", attemptId: "a1", turn: 1, step: 1 },
  });
  n.onAssistantFrame({
    agent: { session: SESSION },
    frame: {
      type: "chunk",
      attemptId: "a1",
      chunk: { type: "text-delta", index: 0, text: "你好" },
    },
  });
  const attempt = send(
    n,
    "assistant/attempt",
    {
      turn: 1,
      step: 1,
      stream: [
        {
          type: "text-chunks",
          time0: 1,
          index: 0,
          dt: [1],
          texts: ["你好", "世界"],
        },
        {
          type: "reasoning-chunks",
          time0: 1,
          index: 1,
          dt: [1],
          texts: ["想想"],
        },
        {
          type: "chunk",
          time: 2,
          chunk: {
            type: "block-end",
            index: 2,
            block: { type: "text", text: "整块" },
          },
        },
      ],
    },
    2,
  );
  assert.deepEqual(attempt, [
    { type: "stream", sessionId: "s1", text: "世界", seq: 2 },
    { type: "thinking", sessionId: "s1", text: "想想", seq: 2 },
    { type: "stream", sessionId: "s1", text: "整块", seq: 2 },
  ]);
});

test("notice 形态注入、rule 注入与 spliced 去重；spliced removedCount 产 inbox-claim", () => {
  const n = make();
  const noticeMsg = {
    id: "n1",
    role: "user",
    source: {
      kind: "symbol-normalizer",
      form: "notice",
      summary: "推进提示摘要",
    },
    content: [{ type: "text", text: "完整正文" }],
  };
  const first = send(n, "user/message", noticeMsg, 1);
  assert.deepEqual(first, [
    { type: "notice", text: "推进提示摘要", tone: "log", seq: 1 },
  ]);
  // 同一 id 经 spliced 再来 → 去重
  assert.deepEqual(
    send(n, "agent/inbox/spliced", { inserted: [noticeMsg] }, 2),
    [],
  );
  // c-push / c-memory 注入按用户块文本上屏
  const push = send(
    n,
    "user/message",
    {
      id: "p1",
      source: { kind: "c-push" },
      content: [{ type: "text", text: "定时推进" }],
    },
    3,
  );
  assert.deepEqual(push, [
    { type: "rule-injection", id: "p1", text: "定时推进", seq: 3 },
  ]);
  const memory = send(
    n,
    "user/message",
    {
      id: "m1",
      source: { kind: "c-memory" },
      content: [{ type: "text", text: "记忆注入" }],
    },
    4,
  );
  assert.equal(memory[0]?.type, "rule-injection");
  const spliced = send(
    n,
    "agent/inbox/spliced",
    { removedCount: 2, target: "next-step", inserted: [] },
    5,
  );
  assert.deepEqual(spliced, [
    { type: "inbox-claim", target: "next-step", seq: 5 },
  ]);
});

test("compaction summary/prune、feedback、schedule、ptc、workflow outcome、command 配对与 hook exitCode", () => {
  const n = make();
  const summary = send(
    n,
    "compaction/summary",
    { summary: [{ type: "text", text: "摘要首行\n次行" }] },
    1,
  );
  assert.equal(summary[0]?.type, "compaction-summary");
  assert.equal((summary[0] as { text: string }).text, "摘要首行\n次行");
  const prune = send(
    n,
    "compaction/prune",
    { shadowedSeqs: [1, 2], shadowedTokenCount: 321 },
    2,
  );
  assert.deepEqual(prune, [
    {
      type: "compaction-prune",
      sessionId: "s1",
      nodeCount: 2,
      tokenCount: 321,
      seqs: [1, 2],
      seq: 2,
    },
  ]);
  assert.equal(
    send(n, "feedback/record", { text: "好" }, 3)[0]?.type,
    "feedback",
  );
  assert.deepEqual(
    send(n, "schedule/change", { operation: "dispatch", id: "x" }, 4),
    [
      {
        type: "schedule",
        sessionId: "s1",
        operation: "dispatch",
        id: "x",
        seq: 4,
      },
    ],
  );
  const ptcStart = send(
    n,
    "tool/ptc-dispatch-start",
    { name: "read", arguments: '{"path":"a"}' },
    5,
  );
  assert.equal(ptcStart[0]?.type, "code-dispatch");
  const ptc = send(n, "tool/ptc-dispatch", { name: "read", isError: true }, 6);
  assert.equal((ptc[0] as { ok: boolean }).ok, false);

  send(n, "tool-workflow/run-start", { runId: "r1", name: "wf" }, 7);
  send(n, "tool-workflow/agent-end", { runId: "r1", seq: 2, outcome: "ok" }, 8);
  const agentEnd = send(
    n,
    "tool-workflow/agent-end",
    { runId: "r1", seq: 3, outcome: "fail" },
    9,
  );
  assert.equal((agentEnd[0] as { detail?: string }).detail, "3 fail");

  send(n, "command/run", { commandId: "c1", name: "compact" }, 10);
  assert.deepEqual(
    send(n, "command/done", { commandId: "c1", kind: "success" }, 11),
    [
      {
        type: "command",
        sessionId: "s1",
        phase: "done",
        name: "compact",
        ok: true,
        seq: 11,
      },
    ],
  );

  const hookOk = send(n, "hook/result", { point: "pre", exitCode: 0 }, 12);
  assert.equal((hookOk[0] as { ok: boolean }).ok, true);
  const hookDeny = send(
    n,
    "hook/result",
    { point: "pre", decision: "deny", exitCode: 2 },
    13,
  );
  assert.equal((hookDeny[0] as { ok: boolean }).ok, false);
});

test("surfaceOp replace 更正事件整条跳过", () => {
  const n = make();
  assert.deepEqual(
    n.onSessionEvent(SESSION, {
      type: "assistant/message",
      seq: 1,
      time: 1,
      surfaceOp: { op: "replace", startSeq: 1, endSeq: 2 },
      data: { message: { content: [{ type: "text", text: "重写" }] } },
    }),
    [],
  );
  // 后续正常事件仍可进（seq 游标推进到 1）
  assert.equal(send(n, "session/title", { title: "ok" }, 2).length, 1);
});

test("非活跃会话活动样本先记录（Agents work/tps），但事件不进本会话", () => {
  const tools: [string, string][] = [];
  const usages: [string, number][] = [];
  const n = new HostEventNormalizer({
    activeSessionId: () => "s1",
    onAnyToolCall: (sid, summary) => tools.push([sid, summary]),
    onAnyUsage: (sid, tokens) => usages.push([sid, tokens]),
  });
  assert.deepEqual(
    n.onSessionEvent(
      { id: "sub" },
      {
        type: "tool/call",
        seq: 1,
        time: 1,
        data: { name: "read", arguments: '{"path":"x.ts"}' },
      },
    ),
    [],
  );
  assert.deepEqual(tools, [["sub", "read x.ts"]]);
  n.onSessionEvent(
    { id: "sub" },
    {
      type: "assistant/message",
      seq: 2,
      time: 1,
      data: {
        usage: { inputTokens: 1, outputTokens: 7, cacheReadTokens: 0 },
        message: { content: [{ type: "text", text: "子代理输出" }] },
      },
    },
  );
  assert.deepEqual(usages, [
    ["sub", 4],
    ["sub", 7],
  ]);
});
