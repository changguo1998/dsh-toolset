/**
 * 骨架守成用例：入口导出与卸载幂等。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { apply, name } from "../src/index.ts";

test("bundle 条目名与包名一致", () => {
  assert.equal(name, "preference-analysis");
});

test("apply 返回幂等卸载函数", () => {
  const dispose = apply({});
  assert.equal(typeof dispose, "function");
  dispose();
  dispose();
});
