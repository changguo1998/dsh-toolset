import assert from "node:assert/strict";
import test from "node:test";

import { extractTargetsFromTree } from "../src/targets.ts";
import { fixtureTree } from "./helpers.ts";

test("ts 样本：调用点与导入引用分开", () => {
  const { tree } = fixtureTree("sample.ts", "ts");
  const targets = extractTargetsFromTree(tree, "readFileSync");
  assert.equal(targets.length, 2);
  assert.deepEqual(
    targets.map((target) => `${target.role}@${target.range.startLine}`),
    ["reference@1", "call@9"],
  );
});

test("ts 样本：声明位置不算目标", () => {
  const { tree } = fixtureTree("sample.ts", "ts");
  assert.deepEqual(extractTargetsFromTree(tree, "load"), []);
  assert.deepEqual(extractTargetsFromTree(tree, "add"), []);
});

test("ts 样本：类型标注算引用点", () => {
  const { tree } = fixtureTree("sample.ts", "ts");
  const targets = extractTargetsFromTree(tree, "Options");
  assert.equal(targets.length, 1);
  assert.equal(targets[0]?.role, "reference");
  assert.equal(targets[0]?.range.startLine, 8);
});

test("ts 样本：构造引用算引用点", () => {
  const { tree } = fixtureTree("sample.ts", "ts");
  const targets = extractTargetsFromTree(tree, "Store");
  assert.equal(targets.length, 1);
  assert.equal(targets[0]?.role, "reference");
  assert.equal(targets[0]?.range.startLine, 24);
  assert.equal(targets[0]?.range.startCol, 19);
});

test("js 样本：函数调用与引用分开", () => {
  const { tree } = fixtureTree("sample.js", "js");
  const calls = extractTargetsFromTree(tree, "remember");
  // 声明 1 处不算，调用 1 处，导出对象里的简写属性 1 处引用
  assert.equal(calls.length, 2);
  assert.equal(calls.filter((target) => target.role === "call").length, 1);
  assert.equal(calls.filter((target) => target.role === "reference").length, 1);
});

test("py 样本：函数调用识别", () => {
  const { tree } = fixtureTree("sample.py", "py");
  const targets = extractTargetsFromTree(tree, "helper");
  assert.equal(targets.length, 1);
  assert.equal(targets[0]?.role, "call");
  assert.equal(targets[0]?.range.startLine, 15);
});

test("空符号与查不到时回空数组", () => {
  const { tree } = fixtureTree("sample.ts", "ts");
  assert.deepEqual(extractTargetsFromTree(tree, "  "), []);
  assert.deepEqual(extractTargetsFromTree(tree, "no-such-symbol"), []);
});

test("空树回空数组", () => {
  assert.deepEqual(extractTargetsFromTree({}, "x"), []);
});
