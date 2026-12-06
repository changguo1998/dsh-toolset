/**
 * 用例：bundle 入口的最小契约（条目名、服务面声明、`apply` 对畸形 ctx 的处置）。
 *
 * 判据: `name` 与包目录一致; `provide` 与规划一致; `apply(null)` 只告警不抛, 且不注册服务面。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply, name, provide } from "../src/index.ts";

test("bundle 条目名与包目录一致", () => {
  assert.equal(name, "c-channel");
});

test("服务面声明与规划一致", () => {
  assert.deepEqual(provide, ["cChannel"]);
});

test("apply 对畸形 ctx 只告警, 不抛错、不返回卸载函数", () => {
  assert.doesNotThrow(() => apply(null));
  const returned = apply(undefined as unknown as object);
  assert.equal(returned, undefined);
});
