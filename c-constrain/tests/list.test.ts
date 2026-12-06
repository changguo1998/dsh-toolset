/**
 * `list()` 只读视图用例（TASKS 第 7 项 / PLAN 3.6）。
 *
 * 判据: `list()` 按登记顺序返回工具名单与固定提示（无来源字段）; 注销即消失; 缺失判别面时
 *   仍可调用且不抛错; 返回值是副本, 改动它不影响规则表。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import type { ConstrainRule, CConstrain } from "../src/index.ts";
import { FakeCtx } from "./fake-ctx.ts";

/** 装配一个假 ctx 并取服务面。 */
function setup(options: ConstructorParameters<typeof FakeCtx>[0] = {}): {
  ctx: FakeCtx;
  service: CConstrain;
  dispose: () => void;
} {
  const ctx = new FakeCtx(options);
  const dispose = apply(ctx);
  return { ctx, service: ctx.service() as unknown as CConstrain, dispose };
}

test("未登记时 list 为空", () => {
  const { service } = setup();
  assert.deepEqual(service.list(), []);
});

test("list 按登记顺序返回工具名单与提示", () => {
  const { service } = setup();
  service.register({ tools: [" read ", "edit"], message: "禁用文件面" });
  service.register({ tools: "bash", message: "禁用 bash" });

  const view: readonly ConstrainRule[] = service.list();
  assert.deepEqual(view, [
    { tools: ["read", "edit"], message: "禁用文件面" },
    { tools: ["bash"], message: "禁用 bash" },
  ]);
  assert.deepEqual(
    Object.keys(view[0] ?? {}).sort(),
    ["message", "tools"],
    "视图只有工具名单与提示, 不含来源字段",
  );
});

test("同一工具多处登记时 list 保留每一条（判定侧拼接）", () => {
  const { service, ctx } = setup();
  service.register({ tools: ["read"], message: "第一条" });
  service.register({ tools: ["read"], message: "第二条" });
  assert.deepEqual(service.list(), [
    { tools: ["read"], message: "第一条" },
    { tools: ["read"], message: "第二条" },
  ]);
  assert.match(
    ctx.boundary?.judge({ toolName: "read" })?.reason ?? "",
    /第一条[\s\S]*第二条/,
  );
});

test("注销后该项从 list 消失, 其余保留", () => {
  const { service } = setup();
  const off = service.register({ tools: ["read"], message: "第一条" });
  service.register({ tools: ["edit"], message: "第二条" });
  off();
  assert.deepEqual(service.list(), [{ tools: ["edit"], message: "第二条" }]);
  off();
  assert.deepEqual(service.list(), [{ tools: ["edit"], message: "第二条" }]);
});

test("list 返回副本: 改动返回的数组不影响规则表", () => {
  const { service } = setup();
  service.register({ tools: ["read"], message: "禁用 read" });
  const view = service.list();
  (view as ConstrainRule[]).push({ tools: ["bash"], message: "外来项" });
  (view[0]?.tools as string[]).push("bash");
  assert.deepEqual(service.list(), [{ tools: ["read"], message: "禁用 read" }]);
});

test("缺判别面时 list 仍可调用并返回空", () => {
  const { service } = setup({ withBoundary: false });
  assert.deepEqual(service.list(), []);
});

test("dispose 后 list 为空", () => {
  const { service, dispose } = setup();
  service.register({ tools: ["read"], message: "禁用 read" });
  assert.equal(service.list().length, 1);
  dispose();
  assert.deepEqual(service.list(), []);
});
