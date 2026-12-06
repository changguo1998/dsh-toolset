/**
 * c-flow 骨架守成用例：入口导出与卸载幂等。
 *
 * 覆盖: `name` 与 bundle 条目一致、`provide` 声明服务名、`apply` 返回可重复调用的卸载函数。
 * 不含: 任务树、验收、命令面（实现期按 `TASKS.md` 补入）。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { apply, name, provide } from "../src/index.ts";

test("bundle 条目名与包名一致", () => {
  assert.equal(name, "c-flow");
});

test("声明服务面 cFlow", () => {
  assert.deepEqual(provide, ["cFlow"]);
});

test("apply 返回幂等卸载函数", () => {
  const dispose = apply({});
  assert.equal(typeof dispose, "function");
  dispose();
  dispose();
});
