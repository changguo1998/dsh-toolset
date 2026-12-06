/**
 * 判别接线用例: cBoundary 服务面读取与判别注册（TASKS 第 4 项 / PLAN 3.3）。
 *
 * 判据: 有服务面时读到; 无 `get` / `get` 抛错 / 服务面无 `register` 时回 `undefined`;
 *   注册项字段为 `id: "c-constrain:tool-list"` / `use: "judge"` / `stage: "pre-execute"`;
 *   注销幂等, 回调查规则表当前内容（登记与注销都不重注册）。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { installJudge, readBoundaryFace } from "../src/boundary.ts";
import { JUDGE_ID } from "../src/judge.ts";
import { RuleTable } from "../src/rules.ts";
import { FakeBoundary, FakeCtx } from "./fake-ctx.ts";

test("取 cBoundary 服务面: 有 register 即可用", () => {
  const ctx = new FakeCtx();
  const face = readBoundaryFace(ctx as unknown as Record<string, unknown>);
  assert.equal(face, ctx.boundary);
});

test("取不到服务面的几种形态都回 undefined", () => {
  // 无 get
  const noGet = new FakeCtx({ withGet: false });
  assert.equal(
    readBoundaryFace(noGet as unknown as Record<string, unknown>),
    undefined,
  );

  // get 抛错
  const throwing = {
    get: (): unknown => {
      throw new Error("用例造: get 失败");
    },
  };
  assert.equal(readBoundaryFace(throwing), undefined);

  // 服务面缺失
  const missing = new FakeCtx({ withBoundary: false });
  assert.equal(
    readBoundaryFace(missing as unknown as Record<string, unknown>),
    undefined,
  );

  // 服务面没有 register
  const shapeLess = {
    get: (name: string): unknown =>
      name === "cBoundary" ? { list: (): unknown[] => [] } : undefined,
  };
  assert.equal(readBoundaryFace(shapeLess), undefined);
});

test("注册项字段与判别 id 口径", () => {
  const boundary = new FakeBoundary();
  const table = new RuleTable();
  table.add(["read"], "禁用 read");
  const unwire = installJudge({
    face: boundary,
    lookup: (tool) => table.lookup(tool),
  });

  assert.equal(boundary.registrations.length, 1);
  const registration = boundary.registrations[0]!;
  assert.equal(registration.id, JUDGE_ID);
  assert.equal(registration.use, "judge");
  assert.equal(registration.stage, "pre-execute");
  assert.equal(typeof registration.callback, "function");

  unwire();
  assert.equal(boundary.registrations.length, 0);
});

test("回调查规则表当前内容: 登记与注销都不重注册", () => {
  const boundary = new FakeBoundary();
  const table = new RuleTable();
  const unwire = installJudge({
    face: boundary,
    lookup: (tool) => table.lookup(tool),
  });

  assert.equal(boundary.judge({ toolName: "read" }), undefined, "未登记即弃权");

  const off = table.add(["read"], "禁用 read");
  assert.equal(boundary.judge({ toolName: "read" })?.verdict, "deny");
  assert.equal(boundary.registrations.length, 1, "登记不重注册");

  off();
  assert.equal(boundary.judge({ toolName: "read" }), undefined);
  assert.equal(boundary.registrations.length, 1, "注销不重注册");

  unwire();
});

test("注销幂等, 且 cBoundary 已卸载时忽略其抛错", () => {
  const table = new RuleTable();
  table.add(["read"], "禁用 read");

  // 正常路径: 二次注销不再调底层
  const boundary = new FakeBoundary();
  let calls = 0;
  const face = {
    register: (registration: Parameters<FakeBoundary["register"]>[0]) => {
      const inner = boundary.register(registration);
      return (): void => {
        calls += 1;
        inner();
      };
    },
  };
  const unwire = installJudge({ face, lookup: (tool) => table.lookup(tool) });
  unwire();
  unwire();
  assert.equal(calls, 1, "二次注销不再转发");

  // cBoundary 先卸载: 底层注销抛错不冒泡
  const unwireThrowing = installJudge({
    face: {
      register: () => {
        return (): void => {
          throw new Error("用例造: 已随 cBoundary 卸载");
        };
      },
    },
    lookup: (tool) => table.lookup(tool),
  });
  unwireThrowing();
  unwireThrowing();
});

test("注册抛错原样抛出（由装配层按 fail-closed 处理）", () => {
  const boundary = new FakeBoundary();
  boundary.failRegister = true;
  assert.throws(
    () => installJudge({ face: boundary, lookup: () => undefined }),
    /cBoundary\.register 拒绝/,
  );
});
