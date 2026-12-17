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

test("回合收尾：同事件 finalize + turn-end 均生效，末段正文定稿、用户块置成功", async () => {
  const { app, press, flush } = createTestApp();
  press("问");
  press("enter");
  await flush();
  let seq = 1;
  const send = (type: string, data: unknown): void => {
    app.onSessionEvent(SESSION, { type, seq: seq++, time: 1000, data });
  };
  send("turn/start", { turn: 1 });
  send("step/start", { turn: 1, step: 1 });
  send("assistant/message", {
    turn: 1,
    step: 1,
    message: { content: [{ type: "text", text: "最后一段正文" }] },
  });
  send("turn/end", { turn: 1, reason: { kind: "completed" } });
  await flush();
  const sections = [
    ...app.sections.sections,
    ...(app.sections.current === undefined ? [] : [app.sections.current]),
  ];
  const assistantSection = sections.find((section) =>
    section.items.some((item) => item.source === "assistant"),
  );
  assert.equal(assistantSection?.final, true, "末段正文标 final（归会话区）");
  const user = sections
    .flatMap((section) => section.items)
    .find((item) => item.source === "user");
  assert.equal(user?.userStatus, "success", "用户块落成功态 ✓");
});

test("assistant/attempt 兜底：同一事件多块增量不被 seq 去重吞掉", async () => {
  const { app, contentText, flush } = createTestApp();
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
    type: "assistant/attempt",
    seq: 3,
    time: 1,
    data: {
      turn: 1,
      step: 1,
      stream: [
        {
          type: "chunk",
          chunk: { type: "reasoning-delta", index: 0, text: "先想" },
        },
        {
          type: "chunk",
          chunk: { type: "text-delta", index: 1, text: "再答" },
        },
      ],
    },
  });
  await flush();
  const text = contentText();
  assert.ok(text.includes("先想"), "思考块入账");
  assert.ok(text.includes("再答"), "正文块入账");
});

test("turn/end 失败原因：收尾与分级通知同事件都送达", async () => {
  const { app, flush } = createTestApp();
  let seq = 1;
  const send = (type: string, data: unknown): void => {
    app.onSessionEvent(SESSION, { type, seq: seq++, time: 1000, data });
  };
  send("turn/start", { turn: 1 });
  send("step/start", { turn: 1, step: 1 });
  send("assistant/message", {
    turn: 1,
    step: 1,
    message: { content: [{ type: "text", text: "出错前正文" }] },
  });
  send("turn/end", {
    reason: { kind: "error", error: { code: "E1", message: "boom" } },
  });
  await flush();
  const sections = [
    ...app.sections.sections,
    ...(app.sections.current === undefined ? [] : [app.sections.current]),
  ];
  assert.equal(
    sections.find((section) =>
      section.items.some((item) => item.source === "assistant"),
    )?.final,
    true,
    "失败回合仍完成收尾定稿",
  );
  const notice = sections
    .flatMap((section) => section.items)
    .find((item) => item.source === "notice");
  assert.ok(notice?.text?.includes("✗ E1: boom"), "分级通知未被 seq 去重吞掉");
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
