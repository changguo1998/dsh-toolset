/**
 * 任务 4 用例：启动命令拼装与首条指令。
 *
 * 判据: 值走受控字符集, 命令拼成 `<launchCommand> [--model <m>] [--permission <p>]`,
 * 首条指令不进 argv（由通道的 `send-text` 另行投递）; 口径见 `PLAN.md` 第 2 节第 4 条。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_PROMPT_LENGTH,
  buildLaunchCommand,
  checkCwd,
  checkLaunchValue,
  checkPrompt,
  planLaunch,
} from "../src/launch.ts";

/** 计划里只关心启动命令时用（拒收即断言失败）。 */
function plan(input: Parameters<typeof planLaunch>[0], launchCommand = "dsh") {
  const result = planLaunch(input, { launchCommand });
  if (!result.ok) assert.fail(result.reason);
  return result.plan;
}

test("裸拉起: 只有启动命令, cwd 取宿主进程当前目录", () => {
  const built = plan({});
  assert.equal(built.command, "dsh");
  assert.equal(built.cwd, process.cwd());
  assert.equal("prompt" in built, false, "未给首条指令时计划里不应有 prompt 键");
});

test("模型与权限: 按固定次序拼 --model 与 --permission", () => {
  assert.equal(
    buildLaunchCommand({
      launchCommand: "dsh",
      model: "deepseek-flash",
      permission: "ask",
    }),
    "dsh --model deepseek-flash --permission ask",
  );
  assert.equal(
    buildLaunchCommand({ launchCommand: "dsh", permission: "ask" }),
    "dsh --permission ask",
  );
  assert.equal(buildLaunchCommand({ launchCommand: "dsh" }), "dsh");
});

test("launchCommand 自带参数原样保留（配置可信, 只校验值）", () => {
  assert.equal(
    plan({ model: "deepseek-flash" }, "dsh --profile fff").command,
    "dsh --profile fff --model deepseek-flash",
  );
});

test("空串与纯空白视为未给", () => {
  assert.equal(plan({ model: "   ", permission: "" }).command, "dsh");
});

test("首条指令不进 argv, 只随计划返回", () => {
  const built = plan({ prompt: "看一下当前分支的改动" });
  assert.equal(built.command, "dsh");
  assert.equal(built.prompt, "看一下当前分支的改动");
});

test("首条指令: 空白被丢弃, 超长与含 NUL 被拒", () => {
  const blank = plan({ prompt: "   " });
  assert.equal("prompt" in blank, false);

  const tooLong = planLaunch(
    { prompt: "x".repeat(MAX_PROMPT_LENGTH + 1) },
    { launchCommand: "dsh" },
  );
  assert.equal(tooLong.ok, false);
  if (!tooLong.ok) assert.match(tooLong.reason, /prompt 最长 4000 字符/u);

  assert.equal(checkPrompt("a\u0000b").ok, false);
  assert.equal(checkPrompt("a".repeat(MAX_PROMPT_LENGTH)).ok, true);
});

test("值字符集: 允许字母 / 数字与 . _ : / -, 其余拒收", () => {
  for (const value of ["deepseek-flash", "provider/model", "a.b_c:d-e/f", "v1"]) {
    assert.equal(checkLaunchValue("model", value).ok, true, value);
  }
  for (const value of [
    "a b",
    "a;b",
    "$(whoami)",
    "`id`",
    "a\nb",
    "a'b",
    'a"b',
    "x".repeat(65),
  ]) {
    const checked = checkLaunchValue("model", value);
    assert.equal(checked.ok, false, value);
    if (!checked.ok) assert.match(checked.reason, /只允许字母/u);
  }
});

test("注入尝试: 拼装前即被拒（不进命令串）", () => {
  const rejected = planLaunch(
    { model: "flash; rm -rf /", permission: "ask$(id)" },
    { launchCommand: "dsh" },
  );
  assert.equal(rejected.ok, false);
  if (!rejected.ok) {
    assert.match(rejected.reason, /model:/u);
    assert.equal(rejected.reason.includes("rm -rf"), true);
  }
});

test("cwd: 必须是绝对路径", () => {
  assert.equal(checkCwd("/tmp/work").ok, true);
  assert.equal(checkCwd(undefined).ok, true);
  const relative = checkCwd("tmp/work");
  assert.equal(relative.ok, false);
  if (!relative.ok) assert.match(relative.reason, /cwd 必须是绝对路径/u);

  const built = planLaunch({ cwd: "relative/dir" }, { launchCommand: "dsh" });
  assert.equal(built.ok, false);
  if (!built.ok) assert.match(built.reason, /^cwd: /u);

  assert.equal(plan({ cwd: "/tmp/work" }).cwd, "/tmp/work");
});
