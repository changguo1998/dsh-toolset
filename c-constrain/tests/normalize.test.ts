/**
 * 名单与提示归一用例（TASKS 第 3 项 / PLAN 3.2）。
 *
 * 判据: 单名与单元素名单同义、逐项去首尾空白、去重保序; 空名单 / 空白项 / 非字符串项 /
 *   空提示一律抛 `TypeError`; 提示返回原文不改写; 大写字母项可检出（供登记期告警）。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  normalizeInput,
  normalizeMessage,
  normalizeTools,
  upperCaseTools,
} from "../src/normalize.ts";

test("单名与单元素名单同义", () => {
  assert.deepEqual(normalizeTools("read"), normalizeTools(["read"]));
  assert.deepEqual(normalizeTools("read"), ["read"]);
});

test("逐项去首尾空白、去重保序", () => {
  assert.deepEqual(normalizeTools(["  read ", "edit", "read", "edit"]), [
    "read",
    "edit",
  ]);
});

test("名单非法入参一律抛 TypeError", () => {
  const cases: readonly (readonly [string, unknown])[] = [
    ["空数组", []],
    ["空串（单名）", ""],
    ["只含空白的单名", "   "],
    ["只含空白的名单项", ["  "]],
    ["空串名单项", [""]],
    ["非字符串项", ["read", 1]],
    ["对象项", ["read", {}]],
    ["非数组非字符串", 1],
    ["对象入参", { read: true }],
    ["null", null],
    ["undefined", undefined],
  ];
  for (const [label, input] of cases) {
    assert.throws(
      () => normalizeTools(input),
      TypeError,
      `应抛 TypeError：${label}`,
    );
  }
});

test("提示去首尾空白后须非空, 返回原文不改写", () => {
  assert.equal(normalizeMessage("  禁止调用 read  "), "  禁止调用 read  ");
});

test("提示非法入参一律抛 TypeError", () => {
  for (const input of ["", "   ", 1, null, undefined, {}]) {
    assert.throws(() => normalizeMessage(input), TypeError);
  }
});

test("登记入参归一: 对象校验加名单与提示同批校验", () => {
  assert.deepEqual(normalizeInput({ tools: [" read "], message: "禁用" }), {
    tools: ["read"],
    message: "禁用",
  });
  for (const input of [null, undefined, "read", 1]) {
    assert.throws(() => normalizeInput(input), TypeError);
  }
  assert.throws(
    () => normalizeInput({ tools: [], message: "禁用" }),
    TypeError,
  );
  assert.throws(
    () => normalizeInput({ tools: ["read"], message: " " }),
    TypeError,
  );
  assert.throws(() => normalizeInput({ tools: ["read"] }), TypeError);
});

test("大写字母项可检出（登记期告警用, 不折叠大小写）", () => {
  assert.deepEqual(upperCaseTools(["read", "WebFetch", "Bash"]), [
    "WebFetch",
    "Bash",
  ]);
  assert.deepEqual(upperCaseTools(["read", "c_tool_query"]), []);
});
