// TUI/tests/settings-fork.test.ts — /fork、/clean、/memory 转发与列表面板提示语义
//
// 覆盖：/fork 经 sessions.fork 成功/错误码映射/服务缺失；/clean 等价 /cleanquit；
// `/memory <子命令>` 交宿主 c-memory 命令（无参才开本地面板）；/agents /jobs 提示行语义。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import { commandPanelHint } from "../src/app/layout/hints.ts";
import { EXIT_CONFIRM_PANEL_ID } from "../src/app/adapter/exit-guards.ts";

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

test("/fork：成功提示新会话 id 与 /session 指引", async () => {
  const calls: string[] = [];
  const { app, press, contentText, flush } = createTestApp({
    sessions: () => ({
      get: () => undefined,
      fork: (id: string) => {
        calls.push(id);
        return { id: "child-s9" };
      },
    }),
  });
  typeLine(press, "/fork");
  press("enter");
  await settle();
  await flush();
  assert.deepEqual(calls, ["session-1"]);
  const text = contentText();
  assert.match(text, /已分叉新会话 child-s9/);
  assert.match(text, /可用 \/session 查看或切换/);
  app.dispose({ exit: false });
});

test("/fork：宿主错误码映射中文；服务缺失只 warn", async () => {
  const err = createTestApp({
    sessions: () => ({
      get: () => undefined,
      fork: () => {
        throw Object.assign(new Error("x"), { code: "OPEN_TURN" });
      },
    }),
  });
  typeLine(err.press, "/fork");
  err.press("enter");
  await settle();
  await err.flush();
  assert.match(err.contentText(), /分叉失败：上一回合未闭合，无法分叉/);
  err.app.dispose({ exit: false });

  const missing = createTestApp();
  typeLine(missing.press, "/fork");
  missing.press("enter");
  await settle();
  await missing.flush();
  assert.match(missing.contentText(), /sessions 服务不可用/);
  missing.app.dispose({ exit: false });
});

test("/clean：等价 /cleanquit，打开退出确认面板而不直接退出", async () => {
  const exits: number[] = [];
  const { app, press, flush } = createTestApp({
    exit: (code) => exits.push(code),
  });
  typeLine(press, "/clean");
  press("enter");
  await settle();
  await flush();
  assert.equal(app.state.question?.id, EXIT_CONFIRM_PANEL_ID);
  assert.deepEqual(exits, []);
  app.dispose({ exit: false });
});

test("/memory：带参转发宿主 c-memory 命令；无参开本地面板", async () => {
  const hostLines: string[] = [];
  const commands = {
    execute: (_agent: unknown, line: string) => {
      hostLines.push(line);
      return Promise.resolve({
        result: { kind: "success", text: "记忆检索命中 2 条" },
      });
    },
  };
  const { app, press, contentText, flush } = createTestApp({
    commands: () => commands,
    cMemory: () => ({
      read: () => [{ key: "k1", level: "P", category: "c", text: "正文" }],
    }),
  });
  typeLine(press, "/memory search 风格");
  press("enter");
  await settle();
  await flush();
  assert.deepEqual(hostLines, ["/memory search 风格"]);
  assert.match(contentText(), /记忆检索命中 2 条/);

  typeLine(press, "/memory");
  press("enter");
  await settle();
  await flush();
  assert.equal(app.state.commandPanel?.kind, "search");
  app.dispose({ exit: false });
});

test("列表面板提示：/agents 详情、/jobs 取消、全部列表支持 r 刷新", () => {
  const agents = commandPanelHint("agents");
  assert.match(agents, /\[Enter\]详情/);
  assert.doesNotMatch(agents, /中断/);
  const jobs = commandPanelHint("jobs");
  assert.match(jobs, /\[Enter\]取消/);
  assert.match(jobs, /\[r\]刷新/);
  assert.match(commandPanelHint("tools"), /\[r\]刷新/);
  assert.match(commandPanelHint("task"), /\[空格\]展开\/折叠/);
  assert.doesNotMatch(commandPanelHint("workflows"), /刷新|Enter/u);
});
