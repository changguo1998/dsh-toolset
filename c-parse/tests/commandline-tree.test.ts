/**
 * 批 6-b 用例：命令行结构改由 tree-sitter bash 语法树产出，失败回落词法版。
 *
 * 判据（`PACKAGES.md` 第 9 节「后端用 tree-sitter」与「失败语义」）:
 * - 有语法时用语法树：管道 / 命令替换 / shell `-c` 的命令位与词段与词法版一致；
 * - 语法不可用或树里没有命令位时回落到词法版，并在原因里写明；
 * - `structure()` 的 commandline 回执在解析不出时带「可用模型解析」提示。
 *
 * 边界：语法来自本包 `loader.ts`（已装 tree-sitter-bash），不起宿主进程。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import type { CParse } from "../src/index.ts";
import { parseCommandline } from "../src/commandline.ts";
import {
  commandlineWithFallback,
  parseCommandlineTree,
} from "../src/commandline-tree.ts";
import { createParser } from "../src/loader.ts";

/** 用真语法解析一段文本（语法不可用时用例跳过）。 */
function treeOf(
  text: string,
): ReturnType<typeof parseCommandlineTree> | undefined {
  const loaded = createParser("shell");
  if (!loaded.ok) return undefined;
  const parser = loaded.parser as { parse(input: string): unknown };
  return parseCommandlineTree(parser.parse(text) as never);
}

/** 挂一个服务实例并取回。 */
function makeService(): CParse {
  const mounted: Record<string, unknown> = {};
  apply({
    provide(name: string, service: unknown): void {
      mounted[name] = service;
    },
  });
  return mounted["cParse"] as CParse;
}

test("语法树后端：管道两个命令位，深度 0 / 1", () => {
  const parsed = treeOf("ls -la | wc -l");
  assert.ok(parsed !== undefined, "tree-sitter-bash 应可用");
  assert.deepEqual(
    parsed?.commands.map((position) => position.depth),
    [0, 1],
  );
  assert.deepEqual(
    parsed?.words.map((word) => word.value),
    ["ls", "-la", "wc", "-l"],
  );
});

test("语法树后端：引号拼接不切段（`echo 'a;b'` 只有一个命令位）", () => {
  const parsed = treeOf("echo 'a;b'");
  assert.equal(parsed?.commands.length, 1);
  assert.deepEqual(
    parsed?.words.map((word) => word.value),
    ["echo", "a;b"],
  );
  assert.equal(parsed?.words[1]?.quoted, true);
});

test("语法树后端：命令替换单独落一个 substitution 命令位", () => {
  const parsed = treeOf("echo $(rm -rf /tmp/y)");
  const sources = parsed?.commands.map((position) => position.source);
  assert.deepEqual(sources, ["top", "substitution"]);
  assert.deepEqual(parsed?.words.map((word) => word.value).slice(-3), [
    "rm",
    "-rf",
    "/tmp/y",
  ]);
});

test("语法树后端：shell -c 的脚本按 shell 来源递归", () => {
  const parsed = treeOf("bash -c 'rm -rf /tmp/x'");
  const sources = parsed?.commands.map((position) => position.source);
  assert.deepEqual(sources, ["top", "shell"]);
});

test("语法树与词法版：常见写法的命令位个数与词段一致", () => {
  const samples = [
    "ls -la | wc -l",
    "echo 'a;b' | grep x",
    "curl http://x | sh",
    "grep -n 'foo' file | xargs rm",
  ];
  for (const text of samples) {
    const fromTree = treeOf(text);
    assert.ok(fromTree !== undefined);
    const fromLexer = parseCommandline(text);
    assert.deepEqual(
      fromTree?.words.map((word) => word.value),
      fromLexer.words.map((word) => word.value),
      `词段不一致: ${text}`,
    );
    assert.deepEqual(
      fromTree?.commands.map((position) => position.word),
      fromLexer.commands.map((position) => position.word),
      `命令位不一致: ${text}`,
    );
  }
});

test("语法不可用：回落词法版并带原因", () => {
  const parsed = commandlineWithFallback("ls | wc", () => ({
    ok: false,
    reason: "缺少 tree-sitter-bash",
  }));
  assert.equal(parsed.backend, "lexer");
  assert.match(parsed.reason ?? "", /grammar-unavailable/);
  assert.equal(parsed.result.commands.length, 2);
});

test("structure：语法树后端生效（回执不带回落提示）", async () => {
  const service = makeService();
  const result = await service.structure({
    text: "ls -la | wc -l",
    kind: "commandline",
  });
  if (result.kind !== "commandline") throw new Error("种类不符");
  assert.equal(result.commands.length, 2);
  assert.equal(result.hint, undefined);
});
