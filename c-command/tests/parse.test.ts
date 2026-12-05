import assert from "node:assert/strict";
import test from "node:test";

import {
  firstCommandWords,
  parseCommandLine,
  parseFailureReceipt,
  ParseUnavailableError,
} from "../src/parse.ts";
import type { CommandLineParser, Diagnostics } from "../src/parse.ts";

interface FakeParserOptions {
  readonly result?: unknown;
  readonly error?: Error;
}

function fakeParser(options: FakeParserOptions): {
  parser: CommandLineParser;
  calls: string[];
} {
  const calls: string[] = [];
  const parser: CommandLineParser = {
    async structure(input: { text: string; kind: "commandline" }) {
      calls.push(`${input.kind}:${input.text}`);
      if (options.error !== undefined) throw options.error;
      return options.result;
    },
  };
  return { parser, calls };
}

function fakeDiagnostics(): { diagnostics: Diagnostics; warnings: string[] } {
  const warnings: string[] = [];
  const seen = new Set<string>();
  const diagnostics: Diagnostics = {
    warnOnce(reason: string, message: string) {
      if (seen.has(reason)) return;
      seen.add(reason);
      warnings.push(`${reason}: ${message}`);
    },
  };
  return { diagnostics, warnings };
}

const okResult = {
  language: "shell",
  kind: "commandline",
  nodes: [
    { value: "mem", quoted: false },
    { value: "search", quoted: false },
    { value: "关键字 a", quoted: true },
  ],
  commands: [{ word: 0, depth: 0, source: "top" }],
};

test("按约定形状取词段与命令位，引号标记原样保留", async () => {
  const { parser, calls } = fakeParser({ result: okResult });
  const line = await parseCommandLine(parser, " mem search '关键字 a'");
  assert.deepEqual(calls, ["commandline: mem search '关键字 a'"]);
  assert.deepEqual(line.segments, [
    { value: "mem", quoted: false },
    { value: "search", quoted: false },
    { value: "关键字 a", quoted: true },
  ]);
  assert.deepEqual(line.commands, [{ word: 0, depth: 0, source: "top" }]);
  assert.equal(line.truncated, false);
});

test("空输入回空词段与空命令位，不抛错", async () => {
  const { parser } = fakeParser({
    result: { language: "shell", kind: "commandline", nodes: [], commands: [] },
  });
  const line = await parseCommandLine(parser, "");
  assert.deepEqual(line.segments, []);
  assert.deepEqual(line.commands, []);
});

test("管道：词段铺平，命令位分段给出，首段命令只取到下一段前", async () => {
  const { parser } = fakeParser({
    result: {
      language: "shell",
      kind: "commandline",
      nodes: [
        { value: "a", quoted: false },
        { value: "b", quoted: false },
        { value: "c", quoted: false },
      ],
      commands: [
        { word: 0, depth: 0, source: "top" },
        { word: 1, depth: 1, source: "shell" },
      ],
    },
  });
  const line = await parseCommandLine(parser, "a | b c");
  const head = firstCommandWords(line);
  assert.deepEqual(head.words, ["a"]);
  assert.equal(head.restSegments, 1);
  assert.equal(line.segments.length, 3);
});

test("truncated 透传", async () => {
  const { parser } = fakeParser({ result: { ...okResult, truncated: true } });
  const line = await parseCommandLine(parser, "mem search x");
  assert.equal(line.truncated, true);
});

test("解析器缺失回 ParseUnavailableError", async () => {
  await assert.rejects(
    () => parseCommandLine(undefined, "mem"),
    (error: unknown) =>
      error instanceof ParseUnavailableError &&
      /c-parse 服务缺失/.test(error.message),
  );
});

test("桩抛错不回退简单分词：解析异常转 ParseUnavailableError", async () => {
  const { parser } = fakeParser({
    error: new Error("c-parse: structure 未实现"),
  });
  await assert.rejects(
    () => parseCommandLine(parser, "mem search x"),
    (error: unknown) =>
      error instanceof ParseUnavailableError &&
      /命令解析不可用：c-parse: structure 未实现/.test(error.message),
  );
});

test("结构不合约定：kind 不是 commandline、nodes 不是数组、词段缺字段、缺命令位各被拒", async () => {
  const cases: readonly unknown[] = [
    { language: "shell", kind: "symbols", nodes: [], commands: [] },
    { language: "shell", kind: "commandline", nodes: "x", commands: [] },
    {
      language: "shell",
      kind: "commandline",
      nodes: [{ value: "a" }],
      commands: [{ word: 0, depth: 0 }],
    },
    {
      language: "shell",
      kind: "commandline",
      nodes: [{ value: "a", quoted: false }],
    },
    {
      language: "shell",
      kind: "commandline",
      nodes: [{ value: "a", quoted: false }],
      commands: [],
    },
    {
      language: "shell",
      kind: "commandline",
      nodes: [{ value: "a", quoted: false }],
      commands: [{ word: 3, depth: 0, source: "top" }],
    },
  ];
  for (const result of cases) {
    const { parser } = fakeParser({ result });
    await assert.rejects(
      () => parseCommandLine(parser, "a"),
      (error: unknown) => error instanceof ParseUnavailableError,
    );
  }
});

test("失败回执：kind 为 error 且同一事由只告警一次", async () => {
  const { parser } = fakeParser({
    error: new Error("c-parse: structure 未实现"),
  });
  const { diagnostics, warnings } = fakeDiagnostics();
  const first = await parseCommandLine(parser, "a").catch((error: unknown) =>
    parseFailureReceipt(error, diagnostics),
  );
  const second = await parseCommandLine(parser, "b").catch((error: unknown) =>
    parseFailureReceipt(error, diagnostics),
  );
  assert.deepEqual(first, {
    kind: "error",
    text: "命令解析不可用：c-parse: structure 未实现",
  });
  assert.deepEqual(second, first);
  assert.equal(warnings.length, 1);
  assert.match(
    warnings[0] ?? "",
    /^parse-unavailable: 命令解析不可用：c-parse: structure 未实现$/,
  );
});
