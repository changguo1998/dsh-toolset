// TUI/tests/title-timer-symbol.test.ts — 标题栏定时符号（c-push 定时状态，只读）
//
// 覆盖：`cPush.status().scheduled` 为真 → `daemonEnabled` 落 true（符号转绿）；为假 / 形状
// 不符 / 抛错 / 服务未挂载 → false 或保持 undefined（都按灰）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";

function settle(ms = 30): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("cPush.status().scheduled 为真 → daemonEnabled 落 true（定时符号转绿）", async () => {
  const { app } = createTestApp({
    cPush: () => ({
      status: () => ({ scheduled: true, armed: true, mode: "automatic" }),
    }),
    tickerIntervalMs: 5,
  });
  await settle();
  assert.equal(app.state.daemonEnabled, true);
  app.dispose({ exit: false });
});

test("未设置定时 → false（仍渲染，按灰）", async () => {
  const { app } = createTestApp({
    cPush: () => ({
      status: () => ({ scheduled: false, armed: false, mode: "paused" }),
    }),
    tickerIntervalMs: 5,
  });
  await settle();
  assert.equal(app.state.daemonEnabled, false);
  app.dispose({ exit: false });
});

test("形状不符 / 抛错 / 未挂载 → 保持 undefined（按灰）", async () => {
  const loose = createTestApp({
    cPush: () => ({ status: () => ({}) }),
    tickerIntervalMs: 5,
  });
  await settle();
  assert.equal(loose.app.state.daemonEnabled, undefined);
  loose.app.dispose({ exit: false });

  const broken = createTestApp({
    cPush: () => ({
      status: () => {
        throw new Error("boom");
      },
    }),
    tickerIntervalMs: 5,
  });
  await settle();
  assert.equal(broken.app.state.daemonEnabled, undefined);
  broken.app.dispose({ exit: false });

  const absent = createTestApp({ tickerIntervalMs: 5 });
  await settle();
  assert.equal(absent.app.state.daemonEnabled, undefined);
  absent.app.dispose({ exit: false });
});
