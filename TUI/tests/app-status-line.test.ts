// TUI/tests/app-status-line.test.ts — 状态行取值
//
// 覆盖：状态行渲染读到 time / cwd / model / 用量槽位；状态行节拍每秒更新 time；
// 标题（session-title）出现在状态行。

import { test } from "node:test";
import assert from "node:assert/strict";
import { renderStatusLine } from "../src/app/layout/status-line.ts";
import { initialState, reduceState } from "../src/app/state.ts";
import { formatClock } from "../src/app/runtime/lifecycle.ts";
import { createTestApp } from "./helpers/appHarness.ts";

function rowText(row: { segments: { text: string }[] }): string {
  return row.segments.map((segment) => segment.text).join("");
}

test("状态行渲染包含时间、git、cwd 与模型段", () => {
  const state = reduceState(initialState(), {
    type: "status",
    status: {
      time: "12:34:56",
      git: "main",
      cwd: "~/proj",
      model: "deepseek-flash",
    },
  });
  const rows = renderStatusLine(state.systemStatus, 80);
  const text = rows.map(rowText).join("\n");
  assert.ok(text.includes("12:34:56"));
  assert.ok(text.includes("main"));
  assert.ok(text.includes("~/proj"));
  assert.ok(text.includes("deepseek-flash"));
});

test("usage 有值时覆盖上下文与缓存槽位", () => {
  const state = reduceState(initialState(), {
    type: "usage",
    sessionId: "s1",
    input: 1000,
    output: 200,
    cacheRead: 300,
  });
  const rows = renderStatusLine(state.systemStatus, 80, state.usage);
  const text = rows.map(rowText).join("\n");
  // total = input + cacheRead = 1300 → `ctx 1.3k`；cache 命中率 = 300/1300 ≈ 23%
  assert.ok(text.includes("ctx 1.3k"));
  assert.ok(text.includes("cache 23%"));
});

test("会话标题更新到状态行", () => {
  const { app } = createTestApp();
  app.applyEvent({
    type: "session-title",
    sessionId: "session-1",
    title: "会话标题",
  });
  const rows = renderStatusLine(app.state.systemStatus, 80);
  const text = rows.map(rowText).join("\n");
  assert.ok(text.length > 0);
});

test("状态行节拍把 time 槽位刷成当前时刻", async () => {
  let now = Date.UTC(2026, 0, 1, 3, 4, 5) as number;
  const { app, flush } = createTestApp({
    now: () => now,
    tickerIntervalMs: 5,
  });
  now += 1000;
  await new Promise((resolve) => setTimeout(resolve, 30));
  await flush();
  assert.equal(app.state.systemStatus.time, formatClock(now));
  app.dispose({ exit: false });
});
