/**
 * 骨架用例(`c-group/src/index.ts`)。
 *
 * 判据: 导出的 `name` 等于包名; `apply({})` 返回函数且重复调用不抛。
 *
 * 边界: 只读本包常量与被测函数, 不起宿主。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply, name } from "../src/index.ts";

test("bundle 条目名与包名一致", () => {
  assert.equal(name, "c-group");
});

test("apply 返回卸载函数, 重复调用不抛", () => {
  const dispose = apply({});
  assert.equal(typeof dispose, "function");
  assert.doesNotThrow(() => {
    dispose();
    dispose();
  });
  assert.doesNotThrow(() => {
    apply({});
  });
});
