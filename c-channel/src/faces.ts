/**
 * 受保护读取宿主与依赖包的面、告警出口与公共小件。
 *
 * 职责: `ctx.get(<服务名>)` 的容错读取（缺面 / 抛错都回 `undefined`）、告警去重、告警出口
 *   （优先宿主 `logger`, 否则 stderr）、`ctx.effect` 挂载与错误文案归一。
 * 边界: 不 import 依赖包实现（一律结构类型加 `import type`）; 装配期缺面只告警一次。
 */

import type { WarnSink } from "./types.ts";

/** 错误文案前缀（本包全部明示例外以此起头）。 */
export const ERROR_PREFIX = "c-channel:";

/** 受保护读取 `ctx.get` 的服务面（缺面 / 抛错都回 `undefined`）。 */
export function readService<T>(
  ctx: unknown,
  serviceName: string,
): T | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const get = (ctx as Record<string, unknown>)["get"];
  if (typeof get !== "function") return undefined;
  try {
    const value = (get as (key: string) => unknown).call(ctx, serviceName);
    return value === null || value === undefined ? undefined : (value as T);
  } catch {
    return undefined;
  }
}

/** 宿主 `sessions` 的最小结构面（本包只读 `get` / `list`）。 */
export interface HostSessionLike {
  readonly id?: unknown;
  readonly header?: {
    readonly id?: unknown;
    readonly createdAt?: unknown;
    readonly origin?: unknown;
    readonly delegationDepth?: unknown;
  };
}

/** 宿主会话登记表的最小结构面。 */
export interface HostSessionsLike {
  get(id: string): HostSessionLike | null | undefined;
  list?(): readonly HostSessionLike[];
}

/** 受保护读取宿主 `sessions`（形状不符回 `undefined`）。 */
export function readSessions(ctx: unknown): HostSessionsLike | undefined {
  const value = readService<HostSessionsLike>(ctx, "sessions");
  if (value === undefined || typeof value.get !== "function") return undefined;
  return value;
}

/** 告警出口：优先宿主 logger, 否则写 stderr。 */
export function pickWarn(ctx: unknown, scope = "c-channel"): WarnSink {
  const ownPrefix = `[${scope}] `;
  const writeStderr = (message: string): void => {
    const line = message.startsWith(ownPrefix)
      ? message
      : `${ownPrefix}warn: ${message}`;
    process.stderr.write(`${line}\n`);
  };
  if (ctx !== null && typeof ctx === "object") {
    const loggerFactory = (ctx as Record<string, unknown>)["logger"];
    if (typeof loggerFactory === "function") {
      try {
        const logger = (loggerFactory as (name: string) => unknown).call(
          ctx,
          scope,
        );
        const info =
          logger !== null && typeof logger === "object"
            ? (logger as Record<string, unknown>)["info"]
            : undefined;
        if (typeof info === "function") {
          return (message: string) => {
            // 宿主 logger 的 scope 已输出 `[scope] `, 剥离消息文案里重复的前缀
            const hostMessage = message.startsWith(ownPrefix)
              ? message.slice(ownPrefix.length)
              : message;
            (info as (text: string) => void).call(logger, hostMessage);
          };
        }
      } catch {
        // Fall through to stderr.
      }
    }
  }
  return writeStderr;
}

/** 去重后的告警出口：按键去重, `count` 供用例断言告警条数。 */
export interface WarnOnce {
  (key: string, message: string): void;
  count(): number;
}

/** 告警去重：同一键只放行第一次（装配期缺面只告警一次）。 */
export function createWarnOnce(warn: WarnSink): WarnOnce {
  const seen = new Set<string>();
  const once = (key: string, message: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    warn(message);
  };
  return Object.assign(once, { count: () => seen.size });
}

/** 把撤销动作挂到 `ctx.effect`（无 effect / 抛错回 false）。 */
export function attachEffect(ctx: unknown, dispose: () => void): boolean {
  if (ctx === null || typeof ctx !== "object") return false;
  const effect = (ctx as Record<string, unknown>)["effect"];
  if (typeof effect !== "function") return false;
  try {
    // cordis 的 effect 会**立即执行**回调并用其返回值当注销函数：直接把 dispose 传进去
    // 等于当场注销（真机 2026-12-10 复现：c_channel 登记后被立刻摘除），故必须包一层。
    (effect as (execute: () => () => void) => unknown).call(ctx, () => dispose);
    return true;
  } catch {
    return false;
  }
}

/** 错误文案归一为 `c-channel:` 起头。 */
export function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.startsWith(ERROR_PREFIX)
    ? message
    : `${ERROR_PREFIX} ${message}`;
}

/** 从 `now` 面取当前时刻（cSync 在时用它的时钟, 用例可借此用假时钟）。 */
export function nowOf(readNow: (() => number) | undefined): number {
  if (readNow === undefined) return Date.now();
  try {
    const value = readNow();
    return Number.isFinite(value) ? value : Date.now();
  } catch {
    return Date.now();
  }
}
