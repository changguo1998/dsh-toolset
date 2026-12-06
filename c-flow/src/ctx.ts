/**
 * c-flow 的 ctx 面读取工具。
 *
 * 职责: 受保护读取 `ctx.get(name)` 的服务面、选定告警出口、登记 `ctx.effect` 卸载、归一注销函数。
 * 边界: 只读不判; 各类缺面（`cMemory` / `cCascade` / `cRun` / `cGuide` / `cBoundary` / `cTool` /
 *   `cCommand`）由调用方按语义降级（`c-flow/DESIGN.md` 第 6 节）。
 */

import { createWarner, stderrWarn } from "./log.ts";
import type { Warn, Warner } from "./log.ts";

/** 受保护读取 `ctx.get` 的服务面: 缺 `get`、抛错或空值都回 `undefined`。 */
export function readService<T>(ctx: unknown, name: string): T | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const get = (ctx as Record<string, unknown>)["get"];
  if (typeof get !== "function") return undefined;
  try {
    const value = (get as (key: string) => unknown).call(ctx, name);
    if (value === null || value === undefined) return undefined;
    return value as T;
  } catch {
    return undefined;
  }
}

/** 告警出口: 优先宿主 `ctx.logger(scope).info`, 否则写 stderr。 */
export function pickWarn(ctx: unknown, scope = "c-flow"): Warn {
  if (ctx === null || typeof ctx !== "object") return stderrWarn;
  const loggerFactory = (ctx as Record<string, unknown>)["logger"];
  if (typeof loggerFactory !== "function") return stderrWarn;
  try {
    const logger = (loggerFactory as (name: string) => unknown).call(
      ctx,
      scope,
    );
    if (logger === null || typeof logger !== "object") return stderrWarn;
    const info = (logger as Record<string, unknown>)["info"];
    if (typeof info !== "function") return stderrWarn;
    return (message: string): void => {
      (info as (text: string) => void).call(logger, message);
    };
  } catch {
    return stderrWarn;
  }
}

/** 造本包告警面（出口由 ctx 决定）。 */
export function createCtxWarner(ctx: unknown, scope = "c-flow"): Warner {
  return createWarner(pickWarn(ctx, scope));
}

/**
 * 把本次卸载动作登记到 `ctx.effect`。
 *
 * cordis 的 `effect(callback)` 会立即执行 `callback` 并要求返回注销函数, 故这里包一层
 * `() => dispose`。返回是否登记成功（无 `effect` 或抛错时回 `false`, 由调用方退回
 * 「返回卸载函数给宿主手调」）。
 */
export function attachEffect(ctx: unknown, dispose: () => void): boolean {
  if (ctx === null || typeof ctx !== "object") return false;
  const effect = (ctx as Record<string, unknown>)["effect"];
  if (typeof effect !== "function") return false;
  try {
    (effect as (execute: () => () => void) => unknown).call(
      ctx,
      (): (() => void) => dispose,
    );
    return true;
  } catch {
    return false;
  }
}

/** 把宿主返回的注销句柄归一为幂等 `() => void`（函数、`dispose` 方法或空值）。 */
export function asDisposer(returned: unknown): () => void {
  if (typeof returned === "function") {
    const fn = returned as () => unknown;
    return (): void => {
      try {
        fn();
      } catch {
        // 重复注销或 fiber 已失效: 不影响本包收尾
      }
    };
  }
  if (returned !== null && typeof returned === "object") {
    const dispose = (returned as Record<string, unknown>)["dispose"];
    if (typeof dispose === "function") {
      return (): void => {
        try {
          (dispose as () => unknown).call(returned);
        } catch {
          // 同上
        }
      };
    }
  }
  return (): void => {};
}
