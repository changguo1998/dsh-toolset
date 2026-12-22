// TUI/tests/exit-flow.test.ts — 退出链（清理并退出 / 空会话清理 / 超时 / 初始句柄托管）
//
// 覆盖：#2/#3/#5/#6/#8 相关行为——Ctrl+D 确认面板「清理并退出」删本会话后退出、
// 初始句柄由 App 释放、退出空会话清理进度与结果提示、清理超时兜底、清理失败提示。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestApp } from "./helpers/appHarness.ts";
import { EXIT_CONFIRM_PANEL_ID } from "../src/app/adapter/exit-guards.ts";

function settle(ms = 10): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

function makeRoot(): { root: string; sessionDir: string; emptyDir: string } {
  const root = mkdtempSync(join(tmpdir(), "tui-exit-"));
  const sessionDir = join(root, "proj", "session-1");
  const emptyDir = join(root, "proj", "empty-1");
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(join(sessionDir, "session.v3.jsonl.zstd"), "x");
  return { root, sessionDir, emptyDir };
}

test("初始句柄归 App 托管：dispose 时释放一次", () => {
  let disposed = 0;
  const { app } = createTestApp({
    initialHandle: {
      agent: { session: { id: "session-1" } },
      dispose: () => {
        disposed += 1;
      },
    },
  });
  app.dispose({ exit: false });
  assert.equal(disposed, 1, "初始句柄释放一次");
});

test("Ctrl+D 打开退出确认面板，选「清理并退出」：删本会话目录后以 0 退出", async () => {
  const dirs = makeRoot();
  const prev = process.env["DSH_TUI_SESSION_ROOT"];
  process.env["DSH_TUI_SESSION_ROOT"] = dirs.root;
  try {
    const exits: number[] = [];
    const { app, press } = createTestApp({
      sessionId: "session-1",
      exit: (code) => exits.push(code),
    });
    press("d", { ctrl: true });
    await settle();
    assert.equal(app.state.question?.id, EXIT_CONFIRM_PANEL_ID);
    // 选项：取消（0）/ 退出（1）/ 清理并退出（2）→ 下移两次后 Enter
    press("down");
    press("down");
    press("enter");
    await settle(20);
    assert.deepEqual(exits, [0]);
    assert.equal(existsSync(dirs.sessionDir), false, "本会话目录已删除");
    assert.equal(existsSync(dirs.emptyDir), false, "其它空会话未误删");
    app.dispose({ exit: false });
  } finally {
    if (prev === undefined) delete process.env["DSH_TUI_SESSION_ROOT"];
    else process.env["DSH_TUI_SESSION_ROOT"] = prev;
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

test("/quit：开启 autoCleanEmpty 时清理其它空会话并提示，再以 0 退出", async () => {
  const dirs = makeRoot();
  const prev = process.env["DSH_TUI_SESSION_ROOT"];
  process.env["DSH_TUI_SESSION_ROOT"] = dirs.root;
  let includeEmpty = false;
  const query = {
    listSessions: async () => [
      {
        header: { id: "session-1", createdAt: 1, cwd: process.cwd() },
        live: true,
        persisted: true,
      },
      ...(includeEmpty
        ? [
            {
              header: { id: "empty-1", createdAt: 2, cwd: process.cwd() },
              live: false,
              persisted: true,
            },
          ]
        : []),
    ],
    readSurface: async () => ({ events: [] }),
    readSession: async () => ({ events: [] }),
  };
  try {
    const exits: number[] = [];
    const { app, press, contentText, flush } = createTestApp({
      sessionId: "session-1",
      autoCleanEmpty: true,
      sessionQuery: () => query,
      exit: (code) => exits.push(code),
    });
    await flush();
    await settle();
    // 启动清理已跑过；此时再准备空会话目录，验证退出路径
    mkdirSync(dirs.emptyDir, { recursive: true });
    includeEmpty = true;
    typeLine(press, "/quit");
    press("enter");
    await settle(30);
    assert.deepEqual(exits, [0]);
    assert.equal(existsSync(dirs.emptyDir), false, "空会话目录已清理");
    assert.match(contentText(), /正在清理 1 个空会话/);
    assert.match(contentText(), /已自动清理 1 个空会话/);
    app.dispose({ exit: false });
  } finally {
    if (prev === undefined) delete process.env["DSH_TUI_SESSION_ROOT"];
    else process.env["DSH_TUI_SESSION_ROOT"] = prev;
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

test("/quit：清理失败（目录不存在）给 error 提示后仍退出", async () => {
  const dirs = makeRoot();
  const prev = process.env["DSH_TUI_SESSION_ROOT"];
  process.env["DSH_TUI_SESSION_ROOT"] = dirs.root;
  let includeEmpty = false;
  const query = {
    listSessions: async () => [
      {
        header: { id: "session-1", createdAt: 1, cwd: process.cwd() },
        live: true,
        persisted: true,
      },
      ...(includeEmpty
        ? [
            {
              header: { id: "empty-1", createdAt: 2, cwd: process.cwd() },
              live: false,
              persisted: true,
            },
          ]
        : []),
    ],
    readSurface: async () => ({ events: [] }),
    readSession: async () => ({ events: [] }),
  };
  try {
    const exits: number[] = [];
    const { app, press, contentText, flush } = createTestApp({
      sessionId: "session-1",
      autoCleanEmpty: true,
      sessionQuery: () => query,
      exit: (code) => exits.push(code),
    });
    await flush();
    await settle();
    includeEmpty = true; // 不创建 emptyDir → deleteSessionDir 失败
    typeLine(press, "/quit");
    press("enter");
    await settle(30);
    assert.deepEqual(exits, [0]);
    assert.match(contentText(), /清理空会话失败：1 个删除未生效/);
    app.dispose({ exit: false });
  } finally {
    if (prev === undefined) delete process.env["DSH_TUI_SESSION_ROOT"];
    else process.env["DSH_TUI_SESSION_ROOT"] = prev;
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

test("/quit：清理超时（cleanTimeoutMs 到点）给 warn 并放弃等待退出", async () => {
  const query = {
    listSessions: async () => [
      {
        header: { id: "session-1", createdAt: 1, cwd: process.cwd() },
        live: true,
        persisted: true,
      },
      {
        header: { id: "slow-1", createdAt: 2, cwd: process.cwd() },
        live: false,
        persisted: true,
      },
    ],
    readSurface: async () => {
      await settle(80);
      return { events: [] };
    },
  };
  const exits: number[] = [];
  const { app, press, contentText, flush } = createTestApp({
    sessionId: "session-1",
    autoCleanEmpty: true,
    sessionQuery: () => query,
    cleanTimeoutMs: 2,
    exit: (code) => exits.push(code),
  });
  await flush();
  typeLine(press, "/quit");
  press("enter");
  await settle(40);
  assert.deepEqual(exits, [0]);
  assert.match(contentText(), /清理空会话超时，放弃等待/);
  app.dispose({ exit: false });
});
