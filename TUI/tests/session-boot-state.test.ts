// TUI/tests/session-boot-state.test.ts — 恢复会话的状态回填（一次日志读取折叠末条值）
//
// 覆盖：model / 三种模式 / 审批策略 / todo / goal 的末条值；读不到日志 → undefined；
// goal clear 不覆盖为 replace。

import { test } from "node:test";
import assert from "node:assert/strict";
import { readSessionBootState } from "../src/app/adapter/host-history.ts";

/** 只提供 `readSession` 的宿主替身（`never` 断言让结构面校验通过：本用例只关心折叠逻辑） */
function query(events: readonly Record<string, unknown>[]) {
  return { readSession: async () => ({ events }) } as never;
}

test("折叠末条模型、模式、策略、todo 与 goal", async () => {
  const boot = await readSessionBootState(
    query([
      { type: "model/selection", data: { provider: "p1", model: "m1" } },
      { type: "model/selection", data: { provider: "p2", model: "m2" } },
      { type: "plan/mode", data: { active: true } },
      { type: "sandbox/mode", data: { mode: "workspace-write" } },
      { type: "permission/preset", data: { preset: "auto" } },
      { type: "approval/policy", data: { policy: "never" } },
      { type: "todo/write", data: { todos: [{ text: "a" }] } },
      {
        type: "goal/change",
        data: { operation: "replace", goal: { text: "g" } },
      },
    ]),
    "s1",
  );
  assert.deepEqual(boot?.model, { provider: "p2", model: "m2" });
  assert.equal(boot?.modes?.sandbox, "workspace-write");
  assert.equal(boot?.modes?.permission, "auto");
  assert.equal(boot?.policy, "never");
  assert.deepEqual(boot?.todos, [{ text: "a" }]);
  assert.equal(boot?.goal?.operation, "replace");
});

test("goal clear 记作 clear；空日志 → 空回执；读不到日志 → undefined", async () => {
  const cleared = await readSessionBootState(
    query([{ type: "goal/change", data: { operation: "clear" } }]),
    "s1",
  );
  assert.equal(cleared?.goal?.operation, "clear");

  const empty = await readSessionBootState(query([]), "s1");
  assert.deepEqual(empty, {});

  assert.equal(await readSessionBootState(undefined, "s1"), undefined);
});
