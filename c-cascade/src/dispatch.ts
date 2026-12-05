/**
 * 两条分派路径：notify 原样转发宿主实参，hook 透传 `next` 并原样交回返回值。
 *
 * 边界：不改载荷、不改判定、不去重、不合并、不定时；异常只隔离在单个订阅者，
 * 不把订阅者的异常抛回宿主调用方。
 */
import type { ChannelSpec } from "./channels.ts";
import type { CascadeCallback } from "./types.ts";

/** 告警出口（装配层注入 stderr 写入）。 */
export type Warn = (message: string) => void;

/** 宿主 waterfall 的末位 `next`：调用即交回宿主默认行为。 */
export type HostNext = () => unknown;

/** 取 `session/event` 通知里的 `event.type`；形状不符返回 `undefined`。 */
export function sessionEventType(event: unknown): string | undefined {
  if (event === null || typeof event !== "object") return undefined;
  const type = (event as { type?: unknown }).type;
  return typeof type === "string" ? type : undefined;
}

/**
 * notify 分派：实参原样、按注册序逐个回调，返回值忽略。
 * 单个订阅者抛错只记日志后继续；异步异常只记日志（本包不等待 notify 订阅者）。
 */
export function dispatchNotify(
  spec: ChannelSpec,
  callbacks: readonly CascadeCallback[],
  args: readonly unknown[],
  warn: Warn,
): void {
  for (const callback of callbacks) {
    try {
      const result = callback(...args);
      if (isThenable(result)) {
        void Promise.resolve(result).catch((error: unknown) => {
          warn(
            `${spec.event} 的 notify 订阅者异步异常，已隔离：${describe(error)}`,
          );
        });
      }
    } catch (error) {
      warn(`${spec.event} 的 notify 订阅者异常，已隔离：${describe(error)}`);
    }
  }
}

/**
 * hook 分派：把本组订阅者按注册序串成 `next` 链，链尾接宿主传入的 `next`。
 *
 * 订阅者不调 `next()` 即短路，其返回值原样交回宿主；订阅者抛错按弃权处理（转下一环）。
 * 返回值可能是 Promise（宿主 waterfall 的异步链），本包原样透传。
 */
export function dispatchHook(
  spec: ChannelSpec,
  callbacks: readonly CascadeCallback[],
  args: readonly unknown[],
  next: HostNext,
  warn: Warn,
): unknown {
  const invoke = (index: number): unknown => {
    const callback = callbacks[index];
    if (callback === undefined) return next();
    let advanced = false;
    const continueChain = (): unknown => {
      advanced = true;
      return invoke(index + 1);
    };
    let result: unknown;
    try {
      result = callback(...[...args, continueChain]);
    } catch (error) {
      // 订阅者自己没有推进链条时按弃权处理；已推进则原样抛回（属宿主链路自身的错）
      if (advanced) throw error;
      warn(`${spec.event} 的 hook 订阅者异常，按弃权继续：${describe(error)}`);
      return invoke(index + 1);
    }
    if (isThenable(result)) {
      return Promise.resolve(result).catch((error: unknown) => {
        if (advanced) throw error;
        warn(
          `${spec.event} 的 hook 订阅者异步异常，按弃权继续：${describe(error)}`,
        );
        return invoke(index + 1);
      });
    }
    return result;
  };
  return invoke(0);
}

/** 是否 thenable（订阅者可返回 Promise）。 */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  if (value === null) return false;
  if (typeof value !== "object" && typeof value !== "function") return false;
  return typeof (value as { then?: unknown }).then === "function";
}

/** 异常文本：Error 取 message，其余 String 化。 */
function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
