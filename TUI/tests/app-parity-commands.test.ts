// TUI/tests/app-parity-commands.test.ts — 旧代对齐（批次 A）：别名与新增命令
//
// 覆盖：`/cls` `/exit` `/thinking` 三个旧代别名路由到主体命令；`/symbol-unify` 开关与非法参数；
// `/copy` 无回复时的提示；`/init` 已有 AGENTS.md 时跳过；`/model` 带参且目录不可用时的提示。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import { routeSlashCommand } from "../src/app/commands.ts";

/** 逐条敲入一行文本（走与真机同一编辑路径）。 */
function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

/** 等 slash 派发与宿主回执落地。 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

test("旧代别名路由到主体命令", () => {
  assert.equal(routeSlashCommand("cls"), "clear");
  assert.equal(routeSlashCommand("exit"), "quit");
  assert.equal(routeSlashCommand("thinking"), "effort");
});

test("/cls 清会话区缓冲（与 /clear 同路）", async () => {
  const { app, press, contentText } = createTestApp();
  typeLine(press, "/cls");
  press("enter");
  await settle();
  assert.doesNotMatch(contentText(), /未知命令/);
  app.dispose({ exit: false });
});

test("/exit 走收尾并退出（exit 码 0）", async () => {
  const exits: number[] = [];
  const { press } = createTestApp({ exit: (code) => exits.push(code) });
  typeLine(press, "/exit");
  press("enter");
  await settle();
  assert.deepEqual(exits, [0]);
});

test("/thinking 路由到 /effort（目录不可用时只提示不开面板）", async () => {
  const { app, press } = createTestApp();
  typeLine(press, "/thinking");
  press("enter");
  await settle();
  // 测试宿主没有 llm 服务 → 面板不开，命令仍被识别（不是「未知命令」）
  assert.equal(app.state.picker, null);
  app.dispose({ exit: false });
});

test("/symbol-unify 无参切换、带参与非法参数", async () => {
  const { app, press } = createTestApp();
  const before = app.state.symbolUnify;
  typeLine(press, "/symbol-unify");
  press("enter");
  await settle();
  assert.equal(app.state.symbolUnify, !before, "无参即切换");

  typeLine(press, "/symbol-unify on");
  press("enter");
  await settle();
  assert.equal(app.state.symbolUnify, true);

  typeLine(press, "/symbol-unify maybe");
  press("enter");
  await settle();
  assert.equal(app.state.symbolUnify, true, "非法参数不改状态");
  app.dispose({ exit: false });
});

test("/copy 无回复时只提示", async () => {
  const { app, press, contentText } = createTestApp();
  typeLine(press, "/copy");
  press("enter");
  await settle();
  assert.match(contentText(), /没有可复制的模型回复/);
  app.dispose({ exit: false });
});

test("/init：命令被识别（已有 AGENTS.md 时跳过，否则注入指令）", async () => {
  const { app, press, contentText, agent } = createTestApp();
  typeLine(press, "/init");
  press("enter");
  await settle();
  const text = contentText();
  assert.doesNotMatch(text, /未知命令/);
  // 已有 AGENTS.md → notice 提示跳过；否则直发 INIT_PROMPT（本地回显 `/init`）
  const sent = JSON.stringify(agent.followups.at(-1)?.content ?? "");
  assert.match(
    text.includes("AGENTS.md 已存在") ? text : sent,
    /AGENTS\.md/,
    "跳过提示或初始化指令应含 AGENTS.md",
  );
  app.dispose({ exit: false });
});

test("/model 带参：命令被识别，目录不可用时只提示", async () => {
  const { app, press, contentText } = createTestApp();
  typeLine(press, "/model a/b");
  press("enter");
  await settle();
  assert.doesNotMatch(contentText(), /未知命令/);
  app.dispose({ exit: false });
});
