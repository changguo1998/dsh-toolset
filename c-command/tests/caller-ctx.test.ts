/**
 * 批 7 用例：命令登记注销随调用方 ctx 释放。
 *
 * 判据（`PACKAGES.md` 第 6 节「注销挂调用方 ctx（插件卸载即撤销）」）:
 * - `register(spec, { ctx })` 里 ctx 带 `effect` 时，本包把注销挂到它上面，ctx 析构即撤销登记；
 * - 不给 ctx 时行为不变（仍返回注销函数）；
 * - 显式注销与 ctx 注销双路径幂等。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { CCommandService } from "../src/index.ts";
import { Catalog } from "../src/catalog.ts";
import type { CommandSpec } from "../src/spec.ts";

/** 造一个收集 effect 回调的调用方 ctx。 */
function fakeCallerCtx(): { ctx: Record<string, unknown>; run(): void } {
  const effects: Array<() => () => void> = [];
  return {
    ctx: {
      effect: (execute: () => () => void): void => {
        effects.push(execute);
      },
    },
    run(): void {
      for (const execute of effects) execute()();
    },
  };
}

/** 只读命令声明（无子命令、无参数）。 */
function specOf(name: string): CommandSpec {
  return {
    name,
    description: `${name} 命令`,
    execute: () => ({ kind: "success", text: name }),
  };
}

test("给 ctx.effect：调用方析构时命令自动注销", () => {
  const service = new CCommandService(
    new Catalog(),
    {},
    {
      warnOnce: () => undefined,
    },
  );
  const caller = fakeCallerCtx();
  service.register(specOf("demo"), { ctx: caller.ctx });
  assert.deepEqual(
    service.completions().map((node) => node.name),
    ["demo"],
  );
  caller.run();
  assert.deepEqual(service.completions(), [], "ctx 析构后目录里已无该命令");
});

test("不给 ctx：行为不变，靠返回的注销函数", () => {
  const service = new CCommandService(
    new Catalog(),
    {},
    {
      warnOnce: () => undefined,
    },
  );
  const dispose = service.register(specOf("demo"));
  assert.equal(service.completions().length, 1);
  dispose();
  assert.equal(service.completions().length, 0);
});

test("显式注销与 ctx 注销双路径幂等", () => {
  const service = new CCommandService(
    new Catalog(),
    {},
    {
      warnOnce: () => undefined,
    },
  );
  const caller = fakeCallerCtx();
  const dispose = service.register(specOf("demo"), { ctx: caller.ctx });
  dispose();
  caller.run();
  assert.equal(service.completions().length, 0);
});

test("ctx 没有 effect：不挂载、不抛错", () => {
  const service = new CCommandService(
    new Catalog(),
    {},
    {
      warnOnce: () => undefined,
    },
  );
  const dispose = service.register(specOf("demo"), { ctx: {} });
  assert.equal(service.completions().length, 1);
  dispose();
  assert.equal(service.completions().length, 0);
});
