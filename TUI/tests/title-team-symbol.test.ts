// TUI/tests/title-team-symbol.test.ts — 标题栏 team 符号（Agent Teams 生效开关，只读）
//
// 覆盖：宿主 `agentTeams.isEnabled(agent)` 返回 true → `teamEnabled` 落 true（符号转绿）；
// 返回 false → false；抛错 / 服务未挂载 → 保持 undefined（按关灰）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";

function settle(ms = 30): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("agentTeams.isEnabled → true 时 teamEnabled 落 true（标题栏符号转绿）", async () => {
  const calls: unknown[] = [];
  const { app } = createTestApp({
    agentTeams: () => ({
      isEnabled: (agent?: unknown) => {
        calls.push(agent);
        return true;
      },
    }),
    tickerIntervalMs: 5,
  });
  await settle();
  assert.equal(app.state.teamEnabled, true);
  assert.ok(calls.length >= 1, "判定时传入本会话 agent");
  app.dispose({ exit: false });
});

test("返回 false → teamEnabled 为 false（仍按关灰，但已读到服务）", async () => {
  const { app } = createTestApp({
    agentTeams: () => ({ isEnabled: () => false }),
    tickerIntervalMs: 5,
  });
  await settle();
  assert.equal(app.state.teamEnabled, false);
  app.dispose({ exit: false });
});

test("抛错 / 未挂载：teamEnabled 保持 undefined", async () => {
  const broken = createTestApp({
    agentTeams: () => ({
      isEnabled: () => {
        throw new Error("boom");
      },
    }),
    tickerIntervalMs: 5,
  });
  await settle();
  assert.equal(broken.app.state.teamEnabled, undefined);
  broken.app.dispose({ exit: false });

  const absent = createTestApp({ tickerIntervalMs: 5 });
  await settle();
  assert.equal(absent.app.state.teamEnabled, undefined);
  absent.app.dispose({ exit: false });
});
