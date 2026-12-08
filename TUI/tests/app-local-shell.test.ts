// TUI/tests/app-local-shell.test.ts — `$` 本地 shell 模式（模式键 / 执行 / 上屏 / 落文件 / 复查）
//
// 口径（按旧代移植 + 用户裁定落点）：
//   - 模式键：光标在输入开头按 `$` 切 shell 模式（同符号幂等），提交后回落默认 `>`；
//   - 本地子进程执行，不经模型、不进模型上下文；缺省 30s 超时（先 SIGTERM 后 SIGKILL）、
//     单流输出 2 万字符截断；
//   - 命令与输出写入当前会话目录下的 `shell.log`（形制与轮转见 shell-log.test.ts），
//     同时以 kind="shell" 行上屏，并给一条带路径与行区间的 notice；
//   - 执行前若 guard 有 inspectCommand 面就复查一次：命中即不执行；guard 缺失抛错 → fail-open
//     放行并告警一次。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import type { ShellLogRecord } from "../src/app/adapter/shell-log.ts";
import type { ShellRunner } from "../src/app/runtime/local-shell.ts";

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

const okResult = {
  code: 0,
  signal: null,
  stdout: "hi\n",
  stderr: "",
  timedOut: false,
  truncated: false,
};

/** 记录落文件请求的替身（成功回执：路径 + 行区间）。 */
function captureLog(): {
  records: ShellLogRecord[];
  write: (
    id: string,
    record: ShellLogRecord,
  ) => {
    ok: true;
    path: string;
    startLine: number;
    endLine: number;
  };
} {
  const records: ShellLogRecord[] = [];
  return {
    records,
    write(_id, record) {
      records.push(record);
      return {
        ok: true,
        path: "/tmp/sessions/proj/tui-x/shell.log",
        startLine: 1,
        endLine: 9,
      };
    },
  };
}

test("模式键 `$`：光标在开头切 shell 模式且不落入输入区；提交后回落默认 `>`", async () => {
  const { app, press } = createTestApp({
    shellRunner: async () => okResult,
    shellLog: captureLog().write,
  });
  press("$");
  assert.equal(app.state.inputMode, "shell");
  assert.equal(app.state.inputText, "", "模式键不插入文本");
  press("$");
  assert.equal(app.state.inputMode, "shell", "同符号幂等");
  typeLine(press, "echo hi");
  press("enter");
  await settle();
  assert.equal(app.state.inputText, "", "提交后清空输入");
  assert.equal(app.state.inputMode, "steer", "提交后回落默认模式");
  app.dispose({ exit: false });
});

test("执行成功：命令回显与输出以 shell 行上屏，并落文件 + notice 给路径与行区间", async () => {
  const log = captureLog();
  const calls: string[] = [];
  const { app, press, flush, contentText } = createTestApp({
    shellRunner: (async (command: string) => {
      calls.push(command);
      return okResult;
    }) as ShellRunner,
    shellLog: log.write,
  });
  press("$");
  typeLine(press, "echo hi");
  press("enter");
  await settle();
  assert.deepEqual(calls, ["echo hi"], "本地执行器收到命令");
  assert.equal(log.records.length, 1, "落文件一次");
  assert.equal(log.records[0]?.command, "echo hi");
  assert.equal(log.records[0]?.result?.stdout, "hi\n");
  const text = contentText();
  assert.ok(text.includes("$ echo hi"), "命令回显（kind=shell 行）");
  assert.ok(text.includes("hi"), "输出上屏");
  assert.ok(text.includes("→ 退出码 0"), "退出摘要上屏");
  const rows = app.state.local.filter((row) => row.kind === "shell");
  assert.ok(rows.length >= 3, "本地缓冲同步写 shell 行");
  assert.ok(
    app.state.local.some(
      (row) => row.text.includes("shell.log") && row.text.includes("第 1–9 行"),
    ),
    "notice 给出文件路径与行区间",
  );
  app.dispose({ exit: false });
  await flush();
});

test("超时：给出超时摘要（先 SIGTERM 后 SIGKILL 由执行器负责），落文件带 timeout 状态", async () => {
  const log = captureLog();
  const { press, contentText, app } = createTestApp({
    shellRunner: async () => ({
      code: null,
      signal: "SIGTERM",
      stdout: "",
      stderr: "",
      timedOut: true,
      truncated: false,
    }),
    shellLog: log.write,
  });
  press("$");
  typeLine(press, "sleep 99");
  press("enter");
  await settle();
  assert.ok(contentText().includes("→ 超时（30s）已终止"), "超时行上屏");
  assert.equal(log.records[0]?.result?.timedOut, true);
  assert.equal(log.records[0]?.timeoutMs, 30000, "缺省 30 秒超时");
  app.dispose({ exit: false });
});

