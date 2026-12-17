// TUI/tests/app-turn.test.ts — 回合边界：流式上屏与状态事实
//
// 覆盖：turn/start + step/start + 流式增量 → 会话区内容；turn/end 置成功态并清流类型；
// 工具调用与结果进入工具区；notice 事件进入回合区。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";

const SESSION = { id: "session-1" };

test("流式增量进入节缓存（内容真源），turn/end 置成功态", async () => {
  const { app, flush, contentText } = createTestApp();
  let seq = 1;
  const send = (type: string, data: unknown): void => {
    app.onSessionEvent(SESSION, { type, seq: seq++, time: 1000, data });
  };
  send("turn/start", { turn: 1 });
  send("step/start", { turn: 1, step: 1 });
  app.onAssistantFrame({
    agent: { session: SESSION },
    frame: { type: "start", attemptId: "a1", turn: 1, step: 1 },
  });
  app.onAssistantFrame({
    agent: { session: SESSION },
    frame: {
      type: "chunk",
      attemptId: "a1",
      chunk: { type: "text-delta", index: 0, text: "第一段" },
    },
  });
  await flush();
  assert.ok(contentText().includes("第一段"));
  assert.equal(app.state.inputStatus, "running");
  send("turn/end", { turn: 1, reason: { kind: "completed" } });
  await flush();
  assert.equal(app.state.inputStatus, "success");
  assert.equal(app.state.streamKind, undefined);
});

test("思考增量与正文分开成条", async () => {
  const { app, contentText } = createTestApp();
  app.onSessionEvent(SESSION, {
    type: "turn/start",
    seq: 1,
    time: 1,
    data: { turn: 1 },
  });
  app.onSessionEvent(SESSION, {
    type: "step/start",
    seq: 2,
    time: 1,
    data: { turn: 1, step: 1 },
  });
  app.onAssistantFrame({
    agent: { session: SESSION },
    frame: { type: "start", attemptId: "a1", turn: 1, step: 1 },
  });
  app.onAssistantFrame({
    agent: { session: SESSION },
    frame: {
      type: "chunk",
      attemptId: "a1",
      chunk: { type: "reasoning-delta", index: 0, text: "先想" },
    },
  });
  app.onAssistantFrame({
    agent: { session: SESSION },
    frame: {
      type: "chunk",
      attemptId: "a1",
      chunk: { type: "text-delta", index: 1, text: "再说" },
    },
  });
  assert.equal(app.state.streamKind, "assistant");
  const text = contentText();
  assert.ok(text.includes("先想"));
  assert.ok(text.includes("再说"));
});

test("工具调用与结果进入工具区（节缓存里的 calls / results）", () => {
  const { app } = createTestApp();
  app.onSessionEvent(SESSION, {
    type: "turn/start",
    seq: 1,
    time: 1,
    data: { turn: 1 },
  });
  app.onSessionEvent(SESSION, {
    type: "step/start",
    seq: 2,
    time: 1,
    data: { turn: 1, step: 1 },
  });
  app.onSessionEvent(SESSION, {
    type: "tool/call",
    seq: 3,
    time: 1,
    data: { callId: "c1", name: "read", arguments: '{"path":"/tmp/a.ts"}' },
  });
  app.onSessionEvent(SESSION, {
    type: "tool/result",
    seq: 4,
    time: 1,
    data: { message: { content: [{ type: "text", text: "内容" }] } },
  });
  const all = [
    ...app.sections.sections,
    ...(app.sections.current === undefined ? [] : [app.sections.current]),
  ];
  const calls = all.flatMap((section) =>
    section.items.flatMap((item) => item.calls ?? []),
  );
  const results = all.flatMap((section) =>
    section.items.flatMap((item) => item.results ?? []),
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.name, "read");
  assert.equal(results.length, 1);
  assert.equal(results[0]?.detail, "内容");
});

test("notice 事件双写：回合区内容 + 状态行提示来源", () => {
  const { app, contentText } = createTestApp();
  app.applyEvent({ type: "notice", text: "压缩完成", tone: "success" });
  assert.ok(contentText().includes("压缩完成"));
  // 展示文本补统一前缀（`[hh:mm:ss tui] 正文`）；状态缓冲与交付同源
  assert.ok(
    app.state.local.some(
      (line) => line.text.includes("压缩完成") && line.text.includes("tui]"),
    ),
  );
});

test("session/title 更新活跃会话标题，todo/write 落状态", () => {
  const { app } = createTestApp();
  app.applyEvent({
    type: "session-title",
    sessionId: "session-1",
    title: "新标题",
  });
  assert.equal(app.state.sessionTitle, "新标题");
  app.applyEvent({
    type: "todo-write",
    sessionId: "session-1",
    todos: [{ content: "写用例", status: "in_progress" }],
  });
  assert.equal(app.state.todoBySession["session-1"]?.length, 1);
});
