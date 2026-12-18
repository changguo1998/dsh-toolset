/**
 * c-sync 的两套实现（进程内底座 / 跨进程 Redis）。
 *
 * 职责: 把 PLAN 键空间表落成可执行操作 —— 登记、等待队列、锁、时间、别名各一组方法;
 * 进程内实现用 promise 链串行化, 跨进程实现用 Redis 命令与 Lua 脚本保证原子性。
 * 边界: 业务语义（校验、到期判定、投影装配）在 `resource.ts` / `lock.ts` / `alias.ts`；这里只做存储。
 */

import type { SyncKeys } from "./keys.ts";
import type { SyncResourceKind } from "./types.ts";
import type { RedisClient } from "./redis.ts";

/** 登记条目。 */
export interface RegistrationRecord {
  handleId: string;
  owner: string;
  /** 到期时刻（毫秒）；无则不过期。 */
  expiresAt?: number;
  /** 队列容量（仅 `queue` 种类）。 */
  capacity?: number;
  updatedAt: number;
}

/** 按种类 / 键读回的登记条目。 */
export interface RegistrationEntry {
  kind: SyncResourceKind;
  key: string;
  record: RegistrationRecord;
}

/** 等待队列状态。 */
export interface QueueState {
  /** 等待队列（按到达先后）。 */
  waiting: ReadonlyArray<{ member: string; arrivedAt: number }>;
  capacity: number;
  issued: number;
  lastSignal?: unknown;
  updatedAt: number;
}

/** `claim` 的判定结果。 */
export type ClaimResult =
  | { readonly kind: "granted"; readonly tickets: readonly number[] }
  | { readonly kind: "not-head" }
  | { readonly kind: "capacity" };

/** 到期条目（`time` 种类）。 */
export interface DueEntry {
  member: string;
  dueAt: number;
}

/** 存储面：两套实现同一组方法, 服务面按可用性选用。 */
export interface SyncStore {
  register(entry: RegistrationEntry, ttlMs?: number): Promise<void>;
  unregister(
    kind: SyncResourceKind,
    key: string,
    handleId: string,
  ): Promise<void>;
  registrations(
    kind?: SyncResourceKind,
    key?: string,
  ): Promise<readonly RegistrationEntry[]>;
  enqueue(
    kind: SyncResourceKind,
    key: string,
    member: string,
    score: number,
    ttlMs?: number,
  ): Promise<void>;
  dequeue(kind: SyncResourceKind, key: string, member: string): Promise<void>;
  claim(
    kind: SyncResourceKind,
    key: string,
    member: string,
    count: number,
    defaultCapacity: number,
  ): Promise<ClaimResult>;
  wake(
    kind: SyncResourceKind,
    key: string,
    signal: unknown,
    releaseCount: number,
  ): Promise<void>;
  queueState(kind: SyncResourceKind, key: string): Promise<QueueState>;
  tryLock(key: string, token: string, leaseMs: number): Promise<boolean>;
  renewLock(key: string, token: string, leaseMs: number): Promise<boolean>;
  releaseLock(key: string, token: string): Promise<boolean>;
  lockToken(key: string): Promise<string | undefined>;
  addDue(key: string, member: string, dueAt: number): Promise<void>;
  removeDue(key: string, member: string): Promise<void>;
  dueEntries(key: string): Promise<readonly DueEntry[]>;
  aliasSet(alias: string, sessionId: string): Promise<void>;
  aliasGet(alias: string): Promise<string | undefined>;
  aliasReverseGet(sessionId: string): Promise<string | undefined>;
  aliasRemove(alias: string, sessionId: string): Promise<void>;
  aliasEntries(): Promise<ReadonlyArray<{ alias: string; sessionId: string }>>;
  aliasNextSeq(): Promise<number>;
}

const REG_KEY_SEPARATOR = ":";

