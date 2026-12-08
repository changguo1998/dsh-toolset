// TUI/tests/app-model-restore.test.ts — `model/selection` 事件归一化与状态行回显
//
// 口径：宿主会话日志里的 `model/selection` 归一化为既有 `model-selection` 状态 action
// （状态层 reducer 分支把选择落 `modelBySession`），状态行模型段随之刷新——恢复会话时
// 显示宿主记录的模型；宿主事件未带 `reasoningEffort` 时沿用本会话已选等级，`/model`
// 切换后的回显不被冲掉。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";

test("宿主 model/selection → model-selection action，状态行显示宿主记录的模型", async () => {
  const { app } = createTestApp();
  app.onSessionEvent(
    { id: "session-1" },
    {
      type: "model/selection",
      data: {
        provider: "deepseek",
        model: "deepseek-chat",
        reasoningEffort: "high",
      },
    },
  );
  assert.deepEqual(app.state.modelBySession["session-1"], {
    provider: "deepseek",
    model: "deepseek-chat",
    reasoningEffort: "high",
  });
  assert.equal(app.state.systemStatus.model, "deepseek/deepseek-chat:high");
  app.dispose({ exit: false });
});

test("宿主 model/selection 缺 effort：状态行只显示 provider/model（不带等级后缀）", async () => {
  const { app } = createTestApp();
  app.onSessionEvent(
    { id: "session-1" },
    { type: "model/selection", data: { provider: "p", model: "m" } },
  );
  assert.equal(app.state.systemStatus.model, "p/m");
  assert.equal(
    app.state.modelBySession["session-1"]?.reasoningEffort,
    undefined,
  );
  app.dispose({ exit: false });
});

test("宿主 model/selection 缺 provider/model：整条忽略（不写半条选择）", async () => {
  const { app } = createTestApp();
  app.onSessionEvent(
    { id: "session-1" },
    { type: "model/selection", data: { model: "m" } },
  );
  assert.equal(app.state.modelBySession["session-1"], undefined);
  assert.equal(app.state.systemStatus.model, "—");
  app.dispose({ exit: false });
});

test("/model 切换的回显不被宿主的缺 effort 事件冲掉（同目标沿用已选等级）", async () => {
  const { app } = createTestApp();
  // 面板提交：先落 model-selection action 与状态行（runtime/model-panel.ts 同一条路径）
  app.dispatch({
    type: "model-selection",
    sessionId: "session-1",
    provider: "p",
    model: "m",
    reasoningEffort: "max",
  });
  app.dispatch({ type: "status", status: { model: "p/m:max" } });
  assert.equal(app.state.systemStatus.model, "p/m:max");
  // 宿主随后落的日志事件省略 effort（= 跟随宿主默认）：同目标 → 沿用 max
  app.onSessionEvent(
    { id: "session-1" },
    { type: "model/selection", data: { provider: "p", model: "m" } },
  );
  assert.equal(app.state.systemStatus.model, "p/m:max", "回显等级保留");
  assert.equal(app.state.modelBySession["session-1"]?.reasoningEffort, "max");
  // 换了模型：不沿用上一个模型的等级（按新事件跟随默认）
  app.onSessionEvent(
    { id: "session-1" },
    { type: "model/selection", data: { provider: "p", model: "m2" } },
  );
  assert.equal(app.state.systemStatus.model, "p/m2");
  app.dispose({ exit: false });
});

test("启动时状态行模型段取宿主 Agent.model.current()（恢复的会话已有记录）", async () => {
  const { app } = createTestApp({
    agentModel: { provider: "p", model: "m", reasoningEffort: "low" },
  });
  assert.equal(app.state.systemStatus.model, "p/m:low");
  app.dispose({ exit: false });
});

/** 会话查询面：`readSession` 回完整日志（含 log-only 的 model/selection）。 */
function logFace(events: readonly Record<string, unknown>[]): () => unknown {
  return () => ({
    listSessions: async () => [],
    readSession: async (id: string) => ({ session: { id }, events }),
  });
}

test("启动恢复：会话日志末条 model/selection 回读 → 状态行显示宿主记录的模型", async () => {
  const { app, flush } = createTestApp({
    sessionQuery: logFace([
      {
        type: "model/selection",
        data: { provider: "deepseek", model: "deepseek-reasoner" },
      },
      {
        type: "model/selection",
        data: { provider: "p", model: "m", reasoningEffort: "max" },
      },
    ]),
  });
  await flush();
  await flush();
  assert.equal(app.state.systemStatus.model, "p/m:max", "取末条记录");
  assert.equal(app.state.modelBySession["session-1"]?.model, "m");
  app.dispose({ exit: false });
});

test("启动恢复：日志无 model/selection → 回落 Agent.model.current()", async () => {
  const { app, flush } = createTestApp({
    agentModel: { provider: "fallback", model: "f" },
    sessionQuery: logFace([{ type: "turn/start", data: { turn: 1 } }]),
  });
  await flush();
  await flush();
  assert.equal(app.state.systemStatus.model, "fallback/f");
  app.dispose({ exit: false });
});
