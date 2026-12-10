/**
 * 用例：`attachEffect` 与 cordis `ctx.effect` 的契约。
 *
 * 判据（真机缺陷 2026-12-10 修）：cordis 的 `effect(execute)` **立即执行** `execute`，并把它的
 * **返回值**当注销函数。早先实现把 disposer 直接当 execute 传进去，等于当场注销 —— c_run
 * 登记后立刻被摘除，模型面看不到工具。本用例钉住「注册时不注销、卸载时才注销」。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { attachEffect } from "../src/faces.ts";

/** 模拟 cordis 的 effect：立即执行回调，保存其返回值作为注销函数。 */
function makeCtx(): {
  ctx: unknown;
  disposers: (() => void)[];
  executed: number;
} {
  const disposers: (() => void)[] = [];
  const state = { executed: 0 };
  const ctx = {
    effect(execute: () => () => void): void {
      state.executed += 1;
      disposers.push(execute());
    },
  };
  return {
    ctx,
    disposers,
    get executed() {
      return state.executed;
    },
  };
}

test("attachEffect：挂载时只登记、不注销", () => {
  const harness = makeCtx();
  let disposed = 0;
  const ok = attachEffect(harness.ctx, () => {
    disposed += 1;
  });
  assert.equal(ok, true);
  assert.equal(harness.executed, 1);
  assert.equal(disposed, 0, "挂载阶段不得执行 disposer");
  assert.equal(harness.disposers.length, 1);
  harness.disposers[0]?.();
  assert.equal(disposed, 1);
});

test("attachEffect：无 ctx / 无 effect / effect 抛错都回 false", () => {
  assert.equal(
    attachEffect(undefined, () => undefined),
    false,
  );
  assert.equal(
    attachEffect({}, () => undefined),
    false,
  );
  assert.equal(
    attachEffect(
      {
        effect() {
          throw new Error("boom");
        },
      },
      () => undefined,
    ),
    false,
  );
});