/** 进程内实现：全部表在内存, 操作经 promise 链串行化（同一进程内不抢占）。 */
export class LocalStore implements SyncStore {
  #chain: Promise<unknown> = Promise.resolve();
  #registrations = new Map<string, Map<string, RegistrationRecord>>();
  #queues = new Map<
    string,
    {
      waiting: Map<string, { score: number; arrivedAt: number }>;
      capacity: number;
      issued: number;
      lastSignal?: unknown;
      updatedAt: number;
    }
  >();
  #tickets = new Map<string, number>();
  #locks = new Map<string, { token: string; expiresAt: number }>();
  #aliases = new Map<string, string>();
  #aliasReverse = new Map<string, string>();
  #aliasSeq = 0;
  #due = new Map<string, Map<string, number>>();

  /** 串行化入口：所有写操作按调用顺序执行。 */
  #run<T>(fn: () => T): Promise<T> {
    const next = this.#chain.then(fn, fn);
    this.#chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  #bucket(
    kind: SyncResourceKind,
    key: string,
  ): Map<string, RegistrationRecord> {
    const id = `${kind}${REG_KEY_SEPARATOR}${key}`;
    let bucket = this.#registrations.get(id);
    if (bucket === undefined) {
      bucket = new Map();
      this.#registrations.set(id, bucket);
    }
    return bucket;
  }

  #queue(
    kind: SyncResourceKind,
    key: string,
  ): {
    waiting: Map<string, { score: number; arrivedAt: number }>;
    capacity: number;
    issued: number;
    lastSignal?: unknown;
    updatedAt: number;
  } {
    const id = `${kind}${REG_KEY_SEPARATOR}${key}`;
    let queue = this.#queues.get(id);
    if (queue === undefined) {
      queue = {
        waiting: new Map(),
        capacity: 1,
        issued: 0,
        updatedAt: Date.now(),
      };
      this.#queues.set(id, queue);
    }
    return queue;
  }

  async register(entry: RegistrationEntry): Promise<void> {
    await this.#run(() => {
      const bucket = this.#bucket(entry.kind, entry.key);
      bucket.set(entry.record.handleId, { ...entry.record });
      if (entry.kind === "queue" && entry.record.capacity !== undefined) {
        this.#queue(entry.kind, entry.key).capacity = entry.record.capacity;
      }
      if (entry.kind === "time" && entry.record.expiresAt !== undefined) {
        let entries = this.#due.get(entry.key);
        if (entries === undefined) {
          entries = new Map();
          this.#due.set(entry.key, entries);
        }
        entries.set(entry.record.handleId, entry.record.expiresAt);
      }
    });
  }

  async unregister(
    kind: SyncResourceKind,
    key: string,
    handleId: string,
  ): Promise<void> {
    await this.#run(() => {
      this.#bucket(kind, key).delete(handleId);
      this.#queue(kind, key).waiting.delete(handleId);
    });
  }

  async registrations(
    kind?: SyncResourceKind,
    key?: string,
  ): Promise<readonly RegistrationEntry[]> {
    return this.#run(() => {
      const now = Date.now();
      const out: RegistrationEntry[] = [];
      for (const [id, bucket] of this.#registrations) {
        const separator = id.indexOf(REG_KEY_SEPARATOR);
        const entryKind = id.slice(0, separator) as SyncResourceKind;
        const entryKey = id.slice(separator + 1);
        if (kind !== undefined && entryKind !== kind) continue;
        if (key !== undefined && entryKey !== key) continue;
        for (const [handleId, record] of bucket) {
          // Prune expired registrations while projecting.
          if (record.expiresAt !== undefined && record.expiresAt <= now) {
            bucket.delete(handleId);
            continue;
          }
          out.push({ kind: entryKind, key: entryKey, record: { ...record } });
        }
        if (bucket.size === 0) this.#registrations.delete(id);
      }
      return out;
    });
  }

  async enqueue(
    kind: SyncResourceKind,
    key: string,
    member: string,
    score: number,
  ): Promise<void> {
    await this.#run(() => {
      const queue = this.#queue(kind, key);
      queue.waiting.set(member, { score, arrivedAt: Math.floor(score) });
      queue.updatedAt = Date.now();
    });
  }

  async dequeue(
    kind: SyncResourceKind,
    key: string,
    member: string,
  ): Promise<void> {
    await this.#run(() => {
      this.#queue(kind, key).waiting.delete(member);
    });
  }

  async claim(
    kind: SyncResourceKind,
    key: string,
    member: string,
    count: number,
    defaultCapacity: number,
  ): Promise<ClaimResult> {
    return this.#run((): ClaimResult => {
      const queue = this.#queue(kind, key);
      const capacity = queue.capacity > 0 ? queue.capacity : defaultCapacity;
      const head = [...queue.waiting.entries()].sort(
        (a, b) => a[1].score - b[1].score,
      )[0];
      if (head === undefined || head[0] !== member) return { kind: "not-head" };
      if (queue.issued + count > capacity) return { kind: "capacity" };
      queue.issued += count;
      queue.waiting.delete(member);
      queue.updatedAt = Date.now();
      const id = `${kind}${REG_KEY_SEPARATOR}${key}`;
      const first = (this.#tickets.get(id) ?? 0) + 1;
      this.#tickets.set(id, first + count - 1);
      const tickets: number[] = [];
      for (let index = 0; index < count; index += 1)
        tickets.push(first + index);
      return { kind: "granted", tickets };
    });
  }

  async wake(
    kind: SyncResourceKind,
    key: string,
    signal: unknown,
    releaseCount: number,
  ): Promise<void> {
    await this.#run(() => {
      const queue = this.#queue(kind, key);
      queue.issued = Math.max(0, queue.issued - releaseCount);
      queue.lastSignal = signal;
      queue.updatedAt = Date.now();
    });
  }

  async queueState(kind: SyncResourceKind, key: string): Promise<QueueState> {
    return this.#run(() => {
      const queue = this.#queue(kind, key);
      const waiting = [...queue.waiting.entries()]
        .sort((a, b) => a[1].score - b[1].score)
        .map(([member, value]) => ({ member, arrivedAt: value.arrivedAt }));
      const state: QueueState = {
        waiting,
        capacity: queue.capacity,
        issued: queue.issued,
        updatedAt: queue.updatedAt,
      };
      if (queue.lastSignal !== undefined) state.lastSignal = queue.lastSignal;
      return state;
    });
  }

  async tryLock(key: string, token: string, leaseMs: number): Promise<boolean> {
    return this.#run(() => {
      const held = this.#locks.get(key);
      if (held !== undefined && held.expiresAt > Date.now()) return false;
      this.#locks.set(key, { token, expiresAt: Date.now() + leaseMs });
      return true;
    });
  }

  async renewLock(
    key: string,
    token: string,
    leaseMs: number,
  ): Promise<boolean> {
    return this.#run(() => {
      const held = this.#locks.get(key);
      if (
        held === undefined ||
        held.token !== token ||
        held.expiresAt <= Date.now()
      )
        return false;
      held.expiresAt = Date.now() + leaseMs;
      return true;
    });
  }

  async releaseLock(key: string, token: string): Promise<boolean> {
    return this.#run(() => {
      const held = this.#locks.get(key);
      if (held === undefined || held.token !== token) return false;
      this.#locks.delete(key);
      return true;
    });
  }

  async lockToken(key: string): Promise<string | undefined> {
    return this.#run(() => {
      const held = this.#locks.get(key);
      if (held === undefined) return undefined;
      if (held.expiresAt <= Date.now()) {
        this.#locks.delete(key);
        return undefined;
      }
      return held.token;
    });
  }

  async addDue(key: string, member: string, dueAt: number): Promise<void> {
    await this.#run(() => {
      let entries = this.#due.get(key);
      if (entries === undefined) {
        entries = new Map();
        this.#due.set(key, entries);
      }
      entries.set(member, dueAt);
    });
  }

  async removeDue(key: string, member: string): Promise<void> {
    await this.#run(() => {
      this.#due.get(key)?.delete(member);
    });
  }

  async dueEntries(key: string): Promise<readonly DueEntry[]> {
    return this.#run(() => {
      const entries = this.#due.get(key);
      if (entries === undefined) return [];
      const now = Date.now();
      const out: DueEntry[] = [];
      for (const [member, dueAt] of entries) {
        if (dueAt <= now) {
          entries.delete(member);
          continue;
        }
        out.push({ member, dueAt });
      }
      return out.sort((a, b) => a.dueAt - b.dueAt);
    });
  }

  async aliasSet(alias: string, sessionId: string): Promise<void> {
    await this.#run(() => {
      this.#aliases.set(alias, sessionId);
      this.#aliasReverse.set(sessionId, alias);
    });
  }

  async aliasGet(alias: string): Promise<string | undefined> {
    return this.#run(() => this.#aliases.get(alias));
  }

  async aliasReverseGet(sessionId: string): Promise<string | undefined> {
    return this.#run(() => this.#aliasReverse.get(sessionId));
  }

  async aliasRemove(alias: string, sessionId: string): Promise<void> {
    await this.#run(() => {
      this.#aliases.delete(alias);
      if (this.#aliasReverse.get(sessionId) === alias)
        this.#aliasReverse.delete(sessionId);
    });
  }

  async aliasEntries(): Promise<
    ReadonlyArray<{ alias: string; sessionId: string }>
  > {
    return this.#run(() =>
      [...this.#aliases.entries()].map(([alias, sessionId]) => ({
        alias,
        sessionId,
      })),
    );
  }

  async aliasNextSeq(): Promise<number> {
    return this.#run(() => {
      this.#aliasSeq += 1;
      return this.#aliasSeq;
    });
  }
}

