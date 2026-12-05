import assert from "node:assert/strict";
import test from "node:test";

import { symbolsStructure } from "../src/normalize/symbols.ts";
import type { StructureNode } from "../src/index.ts";
import { fixtureTree } from "./helpers.ts";

/** 按名字找节点（先序）。 */
function find(
  nodes: readonly StructureNode[],
  name: string,
): StructureNode | undefined {
  for (const node of nodes) {
    if (node.name === name) return node;
    const nested = find(node.children, name);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

/** 一级节点的种类与名字。 */
function topNames(nodes: readonly StructureNode[]): string[] {
  return nodes.map((node) => node.name ?? node.kind);
}

test("ts 样本：接口、函数、类与变量都在符号树上", () => {
  const { tree } = fixtureTree("sample.ts", "ts");
  const nodes = symbolsStructure(tree, "ts");
  assert.ok(nodes.length >= 4, `节点太少：${topNames(nodes).join(",")}`);
  const options = find(nodes, "Options");
  assert.equal(options?.kind, "interface");
  const load = find(nodes, "load");
  assert.equal(load?.kind, "function");
  assert.equal(load?.range.startLine, 8);
  assert.equal(load?.range.startCol, 8);
});

test("ts 样本：类体内的成员挂在类下", () => {
  const { tree } = fixtureTree("sample.ts", "ts");
  const nodes = symbolsStructure(tree, "ts");
  const store = find(nodes, "Store");
  assert.equal(store?.kind, "class");
  const memberNames =
    store?.children.map((child) => `${child.kind}:${child.name ?? ""}`) ?? [];
  assert.ok(memberNames.includes("method:add"), memberNames.join(","));
  assert.ok(memberNames.includes("method:list"), memberNames.join(","));
});

test("js 样本：函数、类与变量", () => {
  const { tree } = fixtureTree("sample.js", "js");
  const nodes = symbolsStructure(tree, "js");
  assert.ok(nodes.length >= 3);
  assert.equal(find(nodes, "remember")?.kind, "function");
  const counter = find(nodes, "Counter");
  assert.equal(counter?.kind, "class");
  assert.ok((counter?.children.length ?? 0) >= 2);
});

test("py 样本：函数、类、方法与赋值", () => {
  const { tree } = fixtureTree("sample.py", "py");
  const nodes = symbolsStructure(tree, "py");
  assert.equal(find(nodes, "helper")?.kind, "function");
  const runner = find(nodes, "Runner");
  assert.equal(runner?.kind, "class");
  const members = runner?.children.map((child) => child.kind) ?? [];
  assert.ok(members.includes("method"), members.join(","));
  assert.equal(find(nodes, "LIMIT")?.kind, "variable");
});

test("py 样本：类体内函数归 method，模块级函数归 function", () => {
  const { tree } = fixtureTree("sample.py", "py");
  const nodes = symbolsStructure(tree, "py");
  const helper = find(nodes, "helper");
  const run = find(nodes, "run");
  assert.equal(helper?.kind, "function");
  assert.equal(run?.kind, "method");
});

test("不规范语言回空树", () => {
  const { tree } = fixtureTree("sample.ts", "ts");
  assert.deepEqual(symbolsStructure(tree, "md"), []);
});

test("语法树为空时回空树", () => {
  assert.deepEqual(symbolsStructure({}, "ts"), []);
});
