// TUI/tests/app-theme.test.ts — 主题接线：启动解析链、配置回退内置、/theme 本地命令
//
// 覆盖：
//  1. `resolveStartupThemes`：`tui.config.json` 的 theme 段 → 调色板注册表；缺配置回内置快照；
//     内联 `palettes.<id>` 覆盖内置（启动解析那条链真的接上了）。
//  2. 中性夹具：`TUI/tui.config.json` 不含任何机器路径（不出现 `~` / 绝对路径 / 家目录）。
//  3. `/theme` 与 `/theme <id>`：切状态 + `renderer.setTheme(id)` + 强制整帧重绘；
//     非法参数只出用法提示；未知 slash 命令 fail-close（不再把该行发给宿主 agent）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { resolveStartupThemes } from "../src/main.ts";
import { THEMES } from "../src/renderer/theme.ts";
import { createTestApp } from "./helpers/appHarness.ts";

const TUI_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** 逐条敲入一行文本（可打印字符走与真机同一编辑路径）。 */
function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

test("resolveStartupThemes：默认夹具的 theme 段（paletteDir 禁用文件查找）→ 内置兜底快照", () => {
  const resolved = resolveStartupThemes();
  assert.deepEqual(resolved.themes.dark, THEMES.dark);
  assert.deepEqual(resolved.themes.light, THEMES.light);
  assert.equal(resolved.active, "dark");
  assert.deepEqual(resolved.warnings, []);
});

test("resolveStartupThemes：内联 palettes.<id> 覆盖内置，未覆盖字段仍取内置", () => {
  const resolved = resolveStartupThemes({
    theme: {
      active: "light",
      paletteDir: "",
      palettes: { dark: { background: "#010203" } },
    },
  });
  assert.equal(resolved.active, "light");
  assert.equal(resolved.themes.dark.background, "#010203", "内联背景生效");
  assert.deepEqual(
    [...resolved.themes.dark.ansi],
    [...THEMES.dark.ansi],
    "未内联的 ansi 槽位回内置",
  );
  assert.deepEqual(resolved.themes.light, THEMES.light);
});

test("resolveStartupThemes：theme 段缺省（空配置）→ 内置主题，active 回落 dark", () => {
  const resolved = resolveStartupThemes({});
  assert.deepEqual(resolved.themes.dark, THEMES.dark);
  assert.equal(resolved.active, "dark");
});

test("中性夹具：tui.config.json 不含机器路径（无 ~ / 绝对路径 / 家目录）", () => {
  const raw = readFileSync(join(TUI_ROOT, "tui.config.json"), "utf8");
  const parsed: unknown = JSON.parse(raw);
  const paths: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === "string") {
      paths.push(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (value !== null && typeof value === "object") {
      for (const item of Object.values(value)) walk(item);
    }
  };
  walk(parsed);
  const home = homedir();
  for (const value of paths) {
    assert.ok(!value.startsWith("~"), `夹具不得含 ~ 路径：${value}`);
    assert.ok(!value.startsWith("/"), `夹具不得含绝对路径：${value}`);
    assert.ok(
      home === "" || !value.includes(home),
      `夹具不得含家目录：${value}`,
    );
  }
});

test("App 启动：初始主题取自配置（非 dark 时首帧前同步给渲染器）", () => {
  const { app, renderer } = createTestApp({ themeId: "light" });
  assert.equal(app.state.themeId, "light");
  assert.equal(renderer.themeIds[0], "light", "启动即同步主题");
  app.dispose({ exit: false });
});

test("/theme 无参：dark → light 互切，调 setTheme 并强制整帧重绘", () => {
  const { app, renderer, press, flush } = createTestApp();
  const before = renderer.frames.length;
  typeLine(press, "/theme");
  press("enter");
  assert.equal(app.state.themeId, "light");
  assert.deepEqual(renderer.themeIds, ["dark", "light"]);
  assert.ok(
    renderer.frames.slice(before).some((frame) => frame.refresh),
    "切主题后应有整帧重绘（帧缓存失效）",
  );
  assert.equal(app.state.inputText, "", "命令执行后输入区清空");
  // slash 模式的输入历史记提示符口径文本（不含前导 `/`，与旧代一致）
  assert.equal(app.state.inputHistory.at(-1)?.text, "theme");
  void flush();
  app.dispose({ exit: false });
});

test("/theme light：显式主题直取；再敲 /theme toggle 回 dark", () => {
  const { app, renderer, press } = createTestApp();
  typeLine(press, "/theme light");
  press("enter");
  assert.equal(app.state.themeId, "light");
  typeLine(press, "/theme toggle");
  press("enter");
  assert.equal(app.state.themeId, "dark");
  assert.deepEqual(renderer.themeIds, ["dark", "light", "dark"]);
  app.dispose({ exit: false });
});

test("/theme <非法参数>：只出用法提示，不改主题、不发消息", () => {
  const { app, agent, press } = createTestApp();
  typeLine(press, "/theme neon");
  press("enter");
  assert.equal(app.state.themeId, "dark");
  assert.equal(agent.messages.length, 0);
  assert.ok(
    app.state.local.some((line) => line.text.includes("主题用法")),
    "应有用法提示",
  );
  app.dispose({ exit: false });
});

test("未知 slash 命令 fail-close：只提示未知命令，绝不发给宿主 agent", async () => {
  const { app, agent, press, flush } = createTestApp();
  typeLine(press, "/nosuchcommand");
  press("enter");
  await flush();
  assert.equal(agent.messages.length, 0, "slash 行不得当用户消息发出");
  assert.equal(app.state.themeId, "dark");
  assert.ok(
    app.state.local.some((line) => line.text.includes("未知命令")),
    "应有未知命令提示",
  );
  app.dispose({ exit: false });
});