/** 取号判定脚本：只有队首能领号, 容量按已发号数判定, 领号与摘除在同一个原子步内完成。 */
const CLAIM_SCRIPT = `local head = redis.call('ZRANGE', KEYS[1], 0, 0)
if #head == 0 or head[1] ~= ARGV[1] then return {-1} end
local issued = tonumber(redis.call('HGET', KEYS[2], 'issued') or '0')
local capacity = tonumber(redis.call('HGET', KEYS[2], 'capacity') or ARGV[4])
local count = tonumber(ARGV[2])
if issued + count > capacity then return {-2} end
redis.call('HINCRBY', KEYS[2], 'issued', count)
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('HSET', KEYS[2], 'updatedAt', ARGV[3])
local first = redis.call('INCRBY', KEYS[3], count) - count + 1
local out = {}
for i = 0, count - 1 do out[#out + 1] = first + i end
return out`;

/** 唤醒脚本：归还容量、记录信号并发布到频道, 供等待方与观察者看到「到号」。 */
const WAKE_SCRIPT = `local issued = tonumber(redis.call('HGET', KEYS[1], 'issued') or '0')
local released = tonumber(ARGV[1])
issued = issued - released
if issued < 0 then issued = 0 end
redis.call('HSET', KEYS[1], 'issued', issued, 'updatedAt', ARGV[2], 'lastSignal', ARGV[3])
redis.call('PUBLISH', KEYS[2], ARGV[3])
return issued`;

