/**
 * bash 直调拦截判别的用例(PLAN 第 3 条口径、第 7 节第 4 项)。
 */

import assert from "node:assert/strict";
import test from "node:test";

import type { BoundaryContext } from "@dsh-toolset/c-boundary";

import {
  buildGuardCallback,
  commandTextOf,
  DENY_REASON,
  findInterpreterCall,
  GUARD_ID,
  GUARD_STAGE,
  GUARD_USE,
  guardRegistration,
  installGuard,
  isInterpreterWord,
  readBoundaryFace,
  scanCommandText,
} from "../src/guard.ts";
import { FakeBoundary, FakeCtx, FakeParse } from "./fake-ctx.ts";
import { makeWarnLog } from "./helpers.ts";

/** 造一份执行前上下文。 */
function context(toolName: string, args: unknown): BoundaryContext {
  return {
    stage: "pre-execute",
    toolName,
    arguments: args,
    summary: `${toolName}`,
    time: Date.now(),
  };
}

/** 造 cParse 的命令行结构返回。 */
function commandline(
  words: readonly string[],
  commandPositions: readonly number[],
) {
  return {
    language: "shell",
    kind: "commandline",
    nodes: words.map((value) => ({ value, quoted: false })),
    commands: commandPositions.map((word, index) => ({
      word,
      depth: index,
      source: "top",
    })),
  };
}

test("解释器词集合只含 python / node 家族", () => {
  assert.equal(isInterpreterWord("python3"), true);
  assert.equal(isInterpreterWord("python3.11"), true);
  assert.equal(isInterpreterWord("py"), true);
  assert.equal(isInterpreterWord("node"), true);
  assert.equal(isInterpreterWord("ts-node"), true);
  assert.equal(isInterpreterWord("bash"), false);
  assert.equal(isInterpreterWord("sh"), false);
  assert.equal(isInterpreterWord("node_modules"), false);
});

test("命令正文取字符串或对象 command 字段", () => {
  assert.equal(commandTextOf("python3 -c 'print(1)'"), "python3 -c 'print(1)'");
  assert.equal(commandTextOf({ command: "node -e 1" }), "node -e 1");
  assert.equal(commandTextOf({ command: 42 }), undefined);
  assert.equal(commandTextOf(null), undefined);
});

test("按命令位命中 python3 / node / uv run python", () => {
  const cases: readonly (readonly string[])[] = [
    ["python3", "-c", "print(1)"],
    ["node", "-e", "1"],
    ["uv", "run", "python", "x.py"],
    ["env", "python3", "x.py"],
    ["ls", "&&", "python3", "x.py"],
  ];
  for (const words of cases) {
    const hit = scanCommandText(words.join(" "));
    assert.ok(hit !== undefined, `应命中: ${words.join(" ")}`);
  }
});

test("不命中: 参数位 / 脚本文件 / 其他命令", () => {
  assert.equal(scanCommandText("echo python3"), undefined);
  assert.equal(scanCommandText("ls python"), undefined);
  assert.equal(scanCommandText("./x.py"), undefined);
  assert.equal(scanCommandText("bash script.sh"), undefined);
  assert.equal(scanCommandText(""), undefined);
});

test("走 cParse 命令位时同口径", async () => {
  const warns = makeWarnLog();
  const parse = new FakeParse();
  parse.structureResult = commandline(["python3", "-c", "print(1)"], [0]);
  const hit = await findInterpreterCall({
    command: "python3 -c 'print(1)'",
    parse: parse.asCParse(),
    warnOnce: warns.warnOnce,
  });
  assert.equal(hit, "python3");
  assert.equal(warns.lines.length, 0);
});

