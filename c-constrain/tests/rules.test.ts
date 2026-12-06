/**
 * 规则表用例: 分桶与扁平索引（TASKS 第 2 项 / PLAN 3.1）。
 *
 * 判据: 登记写桶与索引、一次登记多工具有效、同一工具多处登记按登记序拼接提示、注销整桶
 *   摘除并按剩余条目重算索引、二次注销幂等、`list()` 按登记顺序投影且返回副本。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { MESSAGE_SEPARATOR, RuleTable } from "../src/rules.ts";

test("登记写桶与索引: 命中回提示, 未命中回 undefined", () => {
  const table = new RuleTable();
  table.add(["read"], "禁止 read");
  assert.equal(table.lookup("read"), "禁止 read");
  assert.equal(table.lookup("edit"), undefined);
  assert.equal(table.size, 1);
});

test("一次登记多个工具都进索引", () => {
  const table = new RuleTable();
  table.add(["read", "edit"], "禁用文件面");
  assert.equal(table.lookup("read"), "禁用文件面");
  assert.equal(table.lookup("edit"), "禁用文件面");
  assert.equal(table.lookup("bash"), undefined);
});

test("同一工具多处登记: 提示按登记顺序拼接, 先登记者在前", () => {
  const table = new RuleTable();
  table.add(["read"], "第一条");
  table.add(["read", "edit"], "第二条");
  assert.equal(
    table.lookup("read"),
    `第一条${MESSAGE_SEPARATOR}第二条`,
    "按登记序拼接",
  );
  assert.equal(table.lookup("edit"), "第二条", "只登记一次的不拼接");
});

test("注销整桶摘除并按剩余条目重算索引", () => {
  const table = new RuleTable();
  const off = table.add(["read"], "第一条");
  table.add(["read"], "第二条");
  off();
  assert.equal(table.lookup("read"), "第二条");
  assert.equal(table.size, 1);
});

test("注销幂等: 重复调用不改表", () => {
  const table = new RuleTable();
  const offFirst = table.add(["read"], "第一条");
  table.add(["read"], "第二条");
  offFirst();
  offFirst();
  assert.equal(table.lookup("read"), "第二条");
  assert.equal(table.size, 1);
});

test("注销后无剩余条目时索引清空", () => {
  const table = new RuleTable();
  const off = table.add(["read", "edit"], "禁用");
  off();
  assert.equal(table.lookup("read"), undefined);
  assert.equal(table.lookup("edit"), undefined);
  assert.equal(table.size, 0);
});

test("list 按登记顺序投影工具名单与提示, 返回副本", () => {
  const table = new RuleTable();
  table.add(["read"], "第一条");
  table.add(["write"], "第二条");
  assert.deepEqual(table.list(), [
    { tools: ["read"], message: "第一条" },
    { tools: ["write"], message: "第二条" },
  ]);

  const view = table.list();
  (view[0]?.tools as string[]).push("bash");
  assert.equal(table.lookup("bash"), undefined, "改动返回值不影响规则表");
});

test("clear 清空桶与索引（卸载口径）", () => {
  const table = new RuleTable();
  table.add(["read"], "禁用");
  table.clear();
  assert.equal(table.lookup("read"), undefined);
  assert.deepEqual(table.list(), []);
  assert.equal(table.size, 0);
});
