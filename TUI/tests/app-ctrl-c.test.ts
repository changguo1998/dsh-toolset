// TUI/tests/app-ctrl-c.test.ts — 退出链：Ctrl+C 双击、Ctrl+D 判据与退出确认面板
//
// 覆盖（旧代 `exit-guards` 口径）：首次 Ctrl+C 只提示并清输入；窗口内第二次打开退出确认面板；
// 超出窗口重新计时；确认面板选「退出 dsh」才真正退出；选「取消」留在 TUI。

import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../src/app/index.ts";
import { createFakeRenderer } from "./helpers/fakeRenderer.ts";
import { createFakeAgent } from "./helpers/appHarness.ts";
import { EXIT_CONFIRM_PANEL_ID } from "../src/app/adapter/exit-guards.ts";

function pressCtrlC(app: App): void {
  app.handleKey({ name: "c", ctrl: true, meta: false, shift: false });
}

/**
 * 清空重启交接环境变量（保存原值，返回恢复函数）。
 * 带 `DSH_TUI_RESTART_FILE` / `DSH_RESTART_FILE` 时退出确认面板会多出「重启 dsh」选项；
 * 本用例只验证无启动器时的三选项面板，故临时隔离并在结束后恢复。
 */
function clearRestartEnv(): () => void {
  const prevNew = process.env["DSH_TUI_RESTART_FILE"];
  const prevOld = process.env["DSH_RESTART_FILE"];
  delete process.env["DSH_TUI_RESTART_FILE"];
  delete process.env["DSH_RESTART_FILE"];
  return () => {
    if (prevNew === undefined) delete process.env["DSH_TUI_RESTART_FILE"];
    else process.env["DSH_TUI_RESTART_FILE"] = prevNew;
    if (prevOld === undefined) delete process.env["DSH_RESTART_FILE"];
    else process.env["DSH_RESTART_FILE"] = prevOld;
  };
}

function newApp(now: () => number, exits: number[]): App {
  const app = new App({
    renderer: createFakeRenderer(),
    agent: createFakeAgent(),
    sessionId: "s1",
    now,
    exit: (code) => exits.push(code),
  });
  app.start();
  return app;
}

test("首次 Ctrl+C 只提示，不退出", () => {
  const exits: number[] = [];
  const app = newApp(() => 1000, exits);
  pressCtrlC(app);
  assert.deepEqual(exits, []);
  assert.ok(app.state.local.some((line) => line.text.includes("再按一次")));
  app.dispose({ exit: false });
});

test("窗口内第二次 Ctrl+C 打开退出确认面板（不直接退出）", () => {
  const restoreEnv = clearRestartEnv();
  const exits: number[] = [];
  let now = 1000;
  const app = newApp(() => now, exits);
  try {
    pressCtrlC(app);
    now = 1200;
    pressCtrlC(app);
    assert.deepEqual(exits, []);
    assert.equal(app.state.question?.id, EXIT_CONFIRM_PANEL_ID);
    assert.equal(
      app.state.question?.items[0]?.options.length,
      3,
      "无交接文件时三选项",
    );
  } finally {
    app.dispose({ exit: false });
    restoreEnv();
  }
});

test("确认面板选「退出 dsh」→ close + exit(0)", () => {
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
  // 数字键标记第 2 项（退出 dsh），Enter 提交
  app.handleKey({ name: "2", ctrl: false, meta: false, shift: false });
  app.handleKey({ name: "enter", ctrl: false, meta: false, shift: false });
  assert.deepEqual(exits, [0]);
  assert.equal(renderer.closeCalls.length, 1);
});

test("确认面板选「取消」留在 TUI", () => {
  const exits: number[] = [];
  let now = 1000;
  const app = newApp(() => now, exits);
  pressCtrlC(app);
  now = 1200;
  pressCtrlC(app);
  app.handleKey({ name: "1", ctrl: false, meta: false, shift: false });
  app.handleKey({ name: "enter", ctrl: false, meta: false, shift: false });
  assert.deepEqual(exits, []);
  assert.equal(app.state.question, null);
  app.dispose({ exit: false });
});

test("超出窗口后重按只重新计时", () => {
  const exits: number[] = [];
  let now = 1000;
  const app = newApp(() => now, exits);
  pressCtrlC(app);
  now = 9000;
  pressCtrlC(app);
  assert.deepEqual(exits, []);
  assert.equal(app.state.question, null, "超窗只提示，不开面板");
  app.dispose({ exit: false });
});

test("Ctrl+D 在输入区非空时不开面板；空输入且空闲时打开确认面板", () => {
  const exits: number[] = [];
  const app = newApp(() => 1000, exits);
  app.handleKey({ name: "a", ctrl: false, meta: false, shift: false });
  app.handleKey({ name: "d", ctrl: true, meta: false, shift: false });
  assert.equal(app.state.question === null, true, "有内容时只提示");
  app.handleKey({ name: "escape", ctrl: false, meta: false, shift: false });
  // 输入区仍有内容（Esc 不清输入），手工清空后再按
  app.dispatch({ type: "input", text: "", cursor: 0 });
  app.handleKey({ name: "d", ctrl: true, meta: false, shift: false });
  assert.equal(app.state.question?.id, EXIT_CONFIRM_PANEL_ID);
  app.dispose({ exit: false });
});
