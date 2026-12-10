/**
 * c-sync 读钟与排期（进程内底座）。
 *
 * 职责: `now` / `schedule` / `interval` 的两个实现 —— 真实定时器（`unref`, 随调用方 ctx 撤销）与手控时钟（测试用）；
 * 排期句柄幂等, 撤销后重复调用无副作用。
 * 边界: 不做跨进程调度；跨进程只经 Redis 时间资源登记到期条目（`resource.ts`）。
 */

/** 取消句柄（幂等）。 */
export type Disposer = () => void;

/** 进程内定时器统一面。 */
export interface Timers {
  now(): number;
  schedule(delayMs: number, callback: () => void): Disposer;
  interval(intervalMs: number, callback: () => void): Disposer;
}

export interface CreateTimersOptions {
  /** 调用方 ctx：带 `effect` 时排期随该 fiber 卸载撤销。 */
  ctx?: unknown;
  /** 时钟源（缺省 `Date.now`）；与 `ManualClock.now` 同源即可共用一张假表。 */
  now?: () => number;
  /** 是否 `unref` 定时器句柄（缺省 true：不拖住进程退出）。 */
  unref?: boolean;
}

/** 延迟归一：负数按 0，非有限数报错。 */
export function resolveDelay(delayMs: number): number {
  if (!Number.isFinite(delayMs)) {
    throw new RangeError(
      `c-sync: 定时延迟必须是有限数字（收到 ${String(delayMs)}）`,
    );
  }
  return delayMs < 0 ? 0 : delayMs;
}

/** 把撤销动作挂到 ctx 的 `effect` 上（无 effect 时由返回的 disposer 负责）。 */
export function attachEffect(ctx: unknown, dispose: Disposer): boolean {
  if (ctx === null || typeof ctx !== "object") return false;
  const effect = (ctx as Record<string, unknown>)["effect"];
  if (typeof effect !== "function") return false;
  try {
    // cordis 的 effect 会**立即执行**回调并用其返回值当注销函数：直接把 disposer 传进去
    // 等于当场清理（真机 2026-12-10 复现的同类缺陷），故必须包一层。
    (effect as (execute: () => Disposer) => unknown).call(ctx, () => dispose);
    return true;
  } catch {
    return false;
  }
}

/** 真实定时器实现（`unref` 缺省开启, 句柄挂 ctx effect）。 */
export function createTimers(options: CreateTimersOptions = {}): Timers {
  const readNow = options.now ?? Date.now;
  const unref = options.unref !== false;
  return {
    now: () => readNow(),
    schedule(delayMs, callback) {
      let handle: ReturnType<typeof setTimeout> | undefined;
      let done = false;
      const stop: Disposer = () => {
        if (done) return;
        done = true;
        if (handle !== undefined) clearTimeout(handle);
      };
      handle = setTimeout(() => {
        if (done) return;
        done = true;
        callback();
      }, resolveDelay(delayMs));
      if (unref) handle.unref?.();
      attachEffect(options.ctx, stop);
      return stop;
    },
    interval(intervalMs, callback) {
      let handle: ReturnType<typeof setInterval> | undefined;
      let done = false;
      const stop: Disposer = () => {
        if (done) return;
        done = true;
        if (handle !== undefined) clearInterval(handle);
      };
      handle = setInterval(() => {
        if (done) return;
        callback();
      }, resolveDelay(intervalMs));
      if (unref) handle.unref?.();
      attachEffect(options.ctx, stop);
      return stop;
    },
  };
}

/** 单次 `advance` 内最大触发步数（防 0 间隔重复排期把测试挂死）。 */
export const MAX_ADVANCE_STEPS = 100_000;

interface ManualEntry {
  at: number;
  delay: number;
  callback: () => void;
  repeat: boolean;
  disposed: boolean;
  seq: number;
}

/** 手控假时钟：`advance` 按到期顺序触发, 同刻到期的按插入序。 */
export class ManualClock implements Timers {
  #now: number;
  #seq = 0;
  #entries: ManualEntry[] = [];

  constructor(startMs = 0) {
    if (!Number.isFinite(startMs)) {
      throw new RangeError(
        `c-sync: ManualClock 起始时刻必须是有限数字（收到 ${String(startMs)}）`,
      );
    }
    this.#now = startMs;
  }

  now(): number {
    return this.#now;
  }

  /** 仍在排期中的条目数（已撤销 / 已触发的一次性不算）。 */
  get pending(): number {
    return this.#entries.filter((entry) => !entry.disposed).length;
  }

  schedule(delayMs: number, callback: () => void): Disposer {
    return this.#add(delayMs, callback, false);
  }

  interval(intervalMs: number, callback: () => void): Disposer {
    return this.#add(intervalMs, callback, true);
  }

  /** 把表往前拨 `ms` 毫秒（负数 / 非有限数报错）, 按到期顺序触发回调。 */
  advance(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) {
      throw new RangeError(
        `c-sync: ManualClock.advance 只接受非负有限毫秒（收到 ${String(ms)}）`,
      );
    }
    const target = this.#now + ms;
    for (let steps = 0; steps <= MAX_ADVANCE_STEPS; steps += 1) {
      const entry = this.#nextDue(target);
      if (entry === undefined) {
        this.#now = target;
        return;
      }
      this.#now = entry.at;
      if (entry.repeat) entry.at = entry.at + entry.delay;
      else entry.disposed = true;
      entry.callback();
    }
    throw new Error(
      "c-sync: ManualClock.advance 触发步数超限（疑似零间隔自我重排）",
    );
  }

  #add(delayMs: number, callback: () => void, repeat: boolean): Disposer {
    const delay = resolveDelay(delayMs);
    const entry: ManualEntry = {
      at: this.#now + (repeat ? Math.max(1, delay) : delay),
      delay,
      callback,
      repeat,
      disposed: false,
      seq: this.#seq,
    };
    this.#seq += 1;
    this.#entries.push(entry);
    return () => {
      entry.disposed = true;
    };
  }

  /** 取到期时刻不晚于 `target` 的最近一条（同刻按插入序）。 */
  #nextDue(target: number): ManualEntry | undefined {
    let best: ManualEntry | undefined;
    for (const entry of this.#entries) {
      if (entry.disposed || entry.at > target) continue;
      if (
        best === undefined ||
        entry.at < best.at ||
        (entry.at === best.at && entry.seq < best.seq)
      ) {
        best = entry;
      }
    }
    return best;
  }
}
