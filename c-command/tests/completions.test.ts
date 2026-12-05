import assert from "node:assert/strict";
import test from "node:test";

import { filterCompletions, projectCompletions } from "../src/completions.ts";
import { normalizeCommandSpec } from "../src/spec.ts";

const noop = () => ({ kind: "success" as const });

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
        { name: "limit", type: "number", flag: true, hint: "n" },
      ],
      execute: noop,
    },
    { name: "show", description: "查看", execute: noop },
    { name: "delete", description: "删除", execute: noop },
  ],
});

const task = normalizeCommandSpec({
  name: "task",
  description: "任务树",
  execute: noop,
});
const guide = normalizeCommandSpec({
  name: "guide",
  description: "规则清单",
  execute: noop,
});

const roots = [memory, task, guide].map(projectCompletions);

test("投影与声明逐级一致：名称、说明、参数与子命令", () => {
  const tree = projectCompletions(memory);
  assert.equal(tree.name, "memory");
  assert.equal(tree.description, "多级记忆");
  assert.deepEqual(
    tree.subcommands.map((child) => child.name),
    ["search", "show", "delete"],
  );
  assert.deepEqual(
    tree.subcommands[0]?.params.map((param) => param.name),
    ["keyword", "level", "limit"],
  );
  assert.equal(tree.subcommands[0]?.description, "检索");
  assert.equal(Object.isFrozen(tree), true);
  assert.equal(Object.isFrozen(tree.subcommands), true);
});

test("无前缀回全树", () => {
  const all = filterCompletions(roots);
  assert.deepEqual(
    all.map((node) => node.name),
    ["memory", "task", "guide"],
  );
  assert.equal(all, roots);
});

test("第一段过滤命令名", () => {
  assert.deepEqual(
    filterCompletions(roots, "mem").map((node) => node.name),
    ["memory"],
  );
  assert.deepEqual(filterCompletions(roots, "zzz"), []);
});

test("后续段过滤子命令名：返回命中的子命令节点", () => {
  const matched = filterCompletions(roots, "memory se");
  assert.deepEqual(
    matched.map((node) => node.name),
    ["search"],
  );
  assert.equal(matched[0]?.description, "检索");

  const both = filterCompletions(roots, "memory s");
  assert.deepEqual(
    both.map((node) => node.name),
    ["search", "show"],
  );
});

test("补到子命令一级：末段留空时回该级子命令", () => {
  const matched = filterCompletions(roots, "memory search ");
  assert.equal(matched.length, 1);
  assert.equal(matched[0]?.name, "search");
  assert.deepEqual(
    matched[0]?.params.map((param) => param.name),
    ["keyword", "level", "limit"],
  );
});

test("末段以 - 开头时按 --name 前缀过滤该级参数", () => {
  const flags = filterCompletions(roots, "memory search --l");
  assert.equal(flags.length, 1);
  assert.equal(flags[0]?.name, "search");
  assert.deepEqual(
    flags[0]?.params.map((param) => param.name),
    ["level", "limit"],
  );

  const noMatch = filterCompletions(roots, "memory search --zzz");
  assert.deepEqual(noMatch[0]?.params, []);
});

test("前缀两侧空白不影响过滤", () => {
  assert.deepEqual(
    filterCompletions(roots, "  task  ").map((node) => node.name),
    ["task"],
  );
});
