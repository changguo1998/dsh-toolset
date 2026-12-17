// TUI/tests/restore-chain.test.ts — 会话恢复回填链（快照 / 日志 / request/header / 宿主默认）
//
// 覆盖旧代 restoreSessionState 链（#35）：模型「日志 model/selection → 快照 model →
// request/header → 宿主实时默认」；模式「日志末条 → 快照 modes → permissionPresets 默认」；
// 策略「日志 → 快照 → 宿主默认」；plan 布尔归一；todo/goal 回填。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import type { SessionUiState } from "../src/app/adapter/session-ui-state.ts";

function settle(ms = 12): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function query(events: readonly Record<string, unknown>[]) {
  return {
    listSessions: async () => [],
    readSession: async () => ({ events }),
  };
}

test("日志缺 model/selection 时：快照 model 兜底，快照 modes/policy 兜底", async () => {
  const snapshot: SessionUiState = {
    version: 1,
    model: { provider: "snap-p", model: "snap-m", reasoningEffort: "high" },
    modes: {
      plan: "on",
      sandbox: "workspace-write",
      permission: "auto",
      policy: "never",
    },
  };
  const { app } = createTestApp({
    sessionQuery: () => query([]),
    sessionState: {
      read: () => snapshot,
      write: () => undefined,
    },
  });
  await settle();
  const sid = app.state.activeSessionId!;
  assert.deepEqual(app.state.modelBySession[sid], {
    provider: "snap-p",
    model: "snap-m",
    reasoningEffort: "high",
  });
  assert.equal(app.state.modeBySession[sid]?.plan, "on");
  assert.equal(app.state.modeBySession[sid]?.sandbox, "workspace-write");
  assert.equal(app.state.modeBySession[sid]?.permission, "auto");
  assert.equal(app.state.policyBySession[sid], "never");
  app.dispose({ exit: false });
});

test("日志有 request/header 无 model/selection：按最近实际路由回填；快照优先于 header", async () => {
  const events = [
    {
      type: "request/header",
      data: { header: { config: { provider: "req-p", model: "req-m" } } },
    },
  ];
  const fromHeader = createTestApp({ sessionQuery: () => query(events) });
  await settle();
  assert.equal(
    fromHeader.app.state.modelBySession["session-1"]?.provider,
    "req-p",
  );
  assert.equal(
    fromHeader.app.state.modelBySession["session-1"]?.model,
    "req-m",
  );
  fromHeader.app.dispose({ exit: false });

  const withSnapshot = createTestApp({
    sessionQuery: () => query(events),
    sessionState: {
      read: () => ({
        version: 1,
        model: { provider: "snap-p", model: "snap-m" },
      }),
      write: () => undefined,
    },
  });
  await settle();
  assert.deepEqual(
    withSnapshot.app.state.modelBySession["session-1"],
    { provider: "snap-p", model: "snap-m" },
    "快照 model 优先于 request/header",
  );
  withSnapshot.app.dispose({ exit: false });
});

test("日志 plan/mode 布尔 → plan on/off；无记录默认 off；宿主预设补 sandbox/policy", async () => {
  const { app } = createTestApp({
    sessionQuery: () =>
      query([
        { type: "plan/mode", data: { active: true } },
        { type: "sandbox/mode", data: { mode: "read-only" } },
      ]),
    permissionPresets: () => ({
      defaultPreset: "review",
      presets: { review: { sandbox: "workspace-write", approval: "ask" } },
    }),
  });
  await settle();
  const sid = app.state.activeSessionId!;
  assert.equal(app.state.modeBySession[sid]?.plan, "on");
  assert.equal(app.state.modeBySession[sid]?.sandbox, "read-only", "日志优先");
  assert.equal(
    app.state.modeBySession[sid]?.permission,
    "review",
    "宿主默认预设",
  );
  assert.equal(app.state.policyBySession[sid], "ask", "宿主默认预设策略");
  app.dispose({ exit: false });

  const fresh = createTestApp({
    sessionQuery: () => query([]),
    permissionPresets: () => ({
      defaultPreset: "review",
      presets: { review: { sandbox: "workspace-write", approval: "never" } },
    }),
  });
  await settle();
  assert.equal(fresh.app.state.modeBySession["session-1"]?.plan, "off");
  assert.equal(
    fresh.app.state.modeBySession["session-1"]?.sandbox,
    "workspace-write",
  );
  assert.equal(fresh.app.state.policyBySession["session-1"], "never");
  fresh.app.dispose({ exit: false });
});

test("日志 todo 末条与 goal 全量回填", async () => {
  const { app } = createTestApp({
    sessionQuery: () =>
      query([
        {
          type: "todo/write",
          data: { todos: [{ content: "a", status: "pending" }] },
        },
        {
          type: "todo/write",
          data: { todos: [{ content: "b", status: "in_progress" }] },
        },
        {
          type: "goal/change",
          data: {
            operation: "create",
            goal: { id: "g1", objective: "目标", phase: "active" },
            roundsStarted: 2,
          },
        },
      ]),
  });
  await settle();
  const sid = app.state.activeSessionId!;
  assert.deepEqual(app.state.todoBySession[sid], [
    { content: "b", status: "in_progress" },
  ]);
  assert.equal(app.state.goalBySession[sid]?.length, 1);
  assert.equal(app.state.goalBySession[sid]?.[0]?.goal.objective, "目标");
  assert.equal(app.state.goalBySession[sid]?.[0]?.roundsStarted, 2);
  app.dispose({ exit: false });
});
