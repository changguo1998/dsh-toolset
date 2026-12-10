// TUI/tests/app-completion.test.ts — 输入补全（7b-2）：命令补全键位与 `@` 文件提及
//
// 覆盖：
//  1. 命令补全：`/` 打开候选 → Tab 接受（补尾随空格）、↑/↓ 移动焦点且不滚动回合区、
//     Esc 只收起候选（不清输入、不打断）；
//  2. 候选来源合并：本地命令目录 + `cCommand.completions()` 投影（`state.registryCommands`）；
//  3. `@` 提及：服务挂载时按活动 token 去抖取候选、Tab 就地插入提及；服务缺失时整特性关闭
//     （`@` 按普通字符输入，不产生候选）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";

/** 逐条敲入一行文本（走与真机同一编辑路径）。 */
function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

/** 等去抖窗口（真实定时器；用例把窗口压到 1ms）。 */
function tick(ms = 20): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 假 fileReferences：按查询拼两条候选（文件 + 目录）。 */
function fakeFileReferences(): { read: () => unknown; queries: string[] } {
  const queries: string[] = [];
  return {
    queries,
    read: () => ({
      list: (_agent: unknown, query: string) => {
        queries.push(query);
        return Promise.resolve([
          { path: `${query}/a.ts`, kind: "file" },
          { path: query === "" ? "src" : query, kind: "directory" },
        ]);
      },
    }),
  };
}

/** 假 cCommand：只给补全投影（无登记）。 */
function fakeCCommand(): { read: () => unknown } {
  return {
    read: () => ({
      register: () => () => {},
      completions: () => [
        { name: "model", description: "切换模型", params: [], subcommands: [] },
        { name: "memory", description: "知识库", params: [], subcommands: [] },
      ],
    }),
  };
}

test("命令补全：`/` 打开候选，Tab 接受并补尾随空格", () => {
  const { app, press } = createTestApp();
  typeLine(press, "/");
  assert.equal(app.state.inputMode, "slash", "`/` 只切模式，不写入输入区");
  assert.equal(app.state.inputText, "");
  const completion = app.state.completion;
  assert.equal(completion?.kind, "command");
  const first =
    completion?.kind === "command" ? completion.items[0]?.name : undefined;
  assert.ok(first !== undefined, "有默认候选");
  press("tab");
  // slash 模式下输入区不带前导 `/`（提交时才补），故接受候选也只写命令名
  assert.equal(app.state.inputText, `${first} `);
  assert.equal(app.state.inputCursor, app.state.inputText.length);
  // 写入后输入已不是命令 token → 候选自动收起
  assert.equal(app.state.completion, null);
  app.dispose({ exit: false });
});

test("命令补全：↑/↓ 只在候选间移动（不滚动回合区）", () => {
  const { app, press } = createTestApp();
  typeLine(press, "/");
  const before = app.state.completion;
  assert.equal(before?.index, 0);
  press("down");
  assert.equal(app.state.completion?.index, 1);
  press("up");
  assert.equal(app.state.completion?.index, 0);
  // 夹在可视候选范围内：连续上移不会越界
  press("up");
  assert.equal(app.state.completion?.index, 0);
  assert.equal(app.state.activityScroll, 0, "回合区滚动未被补全劫持");
  app.dispose({ exit: false });
});

test("命令补全：Esc 只收起候选，不丢输入", () => {
  const { app, press } = createTestApp();
  typeLine(press, "/th");
  assert.equal(app.state.completion?.kind, "command");
  press("escape");
  assert.equal(app.state.completion, null);
  assert.equal(app.state.inputText, "th", "输入保留（slash 模式不含前导 /）");
  app.dispose({ exit: false });
});

test("候选来源合并：cCommand.completions 投影进 registryCommands 并参与补全", () => {
  const ccommand = fakeCCommand();
  const { app, press } = createTestApp({ cCommand: ccommand.read });
  assert.deepEqual(app.state.registryCommands.map((item) => item.name).sort(), [
    "memory",
    "model",
  ]);
  typeLine(press, "/m");
  const completion = app.state.completion;
  assert.equal(completion?.kind, "command");
  const names =
    completion?.kind === "command"
      ? completion.items.map((item) => item.name)
      : [];
  assert.deepEqual(
    names,
    ["model", "memory"],
    "同名不重复、短名（更贴近输入）优先",
  );
  app.dispose({ exit: false });
});

