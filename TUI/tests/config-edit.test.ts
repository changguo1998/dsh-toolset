// TUI/tests/config-edit.test.ts — /config 与 /settings：纯逻辑 + App 命令面
//
// 覆盖：命令解析 / 点路径 / 值校验 / 格式化（config-edit.ts）；App 层 /config list/show/set/unset
// 与 /settings 只读展示（secret 脱敏、服务缺失与宿主拒绝文案）。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONFIG_KEY_TYPES,
  configsEqual,
  configValueKind,
  deleteConfigPath,
  formatConfigDetail,
  formatConfigEntries,
  formatConfigValue,
  parseConfigCommand,
  parseConfigKeyPath,
  parseConfigValue,
  readConfigPath,
  setConfigPath,
  validateConfigSetValue,
} from "../src/app/config-edit.ts";
import { routeSlashCommand } from "../src/app/commands.ts";
import type { ConfigEntrySummary } from "../src/app/adapter/types.ts";
import { createTestApp } from "./helpers/appHarness.ts";

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

test("routeSlashCommand：/config、/settings、/fork、/clean 均命中本地路由", () => {
  assert.equal(routeSlashCommand("config"), "config");
  assert.equal(routeSlashCommand("settings"), "settings");
  assert.equal(routeSlashCommand("fork"), "fork");
  assert.equal(routeSlashCommand("clean"), "quit-clean");
});

test("parseConfigCommand：list / show / set / unset 与各类 usage", () => {
  assert.deepEqual(parseConfigCommand("/config"), { kind: "list" });
  assert.deepEqual(parseConfigCommand("/config list"), { kind: "list" });
  assert.equal(parseConfigCommand("/config list x").kind, "usage");
  assert.deepEqual(parseConfigCommand("/config show tui"), {
    kind: "show",
    id: "tui",
  });
  assert.equal(parseConfigCommand("/config show").kind, "usage");
  assert.equal(parseConfigCommand("/config show a b").kind, "usage");
  assert.deepEqual(parseConfigCommand("/config set tui a.b=42"), {
    kind: "set",
    id: "tui",
    path: ["a", "b"],
    value: 42,
  });
  assert.equal(parseConfigCommand("/config set tui a").kind, "usage");
  assert.equal(parseConfigCommand("/config set tui =1").kind, "usage");
  assert.equal(
    parseConfigCommand("/config set tui __proto__.x=1").kind,
    "usage",
  );
  assert.deepEqual(parseConfigCommand("/config unset tui a.b"), {
    kind: "unset",
    id: "tui",
    path: ["a", "b"],
  });
  assert.equal(parseConfigCommand("/config unset tui").kind, "usage");
  assert.equal(parseConfigCommand("/config nope").kind, "usage");
});

test("parseConfigKeyPath / parseConfigValue：点路径与 JSON 优先值解析", () => {
  assert.deepEqual(parseConfigKeyPath("a.b.c"), {
    ok: true,
    path: ["a", "b", "c"],
  });
  assert.equal(parseConfigKeyPath("").ok, false);
  assert.equal(parseConfigKeyPath("a..b").ok, false);
  assert.equal(parseConfigKeyPath("constructor").ok, false);
  assert.equal(parseConfigValue("true"), true);
  assert.equal(parseConfigValue("42"), 42);
  assert.deepEqual(parseConfigValue("[1,2]"), [1, 2]);
  assert.equal(parseConfigValue("plain"), "plain");
  assert.equal(parseConfigValue(""), "");
});

test("setConfigPath / deleteConfigPath：不可变点路径编辑与拒绝", () => {
  const base = { a: { b: 1 }, scalar: 3 };
  const set = setConfigPath(base, ["a", "c"], 2);
  assert.ok(set.ok);
  assert.deepEqual(set.config, { a: { b: 1, c: 2 }, scalar: 3 });
  assert.deepEqual(base, { a: { b: 1 }, scalar: 3 }, "不改原对象");
  const bad = setConfigPath(base, ["scalar", "x"], 1);
  assert.equal(bad.ok, false);
  const del = deleteConfigPath({ a: { b: 1, c: 2 } }, ["a", "b"]);
  assert.ok(del.ok && del.changed);
  assert.deepEqual(del.config, { a: { c: 2 } });
  const miss = deleteConfigPath({ a: { b: 1 } }, ["a", "z"]);
  assert.ok(miss.ok && !miss.changed);
});

test("formatConfigEntries / formatConfigDetail / formatConfigValue", () => {
  const entries: ConfigEntrySummary[] = [
    {
      id: "tui",
      name: "@dsh-toolset/tui",
      inherited: { theme: "dark" },
      override: {},
    },
    { id: "oc", name: "", inherited: {}, override: { maxBytes: 1024 } },
  ];
  const list = formatConfigEntries(entries);
  assert.match(list, /tui/);
  assert.match(list, /override: -/u);
  assert.match(list, /maxBytes/);
  assert.match(list, /改写配置 patch/);
  assert.match(formatConfigEntries([]), /无可编辑条目/);
  const detail = formatConfigDetail(entries[0]!);
  assert.match(detail, /override/);
  assert.match(detail, /inherited/);
  assert.match(detail, /theme: "dark"/);
  assert.equal(formatConfigValue(undefined), "undefined");
});

