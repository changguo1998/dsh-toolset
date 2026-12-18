/**
 * c-sync 共享资源：登记 / 释放 / 取号等待 / 唤醒 / 只读快照。
 *
 * 职责: 句柄表与资源语义（种类校验、容量、到期、FIFO 取号、截止时间）；
 * 读写经 `SyncStore` 两套实现, 键名与 TTL 口径由 `keys.ts` / `config.ts` 决定。
 * 边界: 不做锁与别名（`lock.ts` / `alias.ts`）, 不连 Redis（`redis.ts`）。
 */

import {
  CSyncError,
  type SyncHandle,
  type SyncRegistration,
  type SyncResourceKind,
  type SyncResourceSnapshot,
  type SyncStatusSnapshot,
  type SyncWaiter,
} from "./types.ts";
import { queueScore, ttlMs } from "./keys.ts";
import type { RegistrationEntry, SyncStore } from "./store.ts";
import type { Timers } from "./timers.ts";

/** 存储选择结果：`crossProcess` 为真表示本次选了 Redis 实现。 */
export interface StoreChoice {
  store: SyncStore;
  crossProcess: boolean;
}

/** 资源层依赖。 */
export interface ResourceDeps {
  /** 取当前可用的存储实现（Redis 不可用时回进程内）。 */
  select(): Promise<StoreChoice>;
  timers: Timers;
  /** 等待队列轮询间隔（毫秒）。 */
  pollIntervalMs: number;
  /** 降级告警（自带去重）。 */
  warn(key: string, message: string): void;
  /** 是否仍可服务（服务面卸载后等待循环立即收尾, 不留悬空轮询）。 */
  active(): boolean;
}

const KINDS: readonly SyncResourceKind[] = [
  "session",
  "queue",
  "lock",
  "time",
  "alias",
];

/** 队列缺省容量：单消费者。 */
export const DEFAULT_QUEUE_CAPACITY = 1;

function assertKind(kind: unknown): SyncResourceKind {
  if (typeof kind !== "string" || !KINDS.includes(kind as SyncResourceKind)) {
    throw new CSyncError(
      "invalid",
      `c-sync: 资源种类非法（收到 ${String(kind)}）`,
    );
  }
  return kind as SyncResourceKind;
}

function assertNonEmpty(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new CSyncError(
      "invalid",
      `c-sync: ${field} 必须是非空字符串（收到 ${String(value)}）`,
    );
  }
  return value;
}

function assertCount(count: unknown): number {
  if (count === undefined) return 1;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1) {
    throw new CSyncError(
      "invalid",
      `c-sync: 取号数量必须是正整数（收到 ${String(count)}）`,
    );
  }
  return count;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, Math.max(1, ms));
    timer.unref?.();
  });
}

/** 登记 / 取号 / 唤醒 / 快照的实现。 */
export class ResourceManager {
  #seq = 0;
  #handles = new Map<string, SyncHandle>();
  private readonly deps: ResourceDeps;

  constructor(deps: ResourceDeps) {
    this.deps = deps;
  }

  /** 登记共享资源, 回句柄。 */
  async register(registration: SyncRegistration): Promise<SyncHandle> {
    const kind = assertKind(registration.kind);
    const key = assertNonEmpty(registration.key, "资源键");
    const owner = assertNonEmpty(registration.owner, "持有者");
    const ttl = ttlMs(registration.ttlMs);
    this.#seq += 1;
    const now = this.deps.timers.now();
    const capacity =
      kind === "queue" ? this.#capacityOf(registration.capacity) : undefined;
    const handle: SyncHandle = {
      id: `h${this.#seq}-${Math.random().toString(36).slice(2, 8)}`,
      kind,
      key,
      owner,
      closed: false,
      ...(ttl !== undefined ? { expiresAt: now + ttl } : {}),
      ...(capacity !== undefined ? { capacity } : {}),
    };
    const record: RegistrationEntry = {
      kind,
      key,
      record: {
        handleId: handle.id,
        owner,
        updatedAt: now,
        ...(handle.expiresAt !== undefined
          ? { expiresAt: handle.expiresAt }
          : {}),
        ...(capacity !== undefined ? { capacity } : {}),
      },
    };
    const choice = await this.deps.select();
    await choice.store.register(record, ttl);
    this.#handles.set(handle.id, handle);
    return handle;
  }

