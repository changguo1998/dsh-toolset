/**
 * c-sync 跨包公共类型。
 *
 * 职责: 服务面入参与回执的结构定义, 消费方只 `import type` 这里（经 `c-sync/src/index.ts` 再导出）。
 * 边界: 不含实现与默认值；字段级校验在 `resource.ts` / `lock.ts` / `alias.ts`。
 */

/** 资源种类：会话状态 / 队列 / 锁 / 时间 / 别名。 */
export type SyncResourceKind = "session" | "queue" | "lock" | "time" | "alias";

/** 登记请求。 */
export interface SyncRegistration {
  /** 资源种类。 */
  kind: SyncResourceKind;
  /** 资源标识。 */
  key: string;
  /** 登记方标识（会话 id / 进程名 / 包名）。 */
  owner: string;
  /** 存活时长（毫秒）：到期自动释放；缺省不过期。 */
  ttlMs?: number;
  /** 队列容量（仅 `queue` 种类有效）：同时在手的号数上限, 缺省 1。 */
  capacity?: number;
}

/** 登记句柄（`register` 返回, 跨调用传递）。 */
export interface SyncHandle {
  /** 句柄 id（进程内唯一）。 */
  readonly id: string;
  readonly kind: SyncResourceKind;
  readonly key: string;
  readonly owner: string;
  /** 存活时长（毫秒）；无则不过期。 */
  readonly ttlMs?: number;
  /** 队列容量（仅 `queue`）。 */
  readonly capacity?: number;
  /** 到期时刻（毫秒）；无则不过期。 */
  readonly expiresAt?: number;
  /** 是否已释放（`unregister` 后为真）。 */
  closed: boolean;
}

/** 资源的持有者条目。 */
export interface SyncHolder {
  handleId: string;
  owner: string;
  /** 到期时刻（毫秒）；无则不过期。 */
  expiresAt?: number;
}

/** 等待队列条目。 */
export interface SyncWaiter {
  member: string;
  /** 到达时刻（毫秒）。 */
  arrivedAt: number;
}

/** 单个资源的只读投影。 */
export interface SyncResourceSnapshot {
  kind: SyncResourceKind;
  key: string;
  holders: readonly SyncHolder[];
  /** 等待队列（按到达先后）。 */
  waiting: readonly SyncWaiter[];
  /** 已发号未归还的数量（仅 `queue`）。 */
  issued?: number;
  /** 队列容量（仅 `queue`）。 */
  capacity?: number;
  /** 最近一次 `wake` 投递的信号（仅 `queue`）。 */
  lastSignal?: unknown;
  /** 该资源最近更新时间（毫秒）。 */
  updatedAt: number;
}

/** `status` 回执。 */
export interface SyncStatusSnapshot {
  resources: readonly SyncResourceSnapshot[];
  /** 快照读取时刻（毫秒）。 */
  updatedAt: number;
  /** 本次快照是否读到跨进程键空间。 */
  crossProcess: boolean;
}

/** 跨进程互斥租约。 */
export interface SyncLease {
  key: string;
  /** 持有令牌：只有持牌方能续期与释放。 */
  token: string;
  /** 释放锁（幂等）；令牌被他人持有后释放为无操作。 */
  release(): Promise<void>;
}

/** `aliasList` 条目。 */
export interface SyncAlias {
  alias: string;
  sessionId: string;
  /** 该会话是否仍登记为存活（本进程在线或跨进程登记键仍在）。 */
  online: boolean;
}

/** 服务面：消费方经 `ctx.get("cSync")` 取用, 方法名与 5.0.1 的 c-sync 段一一对应。 */
export interface CSync {
  register(registration: SyncRegistration): Promise<SyncHandle>;
  unregister(handle: SyncHandle): Promise<void>;
  allocate(
    handle: SyncHandle,
    count?: number,
    deadlineMs?: number,
  ): Promise<readonly number[]>;
  wake(handle: SyncHandle, signal?: unknown): Promise<void>;
  exclusive(
    key: string,
    leaseMs: number,
    heartbeatMs?: number,
    waitMs?: number,
  ): Promise<SyncLease>;
  status(filter?: {
    kind?: SyncResourceKind;
    key?: string;
  }): Promise<SyncStatusSnapshot>;
  now(): number;
  schedule(delayMs: number, callback: () => void): () => void;
  interval(intervalMs: number, callback: () => void): () => void;
  report(
    sessionId: string,
    options?: { prefix?: string | undefined } | undefined,
  ): Promise<string>;
  aliasList(): Promise<readonly SyncAlias[]>;
  aliasClear(filter?: { alias?: string; sessionId?: string }): Promise<number>;
}

/** 失败类别：消费方据此降级（超时回退 / 不可用转进程内）。 */
export type SyncErrorCode = "unavailable" | "timeout" | "closed" | "invalid";

/** 服务面统一错误：`code` 区分降级路径, 消息一律以 `c-sync:` 起头。 */
export class CSyncError extends Error {
  readonly code: SyncErrorCode;

  constructor(code: SyncErrorCode, message: string) {
    super(message);
    this.name = "CSyncError";
    this.code = code;
  }
}
