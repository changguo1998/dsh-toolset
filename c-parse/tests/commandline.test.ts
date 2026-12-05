import assert from "node:assert/strict";
import test from "node:test";

import {
  commandName,
  parseCommandline,
  splitCommandSegments,
  substitutionBodies,
  tokenizeSegment,
} from "../src/commandline.ts";

/** 取命令位对应的词面（`word` 是 `nodes` 的下标）。 */
function commandWords(text: string): string[] {
  const parsed = parseCommandline(text);
  return parsed.commands.map(
    (command) => parsed.words[command.word]?.value ?? "",
  );
}

test("空文本回空数组", () => {
  const parsed = parseCommandline("");
  assert.deepEqual(parsed.words, []);
  assert.deepEqual(parsed.commands, []);
});

test("管道切段并给管道深度", () => {
  const parsed = parseCommandline("a | b");
  assert.deepEqual(
    parsed.words.map((word) => word.value),
    ["a", "b"],
  );
  assert.deepEqual(parsed.commands, [
    { word: 0, depth: 0, source: "top" },
    { word: 1, depth: 1, source: "top" },
  ]);
});

test("引号拼接不切段：echo 'a;b' 只有一个段", () => {
  const parsed = parseCommandline("echo 'a;b'");
  assert.deepEqual(
    parsed.words.map((word) => word.value),
    ["echo", "a;b"],
  );
  assert.equal(parsed.words[1]?.quoted, true);
  assert.equal(parsed.commands.length, 1);
});

test("shell -c 的脚本文本被递归识别", () => {
  const parsed = parseCommandline('sh -c "a | b"');
  assert.equal(parsed.words[0]?.value, "sh");
  assert.equal(parsed.words[2]?.value, "a | b");
  assert.equal(parsed.words[2]?.quoted, true);
  const nested = parsed.commands.filter(
    (command) => command.source === "shell",
  );
  assert.deepEqual(
    nested.map((command) => parsed.words[command.word]?.value),
    ["a", "b"],
  );
});

test("$() 命令替换被递归识别", () => {
  const parsed = parseCommandline("echo $(id)");
  assert.deepEqual(commandWords("echo $(id)"), ["echo", "id"]);
  assert.equal(
    parsed.commands.some((command) => command.source === "substitution"),
    true,
  );
});

test("反引号命令替换被递归识别", () => {
  const parsed = parseCommandline("echo `id`");
  assert.deepEqual(commandWords("echo `id`"), ["echo", "id"]);
  assert.equal(
    parsed.commands.some((command) => command.source === "substitution"),
    true,
  );
});

test("eval 的参数被递归识别", () => {
  const parsed = parseCommandline('eval "rm -rf /tmp/x"');
  assert.deepEqual(commandWords('eval "rm -rf /tmp/x"'), ["eval", "rm"]);
  assert.equal(
    parsed.commands.some((command) => command.source === "eval"),
    true,
  );
});

test("递归深度到上限即停", () => {
  // 四层嵌套：顶层 sh → sh → sh → sh，第三层之后的脚本不再下探
  const parsed = parseCommandline(
    'sh -c "sh -c \\"sh -c \\\\\\"sh -c \\\\\\\\\\\\\\"id\\\\\\\\\\\\\\"\\\\\\"\\""',
  );
  const deepest = parsed.commands.reduce(
    (max, command) => Math.max(max, command.depth),
    0,
  );
  assert.ok(deepest <= 4, `最大深度 ${deepest} 超过上限`);
  assert.ok(parsed.commands.length >= 2, "嵌套命令位应有多个");
});

test("变量赋值不算命令位", () => {
  const parsed = parseCommandline("FOO=1 python -m x");
  assert.equal(parsed.commands.length, 1);
  assert.equal(parsed.words[parsed.commands[0]?.word ?? 0]?.value, "python");
});

test("分词：引号紧贴前文时先断开", () => {
  assert.deepEqual(
    tokenizeSegment('-m"b"').map((token) => token.value),
    ["-m", "b"],
  );
  assert.deepEqual(
    tokenizeSegment("a '' b").map((token) => token.value),
    ["a", "", "b"],
  );
});

test("引号不配对时 balanced 为 false", () => {
  assert.equal(splitCommandSegments("echo 'a").balanced, false);
  assert.equal(splitCommandSegments("echo a").balanced, true);
});

test("命令替换只取正文，算术表达式跳过", () => {
  assert.deepEqual(substitutionBodies("echo $(id) `pwd`"), ["id", "pwd"]);
  assert.deepEqual(substitutionBodies("echo $((1 + 2))"), []);
});

test("命令名剥离路径与结构符", () => {
  assert.equal(commandName("/usr/bin/git"), "git");
  assert.equal(commandName("'quoted'"), "quoted");
  assert.equal(commandName("(subshell)"), "subshell");
});
