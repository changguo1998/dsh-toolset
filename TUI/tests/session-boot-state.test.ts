// TUI/tests/session-boot-state.test.ts — 恢复会话的状态回填（一次日志读取折叠末条值 + goal 全量回放）
//
// 覆盖：model / 三种模式 / 审批策略 / todo 的末条值；goal 按 seq 全量回放（不丢旧 goal、
// 透传 roundsStarted / createdAt / updatedAt、clear 走墓碑分支）；读不到日志 → undefined。

import { test } from "node:test";
import assert from "node:assert/strict";
import { readSessionBootState } from "../src/app/adapter/host-history.ts";

/** 只提供 `readSession` 的宿主替身（`never` 断言让结构面校验通过：本用例只关心折叠逻辑） */
function query(events: readonly Record<string, unknown>[]) {
  return { readSession: async () => ({ events }) } as never;
}

test("折叠末条模型、模式、策略与 todo（todo latest-wins）", async () => {
  const boot = await readSessionBootState(
    query([
      { type: "model/selection", data: { provider: "p1", model: "m1" } },
      { type: "model/selection", data: { provider: "p2", model: "m2" } },
      { type: "plan/mode", data: { active: true } },
      { type: "sandbox/mode", data: { mode: "workspace-write" } },
      { type: "permission/preset", data: { preset: "auto" } },
      { type: "approval/policy", data: { policy: "never" } },
      { type: "todo/write", data: { todos: [{ text: "a" }] } },
      { type: "todo/write", data: { todos: [{ text: "b" }] } },
    ]),
    "s1",
  );
  assert.deepEqual(boot?.model, { provider: "p2", model: "m2" });
  assert.equal(boot?.modes?.plan, "on", "plan/mode 布尔 active:true → on");
  assert.equal(boot?.modes?.sandbox, "workspace-write");
  assert.equal(boot?.modes?.permission, "auto");
  assert.equal(boot?.policy, "never");
  assert.deepEqual(boot?.todos, [{ text: "b" }]);
});

test("request/header 末条 config 作模型兜底；plan 布尔 false → off", async () => {
  const boot = await readSessionBootState(
    query([
      {
        type: "request/header",
        data: { header: { config: { provider: "p1", model: "m1" } } },
      },
      {
        type: "request/header",
        data: { header: { config: { provider: "p2", model: "m2" } } },
      },
      { type: "plan/mode", data: { active: false } },
    ]),
    "s1",
  );
  assert.equal(boot?.model, undefined);
  assert.deepEqual(boot?.requestModel, { provider: "p2", model: "m2" });
  assert.equal(boot?.modes?.plan, "off");
});

test("goal/change 按 seq 全量回放：末条不覆盖旧 goal，轮次元数据透传", async () => {
  const boot = await readSessionBootState(
    query([
      {
        type: "goal/change",
        data: {
          operation: "create",
          goal: { id: "g1", objective: "旧目标", phase: "complete" },
          roundsStarted: 2,
          createdAt: 100,
          updatedAt: 200,
        },
      },
      {
        type: "goal/change",
        data: {
          operation: "create",
          goal: {
            id: "g2",
            objective: "当前目标",
            phase: "active",
            maxGoalRounds: 999,
          },
          roundsStarted: 5,
          createdAt: 300,
          updatedAt: 400,
        },
      },
      // clear 之后的其它字段不应被折成 replace
      {
        type: "goal/change",
        data: { operation: "clear", cleared: { id: "g3", revision: 1 } },
      },
      // 字段缺失的载荷整条丢弃，不产生半条 goal
      { type: "goal/change", data: { operation: "create" } },
      { type: "goal/change", data: { operation: "unknown-op", goal: {} } },
    ]),
    "s1",
  );
  assert.deepEqual(boot?.goals, [
    {
      operation: "create",
      goal: { id: "g1", objective: "旧目标", phase: "complete" },
      roundsStarted: 2,
      createdAt: 100,
      updatedAt: 200,
    },
    {
      operation: "create",
      goal: {
        id: "g2",
        objective: "当前目标",
        phase: "active",
        maxGoalRounds: 999,
      },
      roundsStarted: 5,
      createdAt: 300,
      updatedAt: 400,
    },
    { operation: "clear", cleared: { id: "g3", revision: 1 } },
  ]);
});

test("空日志 → 空回执；读不到日志 → undefined；只有非 goal 事件时无 goals", async () => {
  const empty = await readSessionBootState(query([]), "s1");
  assert.deepEqual(empty, {});

  const noGoal = await readSessionBootState(
    query([{ type: "sandbox/mode", data: { mode: "read-only" } }]),
    "s1",
  );
  assert.equal(noGoal?.goals, undefined);

  assert.equal(await readSessionBootState(undefined, "s1"), undefined);
});
