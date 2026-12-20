/**
 * 用例公共假面：假 cSync（进程内伪实现）、假宿主 ctx、假 `sessions` 与手控时钟。
 *
 * 职责: 只提供用例需要的结构面 —— cSync 的 `register` / `unregister` / `wake` /
 *   `status` / `exclusive` / `now` / `interval` / `aliasList` 按 c-sync 的语义在进程内
 *   实现（队列资源的信号位即消息槽）, 并带故障开关; 假 ctx 提供 `get` / `provide` /
 *   `effect` / `on` / `logger`; 假 `sessions` 提供 `get` / `list`。
 * 边界: 只服务本包用例; 不实现 cSync 的取号等待与跨进程路径（真 Redis 用例在
 *   `live.test.ts`）。不 import 依赖包实现, 只 `import type` 公共类型。
 */

import type {
  CSync,
  SyncAlias,
  SyncHandle,
  SyncLease,
  SyncRegistration,
  SyncResourceKind,
  SyncResourceSnapshot,
  SyncStatusSnapshot,
} from "@dsh-toolset/c-sync";

import type { HostSessionLike, HostSessionsLike } from "../../src/faces.ts";

/** 取消句柄。 */
export type Disposer = () => void;

/** 手控时钟的一条排期。 */
interface ClockEntry {
  at: number;
  delay: number;
  callback: () => void;
  repeat: boolean;
  disposed: boolean;
  seq: number;
}

/** 手控时钟：`advance` 按到期顺序触发, 同刻按插入序。 */
export class FakeClock {
  #now: number;
  #seq = 0;
  #entries: ClockEntry[] = [];

  constructor(startMs = 1_700_000_000_000) {
    this.#now = startMs;
  }

  now(): number {
    return this.#now;
  }

  get pending(): number {
    return this.#entries.filter((entry) => !entry.disposed).length;
  }

  schedule(delayMs: number, callback: () => void): Disposer {
    return this.#add(delayMs, callback, false);
  }

  interval(intervalMs: number, callback: () => void): Disposer {
    return this.#add(intervalMs, callback, true);
  }

  advance(ms: number): void {
    const target = this.#now + ms;
    for (let steps = 0; steps < 10_000; steps += 1) {
      const due = this.#nextDue(target);
      if (due === undefined) {
        this.#now = target;
        return;
      }
      this.#now = due.at;
      if (due.repeat) due.at += Math.max(1, due.delay);
      else due.disposed = true;
      due.callback();
    }
    throw new Error("fake-clock: advance 触发步数超限");
  }

