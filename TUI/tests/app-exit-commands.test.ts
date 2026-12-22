// TUI/tests/app-exit-commands.test.ts — 退出链命令（批次 C）：/cleanquit 与 /restart
//
// 覆盖：`/cleanquit` 直接清理并退出（不弹面板）；
// `/restart` 在启动器声明交接文件时写入会话 id 并以退出码 75 退出，未声明时只提示不退出。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestApp } from "./helpers/appHarness.ts";

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

/**
 * 清空重启交接环境变量（保存原值，返回恢复函数）。
 * 带 `DSH_TUI_RESTART_FILE` / `DSH_RESTART_FILE` 时 `/restart` 会写交接文件并退出 75；
 * 本用例只验证无启动器时的提示路径，故临时隔离并在结束后恢复。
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

test("/cleanquit 直接清理并退出，不弹退出确认面板", async () => {
  const root = mkdtempSync(join(tmpdir(), "tui-cleanquit-"));
  const sessionDir = join(root, "proj", "session-1");
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(join(sessionDir, "session.v3.jsonl.zstd"), "x");
  const prev = process.env["DSH_TUI_SESSION_ROOT"];
  process.env["DSH_TUI_SESSION_ROOT"] = root;
  try {
    const exits: number[] = [];
    const { app, press } = createTestApp({
      sessionId: "session-1",
      exit: (code) => exits.push(code),
    });
    typeLine(press, "/cleanquit");
    press("enter");
    await settle();
    assert.equal(app.state.question, null, "不弹退出确认面板");
    assert.deepEqual(exits, [0]);
    assert.equal(existsSync(sessionDir), false, "本会话目录已删除");
    app.dispose({ exit: false });
  } finally {
    if (prev === undefined) delete process.env["DSH_TUI_SESSION_ROOT"];
    else process.env["DSH_TUI_SESSION_ROOT"] = prev;
    rmSync(root, { recursive: true, force: true });
  }
});

test("/restart 未声明交接文件时只提示、不退出", async () => {
  const restoreEnv = clearRestartEnv();
  const exits: number[] = [];
  const { app, press, contentText, flush } = createTestApp({
    exit: (code) => exits.push(code),
  });
  try {
    typeLine(press, "/restart");
    press("enter");
    await settle();
    await flush();
    assert.deepEqual(exits, [], "无启动器时不退出");
    assert.match(contentText(), /重启不可用/u);
    assert.match(contentText(), /DSH_TUI_RESTART_FILE/u, "提示含新主名");
    assert.match(contentText(), /DSH_RESTART_FILE/u, "提示含旧兼容名");
  } finally {
    app.dispose({ exit: false });
    restoreEnv();
  }
});

test("/restart 声明交接文件（旧名 DSH_RESTART_FILE）时写入会话 id（0600）", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tui-restart-"));
  const handoff = join(dir, "restart.txt");
  const prevNew = process.env["DSH_TUI_RESTART_FILE"];
  const prevOld = process.env["DSH_RESTART_FILE"];
  delete process.env["DSH_TUI_RESTART_FILE"];
  process.env["DSH_RESTART_FILE"] = handoff;
  try {
    const exits: number[] = [];
    const { press } = createTestApp({ exit: (code) => exits.push(code) });
    typeLine(press, "/restart");
    press("enter");
    await settle();
    assert.deepEqual(exits, [75]);
    assert.equal(readFileSync(handoff, "utf8").trim(), "session-1");
  } finally {
    if (prevNew === undefined) delete process.env["DSH_TUI_RESTART_FILE"];
    else process.env["DSH_TUI_RESTART_FILE"] = prevNew;
    if (prevOld === undefined) delete process.env["DSH_RESTART_FILE"];
    else process.env["DSH_RESTART_FILE"] = prevOld;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("/restart 声明交接文件（新名 DSH_TUI_RESTART_FILE）时写入会话 id（0600）", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tui-restart-"));
  const handoff = join(dir, "restart.txt");
  const prev = process.env["DSH_TUI_RESTART_FILE"];
  process.env["DSH_TUI_RESTART_FILE"] = handoff;
  try {
    const exits: number[] = [];
    const { press } = createTestApp({ exit: (code) => exits.push(code) });
    typeLine(press, "/restart");
    press("enter");
    await settle();
    assert.deepEqual(exits, [75]);
    assert.equal(readFileSync(handoff, "utf8").trim(), "session-1");
  } finally {
    if (prev === undefined) delete process.env["DSH_TUI_RESTART_FILE"];
    else process.env["DSH_TUI_RESTART_FILE"] = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});