test("validateConfigSetValue：类型表、枚举与表外既有值兜底", () => {
  assert.equal(CONFIG_KEY_TYPES["tui.messageGutter"]?.kind, "number");
  assert.equal(
    validateConfigSetValue("tui", ["messageGutter"], "6", [{}]).ok,
    false,
    "已知键期望 number",
  );
  assert.equal(
    validateConfigSetValue("tui", ["messageGutter"], 6, [{}]).ok,
    true,
  );
  assert.equal(
    validateConfigSetValue("tui", ["theme"], "solarized", [{}]).ok,
    false,
  );
  assert.equal(
    validateConfigSetValue("tui", ["theme"], "light", [{}]).ok,
    true,
  );
  assert.equal(
    validateConfigSetValue("other", ["x"], 1, [{ x: "s" }]).ok,
    false,
    "表外键按既有值类别兜底",
  );
  assert.equal(validateConfigSetValue("other", ["nv"], 1, []).ok, true);
  assert.equal(configValueKind(null), "null");
  assert.deepEqual(readConfigPath({ a: { b: 2 } }, ["a", "b"]), {
    found: true,
    value: 2,
  });
  assert.equal(readConfigPath({ a: { b: 2 } }, ["a", "z"]).found, false);
  assert.equal(configsEqual({ a: 1 }, { a: 1 }), true);
});

test("/settings：只读展示 ns：value，secret 项脱敏；服务缺失 warn", async () => {
  const settings = {
    describe: () => [
      { ns: "llm", value: { provider: "deepseek" } },
      { ns: "token", value: "secret", secrets: ["apiKey"] },
    ],
  };
  const { app, press, contentText, flush } = createTestApp({
    settings: () => settings,
  });
  typeLine(press, "/settings");
  press("enter");
  await settle();
  await flush();
  const text = contentText();
  assert.match(text, /llm：/);
  assert.match(text, /token：<redacted>/);
  assert.doesNotMatch(text, /secret/);
  app.dispose({ exit: false });

  const missing = createTestApp();
  typeLine(missing.press, "/settings");
  missing.press("enter");
  await settle();
  await missing.flush();
  assert.match(missing.contentText(), /settings 服务不可用/);
  missing.app.dispose({ exit: false });
});

test("/config list/show/set/unset 经 configEditor.edit 写入；非法值拦截；服务缺失 warn", async () => {
  let patch: Record<string, unknown> = {
    theme: "dark",
    messageGutter: 4,
  };
  const pending = async (
    _entry: unknown,
    change: (
      current: Record<string, unknown>,
      inherited: Record<string, unknown>,
    ) => Record<string, unknown>,
  ): Promise<void> => {
    patch = change({ ...patch }, { theme: "dark", messageGutter: 4 });
  };
  const configEditor = {
    entries: () => [{ options: { id: "tui", name: "@dsh-toolset/tui" } }],
    configuration: () => [
      {
        entry: { options: { id: "tui", name: "@dsh-toolset/tui" } },
        inherited: { theme: "dark", messageGutter: 4 },
        override: { ...patch },
      },
    ],
    edit: pending,
  };
  const { app, press, contentText, flush } = createTestApp({
    configEditor: () => configEditor,
  });
  const run = async (line: string): Promise<string> => {
    typeLine(press, line);
    press("enter");
    await settle();
    await flush();
    return contentText();
  };
  assert.match(await run("/config list"), /tui/);
  assert.match(await run("/config show tui"), /override/);
  assert.match(
    await run("/config set tui messageGutter=6"),
    /已写入 tui: messageGutter = 6/,
  );
  assert.equal(patch["messageGutter"], 6);
  const invalid = await run("/config set tui messageGutter=abc");
  assert.match(invalid, /值校验失败/);
  assert.match(invalid, /未写入配置 patch/);
  assert.equal(patch["messageGutter"], 6, "非法值未写入");
  assert.match(
    await run("/config unset tui messageGutter"),
    /已删除 tui: messageGutter/,
  );
  assert.equal("messageGutter" in patch, false);
  assert.match(await run("/config set tui messageGutter=4"), /等于 inherited/);
  app.dispose({ exit: false });

  const missing = createTestApp();
  typeLine(missing.press, "/config list");
  missing.press("enter");
  await settle();
  await missing.flush();
  assert.match(missing.contentText(), /config-editor 服务不可用/);
  missing.app.dispose({ exit: false });
});