  #add(delayMs: number, callback: () => void, repeat: boolean): Disposer {
    const entry = {
      at: this.#now + (repeat ? Math.max(1, delayMs) : Math.max(0, delayMs)),
      delay: delayMs,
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

  #nextDue(target: number): ClockEntry | undefined {
    let best: ClockEntry | undefined;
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

/** 一个资源槽（登记 + 队列元信息）。 */
interface Slot {
  readonly kind: SyncResourceKind;
  readonly key: string;
  readonly holders: Map<string, string>;
  capacity: number;
  lastSignal?: unknown;
  updatedAt: number;
}

/** 假 cSync 的故障开关。 */
export interface FakeSyncOptions {
  /** 时钟源（缺省新建, 起始时刻为固定值）。 */
  readonly clock?: FakeClock;
  /** 预置别名表。 */
  readonly aliases?: readonly SyncAlias[];
  /** 预置会话资源键（`status({ kind: "session" })` 用）。 */
  readonly sessions?: readonly string[];
  /** `register` 抛错。 */
  readonly failRegister?: boolean;
  /** `wake` 抛错。 */
  readonly failWake?: boolean;
  /** `exclusive` 抛错（造锁不可用, 走序号退化路径）。 */
  readonly failExclusive?: boolean;
  /** `status` 抛错（造拉取失败）。 */
  readonly failStatus?: boolean;
  /** `aliasList` 抛错。 */
  readonly failAliasList?: boolean;
}

/** 假 cSync：把队列资源当消息槽（信号位存记录）, 另带故障开关。 */
export class FakeCSync implements CSync {
  readonly clock: FakeClock;
  readonly slots = new Map<string, Slot>();
  readonly handles = new Map<string, SyncHandle>();
  readonly aliases: SyncAlias[];
  readonly registrations: SyncRegistration[] = [];
  readonly wakes: Array<{ key: string; signal: unknown }> = [];
  #options: FakeSyncOptions;
  #seq = 0;
  #locks = new Set<string>();

  constructor(options: FakeSyncOptions = {}) {
    this.#options = options;
    this.clock = options.clock ?? new FakeClock();
    this.aliases = [...(options.aliases ?? [])];
    for (const key of options.sessions ?? []) {
      this.#slot("session", key).holders.set(`h-seed-${key}`, "seeded");
    }
  }

  /** 造一个已存在的资源槽（用例直接写信号位）。 */
  seedQueue(key: string, signal: unknown): void {
    const slot = this.#slot("queue", key);
    slot.holders.set(`h-seed-${this.#seq}`, "seeded");
    this.#seq += 1;
    slot.lastSignal = signal;
  }

  /** 某键的信号位（用例断言用）。 */
  signalOf(key: string): unknown {
    return this.slots.get(`queue\u0000${key}`)?.lastSignal;
  }

  async register(registration: SyncRegistration): Promise<SyncHandle> {
    if (this.#options.failRegister === true) {
      throw new Error("c-sync: register 失败（用例造）");
    }
    this.registrations.push({ ...registration });
    this.#seq += 1;
    const handle: SyncHandle = {
      id: `h-${String(this.#seq)}`,
      kind: registration.kind,
      key: registration.key,
      owner: registration.owner,
      closed: false,
      ...(registration.capacity === undefined
        ? {}
        : { capacity: registration.capacity }),
    };
    this.handles.set(handle.id, handle);
    this.#slot(handle.kind, handle.key).holders.set(handle.id, handle.owner);
    return handle;
  }

  async unregister(handle: SyncHandle): Promise<void> {
    const known = this.handles.get(handle.id);
    if (known === undefined) return;
    known.closed = true;
    this.handles.delete(handle.id);
    const slot = this.slots.get(`${known.kind}\u0000${known.key}`);
    slot?.holders.delete(known.id);
    if (slot !== undefined && slot.holders.size === 0) {
      this.slots.delete(`${known.kind}\u0000${known.key}`);
    }
  }

  async allocate(
    _handle: SyncHandle,
    count?: number,
    _deadlineMs?: number,
  ): Promise<readonly number[]> {
    const want = count ?? 1;
    return Array.from({ length: want }, (_, index) => index + 1);
  }

  async wake(handle: SyncHandle, signal?: unknown): Promise<void> {
    if (this.#options.failWake === true) {
      throw new Error("c-sync: wake 失败（用例造）");
    }
    if (handle.closed) throw new Error("c-sync: wake 资源已关闭");
    const slot = this.slots.get(`${handle.kind}\u0000${handle.key}`);
    if (slot === undefined) throw new Error("c-sync: wake 资源不存在");
    slot.lastSignal = signal;
    slot.updatedAt = this.clock.now();
    this.wakes.push({ key: handle.key, signal });
  }

  async exclusive(
    key: string,
    _leaseMs: number,
    _heartbeatMs?: number,
    _waitMs?: number,
  ): Promise<SyncLease> {
    if (this.#options.failExclusive === true) {
      throw new Error("c-sync: exclusive 失败（用例造）");
    }
    this.#locks.add(key);
    const locks = this.#locks;
    let released = false;
    const lease: SyncLease = {
      key,
      token: `t-${key}`,
      async release(): Promise<void> {
        if (released) return;
        released = true;
        locks.delete(key);
      },
    };
    return lease;
  }

  async status(filter?: {
    kind?: SyncResourceKind;
    key?: string;
  }): Promise<SyncStatusSnapshot> {
    if (this.#options.failStatus === true) {
      throw new Error("c-sync: status 失败（用例造）");
    }
    const resources: SyncResourceSnapshot[] = [];
    for (const slot of this.slots.values()) {
      if (filter?.kind !== undefined && slot.kind !== filter.kind) continue;
      if (filter?.key !== undefined && slot.key !== filter.key) continue;
      const snapshot: SyncResourceSnapshot = {
        kind: slot.kind,
        key: slot.key,
        holders: [...slot.holders].map(([handleId, owner]) => ({
          handleId,
          owner,
        })),
        waiting: [],
        updatedAt: slot.updatedAt,
        ...(slot.kind === "queue"
          ? { issued: 0, capacity: slot.capacity }
          : {}),
      };
      if (slot.lastSignal !== undefined) {
        (snapshot as { lastSignal?: unknown }).lastSignal = slot.lastSignal;
      }
      resources.push(snapshot);
    }
    resources.sort((left, right) =>
      `${left.kind}:${left.key}`.localeCompare(`${right.kind}:${right.key}`),
    );
    return { resources, updatedAt: this.clock.now(), crossProcess: true };
  }

  now(): number {
    return this.clock.now();
  }

  schedule(delayMs: number, callback: () => void): Disposer {
    return this.clock.schedule(delayMs, callback);
  }

  interval(intervalMs: number, callback: () => void): Disposer {
    return this.clock.interval(intervalMs, callback);
  }

  async report(sessionId: string): Promise<string> {
    const alias = `session-${String(this.aliases.length)}`;
    this.aliases.push({ alias, sessionId, online: true });
    return alias;
  }

  async aliasList(): Promise<readonly SyncAlias[]> {
    if (this.#options.failAliasList === true) {
      throw new Error("c-sync: aliasList 失败（用例造）");
    }
    return this.aliases.map((entry) => ({ ...entry }));
  }

  async aliasClear(filter?: {
    alias?: string;
    sessionId?: string;
  }): Promise<number> {
    const before = this.aliases.length;
    const kept = this.aliases.filter(
      (entry) =>
        (filter?.alias !== undefined ? entry.alias !== filter.alias : true) &&
        (filter?.sessionId !== undefined
          ? entry.sessionId !== filter.sessionId
          : true),
    );
    this.aliases.length = 0;
    this.aliases.push(...kept);
    return before - kept.length;
  }

  /** 当前仍被占着的锁键（用例断言释放）。 */
  get locks(): readonly string[] {
    return [...this.#locks];
  }

  #slot(kind: SyncResourceKind, key: string): Slot {
    const id = `${kind}\u0000${key}`;
    let slot = this.slots.get(id);
    if (slot === undefined) {
      slot = {
        kind,
        key,
        holders: new Map(),
        capacity: 1,
        updatedAt: this.clock.now(),
      };
      this.slots.set(id, slot);
    }
    return slot;
  }
}

/** 假宿主会话登记表。 */
export class FakeSessions implements HostSessionsLike {
  readonly map = new Map<string, HostSessionLike>();

  constructor(initial: Readonly<Record<string, HostSessionLike>> = {}) {
    for (const [id, session] of Object.entries(initial))
      this.map.set(id, session);
  }

  add(session: HostSessionLike & { id: string }): void {
    this.map.set(session.id, session);
  }

  remove(id: string): void {
    this.map.delete(id);
  }

  get(id: string): HostSessionLike | undefined {
    return this.map.get(id);
  }

  list(): readonly HostSessionLike[] {
    return [...this.map.values()];
  }
}

/** 造一个顶层会话对象。 */
export function topSession(id: string, createdAt = 1): HostSessionLike {
  return { id, header: { id, createdAt } };
}

/** 造假会话对象（`origin: "subagent"`）。 */
export function childSession(id: string, createdAt = 2): HostSessionLike {
  return { id, header: { id, createdAt, origin: "subagent" } };
}

/** 造 side 会话对象（`origin: "side"`）：侧边对话不参与根会话候选。 */
export function sideSession(id: string, createdAt = 3): HostSessionLike {
  return { id, header: { id, createdAt, origin: "side" } };
}

/** 造 rewind 会话对象（`origin: "rewind"`）：普通会话，仍参与根会话候选。 */
export function rewindSession(id: string, createdAt = 4): HostSessionLike {
  return { id, header: { id, createdAt, origin: "rewind" } };
}

/** 假宿主 ctx 的一次性事件记录。 */
export interface FakeCtx {
  /** `ctx.get(name)` 读的服务面表（用例可随时增删, 模拟面晚于本包就位）。 */
  readonly services: Map<string, unknown>;
  /** `ctx.effect` 收集到的撤销动作。 */
  readonly effects: Array<() => void>;
  /** `ctx.provide` 挂上的服务面。 */
  readonly provided: Map<string, unknown>;
  /** 宿主 logger 收到的 info 行。 */
  readonly logs: string[];
  /** 事件订阅（事件名 → 监听器列表）。 */
  readonly handlers: Map<string, Array<(...args: unknown[]) => unknown>>;
  /** 直接挂在 ctx 上的属性（如 `cChannelDispose`）。 */
  readonly props: Map<string, unknown>;
  /** 造好的 ctx 对象。 */
  readonly ctx: Record<string, unknown>;
  /** 触发某事件（如 `ready`）。 */
  emit(event: string): void;
}

/** 造一个假宿主 ctx（带 `get` / `provide` / `effect` / `on` / `logger`）。 */
export function makeCtx(
  options: {
    readonly services?: Readonly<Record<string, unknown>>;
    readonly withSignature?: {
      provide?: boolean;
      effect?: boolean;
      on?: boolean;
      logger?: boolean;
    };
    readonly logs?: string[];
  } = {},
): FakeCtx {
  const services = new Map<string, unknown>(
    Object.entries(options.services ?? {}),
  );
  const effects: Array<() => void> = [];
  const provided = new Map<string, unknown>();
  const logs: string[] = options.logs ?? [];
  const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>();
  const props = new Map<string, unknown>();
  const signature = options.withSignature ?? {};

  const ctx: Record<string, unknown> = {
    get(key: string): unknown {
      return services.get(key);
    },
    set(key: string, value: unknown): void {
      services.set(key, value);
    },
  };
  if (signature.provide !== false) {
    ctx["provide"] = (key: string, value: unknown): void => {
      provided.set(key, value);
    };
  }
  if (signature.effect !== false) {
    // cordis 语义：立即执行回调，保存其返回值作为撤销函数
    ctx["effect"] = (execute: () => () => void): void => {
      effects.push(execute());
    };
  }
  if (signature.on !== false) {
    ctx["on"] = (
      event: string,
      handler: (...args: unknown[]) => unknown,
    ): void => {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
    };
  }
  if (signature.logger !== false) {
    ctx["logger"] = (scope: string) => ({
      info: (message: string) => {
        // 模拟宿主 exporter: 输出行前加 `[scope] `
        logs.push(`[${scope}] ${message}`);
      },
    });
  }
  // 直接属性写入走 props 记录（极简 ctx 兜底路径看得到）。
  const proxy = new Proxy(ctx, {
    set(target, property, value): boolean {
      if (typeof property === "string" && !(property in target)) {
        props.set(property, value);
      }
      return Reflect.set(target, property, value);
    },
  });

  return {
    services,
    effects,
    provided,
    logs,
    handlers,
    props,
    ctx: proxy,
    emit(event: string): void {
      for (const handler of handlers.get(event) ?? []) handler();
    },
  };
}

/** 假 cTool：收集登记声明, 回注销函数。 */
export class FakeToolRegistrar {
  readonly tools: Array<{
    name: string;
    description: string;
    parameters: unknown;
    execute(input: unknown): Promise<unknown>;
    shortDescription?: string | undefined;
    initial?: boolean | undefined;
  }> = [];
  readonly disposed: string[] = [];
  failRegister = false;

  register(tool: {
    name: string;
    description: string;
    parameters: unknown;
    execute(input: unknown): Promise<unknown>;
    shortDescription?: string | undefined;
    initial?: boolean | undefined;
  }): unknown {
    if (this.failRegister)
      throw new Error("fake: cTool.register 拒绝（用例造）");
    if (this.tools.some((existing) => existing.name === tool.name)) {
      throw new Error(`fake: 已有同名工具 ${tool.name}`);
    }
    this.tools.push(tool);
    return {
      name: tool.name,
      dispose: () => {
        this.disposed.push(tool.name);
      },
    };
  }

  /** 按名取执行体。 */
  exec(name: string, input: unknown): Promise<unknown> {
    const tool = this.tools.find((entry) => entry.name === name);
    if (tool === undefined) throw new Error(`fake: 没有登记工具 ${name}`);
    return tool.execute(input);
  }
}
