/**
 * 用例：`apply` 挂卸载钩子时不得当场注销（cordis `ctx.effect` 契约）。
 *
 * 判据（真机缺陷 2026-12-10 修）：cordis 的 `effect(execute)` 立即执行 `execute` 并把它的
 * 返回值当注销函数。早先 `attachEffect` 把 disposer 直接当 execute 传进去，等于挂载即注销 ——
 * `coagent` 登记后立刻被摘除，模型面看不到工具。本用例钉住「挂载后工具仍在、卸载时才撤」。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";

test("apply：挂载后 coagent 仍登记在册，卸载时才撤销", () => {
  const registered: string[] = [];
  const disposers: (() => void)[] = [];
  const ctx = {
    effect(execute: () => () => void): void {
      disposers.push(execute());
    },
    get(name: string): unknown {
      if (name !== "cTool") return undefined;
      return {
        register(tool: { name: string }): () => void {
          registered.push(tool.name);
          return () => {
            registered.splice(registered.indexOf(tool.name), 1);
          };
        },
      };
    },
    logger: () => ({ info: () => {}, warn: () => {} }),
  };

  apply(ctx);
  assert.deepEqual(registered, ["coagent"], "挂载后工具必须仍在册");
  assert.ok(disposers.length > 0, "必须登记卸载钩子");
  for (const dispose of disposers) dispose();
  assert.deepEqual(registered, [], "卸载后工具应被撤销");
});
