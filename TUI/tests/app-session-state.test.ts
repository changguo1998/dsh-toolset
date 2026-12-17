// TUI/tests/app-session-state.test.ts — 会话本地开关的快照读写接线（App 层）
//
// 口径：`/theme` 与 Ctrl+S（状态列两列两态）变化后 400ms 合并落盘；切换会话 /
// dispose 前 flush；启动恢复时按快照回填主题与状态列显隐（无快照保持配置默认值）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import type { SessionUiState } from "../src/app/adapter/session-ui-state.ts";

function memoryIO(seed: Record<string, SessionUiState> = {}): {
  io: {
    read(id: string): SessionUiState | undefined;
    write(id: string, state: SessionUiState): void;
  };
  writes: { sessionId: string; state: SessionUiState }[];
  store: Record<string, SessionUiState>;
} {
  const store = { ...seed };
  const writes: { sessionId: string; state: SessionUiState }[] = [];
  return {
    store,
    writes,
    io: {
      read: (id) => store[id],
      write: (id, state) => {
        writes.push({ sessionId: id, state });
        store[id] = state;
      },
    },
  };
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

test("落盘：Ctrl+S 收起状态列（第二次按下才收起）→ 合并窗口后写入快照", async () => {
  const { io, writes } = memoryIO();
  const { app, press, flush } = createTestApp({
    sessionState: io,
    sessionStateSaveMs: 5,
  });
  // 「一键一区域」两态：首按聚焦、再按收起
  press("s", { ctrl: true });
  await flush();
  press("s", { ctrl: true });
  await flush();
  assert.equal(app.state.statusColumnVisible, false);
  await settle();
  assert.ok(writes.length >= 1, "开关变化触发落盘");
  const last = writes[writes.length - 1]!;
  assert.equal(last.sessionId, "session-1");
  assert.equal(last.state.statusColumn, false);
  assert.equal(last.state.theme, "dark");
  app.dispose({ exit: false });
});

test("/theme 切换 → 快照记新主题", async () => {
  const { io, writes } = memoryIO();
  const { app, press, flush } = createTestApp({
    sessionState: io,
    sessionStateSaveMs: 5,
  });
  typeLine(press, "/theme light");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.themeId, "light");
  const last = writes[writes.length - 1]!;
  assert.equal(last.state.theme, "light");
  app.dispose({ exit: false });
});

test("启动恢复：按快照回填主题与状态列显隐（首帧前生效）", async () => {
  const { io } = memoryIO({
    "session-1": { version: 1, theme: "light", statusColumn: false },
  });
  const { app } = createTestApp({ sessionState: io });
  assert.equal(app.state.themeId, "light");
  assert.equal(app.state.statusColumnVisible, false);
  app.dispose({ exit: false });
});

test("启动恢复：无快照 / 快照主题不可识别 → 保持启动配置默认值", async () => {
  const empty = createTestApp({ sessionState: memoryIO().io });
  assert.equal(empty.app.state.themeId, "dark");
  assert.equal(empty.app.state.statusColumnVisible, true);
  empty.app.dispose({ exit: false });

  const bad = memoryIO({
    "session-1": { version: 1, theme: "solarized", statusColumn: true },
  });
  const { app, press, flush } = createTestApp({
    sessionState: bad.io,
    themeId: "dark",
  });
  press("s", { ctrl: true });
  await flush();
  assert.equal(app.state.themeId, "dark", "不可识别主题不生效");
  app.dispose({ exit: false });
});

test("切换会话：先 flush 上一会话快照，再按新会话快照回填", async () => {
  const { io, store } = memoryIO({
    "session-2": { version: 1, theme: "light", statusColumn: false },
  });
  const { app, press, flush } = createTestApp({
    sessionState: io,
    sessionStateSaveMs: 10_000,
  });
  press("s", { ctrl: true });
  press("s", { ctrl: true });
  await flush();
  assert.equal(app.state.statusColumnVisible, false);
  // 切到 session-2（快照里主题 light、状态列隐藏）
  app.dispatch({ type: "session-switch", id: "session-2", title: "" });
  await flush();
  assert.equal(store["session-1"]?.statusColumn, false, "切换前落上一会话");
  assert.equal(app.state.themeId, "light", "按新会话快照回填");
  app.dispose({ exit: false });
});

test("模型 / 模式 / 策略变化触发快照落盘（日志缺失时的兜底）", async () => {
  const { io, writes } = memoryIO();
  const { app, flush } = createTestApp({
    sessionState: io,
    sessionStateSaveMs: 5,
  });
  await flush();
  app.applyEvent({
    type: "model-selection",
    sessionId: "session-1",
    provider: "p",
    model: "m",
    reasoningEffort: "high",
  });
  await settle();
  assert.deepEqual(writes.at(-1)?.state.model, {
    provider: "p",
    model: "m",
    reasoningEffort: "high",
  });
  app.applyEvent({
    type: "mode",
    sessionId: "session-1",
    kind: "plan",
    value: "on",
  });
  app.applyEvent({
    type: "mode",
    sessionId: "session-1",
    kind: "sandbox",
    value: "workspace-write",
  });
  app.applyEvent({
    type: "approval-policy",
    sessionId: "session-1",
    policy: "never",
  });
  await settle();
  const modes = writes.at(-1)?.state.modes;
  assert.equal(modes?.plan, "on");
  assert.equal(modes?.sandbox, "workspace-write");
  assert.equal(modes?.policy, "never");
  app.dispose({ exit: false });
});

test("dispose：待写快照立即落盘", async () => {
  const { io, store } = memoryIO();
  const { app, press, flush } = createTestApp({
    sessionState: io,
    sessionStateSaveMs: 10_000,
  });
  press("s", { ctrl: true });
  press("s", { ctrl: true });
  await flush();
  const before = store["session-1"];
  assert.equal(before, undefined, "合并窗口未到，尚未落盘");
  app.dispose({ exit: false });
  assert.equal(store["session-1"]?.statusColumn, false, "dispose 前 flush");
});
