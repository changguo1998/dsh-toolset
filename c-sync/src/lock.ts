/**
 * c-sync 跨进程互斥：TTL 租约 + 心跳续期 + 按令牌释放。
 *
 * 职责: `exclusive` 的取锁、续期与释放；锁键值为持有令牌, 到期由 TTL 自动失效。
 * 边界: 只在 Redis 可用时提供（跨进程互斥的前提）；不可用时回明确失败, 不退化成进程内锁。
 */

import { CSyncError, type SyncLease } from "./types.ts";
import type { StoreChoice } from "./resource.ts";

export interface LockDeps {
  select(): Promise<StoreChoice>;
  warn(key: string, message: string): void;
  /** 时钟源（等待上限判定与租约诊断用）。 */
  timers: { now(): number };
}

/** 取锁等待的缺省上限（毫秒）。 */
export const DEFAULT_LOCK_WAIT_MS = 2_000;

/** 取锁重试轮询间隔（毫秒）。 */
const LOCK_POLL_MS = 20;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, Math.max(1, ms));
    timer.unref?.();
  });
}

function assertPositive(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new CSyncError(
      "invalid",
      `c-sync: ${field} 必须是正有限毫秒（收到 ${String(value)}）`,
    );
  }
  return value;
}

/** 令牌生成：进程内唯一即可（跨进程比较用字符串相等）。 */
function makeToken(): string {
  return `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 跨进程互斥的实现。 */
export class LockManager {
  private readonly deps: LockDeps;

  constructor(deps: LockDeps) {
    this.deps = deps;
  }

  /** 取锁：拿到租约返回, 等不到回超时, Redis 不可用回明确失败。 */
  async exclusive(
    key: string,
    leaseMs: number,
    heartbeatMs?: number,
    waitMs?: number,
  ): Promise<SyncLease> {
    if (typeof key !== "string" || key.length === 0) {
      throw new CSyncError(
        "invalid",
        `c-sync: 锁键必须是非空字符串（收到 ${String(key)}）`,
      );
    }
    const lease = assertPositive(leaseMs, "租约时长");
    if (
      heartbeatMs !== undefined &&
      assertPositive(heartbeatMs, "心跳间隔") >= lease
    ) {
      this.deps.warn(
        "lock-heartbeat",
        "[c-sync] warn: 心跳间隔不小于租约时长, 续期可能跟不上到期",
      );
    }
    const wait =
      waitMs === undefined ? DEFAULT_LOCK_WAIT_MS : Math.max(0, waitMs);
    const choice = await this.deps.select();
    if (!choice.crossProcess) {
      throw new CSyncError(
        "unavailable",
        `c-sync: exclusive 需要 Redis（跨进程互斥），当前 Redis 不可用（锁键 ${key}）`,
      );
    }
    const token = makeToken();
    const deadline = this.deps.timers.now() + wait;
    for (;;) {
      if (await choice.store.tryLock(key, token, lease)) break;
      if (this.deps.timers.now() >= deadline) {
        throw new CSyncError(
          "timeout",
          `c-sync: exclusive 等锁超时（${key}，${wait}ms）`,
        );
      }
      await sleep(LOCK_POLL_MS);
    }
    let released = false;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    const stopHeartbeat = (): void => {
      if (heartbeat !== undefined) clearInterval(heartbeat);
      heartbeat = undefined;
    };
    if (heartbeatMs !== undefined) {
      heartbeat = setInterval(() => {
        void choice.store.renewLock(key, token, lease).then(
          (ok) => {
            if (!ok) {
              stopHeartbeat();
              this.deps.warn(
                "lock-lost",
                `[c-sync] warn: 锁 ${key} 已到期或被他人持有, 停止续期`,
              );
            }
          },
          () => {
            stopHeartbeat();
            this.deps.warn(
              "lock-renew",
              `[c-sync] warn: 锁 ${key} 续期失败, 停止续期`,
            );
          },
        );
        heartbeat?.unref?.();
      }, heartbeatMs);
      heartbeat.unref?.();
    }
    return {
      key,
      token,
      release: async () => {
        if (released) return;
        released = true;
        stopHeartbeat();
        await choice.store.releaseLock(key, token);
      },
    };
  }
}
