// TUI/tests/app-ctrl-c.test.ts — Ctrl+C 连按两次退出
//
// 覆盖：首次按只提示、窗口内第二次按触发退出（renderer.close + exit 出口）；
// 超出窗口则重新计时。

import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../src/app/index.ts";
import { createFakeRenderer } from "./helpers/fakeRenderer.ts";
import { createFakeAgent } from "./helpers/appHarness.ts";

function pressCtrlC(app: App): void {
  app.handleKey({ name: "c", ctrl: true, meta: false, shift: false });
}

test("首次 Ctrl+C 只提示，不退出", () => {
  const renderer = createFakeRenderer();
  const exits: number[] = [];
  const app = new App({
    renderer,
    agent: createFakeAgent(),
    sessionId: "s1",
    now: () => 1000,
    exit: (code) => exits.push(code),
  });
  app.start();
  pressCtrlC(app);
  assert.deepEqual(exits, []);
  assert.equal(renderer.closeCalls.length, 0);
  assert.ok(app.state.local.some((line) => line.text.includes("再按一次")));
});

test("窗口内第二次 Ctrl+C 退出（close + exit(0)）", () => {
  const renderer = createFakeRenderer();
  const exits: number[] = [];
  let now = 1000;
  const app = new App({
    renderer,
    agent: createFakeAgent(),
    sessionId: "s1",
    now: () => now,
    exit: (code) => exits.push(code),
  });
  app.start();
  pressCtrlC(app);
  now = 1200;
  pressCtrlC(app);
  assert.deepEqual(exits, [0]);
  assert.equal(renderer.closeCalls.length, 1);
});

test("超出窗口后重按只重新计时", () => {
  const renderer = createFakeRenderer();
  const exits: number[] = [];
  let now = 1000;
  const app = new App({
    renderer,
    agent: createFakeAgent(),
    sessionId: "s1",
    now: () => now,
    exit: (code) => exits.push(code),
  });
  app.start();
  pressCtrlC(app);
  now = 9000;
  pressCtrlC(app);
  assert.deepEqual(exits, []);
  now = 9500;
  pressCtrlC(app);
  assert.deepEqual(exits, [0]);
});
