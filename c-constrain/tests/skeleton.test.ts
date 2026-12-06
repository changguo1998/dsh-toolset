import assert from "node:assert/strict";
import test from "node:test";

import { apply, name, provide } from "../src/index.ts";

test("bundle 条目名与包目录一致", () => {
  assert.equal(name, "c-constrain");
});

test("服务面声明与规划一致", () => {
  assert.deepEqual(provide, ["cConstrain"]);
});

test("apply 返回卸载函数且对畸形 ctx 只告警", () => {
  const dispose = apply(null);
  assert.equal(typeof dispose, "function");
  dispose();
});