/** 续期脚本：令牌相符才延长租约。 */
const RENEW_SCRIPT = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
return 0`;

/** 释放脚本：按令牌校验后删除, 避免误释放他人持有的锁。 */
const RELEASE_SCRIPT = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;

/** 跨进程实现：每次操作直读 / 直写 Redis 键空间（键名全由 `keys.ts` 生成）。 */
export class RedisStore implements SyncStore {
  private readonly client: RedisClient;
  private readonly keys: SyncKeys;

  constructor(client: RedisClient, keys: SyncKeys) {
    this.client = client;
    this.keys = keys;
  }

  #decodeRecord(raw: string): RegistrationRecord | undefined {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed === null || typeof parsed !== "object") return undefined;
      const value = parsed as Record<string, unknown>;
      const handleId = value["handleId"];
      const owner = value["owner"];
      const updatedAt = value["updatedAt"];
      const expiresAt = value["expiresAt"];
      if (
        typeof handleId !== "string" ||
        typeof owner !== "string" ||
        typeof updatedAt !== "number"
      )
        return undefined;
      const record: RegistrationRecord = { handleId, owner, updatedAt };
      if (typeof expiresAt === "number") record.expiresAt = expiresAt;
      return record;
    } catch {
      return undefined;
    }
  }

  async register(entry: RegistrationEntry, ttlMsValue?: number): Promise<void> {
    const key = this.keys.registration(entry.kind, entry.key);
    await this.client.hSet(
      key,
      entry.record.handleId,
      JSON.stringify(entry.record),
    );
    if (ttlMsValue !== undefined) await this.client.pExpire(key, ttlMsValue);
    if (entry.kind === "queue" && entry.record.capacity !== undefined) {
      await this.client.hSet(
        this.keys.queueMeta(entry.kind, entry.key),
        "capacity",
        String(entry.record.capacity),
      );
    }
    if (entry.kind === "time" && entry.record.expiresAt !== undefined) {
      await this.client.zAdd(this.keys.time(entry.key), {
        score: entry.record.expiresAt,
        value: entry.record.handleId,
      });
    }
  }

  async unregister(
    kind: SyncResourceKind,
    key: string,
    handleId: string,
  ): Promise<void> {
    await this.client.hDel(this.keys.registration(kind, key), handleId);
    await this.client.zRem(this.keys.queue(kind, key), handleId);
    if (kind === "time") await this.client.zRem(this.keys.time(key), handleId);
  }

  async registrations(
    kind?: SyncResourceKind,
    key?: string,
  ): Promise<readonly RegistrationEntry[]> {
    const out: RegistrationEntry[] = [];
    const kinds: SyncResourceKind[] =
      kind === undefined
        ? ["session", "queue", "lock", "time", "alias"]
        : [kind];
    for (const current of kinds) {
      const pattern =
        key === undefined
          ? `${this.keys.prefix}reg:${current}:*`
          : this.keys.registration(current, key);
      const scanPattern = pattern.includes("*") ? pattern : undefined;
      const candidates: string[] = [];
      if (scanPattern === undefined) {
        candidates.push(pattern);
      } else {
        for await (const batch of this.client.scanIterator({
          MATCH: scanPattern,
          COUNT: 100,
        })) {
          candidates.push(...batch);
        }
      }
      for (const redisKey of candidates) {
        const raw = await this.client.hGetAll(redisKey);
        const entryKey = redisKey.slice(
          `${this.keys.prefix}reg:${current}:`.length,
        );
        for (const value of Object.values(raw)) {
          const record = this.#decodeRecord(value);
          if (record === undefined) continue;
          out.push({ kind: current, key: entryKey, record });
        }
      }
    }
    return out;
  }

  async enqueue(
    kind: SyncResourceKind,
    key: string,
    member: string,
    score: number,
    ttlMsValue?: number,
  ): Promise<void> {
    const queueKey = this.keys.queue(kind, key);
    await this.client.zAdd(queueKey, { score, value: member });
    if (ttlMsValue !== undefined)
      await this.client.pExpire(queueKey, ttlMsValue);
  }

  async dequeue(
    kind: SyncResourceKind,
    key: string,
    member: string,
  ): Promise<void> {
    await this.client.zRem(this.keys.queue(kind, key), member);
  }

  async claim(
    kind: SyncResourceKind,
    key: string,
    member: string,
    count: number,
    defaultCapacity: number,
  ): Promise<ClaimResult> {
    const reply = await this.client.eval(CLAIM_SCRIPT, {
      keys: [
        this.keys.queue(kind, key),
        this.keys.queueMeta(kind, key),
        this.keys.queueTicket(kind, key),
      ],
      arguments: [
        member,
        String(count),
        String(Date.now()),
        String(defaultCapacity),
      ],
    });
    const values = Array.isArray(reply)
      ? reply.map((item) => Number(item))
      : [];
    if (values.length === 0) return { kind: "not-head" };
    const first = values[0];
    if (first === -1) return { kind: "not-head" };
    if (first === -2) return { kind: "capacity" };
    return { kind: "granted", tickets: values };
  }

  async wake(
    kind: SyncResourceKind,
    key: string,
    signal: unknown,
    releaseCount: number,
  ): Promise<void> {
    await this.client.eval(WAKE_SCRIPT, {
      keys: [this.keys.queueMeta(kind, key), this.keys.wakeChannel(kind, key)],
      arguments: [
        String(releaseCount),
        String(Date.now()),
        JSON.stringify(signal ?? null),
      ],
    });
  }

  async queueState(kind: SyncResourceKind, key: string): Promise<QueueState> {
    const [entries, meta] = await Promise.all([
      this.client.zRangeWithScores(this.keys.queue(kind, key), 0, -1),
      this.client.hGetAll(this.keys.queueMeta(kind, key)),
    ]);
    const waiting = entries.map((entry) => ({
      member: entry.value,
      arrivedAt: Math.floor(entry.score),
    }));
    const updatedAt = Number(meta["updatedAt"] ?? 0);
    const state: QueueState = {
      waiting,
      capacity: Number(meta["capacity"] ?? 1),
      issued: Number(meta["issued"] ?? 0),
      updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
    };
    const lastSignal = meta["lastSignal"];
    if (lastSignal !== undefined) {
      try {
        state.lastSignal = JSON.parse(lastSignal) as unknown;
      } catch {
        state.lastSignal = lastSignal;
      }
    }
    return state;
  }

  async tryLock(key: string, token: string, leaseMs: number): Promise<boolean> {
    const reply = await this.client.set(this.keys.lock(key), token, {
      condition: "NX",
      expiration: { type: "PX", value: leaseMs },
    });
    return reply === "OK";
  }

  async renewLock(
    key: string,
    token: string,
    leaseMs: number,
  ): Promise<boolean> {
    const reply = await this.client.eval(RENEW_SCRIPT, {
      keys: [this.keys.lock(key)],
      arguments: [token, String(leaseMs)],
    });
    return Number(reply) === 1;
  }

  async releaseLock(key: string, token: string): Promise<boolean> {
    const reply = await this.client.eval(RELEASE_SCRIPT, {
      keys: [this.keys.lock(key)],
      arguments: [token],
    });
    return Number(reply) === 1;
  }

  async lockToken(key: string): Promise<string | undefined> {
    const reply = await this.client.get(this.keys.lock(key));
    return reply ?? undefined;
  }

  async addDue(key: string, member: string, dueAt: number): Promise<void> {
    await this.client.zAdd(this.keys.time(key), {
      score: dueAt,
      value: member,
    });
  }

  async removeDue(key: string, member: string): Promise<void> {
    await this.client.zRem(this.keys.time(key), member);
  }

  async dueEntries(key: string): Promise<readonly DueEntry[]> {
    const now = Date.now();
    const entries = await this.client.zRangeByScoreWithScores(
      this.keys.time(key),
      now,
      "+inf",
    );
    // Lazy cleanup of entries whose due time has passed.
    await this.client.zRemRangeByScore(
      this.keys.time(key),
      "-inf",
      String(now),
    );
    return entries
      .map((entry) => ({ member: entry.value, dueAt: entry.score }))
      .sort((a, b) => a.dueAt - b.dueAt);
  }

  async aliasSet(alias: string, sessionId: string): Promise<void> {
    await this.client.set(this.keys.alias(alias), sessionId);
    await this.client.set(this.keys.aliasReverse(sessionId), alias);
  }

  async aliasGet(alias: string): Promise<string | undefined> {
    const reply = await this.client.get(this.keys.alias(alias));
    return reply ?? undefined;
  }

  async aliasReverseGet(sessionId: string): Promise<string | undefined> {
    const reply = await this.client.get(this.keys.aliasReverse(sessionId));
    return reply ?? undefined;
  }

  async aliasRemove(alias: string, sessionId: string): Promise<void> {
    await this.client.del(this.keys.alias(alias));
    const reverse = await this.client.get(this.keys.aliasReverse(sessionId));
    if (reverse === alias)
      await this.client.del(this.keys.aliasReverse(sessionId));
  }

  async aliasEntries(): Promise<
    ReadonlyArray<{ alias: string; sessionId: string }>
  > {
    const prefix = `${this.keys.prefix}alias:`;
    const out: Array<{ alias: string; sessionId: string }> = [];
    for await (const batch of this.client.scanIterator({
      MATCH: `${prefix}*`,
      COUNT: 100,
    })) {
      for (const redisKey of batch) {
        const sessionId = await this.client.get(redisKey);
        if (sessionId === null) continue;
        out.push({ alias: redisKey.slice(prefix.length), sessionId });
      }
    }
    return out.sort((a, b) => a.alias.localeCompare(b.alias));
  }

  async aliasNextSeq(): Promise<number> {
    return this.client.incr(this.keys.aliasSeq());
  }
}