test("候选来源合并：宿主命令表 list 的原生命令并入 registryCommands 与补全", () => {
  const ccommand = fakeCCommand();
  const commands = {
    read: () => ({
      execute: () => undefined,
      list: () => [
        { name: "compact", description: "Compact older conversation history" },
        { name: "model", description: "宿主同名项" },
      ],
    }),
  };
  const { app, press } = createTestApp({
    cCommand: ccommand.read,
    commands: commands.read,
  });
  const described = new Map(
    app.state.registryCommands.map((item) => [item.name, item.desc]),
  );
  assert.deepEqual([...described.keys()].sort(), [
    "compact",
    "memory",
    "model",
  ]);
  assert.equal(
    described.get("compact"),
    "Compact older conversation history",
    "宿主原生命令带宿主描述进目录",
  );
  assert.equal(described.get("model"), "切换模型", "同名只留先到的插件项");
  typeLine(press, "/com");
  const completion = app.state.completion;
  assert.equal(completion?.kind, "command");
  const names =
    completion?.kind === "command"
      ? completion.items.map((item) => item.name)
      : [];
  assert.ok(names.includes("compact"), "补全候选里能看到 /compact");
  app.dispose({ exit: false });
});

test("候选来源合并：宿主命令表 list 抛错只告警，插件目录照常生效", () => {
  const ccommand = fakeCCommand();
  const commands = {
    read: () => ({
      execute: () => undefined,
      list: () => {
        throw new Error("list boom");
      },
    }),
  };
  const { app } = createTestApp({
    cCommand: ccommand.read,
    commands: commands.read,
  });
  assert.deepEqual(app.state.registryCommands.map((item) => item.name).sort(), [
    "memory",
    "model",
  ]);
  app.dispose({ exit: false });
});

test("`@` 提及：服务挂载时按活动 token 去抖取候选并回填", async () => {
  const files = fakeFileReferences();
  const { app, press } = createTestApp({
    fileReferences: files.read,
    mentionDebounceMs: 1,
  });
  assert.equal(app.state.fileMentionAvailable, true);
  press("@");
  typeLine(press, "src");
  // 首帧只有 token（异步候选尚未到）
  const pending = app.state.completion;
  assert.equal(pending?.kind, "file");
  await tick();
  const filled = app.state.completion;
  assert.equal(filled?.kind, "file");
  const items = filled?.kind === "file" ? filled.items : [];
  assert.equal(items.length, 2);
  assert.deepEqual(files.queries.at(-1), "src", "按 token 查询文本");
  app.dispose({ exit: false });
});

test("`@` 提及：Tab 按 token 就地插入（尾部保留正文、文件补空格）", async () => {
  const files = fakeFileReferences();
  const { app, press } = createTestApp({
    fileReferences: files.read,
    mentionDebounceMs: 1,
  });
  typeLine(press, "看 ");
  press("@");
  typeLine(press, "src");
  await tick();
  press("tab");
  assert.equal(app.state.inputText, "看 @src/a.ts ");
  assert.equal(app.state.completion, null, "插入后 token 变化，面板收起");
  app.dispose({ exit: false });
});

test("`@` 提及：服务缺失时整特性关闭（`@` 按普通字符输入，无候选）", async () => {
  const { app, press } = createTestApp();
  assert.equal(app.state.fileMentionAvailable, false);
  press("@");
  typeLine(press, "src");
  assert.equal(app.state.inputText, "@src");
  assert.equal(app.state.completion, null);
  app.dispose({ exit: false });
});

test("`@` 提及：token 变化才重发（同一 token 的重绘不重复查询）", async () => {
  const files = fakeFileReferences();
  const { app, press } = createTestApp({
    fileReferences: files.read,
    mentionDebounceMs: 1,
  });
  press("@");
  typeLine(press, "src");
  await tick();
  const count = files.queries.length;
  // 无变化的动作（状态行节拍等）不该重发同一 token 的查询
  app.dispatch({ type: "status", status: { time: "12:00:00" } });
  await tick();
  assert.equal(files.queries.length, count);
  app.dispose({ exit: false });
});
