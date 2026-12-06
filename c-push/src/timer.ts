/**
 * c-push 定时触发：入参校验、经 cSync 排期与撤销。
 *
 * 职责: 校验 `schedule` 入参（延时与间隔至少给一个）, 按参数排一次性延时与重复间隔,
 *   保存注销函数供 `pause` 与卸载撤销; cSync 排期面缺失时退回进程内 `unref` 定时器。
 * 边界: 到期后只调传入的触发函数（是否真的注入由 `c-push/src/cycle.ts` 的三道闸决定）。
 */

import type { Warner } from "./log.ts";
import { readService } from "./ctx.ts";
import type { PushState } from "./state.ts";
import type { PushScheduleInput } from "./types.ts";

/** 定时器面：本包只用到排期与读钟。 */
export interface TimerSurface {
  now(): number;
  schedule(delayMs: number, callback: () => void): () => void;
  interval(intervalMs: number, callback: () => void): () => void;
}

/** 入参非法时的固定开场语（便于用例与用户辨认）。 */
const INVALID_HEAD = "c-push: schedule 入参不合法";

/** 校验一个毫秒值：必须是有限数, 且不小于下界。 */
function checkMs(value: unknown, name: string, min: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(
      `${INVALID_HEAD}：${name} 必须是有限数字（收到 ${String(value)}）`,
    );
  }
  if (value < min) {
    throw new TypeError(
      `${INVALID_HEAD}：${name} 不能小于 ${min}（收到 ${String(value)}）`,
    );
  }
  return value;
}

/**
 * 校验 `schedule` 入参：延时与间隔至少给一个, 都不给抛明示例外。
 *
 * 只给延时表示触发一次, 给间隔表示重复（`c-push/PLAN.md` 第 7 节 7.1）。
 */
export function normalizeSchedule(
  input: PushScheduleInput | undefined,
): PushScheduleInput {
  const delayRaw = input?.delayMs;
  const intervalRaw = input?.intervalMs;
  if (delayRaw === undefined && intervalRaw === undefined) {
    throw new TypeError(
      `${INVALID_HEAD}：延时与间隔至少给一个（例如 { delayMs: 5000 } 触发一次，或 { intervalMs: 30000 } 重复触发）`,
    );
  }
  const delayMs =
    delayRaw === undefined ? undefined : checkMs(delayRaw, "delayMs", 0);
  const intervalMs =
    intervalRaw === undefined
      ? undefined
      : checkMs(intervalRaw, "intervalMs", 1);
  return {
    ...(delayMs === undefined ? {} : { delayMs }),
    ...(intervalMs === undefined ? {} : { intervalMs }),
  };
}

/** 进程内退回实现：`unref` 让定时器不拖住进程退出。 */
function processTimers(): TimerSurface {
  return {
    now: (): number => Date.now(),
    schedule(delayMs, callback) {
      const handle = setTimeout(callback, delayMs);
      handle.unref?.();
      return (): void => {
        clearTimeout(handle);
      };
    },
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
 * 取定时器面：优先 `ctx.get("cSync")` 的 `schedule` / `interval` / `now`, 缺面退回进程内定时器。
 *
 * 每次排期前现取, 故 cSync 后来才就绪也能用上; 缺面只告警一次。
 */
export function resolveTimers(ctx: unknown, warner: Warner): TimerSurface {
  const sync = readService<Partial<TimerSurface>>(ctx, "cSync");
  if (
    sync !== undefined &&
    typeof sync.schedule === "function" &&
    typeof sync.interval === "function"
  ) {
    const service = sync as TimerSurface;
    return {
      now: (): number =>
        typeof service.now === "function" ? service.now() : Date.now(),
      schedule: (delayMs, callback): (() => void) => {
        try {
          return service.schedule(delayMs, callback);
        } catch (error) {
          warner.warnOnce(
            "cSync-schedule-failed",
            `cSync.schedule 抛错, 本次定时未排上：${String(error)}`,
          );
          return (): void => {};
        }
      },
      interval: (intervalMs, callback): (() => void) => {
        try {
          return service.interval(intervalMs, callback);
        } catch (error) {
          warner.warnOnce(
            "cSync-interval-failed",
            `cSync.interval 抛错, 本次定时未排上：${String(error)}`,
          );
          return (): void => {};
        }
      },
    };
  }
  warner.warnOnce(
    "cSync-missing",
    "cSync 的排期面不可用，定时触发退回进程内定时器",
  );
  return processTimers();
}

/** 撤销全部已排期句柄（幂等）。 */
export function disarmTimers(state: PushState): void {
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
 * 按已登记的定时参数排期。
 *
 * 延时非空先排一次 `schedule`（一次性）, 间隔非空再排 `interval`（重复）; 已排期时不重复排。
 * 返回是否真的排了期。
 */
export function armTimers(
  state: PushState,
  fire: () => void,
  timers: TimerSurface,
): boolean {
  const input = state.schedule;
  if (input === undefined || state.armed) return false;
  if (input.delayMs !== undefined) {
    state.timers.add(timers.schedule(input.delayMs, fire));
  }
  if (input.intervalMs !== undefined) {
    state.timers.add(timers.interval(input.intervalMs, fire));
  }
  state.armed = true;
  return true;
}
