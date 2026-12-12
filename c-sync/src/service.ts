/**
 * c-sync 服务面装配（两套实现拼同一服务面）。
 *
 * 职责: 把配置、连接、键空间、存储、资源 / 锁 / 别名 / 定时器拼成 `cSync` 服务面;
 * 每次调用按 Redis 可用性选实现（进程内 promise 链 / 跨进程 Redis）, 调用方不区分。
 * 边界: 不做命令登记（`command.ts`）与 bundle 接入（`index.ts`）; 降级路径全部在此收口。
 */

import {
  resolveConfig,
  type CSyncConfig,
  type ResolvedConfig,
} from "./config.ts";
import { createKeys, type SyncKeys } from "./keys.ts";
import { createRedisConnector, type RedisConnector } from "./redis.ts";
import { LocalStore, RedisStore } from "./store.ts";
import { ResourceManager, type StoreChoice } from "./resource.ts";
import { LockManager } from "./lock.ts";
import { AliasManager, DEFAULT_ONLINE_TTL_MS } from "./alias.ts";
import { createTimers, type Disposer, type Timers } from "./timers.ts";
import {
  CSyncError,
  type CSync,
  type SyncAlias,
  type SyncHandle,
  type SyncLease,
  type SyncRegistration,
  type SyncResourceKind,
  type SyncStatusSnapshot,
} from "./types.ts";

/** 服务面装配选项（宿主接线与用例注入用, 不进 profile 配置）。 */
export interface CSyncServiceOptions {
  /** 告警输出：缺省写 stderr；宿主可转成 ctx.logger。 */
  warn?: (message: string) => void;
  /** 时钟源：缺省真实定时器；用例可注入 `ManualClock`。 */
  timers?: Timers;
  /** 调用方 ctx：带 `effect` 时排期随插件卸载撤销。 */
  ctx?: unknown;
}

/** 服务面实现。 */
export class CSyncService implements CSync {
  readonly config: ResolvedConfig;
  readonly keys: SyncKeys;
  #connector: RedisConnector;
  #local = new LocalStore();
  #timers: Timers;
  #resource: ResourceManager;
  #lock: LockManager;
  #alias: AliasManager;
  #warn: (message: string) => void;
  #warnings = new Set<string>();
  #disposers = new Set<Disposer>();
  #disposed = false;

  constructor(config?: CSyncConfig, options: CSyncServiceOptions = {}) {
    this.config = resolveConfig(config);
    this.keys = createKeys(this.config.keyPrefix);
    this.#warn =
      options.warn ??
      ((message: string) => process.stderr.write(`${message}\n`));
    this.#timers = options.timers ?? createTimers({ ctx: options.ctx });
    this.#connector = createRedisConnector({
      ...this.config,
      onUnavailable: (message) => this.#warnOnce("redis-unavailable", message),
    });
    const select = (): Promise<StoreChoice> => this.#select();
    this.#resource = new ResourceManager({
      select,
      timers: this.#timers,
      pollIntervalMs: this.config.pollIntervalMs,
      warn: (key, message) => this.#warnOnce(key, message),
      active: () => !this.#disposed,
    });
    this.#lock = new LockManager({
      select,
      warn: (key, message) => this.#warnOnce(key, message),
      timers: this.#timers,
    });
    this.#alias = new AliasManager({
      select,
      now: () => this.#timers.now(),
      onlineTtlMs: DEFAULT_ONLINE_TTL_MS,
    });
  }

  async register(registration: SyncRegistration): Promise<SyncHandle> {
    return this.#call("register", () => this.#resource.register(registration));
  }

  async unregister(handle: SyncHandle): Promise<void> {
    return this.#call("unregister", () => this.#resource.unregister(handle));
  }

  async allocate(
    handle: SyncHandle,
    count?: number,
    deadlineMs?: number,
  ): Promise<readonly number[]> {
    return this.#call("allocate", () =>
      this.#resource.allocate(handle, count, deadlineMs),
    );
  }

  async wake(handle: SyncHandle, signal?: unknown): Promise<void> {
    return this.#call("wake", () => this.#resource.wake(handle, signal));
  }

  async exclusive(
    key: string,
    leaseMs: number,
    heartbeatMs?: number,
    waitMs?: number,
  ): Promise<SyncLease> {
    return this.#call("exclusive", () =>
      this.#lock.exclusive(key, leaseMs, heartbeatMs, waitMs),
    );
  }

  async status(filter?: {
    kind?: SyncResourceKind;
    key?: string;
  }): Promise<SyncStatusSnapshot> {
    return this.#call("status", () => this.#resource.status(filter));
  }

  now(): number {
    return this.#timers.now();
  }

  schedule(delayMs: number, callback: () => void): Disposer {
    return this.#track(this.#timers.schedule(delayMs, callback));
  }

  interval(intervalMs: number, callback: () => void): Disposer {
    return this.#track(this.#timers.interval(intervalMs, callback));
  }

  async report(
    sessionId: string,
    options?: { prefix?: string | undefined } | undefined,
  ): Promise<string> {
    return this.#call("report", () => this.#alias.report(sessionId, options));
  }

  async aliasList(): Promise<readonly SyncAlias[]> {
    return this.#call("aliasList", () => this.#alias.aliasList());
  }

  async aliasClear(filter?: {
    alias?: string;
    sessionId?: string;
  }): Promise<number> {
    return this.#call("aliasClear", () => this.#alias.aliasClear(filter));
  }

  /** 当前是否读到跨进程键空间（诊断与用例用, 不进服务面）。 */
  isCrossProcess(): boolean {
    return this.#connector.isAvailable();
  }

  /** 卸载：撤销排期、清上报别名、关连接；幂等。 */
  async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const dispose of this.#disposers) dispose();
    this.#disposers.clear();
    try {
      await this.#resource.dispose();
    } catch {
      // Registration cleanup is best effort during shutdown.
    }
    try {
      await this.#alias.clearReported();
    } catch {
      // Alias cleanup is best effort during shutdown.
    }
    await this.#connector.close();
  }

  /** 选实现：Redis 可用走跨进程, 否则只服务进程内资源。 */
  async #select(): Promise<StoreChoice> {
    const client = await this.#connector.get();
    if (client === undefined)
      return { store: this.#local, crossProcess: false };
    return { store: new RedisStore(client, this.keys), crossProcess: true };
  }

  /** 服务面调用收口：`CSyncError` 原样透出, 其余错误归一为不可用。 */
  async #call<T>(method: string, op: () => Promise<T>): Promise<T> {
    if (this.#disposed)
      throw new CSyncError("closed", `c-sync: ${method} 服务面已卸载`);
    try {
      return await op();
    } catch (error) {
      if (error instanceof CSyncError) throw error;
      this.#warnOnce(
        `call-${method}`,
        `[c-sync] warn: ${method} 调用失败（Redis 跨进程路径），按要求退回进程内或回明确失败：${String(error)}`,
      );
      throw new CSyncError(
        "unavailable",
        `c-sync: ${method} 跨进程调用失败：${String(error)}`,
      );
    }
  }

  #track(dispose: Disposer): Disposer {
    const tracked: Disposer = () => {
      dispose();
      this.#disposers.delete(tracked);
    };
    this.#disposers.add(tracked);
    return tracked;
  }

  #warnOnce(key: string, message: string): void {
    if (this.#warnings.has(key)) return;
    this.#warnings.add(key);
    this.#warn(message);
  }
}

/** 建服务面（宿主接线与用例共用同一入口）。 */
export function createCSyncService(
  config?: CSyncConfig,
  options?: CSyncServiceOptions,
): CSyncService {
  return new CSyncService(config, options);
}
