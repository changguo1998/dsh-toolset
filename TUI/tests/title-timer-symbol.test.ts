// TUI/tests/title-timer-symbol.test.ts — 标题栏时钟符号与 c-push 解绑（恒灰）
//
// 覆盖：时钟符号（`TITLE_ICON.daemon` / `daemonEnabled`）本任务与 c-push 解绑——
//  不论 `cPush.status()` 返回旧形状 `{ scheduled: true, armed: true, mode: "automatic" }`，
//  还是新形状 `{ mode: "automatic", heartbeatIntervalMs: 10000 }`，`daemonEnabled` 都不落值
//  （保持 undefined），标题栏时钟符号仍渲染为灰；形状不符 / 抛错 / 服务未挂载同样保持灰。
//  靶子链路仍经 `readPush` 读 `mode`，由 title-bar-status.test.ts 覆盖。

import { test } from "node:test";
import assert from "node:assert/strict";

import { TITLE_ICON } from "../src/app/layout/title-bar.ts";
import type { FrameRow } from "../src/renderer/index.ts";
import { createTestApp, type TestAppOptions } from "./helpers/appHarness.ts";

function settle(ms = 30): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 标题栏首行某段的前景色；段不存在返回 `null`。 */
function fgOf(rows: FrameRow[], text: string): string | null {
  const segments = rows[0]?.segments ?? [];
  const found = segments.find((segment) => segment.text === text);
  if (found === undefined) return null;
  return found.style?.fg ?? null;
}

test("cPush.status() 返回旧形状（scheduled: true）→ daemonEnabled 仍 undefined、时钟符号仍灰", async () => {
  const { app, renderer } = createTestApp({
    size: { cols: 120, rows: 24 },
    cPush: () => ({
      status: () => ({ scheduled: true, armed: true, mode: "automatic" }),
    }),
    tickerIntervalMs: 5,
  });
  await settle(50);
  assert.equal(app.state.daemonEnabled, undefined);
  assert.equal(
    fgOf(renderer.frames.at(-1)?.rows ?? [], TITLE_ICON.daemon),
    "gray",
    "时钟符号始终渲染为灰",
  );
  app.dispose({ exit: false });
});

test("cPush.status() 返回新形状（mode + heartbeatIntervalMs）→ daemonEnabled 仍 undefined、时钟符号仍灰", async () => {
  const { app, renderer } = createTestApp({
    size: { cols: 120, rows: 24 },
    cPush: () => ({
      status: () => ({ mode: "automatic", heartbeatIntervalMs: 10000 }),
    }),
    tickerIntervalMs: 5,
  });
  await settle(50);
  assert.equal(app.state.daemonEnabled, undefined);
  assert.equal(
    fgOf(renderer.frames.at(-1)?.rows ?? [], TITLE_ICON.daemon),
    "gray",
    "时钟符号始终渲染为灰",
  );
  app.dispose({ exit: false });
});

test("形状不符 / 抛错 / 未挂载 → daemonEnabled 保持 undefined、时钟符号仍灰", async () => {
  const cases: { label: string; options: TestAppOptions }[] = [
    { label: "形状不符", options: { cPush: () => ({ status: () => ({}) }) } },
    {
      label: "抛错",
      options: {
        cPush: () => ({
          status: () => {
            throw new Error("boom");
          },
        }),
      },
    },
    { label: "未挂载", options: {} },
  ];
  for (const { label, options } of cases) {
    const { app, renderer } = createTestApp({
      size: { cols: 120, rows: 24 },
      ...options,
      tickerIntervalMs: 5,
    });
    await settle(50);
    assert.equal(
      app.state.daemonEnabled,
      undefined,
      `${label}：状态保持 undefined`,
    );
    assert.equal(
      fgOf(renderer.frames.at(-1)?.rows ?? [], TITLE_ICON.daemon),
      "gray",
      `${label}：时钟符号仍灰`,
    );
    app.dispose({ exit: false });
  }
});