  /** 释放登记：摘掉持有者、等待条目与到期条目, 句柄标为已关闭（重复释放无副作用）。 */
  async unregister(handle: SyncHandle): Promise<void> {
    const known = this.#findHandle(handle);
    if (known === undefined) {
      // A handle we already released is closed: treat the repeat as a no-op.
      if (
        handle !== null &&
        typeof handle === "object" &&
        handle.closed === true
      )
        return;
      throw new CSyncError(
        "invalid",
        `c-sync: 资源句柄不属于本进程（${String((handle as { id?: unknown } | null)?.id)}）`,
      );
    }
    if (known.closed) return;
    known.closed = true;
    const choice = await this.deps.select();
    await choice.store.unregister(known.kind, known.key, known.id);
    this.#handles.delete(known.id);
  }

  /** 取号：在 FIFO 队列中等号, 到号领号返回号码列表；超时 / 关闭回明确失败。 */
  async allocate(
    handle: SyncHandle,
    count?: number,
    deadlineMs?: number,
  ): Promise<readonly number[]> {
    const target = this.#assertHandle(handle);
    const want = assertCount(count);
    const deadline =
      deadlineMs === undefined
        ? undefined
        : this.deps.timers.now() + Math.max(0, deadlineMs);
    const member = this.#member(target);
    const choice = await this.deps.select();
    await choice.store.enqueue(
      target.kind,
      target.key,
      member,
      queueScore(this.deps.timers.now(), this.#waitSeq()),
      ttlMs(target.ttlMs),
    );
    for (;;) {
      if (!this.deps.active()) {
        throw new CSyncError(
          "closed",
          `c-sync: allocate 服务面已卸载（${target.kind}:${target.key}）`,
        );
      }
      const current = await this.deps.select();
      const claim = await current.store.claim(
        target.kind,
        target.key,
        member,
        want,
        target.capacity ?? DEFAULT_QUEUE_CAPACITY,
      );
      if (claim.kind === "granted") return claim.tickets;
      if (target.closed) {
        await current.store.dequeue(target.kind, target.key, member);
        throw new CSyncError(
          "closed",
          `c-sync: allocate 资源已关闭（${target.kind}:${target.key}）`,
        );
      }
      if (deadline !== undefined && this.deps.timers.now() >= deadline) {
        await current.store.dequeue(target.kind, target.key, member);
        throw new CSyncError(
          "timeout",
          `c-sync: allocate 等了没等到（${target.kind}:${target.key}）`,
        );
      }
      await sleep(this.deps.pollIntervalMs);
    }
  }

  /** 投信号：队列资源同时归还一个号位, 等待方随即可以到号。 */
  async wake(handle: SyncHandle, signal?: unknown): Promise<void> {
    const target = this.#assertHandle(handle);
    if (target.closed)
      throw new CSyncError(
        "closed",
        `c-sync: wake 资源已关闭（${target.kind}:${target.key}）`,
      );
    const choice = await this.deps.select();
    await choice.store.wake(target.kind, target.key, signal, 1);
  }

  /** 只读快照：每次直读键空间, 不缓存, 顺带剔除过期项。 */
  async status(filter?: {
    kind?: SyncResourceKind;
    key?: string;
  }): Promise<SyncStatusSnapshot> {
    const kind =
      filter?.kind === undefined ? undefined : assertKind(filter.kind);
    const key =
      filter?.key === undefined
        ? undefined
        : assertNonEmpty(filter.key, "资源键");
    const choice = await this.deps.select();
    const entries = await choice.store.registrations(kind, key);
    const now = this.deps.timers.now();
    const grouped = new Map<
      string,
      {
        kind: SyncResourceKind;
        key: string;
        holders: SyncResourceSnapshot["holders"][number][];
        updatedAt: number;
      }
    >();
    for (const entry of entries) {
      if (entry.record.expiresAt !== undefined && entry.record.expiresAt <= now)
        continue;
      const id = `${entry.kind}\u0000${entry.key}`;
      const bucket = grouped.get(id);
      const holder: SyncResourceSnapshot["holders"][number] = {
        handleId: entry.record.handleId,
        owner: entry.record.owner,
      };
      if (entry.record.expiresAt !== undefined)
        holder.expiresAt = entry.record.expiresAt;
      if (bucket === undefined) {
        grouped.set(id, {
          kind: entry.kind,
          key: entry.key,
          holders: [holder],
          updatedAt: entry.record.updatedAt,
        });
      } else {
        bucket.holders.push(holder);
        bucket.updatedAt = Math.max(bucket.updatedAt, entry.record.updatedAt);
      }
    }
    const resources: SyncResourceSnapshot[] = [];
    for (const bucket of grouped.values()) {
      const snapshot: SyncResourceSnapshot = {
        kind: bucket.kind,
        key: bucket.key,
        holders: bucket.holders,
        waiting: [],
        updatedAt: bucket.updatedAt,
      };
      if (bucket.kind === "queue") {
        const queue = await choice.store.queueState(bucket.kind, bucket.key);
        const waiting: SyncWaiter[] = queue.waiting.map((item) => ({
          member: item.member,
          arrivedAt: item.arrivedAt > 0 ? item.arrivedAt : bucket.updatedAt,
        }));
        snapshot.waiting = waiting;
        snapshot.issued = queue.issued;
        snapshot.capacity = queue.capacity;
        if (queue.lastSignal !== undefined)
          snapshot.lastSignal = queue.lastSignal;
        snapshot.updatedAt = Math.max(snapshot.updatedAt, queue.updatedAt);
      }
      if (bucket.kind === "time") {
        const due = await choice.store.dueEntries(bucket.key);
        snapshot.waiting = due.map((item) => ({
          member: item.member,
          arrivedAt: item.dueAt,
        }));
      }
      resources.push(snapshot);
    }
    resources.sort((a, b) =>
      `${a.kind}:${a.key}`.localeCompare(`${b.kind}:${b.key}`),
    );
    return { resources, updatedAt: now, crossProcess: choice.crossProcess };
  }

  /** 句柄校验：外部传入的句柄必须是本进程登记过的。 */
  #assertHandle(handle: SyncHandle): SyncHandle {
    const known = this.#findHandle(handle);
    if (known === undefined) {
      throw new CSyncError(
        "invalid",
        `c-sync: 资源句柄不属于本进程（${String((handle as { id?: unknown } | null)?.id)}）`,
      );
    }
    return known;
  }

  /** 查本进程句柄表（不校验）。 */
  #findHandle(handle: SyncHandle): SyncHandle | undefined {
    if (handle === null || typeof handle !== "object") return undefined;
    return this.#handles.get(handle.id);
  }

  #member(handle: SyncHandle): string {
    this.#seq += 1;
    return `${handle.id}#${this.#seq}`;
  }

  #waitSeq(): number {
    return this.#seq;
  }

  #capacityOf(capacity: number | undefined): number {
    if (capacity === undefined) return DEFAULT_QUEUE_CAPACITY;
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new CSyncError(
        "invalid",
        `c-sync: 队列容量必须是正整数（收到 ${String(capacity)}）`,
      );
    }
    return capacity;
  }

  /** 卸载：释放本进程登记过的全部资源（进程退出不把登记留在键空间里）。 */
  async dispose(): Promise<void> {
    for (const handle of [...this.#handles.values()]) {
      if (handle.closed) continue;
      try {
        await this.unregister(handle);
      } catch {
        // Registration cleanup is best effort during shutdown.
      }
    }
    this.#handles.clear();
  }
}
