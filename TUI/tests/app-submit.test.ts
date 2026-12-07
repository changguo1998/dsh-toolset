// TUI/tests/app-submit.test.ts — 提交：输入 → 一轮消息（followup 优先）
//
// 覆盖：提交清空输入并把文本交给 agent、本地用户块进入节缓存、输入历史入栈、
// 空输入不发送、agent 缺失时告警而不是崩。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import { App } from "../src/app/index.ts";
import { initialState } from "../src/app/state.ts";
import { createFakeRenderer } from "./helpers/fakeRenderer.ts";

test("提交把文本交给 agent 的 followup，并清空输入区", async () => {
  const { app, agent, press, flush } = createTestApp();
  press("你");
  press("好");
  press("enter");
  await flush();
  assert.equal(agent.messages.length, 1);
  const message = agent.messages[0];
  assert.deepEqual(message?.content, [{ type: "text", text: "你好" }]);
  assert.equal(message?.source.kind, "user");
  assert.equal(typeof message?.id, "string");
  assert.equal(app.state.inputText, "");
  assert.equal(app.state.inputCursor, 0);
});

test("提交后本地用户块进入节缓存（内容真源）", async () => {
  const { app, press, contentText, flush } = createTestApp();
  press("写");
  press("用");
  press("例");
  press("enter");
  await flush();
  assert.equal(app.state.activeSessionId, "session-1");
  assert.ok(contentText().includes("写用例"));
});

test("提交把输入写入输入历史", () => {
  const { app, press } = createTestApp();
  press("a");
  press("enter");
  assert.deepEqual(
    app.state.inputHistory.map((entry) => entry.text),
    ["a"],
  );
});

test("空输入（或纯空白）不发送，也不进历史", () => {
  const { app, agent, press } = createTestApp();
  press(" ");
  press("enter");
  assert.equal(agent.messages.length, 0);
  assert.equal(app.state.inputHistory.length, 0);
  assert.equal(app.state.inputText, " ");
});

test("agent 不可用时提交只提示，不抛错", async () => {
  const renderer = createFakeRenderer();
  const app = new App({
    renderer,
    sessionId: "session-x",
    initialState: initialState(),
  });
  app.start();
  app.dispatch({ type: "input", text: "孤岛", cursor: 2 });
  const channel = app.submit();
  assert.equal(channel, "none");
  assert.ok(
    app.state.local.some((line) => line.text.includes("宿主 agent 不可用")),
  );
});
