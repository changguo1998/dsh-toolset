import assert from "node:assert/strict";
import test from "node:test";

import { name, provide } from "../src/index.ts";

test("bundle 条目名与包目录一致", () => {
  assert.equal(name, "c-boundary");
});

test("服务面声明与规划一致", () => {
  assert.deepEqual(provide, ["cBoundary"]);
});
