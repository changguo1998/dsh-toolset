/**
 * 注销与 ctx 释放用例（TASKS 第 6 项 / PLAN 3.5）。
 *
 * 判据: 注销函数只摘本次登记的桶, 注销后同一工具名判定回到弃权（链上放行）; 重复注销幂等;
 *   本包卸载后规则表为空、判别已摘除; 漏调注销时规则留到卸载（进程级残留的兜底口径）。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import type { CConstrain } from "../src/index.ts";
import { FakeCtx } from "./fake-ctx.ts";

/** 装配一个假 ctx 并取服务面。 */
function setup(): {
  ctx: FakeCtx;
  service: CConstrain;
  dispose: () => void;
} {
  const ctx = new FakeCtx();
  const dispose = apply(ctx);
  return { ctx, service: ctx.service() as unknown as CConstrain, dispose };
}

test("注销后同一工具名不再判定（回到弃权）", () => {
  const { ctx, service } = setup();
  const off = service.register({ tools: ["read"], message: "禁止 read" });
  assert.equal(ctx.boundary?.judge({ toolName: "read" })?.verdict, "deny");

  off();
  assert.equal(
    ctx.boundary?.judge({ toolName: "read" }),
    undefined,
    "回到放行",
  );
  assert.equal(ctx.boundary?.registrations.length, 1, "判别者本身不摘除");
});

test("重复注销结果一致（幂等）", () => {
  const { ctx, service } = setup();
  const off = service.register({ tools: ["read"], message: "禁止 read" });
  off();
  off();
  off();
  assert.equal(ctx.boundary?.judge({ toolName: "read" }), undefined);
  assert.deepEqual(service.list(), []);
});

test("注销只摘本次登记的桶: 同名另一登记照旧生效", () => {
  const { ctx, service } = setup();
  const offFirst = service.register({ tools: ["read"], message: "第一条" });
  service.register({ tools: ["read"], message: "第二条" });

  offFirst();
  assert.deepEqual(ctx.boundary?.judge({ toolName: "read" }), {
    verdict: "deny",
    reason: "第二条",
  });
  assert.deepEqual(service.list(), [{ tools: ["read"], message: "第二条" }]);
});

test("注销多工具登记后索引一并清空", () => {
  const { ctx, service } = setup();
  const off = service.register({
    tools: ["read", "edit"],
    message: "禁用文件面",
  });
  off();
  assert.equal(ctx.boundary?.judge({ toolName: "read" }), undefined);
  assert.equal(ctx.boundary?.judge({ toolName: "edit" }), undefined);
});

test("漏调注销时规则留到卸载; dispose 后清空并摘判别", () => {
  const { ctx, service, dispose } = setup();
  service.register({ tools: ["read"], message: "禁止 read" });
  assert.equal(ctx.boundary?.judge({ toolName: "read" })?.verdict, "deny");

  dispose();
  assert.equal(ctx.boundary?.registrations.length, 0);
  assert.equal(ctx.boundary?.judge({ toolName: "read" }), undefined);
  assert.deepEqual(service.list(), []);
});

test("卸载后仍持有旧注销函数: 调用它不抛错也不影响外部", () => {
  const { ctx, service, dispose } = setup();
  const off = service.register({ tools: ["read"], message: "禁止 read" });
  dispose();
  off();
  off();
  assert.equal(ctx.boundary?.registrations.length, 0);
});