test("cParse 缺面时退化为扫描并告警一次", async () => {
  const warns = makeWarnLog();
  const first = await findInterpreterCall({
    command: "node -e 1",
    parse: undefined,
    warnOnce: warns.warnOnce,
  });
  const second = await findInterpreterCall({
    command: "sleep 1",
    parse: undefined,
    warnOnce: warns.warnOnce,
  });
  assert.equal(first, "node");
  assert.equal(second, undefined);
  assert.equal(warns.lines.length, 1);
  assert.match(warns.lines[0] ?? "", /退化为按行首词扫描/);
});

test("非 bash 工具弃权", async () => {
  const warns = makeWarnLog();
  const callback = buildGuardCallback({
    getParse: () => undefined,
    warnOnce: warns.warnOnce,
  });
  const verdict = await callback(context("c_run", "python3 -c 1"));
  assert.equal(verdict, undefined);
});

test("bash 工具命中回 deny 且理由含 c_run", async () => {
  const warns = makeWarnLog();
  const parse = new FakeParse();
  parse.structureResult = commandline(["python3", "x.py"], [0]);
  const callback = buildGuardCallback({
    getParse: () => parse.asCParse(),
    warnOnce: warns.warnOnce,
  });
  const verdict = await callback(context("bash", { command: "python3 x.py" }));
  assert.equal(verdict?.verdict, "deny");
  assert.equal(verdict?.reason, DENY_REASON);
  assert.match(verdict?.reason ?? "", /c_run/);
});

test("bash 工具不命中时弃权", async () => {
  const warns = makeWarnLog();
  const parse = new FakeParse();
  parse.structureResult = commandline(["echo", "python3"], [0]);
  const callback = buildGuardCallback({
    getParse: () => parse.asCParse(),
    warnOnce: warns.warnOnce,
  });
  assert.equal(
    await callback(context("bash", { command: "echo python3" })),
    undefined,
  );
  assert.equal(await callback(context("bash", { command: 42 })), undefined);
});

test("判别注册字段: id / 用途 / 时机", () => {
  const warns = makeWarnLog();
  const registration = guardRegistration({
    getParse: () => undefined,
    warnOnce: warns.warnOnce,
  });
  assert.equal(registration.id, GUARD_ID);
  assert.equal(registration.id, "c-run:interpreter");
  assert.equal(registration.use, GUARD_USE);
  assert.equal(registration.use, "judge");
  assert.equal(registration.stage, GUARD_STAGE);
  assert.equal(registration.stage, "pre-execute");
});

test("installGuard 注册到假 cBoundary, 注销幂等", () => {
  const warns = makeWarnLog();
  const face = new FakeBoundary();
  const installed = installGuard({
    face: face as unknown as import("@dsh-toolset/c-boundary").CBoundary,
    getParse: () => undefined,
    warnOnce: warns.warnOnce,
  });
  assert.equal(installed.registered, true);
  assert.equal(face.registrations.length, 1);
  installed.dispose();
  installed.dispose();
  assert.equal(face.registrations.length, 0);
});

test("cBoundary 缺面时告警一次且不注册", () => {
  const warns = makeWarnLog();
  const installed = installGuard({
    face: undefined,
    getParse: () => undefined,
    warnOnce: warns.warnOnce,
  });
  assert.equal(installed.registered, false);
  assert.equal(warns.lines.length, 1);
  installed.dispose();
});

test("注册抛错时告警并回未注册", () => {
  const warns = makeWarnLog();
  const face = new FakeBoundary();
  face.failRegister = true;
  const installed = installGuard({
    face: face as unknown as import("@dsh-toolset/c-boundary").CBoundary,
    getParse: () => undefined,
    warnOnce: warns.warnOnce,
  });
  assert.equal(installed.registered, false);
  assert.equal(warns.lines.length, 1);
});

test('readBoundaryFace 读 ctx.get("cBoundary")', () => {
  const ctx = new FakeCtx();
  assert.equal(readBoundaryFace(ctx), ctx.boundary);
  assert.equal(
    readBoundaryFace(new FakeCtx({ withBoundary: false })),
    undefined,
  );
});