test("截断：输出超上限时标注，落文件的 truncated 标记置位", async () => {
  const log = captureLog();
  const { press, contentText, app } = createTestApp({
    shellRunner: async () => ({ ...okResult, truncated: true }),
    shellLog: log.write,
  });
  press("$");
  typeLine(press, "cat big");
  press("enter");
  await settle();
  assert.ok(contentText().includes("（输出过长，已截断）"));
  assert.equal(log.records[0]?.result?.truncated, true);
  app.dispose({ exit: false });
});

test("guard 命中：不执行命令，回执上屏并落一条「未执行」记录", async () => {
  const log = captureLog();
  let ran = 0;
  const { press, contentText, app } = createTestApp({
    shellRunner: async () => {
      ran += 1;
      return okResult;
    },
    shellLog: log.write,
    guard: () => ({
      inspectCommand: () => "命令复查来源：tui:$。\n命中黑名单规则「deny-rm」",
    }),
  });
  press("$");
  typeLine(press, "rm -rf /");
  press("enter");
  await settle();
  assert.equal(ran, 0, "命中即不执行");
  const text = contentText();
  assert.ok(text.includes("命中黑名单规则「deny-rm」"), "回执原文上屏");
  assert.ok(text.includes("→ 已拦截（未执行） · security-guard"));
  assert.ok(log.records[0]?.blocked !== undefined, "记录带拦截回执");
  assert.equal(log.records[0]?.result, undefined, "记录无执行结果");
  app.dispose({ exit: false });
});

test("guard 缺失：fail-open 照常执行，告警一次并在输出区留痕", async () => {
  const log = captureLog();
  const warnings: string[] = [];
  let ran = 0;
  const { press, contentText, app } = createTestApp({
    warn: (message) => warnings.push(message),
    shellRunner: async () => {
      ran += 1;
      return okResult;
    },
    shellLog: log.write,
    guard: () => undefined,
  });
  press("$");
  typeLine(press, "echo hi");
  press("enter");
  await settle();
  assert.equal(ran, 1, "fail-open 放行执行");
  assert.ok(
    contentText().includes("→ 未复查（security-guard 不可用，按放行执行）"),
    "输出区留痕",
  );
  const guardWarnings = (): string[] =>
    warnings.filter((message) => message.includes("security-guard"));
  assert.equal(guardWarnings().length, 1, "告警一次");
  assert.match(guardWarnings()[0] ?? "", /security-guard 服务不可用/);
  // 第二次执行不再重复告警
  press("$");
  typeLine(press, "echo again");
  press("enter");
  await settle();
  assert.equal(guardWarnings().length, 1, "同类失效不重复告警");
  assert.equal(log.records.length, 2);
  app.dispose({ exit: false });
});

test("guard 复查抛错：按放行处理并告警一次（不阻断执行）", async () => {
  const warnings: string[] = [];
  let ran = 0;
  const { press, app } = createTestApp({
    warn: (message) => warnings.push(message),
    shellRunner: async () => {
      ran += 1;
      return okResult;
    },
    shellLog: captureLog().write,
    guard: () => ({
      inspectCommand: () => {
        throw new Error("guard 内部异常");
      },
    }),
  });
  press("$");
  typeLine(press, "echo hi");
  press("enter");
  await settle();
  assert.equal(ran, 1);
  const guardWarnings = warnings.filter((message) =>
    message.includes("security-guard"),
  );
  assert.equal(guardWarnings.length, 1);
  assert.match(guardWarnings[0] ?? "", /复查异常/);
  app.dispose({ exit: false });
});

test("落文件失败：warn notice 说明原因，输出仍上屏", async () => {
  const { press, contentText, app } = createTestApp({
    shellRunner: async () => okResult,
    shellLog: () => ({ ok: false, reason: "未找到该会话的持久化目录" }),
  });
  press("$");
  typeLine(press, "echo hi");
  press("enter");
  await settle();
  assert.ok(contentText().includes("hi"), "输出仍上屏");
  assert.ok(
    app.state.local.some(
      (row) =>
        row.text.includes("未落文件") && row.text.includes("未找到该会话"),
    ),
    "落文件失败给 warn notice",
  );
  app.dispose({ exit: false });
});

test("`$` 模式空输入：无动作（不执行、不落文件）", async () => {
  const log = captureLog();
  let ran = 0;
  const { press, app } = createTestApp({
    shellRunner: async () => {
      ran += 1;
      return okResult;
    },
    shellLog: log.write,
  });
  press("$");
  press("enter");
  await settle();
  assert.equal(ran, 0);
  assert.equal(log.records.length, 0);
  assert.equal(app.state.inputMode, "steer");
  app.dispose({ exit: false });
});
