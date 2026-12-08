// TUI/tests/app-commands.test.ts — 命令面（7b-2）：本地界面命令、slash 路由、命令登记
//
// 覆盖：
//  1. `/help`：按键表 + 命令行进会话区 notice，且不发给模型；
//  2. `/quit`：走收尾 + exit(0)；
//  3. `/clear`：会话区缓冲与节缓存同源清空；
//  4. `/collapse`：无参两类切换（详略两态）与按类设置；
//  5. `/verbose`：think/tool/step 三档与 `[类别] on|off` 形态；
//  6. slash 路由三段：本地命中即本地（不碰宿主命令表）；未命中交宿主命令表并按回执提示；
//     宿主侧也未命中 / 服务不可用 → 未知命令（fail-close，不发模型）；
//  7. `cCommand` 登记：本地界面命令登记进去，`completions()` 投影进补全候选。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import {
  ACTIVITY_COMPACT_DEFAULT,
  ACTIVITY_SHOW_DEFAULT,
} from "../src/app/state.ts";

/** 逐条敲入一行文本（走与真机同一编辑路径）。 */
function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

/** 等 slash 派发与宿主回执落地（真实定时器：异步派发不在微任务里完成）。 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

/** 假 cCommand：记录登记项，并给一份固定补全投影。 */
function fakeCCommand(): {
  read: () => unknown;
  registered: { name: string }[];
} {
  const registered: { name: string }[] = [];
  return {
    registered,
    read: () => ({
      register: (spec: { name: string }) => {
        registered.push(spec);
        return () => {};
      },
      completions: () => [
        { name: "model", description: "切换模型", params: [], subcommands: [] },
      ],
    }),
  };
}

/** 假宿主命令表：记录调用并按给定回执返回。 */
function fakeCommands(handler: (line: string) => unknown): {
  read: () => unknown;
  lines: string[];
} {
  const lines: string[] = [];
  return {
    lines,
    read: () => ({
      execute: (_agent: unknown, line: string) => {
        lines.push(line);
        return Promise.resolve(handler(line));
      },
    }),
  };
}

test("/help：按键表与命令行进会话区 notice，且不发模型", async () => {
  const { app, agent, press, contentText, flush } = createTestApp();
  typeLine(press, "/help");
  press("enter");
  await flush();
  await settle();
  assert.equal(agent.messages.length, 0, "命令不进模型");
  const content = contentText();
  assert.ok(content.includes("按键："), "有按键段");
  assert.ok(content.includes("/help"), "有命令行");
  assert.ok(content.includes("/theme"), "本地命令表已列出");
  app.dispose({ exit: false });
});

test("/help：cCommand 的宿主命令候选也列进命令表", async () => {
  const ccommand = fakeCCommand();
  const { app, press, contentText, flush } = createTestApp({
    cCommand: ccommand.read,
  });
  typeLine(press, "/help");
  press("enter");
  await flush();
  await settle();
  assert.ok(contentText().includes("/model"), "宿主登记的命令也在 /help 里");
  app.dispose({ exit: false });
});

test("/quit：收尾后按退出码 0 退出进程", () => {
  const codes: number[] = [];
  const { app, press } = createTestApp({ exit: (code) => codes.push(code) });
  typeLine(press, "/quit");
  press("enter");
  assert.deepEqual(codes, [0]);
  app.dispose({ exit: false });
});

test("/clear：会话区缓冲与节缓存同源清空，上下文不动", async () => {
  const { app, press, contentText, flush } = createTestApp();
  typeLine(press, "你好");
  press("enter");
  await flush();
  await settle();
  assert.ok(contentText().includes("你好"));
  typeLine(press, "/clear");
  press("enter");
  await flush();
  await settle();
  const content = contentText();
  assert.ok(!content.includes("你好"), "旧正文已从节缓存清掉");
  assert.ok(content.includes("会话区已清空"), "清空提示落进会话区");
  assert.equal(
    app.state.local.every((line) => line.kind === "notice"),
    true,
    "缓冲里只剩命令提示行",
  );
  app.dispose({ exit: false });
});

test("/collapse 无参：两类整体切换（先全压 1 行，再回完整折行）", async () => {
  const { app, press, flush } = createTestApp();
  typeLine(press, "/collapse");
  press("enter");
  await flush();
  await settle();
  assert.deepEqual(app.state.activityCompact, {
    think: true,
    tool: true,
    reply: true,
  });
  typeLine(press, "/collapse");
  press("enter");
  await flush();
  await settle();
  assert.deepEqual(app.state.activityCompact, ACTIVITY_COMPACT_DEFAULT);
  app.dispose({ exit: false });
});

test("/collapse <类别> on|off：逐类设置，非法参数只给用法", async () => {
  const { app, press, flush } = createTestApp();
  typeLine(press, "/collapse think on");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.activityCompact.think, true);
  assert.equal(app.state.activityCompact.tool, false);
  typeLine(press, "/collapse bogus");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.activityCompact.think, true, "非法参数不改状态");
  assert.ok(
    app.state.local.some((line) => line.text.includes("用法：/collapse")),
    "有用法提示",
  );
  app.dispose({ exit: false });
});

