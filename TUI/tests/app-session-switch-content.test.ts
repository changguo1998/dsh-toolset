// TUI/tests/app-session-switch-content.test.ts — 会话切换/新建后旧会话正文不得留在画面上
//
// 根因（2026-12-13 用户反馈「使用 new 新建会话时，旧内容还留在画面上」）：
// `session-switch` 只清 `state.pipeline`，App 侧内容真源 `#sections` 未随会话复位，
// 下一次交付（`/new` 成功后的提示经 `#applyDelivery`）把旧 `#sections` 写回
// `state.pipeline` → 旧正文回到会话区。用例断言节缓存与末帧都不含旧正文。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";

const OLD = { id: "s-cur" };
const OLD_TEXT = "旧会话正文XYZ";

function settle(ms = 10): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

async function runCommand(
  press: (key: string) => void,
  flush: () => Promise<void>,
  line: string,
): Promise<void> {
  typeLine(press, line);
  press("enter");
  await flush();
  await settle();
}

/** agents 替身：resume / create 都回一个新句柄（agent 结构面同宿主）。 */
function agents(): unknown {
  const makeAgent = (id: string): unknown => ({
    session: { id },
    followup: () => {},
  });
  return {
    resume: async ({ resumeSessionId }: { resumeSessionId: string }) => ({
      agent: makeAgent(resumeSessionId),
      dispose: () => {},
    }),
    create: async ({ sessionId }: { sessionId: string }) => ({
      agent: makeAgent(sessionId),
      dispose: () => {},
    }),
  };
}

/** 会话查询替身：`s-old` 可切换且无历史事件（切过去应为空会话区）。 */
function sessionQuery(): () => unknown {
  const rows = [
    {
      header: { id: "s-cur", createdAt: 3_000, cwd: process.cwd() },
      live: true,
      persisted: true,
    },
    {
      header: { id: "s-old", createdAt: 1_000, cwd: process.cwd() },
      live: false,
      persisted: true,
    },
  ];
  return () => ({
    listSessions: async () => rows,
    readTitle: async () => undefined,
    listEvents: async (id: string) =>
      id === "s-old" ? [{ time: 5_000 }] : [{ time: 4_000 }],
    readSurface: async (id: string) => ({ session: { id }, events: [] }),
  });
}

/** 铺一条旧会话正文（用户回合 + 助手流式增量 + 回合结束）。 */
function seedTurn(app: {
  onSessionEvent: (s: { id: string }, e: unknown) => void;
  onAssistantFrame: (f: unknown) => void;
}): void {
  let seq = 1;
  const send = (type: string, data: unknown): void => {
    app.onSessionEvent(OLD, { type, seq: seq++, time: 1000, data });
  };
  send("turn/start", { turn: 1 });
  send("step/start", { turn: 1, step: 1 });
  app.onAssistantFrame({
    agent: { session: OLD },
    frame: { type: "start", attemptId: "a1", turn: 1, step: 1 },
  });
  app.onAssistantFrame({
    agent: { session: OLD },
    frame: {
      type: "chunk",
      attemptId: "a1",
      chunk: { type: "text-delta", index: 0, text: OLD_TEXT },
    },
  });
  send("turn/end", { turn: 1, reason: { kind: "completed" } });
}

test("/new：旧会话正文不留在节缓存与画面上", async () => {
  const { app, renderer, press, flush, contentText } = createTestApp({
    sessionId: "s-cur",
    sessionQuery: sessionQuery(),
    agents,
  });
  await flush();
  seedTurn(app as never);
  await flush();
  await settle();
  assert.ok(contentText().includes(OLD_TEXT), "前置：旧正文已在会话区");

  await runCommand(press, flush, "/new");

  assert.notEqual(app.state.activeSessionId, "s-cur");
  assert.match(contentText(), /已新建会话/);
  assert.ok(!contentText().includes(OLD_TEXT), "节缓存不得留旧正文");
  assert.ok(
    !renderer.frameTexts().some((line) => line.includes(OLD_TEXT)),
    "末帧不得留旧正文",
  );
  assert.equal(app.state.pipeline, app.sections, "节缓存与状态同源");
  app.dispose({ exit: false });
});

test("/session 切换：旧会话正文不留在画面上", async () => {
  const { app, renderer, press, flush, contentText } = createTestApp({
    sessionId: "s-cur",
    sessionQuery: sessionQuery(),
    agents,
  });
  await flush();
  seedTurn(app as never);
  await flush();
  await settle();
  assert.ok(contentText().includes(OLD_TEXT), "前置：旧正文已在会话区");

  await runCommand(press, flush, "/session");
  press("enter");
  await flush();
  await settle();
  await flush();

  assert.equal(app.state.activeSessionId, "s-old");
  assert.ok(!contentText().includes(OLD_TEXT), "节缓存不得留旧正文");
  assert.ok(
    !renderer.frameTexts().some((line) => line.includes(OLD_TEXT)),
    "末帧不得留旧正文",
  );
  app.dispose({ exit: false });
});
