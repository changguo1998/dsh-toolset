/**
 * 语法检查用例(PLAN 第 5 节第 1 条、第 7 节第 2 项): cParse 优先, 原生退化, 都不可用则放过。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { checkSyntax, type NativeChecker } from "../src/syntax.ts";
import { FakeParse } from "./fake-ctx.ts";
import { HAS_BASH, HAS_NODE, HAS_PYTHON } from "./helpers.ts";

test("cParse 通过即通过, 不再走原生检查", async () => {
  const parse = new FakeParse();
  parse.structureResult = { language: "shell", kind: "symbols", nodes: [] };
  let nativeCalled = false;
  const native: NativeChecker = () => {
    nativeCalled = true;
    return { status: "ok" };
  };
  const outcome = await checkSyntax({
    language: "bash",
    script: "echo hi",
    interpreter: "/bin/bash",
    parse: parse.asCParse(),
    native,
  });
  assert.equal(outcome.status, "ok");
  assert.equal(nativeCalled, false);
  assert.equal(parse.structureCalls[0]?.["language"], "shell");
  assert.equal(parse.structureCalls[0]?.["kind"], "symbols");
});

test("cParse 报 parse-error 即语法错", async () => {
  const parse = new FakeParse();
  parse.structureResult = {
    language: "py",
    kind: "symbols",
    nodes: [],
    reason: "parse-error",
  };
  const outcome = await checkSyntax({
    language: "python",
    script: "def broken(",
    interpreter: "/usr/bin/python3",
    parse: parse.asCParse(),
    native: () => ({ status: "ok" }),
  });
  assert.equal(outcome.status, "error");
  assert.match(
    outcome.status === "error" ? outcome.message : "",
    /c-run: 语法检查未通过\(python\)/,
  );
});

test("cParse 回语法包缺失时退化到原生检查", async () => {
  const parse = new FakeParse();
  parse.structureResult = {
    language: "js",
    kind: "symbols",
    nodes: [],
    reason: "grammar-unavailable",
  };
  const seen: string[] = [];
  const native: NativeChecker = (request) => {
    seen.push(request.language);
    return { status: "ok" };
  };
  const outcome = await checkSyntax({
    language: "node",
    script: "const a = 1;",
    interpreter: "/usr/bin/node",
    parse: parse.asCParse(),
    native,
  });
  assert.equal(outcome.status, "ok");
  assert.deepEqual(seen, ["node"]);
});

test("cParse 抛错时退化到原生检查", async () => {
  const parse = new FakeParse();
  parse.structureThrows = true;
  const outcome = await checkSyntax({
    language: "bash",
    script: "echo hi",
    interpreter: "/bin/bash",
    parse: parse.asCParse(),
    native: () => ({ status: "error", message: "第 1 行: 语法错" }),
  });
  assert.equal(outcome.status, "error");
  assert.match(outcome.status === "error" ? outcome.message : "", /语法错/);
});

test("两种检查都不可用时回 unavailable", async () => {
  const outcome = await checkSyntax({
    language: "python",
    script: "print(1)",
    interpreter: "/usr/bin/python3",
    parse: undefined,
    native: () => ({ status: "unavailable", reason: "解释器不可执行" }),
  });
  assert.equal(outcome.status, "unavailable");
});

test("原生检查错误只保留一行原因", async () => {
  const outcome = await checkSyntax({
    language: "bash",
    script: "if",
    interpreter: "/bin/bash",
    parse: undefined,
    native: () => ({
      status: "error",
      message: "line 1: syntax error near unexpected token `if`\n长尾行",
    }),
  });
  assert.equal(outcome.status, "error");
  assert.equal(
    outcome.status === "error" ? outcome.message.includes("\n") : true,
    false,
  );
});

test("原生 bash 检查真解释器: 语法错不通过", { skip: !HAS_BASH }, async () => {
  const outcome = await checkSyntax({
    language: "bash",
    script: "if then fi",
    interpreter: "/bin/bash",
    parse: undefined,
  });
  assert.equal(outcome.status, "error");
});

test(
  "原生 python 检查真解释器: 语法错不通过",
  { skip: !HAS_PYTHON },
  async () => {
    const outcome = await checkSyntax({
      language: "python",
      script: "def broken(",
      interpreter: "python3",
      parse: undefined,
    });
    assert.equal(outcome.status, "error");
  },
);

test("原生 node 检查真解释器: 语法错不通过", { skip: !HAS_NODE }, async () => {
  const outcome = await checkSyntax({
    language: "node",
    script: "const a = ;",
    interpreter: process.execPath,
    parse: undefined,
  });
  assert.equal(outcome.status, "error");
});

test("原生检查解释器不存在时回 unavailable", async () => {
  const outcome = await checkSyntax({
    language: "bash",
    script: "echo hi",
    interpreter: "/nonexistent/bash",
    parse: undefined,
  });
  assert.equal(outcome.status, "unavailable");
});
