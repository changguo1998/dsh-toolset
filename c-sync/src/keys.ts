/**
 * c-sync 键空间分区（纯函数）。
 *
 * 职责: 五类资源的键名、有序集合 score 与 TTL 口径的本仓唯一定义处；全部键以 `keyPrefix` 起头。
 * 边界: 不碰连接、不做读写；`store.ts` 只按这里返回的键名操作 Redis。
 */

import type { SyncResourceKind } from "./types.ts";

/** 键空间分区：登记 / 等待队列 / 队列元信息 / 取号计数 / 锁 / 时间 / 别名与反查。 */
export interface SyncKeys {
  readonly prefix: string;
  /** `<前缀>reg:<种类>:<键>`：哈希, 字段为句柄 id, 值为持有者与到期时刻的 JSON。 */
  registration(kind: SyncResourceKind, key: string): string;
  /** `<前缀>q:<种类>:<键>`：有序集合, score 取到达毫秒加序号 / 1000。 */
  queue(kind: SyncResourceKind, key: string): string;
  /** `<前缀>qmeta:<种类>:<键>`：哈希, 容量、已发号数与最近信号。 */
  queueMeta(kind: SyncResourceKind, key: string): string;
  /** `<前缀>qticket:<种类>:<键>`：字符串, 发号计数。 */
  queueTicket(kind: SyncResourceKind, key: string): string;
  /** `<前缀>lock:<键>`：字符串, 值为持有令牌。 */
  lock(key: string): string;
  /** `<前缀>time:<键>`：有序集合, 到点毫秒为 score。 */
  time(key: string): string;
  /** `<前缀>alias:<别名>`：字符串, 值为会话 id。 */
  alias(alias: string): string;
  /** `<前缀>aliasrev:<会话 id>`：字符串, 值为别名。 */
  aliasReverse(sessionId: string): string;
  /** `<前缀>aliasseq`：字符串, 别名序号计数。 */
  aliasSeq(): string;
  /** `<前缀>wake:<种类>:<键>`：发布唤醒信号的频道。 */
  wakeChannel(kind: SyncResourceKind, key: string): string;
}

/** 建键空间：同一前缀下全部键名只经此工厂生成。 */
export function createKeys(prefix: string): SyncKeys {
  const at = (suffix: string): string => `${prefix}${suffix}`;
  return {
    prefix,
    registration: (kind, key) => at(`reg:${kind}:${key}`),
    queue: (kind, key) => at(`q:${kind}:${key}`),
    queueMeta: (kind, key) => at(`qmeta:${kind}:${key}`),
    queueTicket: (kind, key) => at(`qticket:${kind}:${key}`),
    lock: (key) => at(`lock:${key}`),
    time: (key) => at(`time:${key}`),
    alias: (alias) => at(`alias:${alias}`),
    aliasReverse: (sessionId) => at(`aliasrev:${sessionId}`),
    aliasSeq: () => at("aliasseq"),
    wakeChannel: (kind, key) => at(`wake:${kind}:${key}`),
  };
}

/** 等待队列 score：到达毫秒加序号 / 1000, 同刻到达按序号先后排。 */
export function queueScore(arrivedMs: number, seq: number): number {
  if (!Number.isFinite(arrivedMs))
    throw new RangeError(
      `c-sync: 到达时刻必须是有限数字（收到 ${String(arrivedMs)}）`,
    );
  const ordinal = Math.min(Math.max(Math.trunc(seq), 0), 999) / 1000;
  return arrivedMs + ordinal;
}

/** 存活时长归一为 Redis 的 TTL 毫秒；缺省或非正数表示不过期（返回 undefined）。 */
export function ttlMs(ttl: number | undefined): number | undefined {
  if (ttl === undefined) return undefined;
  if (!Number.isFinite(ttl) || ttl <= 0) return undefined;
  return Math.max(1, Math.round(ttl));
}

/** 别名格式：`<前缀>-<序号>`；序号为零基十进制。 */
export function formatAlias(seq: number): string {
  return `session-${seq}`;
}
