/**
 * c-push 心跳定时：间隔校验、经 cSync 排期与撤销。
 *
 * 职责: 校验心跳间隔, 按间隔排期与撤销; cSync 排期面缺失时退回进程内 `unref` 定时器。
 * 边界: 到期后只调传入的触发函数（是否真的注入由 `c-push/src/cycle.ts` 的三道闸决定）。
 */

import type { Warner } from "./log.ts";
import { readService } from "./ctx.ts";
import type { PushState } from "./state.ts";

/** 缺省心跳间隔（毫秒）：10 秒。 */
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 10_000;

/** 心跳间隔下限（毫秒）：不足 1 毫秒按非法处理。 */
export const HEARTBEAT_MIN_INTERVAL_MS = 1;

/** 心跳定时器面：本包只用到重复间隔与读钟。 */
export interface TimerSurface {
  now(): number;
  interval(intervalMs: number, callback: () => void): () => void;
}

/** 校验心跳间隔：有限数字且不小于 1 毫秒，否则抛 `TypeError`。 */
export function normalizeHeartbeatInterval(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(
      `c-push: 心跳间隔必须是有限数字（收到 ${String(value)}）`,
    );
  }
  if (value < HEARTBEAT_MIN_INTERVAL_MS) {
    throw new TypeError(
      `c-push: 心跳间隔不能小于 ${HEARTBEAT_MIN_INTERVAL_MS} 毫秒（收到 ${String(value)}）`,
    );
  }
  return value;
}

/** 进程内退回实现：`unref` 让定时器不拖住进程退出。 */
function processTimers(): TimerSurface {
  return {
    now: (): number => Date.now(),
    interval(intervalMs, callback) {
      const handle = setInterval(callback, intervalMs);
      handle.unref?.();
      return (): void => {
        clearInterval(handle);
      };
    },
  };
}

/**
 * 取心跳定时器面：优先 `ctx.get("cSync")` 的 `interval` / `now`, 缺面退回进程内定时器。
 *
 * 每次排期前现取, 故 cSync 后来才就绪也能用上; 缺面只告警一次。
 */
export function resolveTimers(ctx: unknown, warner: Warner): TimerSurface {
  const sync = readService<Partial<TimerSurface>>(ctx, "cSync");
  if (sync !== undefined && typeof sync.interval === "function") {
    const service = sync as TimerSurface;
    return {
      now: (): number =>
        typeof service.now === "function" ? service.now() : Date.now(),
      interval: (intervalMs, callback): (() => void) => {
        try {
          return service.interval(intervalMs, callback);
        } catch (error) {
          warner.warnOnce(
            "cSync-interval-failed",
            `cSync.interval 抛错, 本次心跳未排上：${String(error)}`,
          );
          return (): void => {};
        }
      },
    };
  }
  warner.warnOnce(
    "cSync-missing",
    "cSync 的排期面不可用，心跳定时退回进程内定时器",
  );
  return processTimers();
}

/** 撤销全部心跳定时句柄（幂等）。 */
export function disarmHeartbeat(state: PushState): void {
  const handles = [...state.timers];
  state.timers.clear();
  state.armed = false;
  for (const dispose of handles) {
    try {
      dispose();
    } catch {
      // 句柄已释放或宿主侧已撤销：下一步照常
    }
  }
}

/**
 * 按当前心跳间隔排期。
 *
 * 已排期时不重复排；返回是否真的排了期。
 */
export function armHeartbeat(
  state: PushState,
  fire: () => void,
  timers: TimerSurface,
): boolean {
  if (state.armed) return false;
  state.timers.add(timers.interval(state.heartbeatIntervalMs, fire));
  state.armed = true;
  return true;
}
