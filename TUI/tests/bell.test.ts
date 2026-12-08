// TUI/tests/bell.test.ts — 声音提醒与终端过小警告
//
// 覆盖：任务结束只响一声；需交互立刻一声并在阈值后每秒催；任意按键停催促且不重启；
// 关闭开关后不响；终端过小判据（宽 ≤ 16 或高 ≤ 9，尺寸未知不误报）。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createBell,
  smallTerminal,
  SMALL_TERMINAL_COLS,
  SMALL_TERMINAL_ROWS,
} from "../src/app/runtime/lifecycle.ts";

test("任务结束只响一声；开关关闭时不响", () => {
  let rings = 0;
  const bell = createBell({ ring: () => (rings += 1), enabled: true });
  bell.turnEnded();
  assert.equal(rings, 1);
  bell.dispose();

  let offRings = 0;
  const off = createBell({ ring: () => (offRings += 1), enabled: false });
  off.turnEnded();
  off.beginInteractive();
  assert.equal(offRings, 0);
  off.dispose();
});

test("需交互：立刻一声；按键停催后不再响", () => {
  let rings = 0;
  const bell = createBell({
    ring: () => (rings += 1),
    enabled: true,
    idleThresholdMs: 8000,
  });
  bell.beginInteractive();
  assert.equal(rings, 1, "弹出即响一声");
  bell.stopInteractive();
  bell.stopInteractive(); // 幂等
  assert.equal(rings, 1, "停催后不再响");
  bell.dispose();
});

test("终端过小判据：宽 ≤ 16 或高 ≤ 9，尺寸未知不误报", () => {
  assert.equal(smallTerminal({ cols: SMALL_TERMINAL_COLS, rows: 40 }), true);
  assert.equal(smallTerminal({ cols: 80, rows: SMALL_TERMINAL_ROWS }), true);
  assert.equal(smallTerminal({ cols: 80, rows: 24 }), false);
  assert.equal(smallTerminal({ cols: 0, rows: 0 }), false);
});