test("/verbose think|tool|step：三档落显示与压缩开关", async () => {
  const { app, press, flush } = createTestApp();
  typeLine(press, "/verbose tool");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.activityShow.think, false, "tool 档去思考");
  assert.equal(app.state.activityShow.tool, true);
  assert.deepEqual(app.state.activityCompact, ACTIVITY_COMPACT_DEFAULT);

  typeLine(press, "/verbose step");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.activityShow.think, false);
  assert.equal(app.state.activityCompact.tool, true, "step 档把工具块压 1 行");

  typeLine(press, "/verbose think");
  press("enter");
  await flush();
  await settle();
  assert.deepEqual(app.state.activityShow, ACTIVITY_SHOW_DEFAULT);
  assert.deepEqual(app.state.activityCompact, ACTIVITY_COMPACT_DEFAULT);
  app.dispose({ exit: false });
});

test("/verbose <类别> on|off：逐类显示开关", async () => {
  const { app, press, flush } = createTestApp();
  typeLine(press, "/verbose reply off");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.activityShow.reply, false);
  assert.equal(app.state.activityShow.tool, true);
  app.dispose({ exit: false });
});

test("slash 路由：本地命令不碰宿主命令表", async () => {
  const host = fakeCommands(() => ({
    commandId: "c1",
    result: { kind: "success", text: "不该到这里" },
  }));
  const { app, press, flush } = createTestApp({ commands: host.read });
  typeLine(press, "/theme light");
  press("enter");
  await flush();
  await settle();
  assert.equal(host.lines.length, 0, "本地命中即返回");
  assert.equal(app.state.themeId, "light");
  app.dispose({ exit: false });
});

test("slash 路由：未命中本地 → 交宿主命令表，回执文本进 notice", async () => {
  const host = fakeCommands((line) => ({
    commandId: "c2",
    result: { kind: "success", text: `宿主已执行 ${line}` },
  }));
  const { app, agent, press, flush } = createTestApp({ commands: host.read });
  typeLine(press, "/whatever 参数");
  press("enter");
  await flush();
  await settle();
  assert.deepEqual(host.lines, ["/whatever 参数"]);
  assert.equal(agent.messages.length, 0, "命令不进模型");
  assert.ok(
    app.state.local.some((line) => line.text.includes("宿主已执行")),
    "回执进提示",
  );
  assert.equal(app.state.inputStatus, "success");
  app.dispose({ exit: false });
});

test("slash 路由：宿主回执 error → 失败色提示", async () => {
  const host = fakeCommands(() => ({
    commandId: "c3",
    result: { kind: "error", text: "参数不合法" },
  }));
  const { app, press, flush } = createTestApp({ commands: host.read });
  typeLine(press, "/whatever 空");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.inputStatus, "failure");
  assert.ok(app.state.local.some((line) => line.text.includes("参数不合法")));
  app.dispose({ exit: false });
});

test("slash 路由：宿主侧未解析 / 服务不可用 → 未知命令 fail-close", async () => {
  const unresolved = fakeCommands(() => undefined);
  const first = createTestApp({ commands: unresolved.read });
  typeLine(first.press, "/whatever x");
  first.press("enter");
  await first.flush();
  await settle();
  assert.equal(first.agent.messages.length, 0);
  assert.ok(
    first.app.state.local.some((line) => line.text.includes("未知命令")),
  );
  assert.equal(first.app.state.inputStatus, "failure");
  first.app.dispose({ exit: false });

  const second = createTestApp();
  typeLine(second.press, "/whatever");
  second.press("enter");
  await second.flush();
  await settle();
  assert.equal(second.agent.messages.length, 0, "无命令表也不发模型");
  assert.ok(
    second.app.state.local.some((line) => line.text.includes("未知命令")),
  );
  second.app.dispose({ exit: false });
});

test("cCommand 登记：本地界面命令全部登记，投影进补全候选", async () => {
  const ccommand = fakeCCommand();
  const { app, press } = createTestApp({ cCommand: ccommand.read });
  // 别名（cls / exit / thinking / usage / context）只在 TUI 内可用，不登记进 cCommand
  assert.deepEqual(ccommand.registered.map((spec) => spec.name).sort(), [
    "agents",
    "cleanquit",
    "clear",
    "collapse",
    "continue",
    "copy",
    "detect-char-width",
    "effort",
    "files",
    "guard",
    "help",
    "init",
    "jobs",
    "memory",
    "model",
    "new",
    "permission",
    "policy",
    "provider",
    "quit",
    "rename",
    "restart",
    "search",
    "session",
    "skills",
    "stats",
    "symbol-unify",
    "task",
    "theme",
    "tools",
    "verbose",
  ]);
  typeLine(press, "/");
  const completion = app.state.completion;
  assert.equal(completion?.kind, "command");
  const names =
    completion?.kind === "command"
      ? completion.items.map((item) => item.name)
      : [];
  assert.ok(names.includes("help"), "本地命令在候选里");
  assert.ok(names.includes("model"), "宿主登记的命令也在候选里");
  app.dispose({ exit: false });
});
