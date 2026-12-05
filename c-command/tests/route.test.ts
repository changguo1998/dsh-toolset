import assert from "node:assert/strict";
import test from "node:test";

import { matchRoute, reduceParams } from "../src/route.ts";
import type { RouteOutcome } from "../src/route.ts";
import { normalizeCommandSpec } from "../src/spec.ts";

const noop = () => ({ kind: "success" as const });

/** 取路由失败回执的文案；成功时直接判失败。 */
function failureText(outcome: RouteOutcome): string {
  if (outcome.ok) assert.fail("应当路由失败");
  const receipt = outcome.receipt;
  if (receipt.kind !== "error") assert.fail("应当回错误回执");
  return receipt.text;
}

/** 按 5.0.3 的命令树造声明：三块子命令加位置参数与 flag 参数。 */
const memory = normalizeCommandSpec({
  name: "memory",
  description: "多级记忆",
  subcommands: [
    {
      name: "search",
      description: "检索",
      params: [
        { name: "keyword", type: "string", required: true },
        { name: "level", type: "string", enum: ["G", "P", "S"], flag: true },
        { name: "category", type: "string", flag: true },
        { name: "limit", type: "number", flag: true },
      ],
      execute: noop,
    },
    {
      name: "show",
      description: "查看",
      params: [
        {
          name: "level",
          type: "string",
          enum: ["G", "P", "S"],
          required: true,
        },
        { name: "category", type: "string", flag: true },
      ],
      execute: noop,
    },
    {
      name: "delete",
      description: "删除",
      params: [
        {
          name: "level",
          type: "string",
          enum: ["G", "P", "S"],
          required: true,
        },
        { name: "category", type: "string", required: true },
        { name: "key", type: "string", flag: true },
      ],
      execute: noop,
    },
  ],
});

test("三级路径：子命令逐级精确匹配到最深命中", () => {
  const outcome = matchRoute(memory, ["search", "kw"]);
  if (!outcome.ok) assert.fail(failureText(outcome));
  assert.deepEqual(outcome.path, ["search"]);
  assert.equal(outcome.node.name, "search");
  assert.deepEqual(outcome.params, { keyword: "kw" });
});

test("位置参数按声明顺序归约，flag 参数取 --name value", () => {
  const outcome = matchRoute(memory, [
    "search",
    "kw",
    "--level",
    "P",
    "--limit",
    "3",
  ]);
  if (!outcome.ok) assert.fail(failureText(outcome));
  assert.deepEqual(outcome.params, { keyword: "kw", level: "P", limit: 3 });
});

test("flag 参数也认 --name=value 与裸布尔旗标", () => {
  const equalForm = matchRoute(memory, ["delete", "G", "tag", "--key=k1"]);
  if (!equalForm.ok) assert.fail(failureText(equalForm));
  assert.deepEqual(equalForm.params, {
    level: "G",
    category: "tag",
    key: "k1",
  });

  const booleanFlag = normalizeCommandSpec({
    name: "push",
    description: "自主推进",
    params: [{ name: "dry-run", type: "boolean", flag: true }],
    execute: noop,
  });
  const bare = matchRoute(booleanFlag, ["--dry-run"]);
  if (!bare.ok) assert.fail(failureText(bare));
  assert.deepEqual(bare.params, { "dry-run": true });
});

test("-- 之后的词一律作位置取值", () => {
  const run = normalizeCommandSpec({
    name: "run",
    description: "脚本执行",
    params: [{ name: "script", type: "string", required: true }],
    execute: noop,
  });
  const outcome = matchRoute(run, ["--", "--script"]);
  if (!outcome.ok) assert.fail(failureText(outcome));
  assert.deepEqual(outcome.params, { script: "--script" });
});

test("枚举取值越界回错误回执", () => {
  const outcome = matchRoute(memory, ["search", "kw", "--level", "X"]);
  assert.match(
    failureText(outcome),
    /memory search: 参数 level 取值不在枚举内：X（可用：G, P, S）/,
  );
});

test("类型不符回错误回执", () => {
  const outcome = matchRoute(memory, ["search", "kw", "--limit", "abc"]);
  assert.match(failureText(outcome), /参数 limit 需要数字：abc/);
});

test("必填缺失回错误回执（位置参数与 flag 参数各一例）", () => {
  assert.match(failureText(matchRoute(memory, ["show"])), /缺必填参数：level/);
  const requiredFlag = normalizeCommandSpec({
    name: "flow",
    description: "流程",
    params: [{ name: "node", type: "string", required: true, flag: true }],
    execute: noop,
  });
  assert.match(failureText(matchRoute(requiredFlag, [])), /缺必填参数：--node/);
});

test("未知 flag 参数回错误回执", () => {
  const outcome = matchRoute(memory, ["search", "kw", "--nope", "1"]);
  assert.match(failureText(outcome), /未知参数：--nope/);
});

test("flag 参数缺取值回错误回执", () => {
  const outcome = matchRoute(memory, ["search", "kw", "--level"]);
  assert.match(failureText(outcome), /参数 --level 缺取值/);
});

test("词段既不是子命令也不是参数时回「未知子命令」", () => {
  const switchMode = normalizeCommandSpec({
    name: "switch",
    description: "切换模式",
    execute: noop,
    subcommands: [
      { name: "plan", description: "三段", execute: noop },
      { name: "pipeline8", description: "八段", execute: noop },
    ],
  });
  assert.match(
    failureText(matchRoute(switchMode, ["bogus"])),
    /未知子命令：bogus（可用：plan, pipeline8）/,
  );
});

test("多余位置参数回「多余参数」", () => {
  const outcome = matchRoute(memory, ["delete", "G", "tag", "extra"]);
  assert.match(failureText(outcome), /多余参数：extra/);
});

test("无执行回调的节点在缺子命令时回「需要子命令」", () => {
  assert.match(
    failureText(matchRoute(memory, [])),
    /需要子命令：memory（可用：search, show, delete）/,
  );
});

test("未知子命令的两路都不中：子命令不匹配、参数表也归约不了", () => {
  const outcome = matchRoute(memory, ["search", "kw", "another"]);
  assert.match(failureText(outcome), /^memory search: 多余参数：another$/);
});

test("reduceParams 对空参数表的多余词给出多余参数文案", () => {
  const plain = normalizeCommandSpec({
    name: "task",
    description: "任务树",
    execute: noop,
  });
  const outcome = reduceParams(plain.params, ["x"], plain);
  if (outcome.ok) assert.fail("应当归约失败");
  assert.match(outcome.text, /多余参数：x/);
});

test("归约结果只读", () => {
  const outcome = matchRoute(memory, ["search", "kw"]);
  if (!outcome.ok) assert.fail(failureText(outcome));
  assert.equal(Object.isFrozen(outcome.params), true);
  assert.equal(Object.isFrozen(outcome.path), true);
});
