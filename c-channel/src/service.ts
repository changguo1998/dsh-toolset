/**
 * 服务面装配：`send` / `receive` / `lookup` 与启动清空、退出巡查。
 *
 * 职责: 只和根会话交流 —— 发送方固定取本进程根会话, 收件箱固定读根会话那一格; `send`
 *   先经 `lookup` 判在线（不在线直接报错）, 再在 `cSync.exclusive` 租约内分配序号、落盘
 *   并立即回消息 id; `receive` 一次全取（不分页、无游标、不删消息）, 与后台拉取的缓冲
 *   按消息 id 合并去重; `lookup` 转 `lookup.ts`。会话启动清空本会话收件箱, 退出巡查按
 *   宿主 `sessions.get` 取不到即认定目标已退出并释放发给它的消息。
 * 边界: 不拼键、不读写消息本体（归 `store.ts`）, 不定时（归 `poller.ts`）, 不登记工具
 *   （归 `tool.ts`）; 口径见本包 `PLAN.md` 第 2 节与 `IMPLEMENTATION.md` 5.10。
 */

import type { CSync, SyncLease } from "@dsh-toolset/c-sync";

import type { ResolvedCChannelConfig } from "./config.ts";
import { nowOf, type HostSessionsLike } from "./faces.ts";
import { lookupTarget } from "./lookup.ts";
import {
  buildMessageId,
  checkText,
  formatSeq,
  seqValue,
  toView,
  type ChannelMessageRecord,
} from "./message.ts";
import { ChannelPoller } from "./poller.ts";
import { pickRootSession } from "./session.ts";
import { ChannelStore } from "./store.ts";
import {
  ChannelError,
  type CChannel,
  type CChannelMessage,
  type CChannelSendInput,
  type CChannelTarget,
  type WarnSink,
} from "./types.ts";

/** 序号分配租约参数（锁不可用时退化为时刻加计数）。 */
export const SEQ_LOCK = {
  leaseMs: 2000,
  heartbeatMs: 500,
  waitMs: 1000,
} as const;

/** 去重缓冲上限（按到达时刻裁剪, 只用于本地缓存）。 */
export const CACHE_LIMIT = 1024;

/** 装配入参（宿主面一律按需读取, 便于用例注入假面）。 */
export interface CChannelServiceDeps {
  /** 归一后的配置。 */
  readonly config: ResolvedCChannelConfig;
  /** 告警出口。 */
  readonly warn: WarnSink;
  /** 告警去重出口（装配期缺面只告警一次）。 */
  readonly warnOnce?: (key: string, message: string) => void;
  /** 受保护读取 cSync（每调用一次取一次）。 */
  readonly getSync: () => CSync | undefined;
  /** 受保护读取宿主 `sessions`。 */
  readonly getSessions?: () => HostSessionsLike | undefined;
}

/** 服务面实现。 */
export class CChannelService implements CChannel {
  readonly #config: ResolvedCChannelConfig;
  readonly #warn: WarnSink;
  readonly #warnOnce: (key: string, message: string) => void;
  readonly #getSync: () => CSync | undefined;
  readonly #getSessions: () => HostSessionsLike | undefined;
  readonly #store: ChannelStore;
  readonly #poller: ChannelPoller;
  /** 后台拉取的本地缓冲（按消息 id 去重）。 */
  readonly #cache = new Map<string, ChannelMessageRecord>();
  /** 已发送过、且当时在本进程登记表里活着、需要巡查退出的目标会话 id。 */
  readonly #watched = new Set<string>();
  #rootSession: string | undefined;
  #rootResolved = false;
  #started = false;
  #disposed = false;
  /** 序号退化路径的进程内计数（锁不可用时保证同毫秒不撞号）。 */
  #seqFallback = 0;

  constructor(deps: CChannelServiceDeps) {
    this.#config = deps.config;
    this.#warn = deps.warn;
    this.#warnOnce = deps.warnOnce ?? (() => undefined);
    this.#getSync = deps.getSync;
    this.#getSessions = deps.getSessions ?? (() => undefined);
    this.#store = new ChannelStore({
      config: deps.config,
      getSync: deps.getSync,
      warn: deps.warn,
    });
    this.#poller = new ChannelPoller({
      intervalMs: deps.config.pollIntervalMs,
      tick: () => this.tick(),
      getSync: deps.getSync,
      warn: deps.warn,
    });
  }

  /** 本进程登记的存取层（用例与诊断用）。 */
  get store(): ChannelStore {
    return this.#store;
  }

  /** 后台拉取器（用例推进轮次用）。 */
  get poller(): ChannelPoller {
    return this.#poller;
  }

  /** 解析到的根会话 id（未解析时 `undefined`）。 */
  get rootSessionId(): string | undefined {
    return this.#rootSession;
  }

  /**
   * 装配后启动：解析根会话后清空本会话收件箱并起后台拉取。
   *
   * 宿主登记表可能晚于本包就绪, 故解析不到时不报错、留待首次调用再解析。
   */
  start(): void {
    if (this.#disposed) return;
    void this.#ensureStarted().catch((error: unknown) => {
      this.#warnOnce(
        "start-failed",
        `[c-channel] warn: 启动清空未完成：${errorTextOf(error)}`,
      );
    });
    this.#poller.start();
  }

  /** 一轮后台动作：拉取并入缓冲, 再巡查已退出的目标。 */
  async tick(): Promise<void> {
    if (this.#disposed) return;
    const sessionId = this.#rootSessionId();
    if (sessionId === undefined) return;
    try {
      const pulled = await this.#store.pull(sessionId);
      this.#absorb(pulled.records);
    } catch (error) {
      this.#warnOnce(
        "pull-failed",
        `[c-channel] warn: 拉取收件箱失败：${errorTextOf(error)}`,
      );
    }
    await this.sweepExited();
  }

  /**
   * 退出巡查：对本进程看到过活着的目标, 宿主 `sessions.get` 取不到即认定已退出,
   * 释放发给它的消息登记（跨进程目标不进巡查, 以免误删对外进程的消息）。
   */
  async sweepExited(): Promise<void> {
    if (this.#watched.size === 0) return;
    const sessions = this.#getSessions();
    if (sessions === undefined) return;
    for (const target of [...this.#watched]) {
      let alive: boolean;
      try {
        const session = sessions.get(target);
        alive = session !== undefined && session !== null;
      } catch {
        continue;
      }
      if (alive) continue;
      this.#watched.delete(target);
      try {
        const removed = await this.#store.removeLocal(target);
        if (removed > 0) {
          this.#warn(
            `[c-channel] info: 目标会话 ${target} 已退出, 清理发给它的 ${String(removed)} 条消息`,
          );
        }
      } catch (error) {
        this.#warn(
          `[c-channel] warn: 清理会话 ${target} 的消息失败：${errorTextOf(error)}`,
        );
      }
    }
  }

  async send(input: CChannelSendInput): Promise<string> {
    this.#assertActive("send");
    const from = this.#requireRootSession();
    const text = checkText(input?.text, this.#config.maxMessageChars);
    const target = input?.target;
    if (typeof target !== "string" || target.trim() === "") {
      throw new ChannelError("invalid", "目标不能为空（会话 id 或别名）");
    }
    const replyTo = input?.replyTo;
    if (
      replyTo !== undefined &&
      (typeof replyTo !== "string" || replyTo.trim() === "")
    ) {
      throw new ChannelError("invalid", "回复目标必须是非空消息 id");
    }
    // 先判在线再动键空间: 不合法或不在线都不写启动位、不落盘。
    const resolved = await this.lookup(target);
    if (resolved === undefined || !resolved.online) {
      throw new ChannelError(
        "offline",
        `目标「${target.trim()}」不在线, 消息未投（不复用离线目标: 只和在线会话通信）`,
      );
    }
    const to = resolved.sessionId;
    await this.#ensureStarted();
    const at = nowOf(() => this.#now());
    const seq = await this.#allocateSeq(to);
    const record: ChannelMessageRecord = {
      id: buildMessageId(at, seq),
      seq,
      from,
      to,
      text,
      at,
      ...(replyTo === undefined ? {} : { replyTo: replyTo.trim() }),
    };
    await this.#store.write(record);
    this.#absorb([record]);
    if (this.#locallyAlive(to)) this.#watched.add(to);
    return record.id;
  }

  async receive(): Promise<readonly CChannelMessage[]> {
    this.#assertActive("receive");
    const sessionId = this.#requireRootSession();
    await this.#ensureStarted();
    let pulled: readonly ChannelMessageRecord[] = [];
    try {
      const result = await this.#store.pull(sessionId);
      pulled = result.records;
      this.#absorb(result.records);
    } catch (error) {
      // 拉取失败时用本地缓冲照常回已收到的消息, 并告警一次; 不静默回空。
      this.#warnOnce(
        "receive-pull-failed",
        `[c-channel] warn: 收件箱拉取失败, 只回本地缓冲：${errorTextOf(error)}`,
      );
    }
    const merged = new Map<string, ChannelMessageRecord>();
    for (const record of this.#cache.values()) {
      if (record.to !== sessionId) continue;
      merged.set(record.id, record);
    }
    for (const record of pulled) merged.set(record.id, record);
    const ordered = [...merged.values()].sort(
      (left, right) => seqValue(left.seq) - seqValue(right.seq),
    );
    return ordered.map((record) => toView(record));
  }

  async lookup(target: string): Promise<CChannelTarget | undefined> {
    this.#assertActive("lookup");
    return lookupTarget(target, {
      getSync: this.#getSync,
      getSessions: this.#getSessions,
    });
  }

  /** 卸载：停后台拉取、释放本进程登记的消息与启动位; 幂等, 重复调用无副作用。 */
  async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    try {
      await this.#poller.stop();
    } catch {
      // 定时器停止失败不影响后续释放。
    }
    await this.#store.dispose();
    this.#cache.clear();
    this.#watched.clear();
  }

  /** 卸载标志（用例断言用）。 */
  get disposed(): boolean {
    return this.#disposed;
  }

  /** 启动清空：只在第一次拿到根会话时做一次（写启动位并释放本进程登记的历史消息）。 */
  async #ensureStarted(): Promise<void> {
    if (this.#started || this.#disposed) return;
    const sessionId = this.#rootSessionId();
    if (sessionId === undefined) return;
    this.#started = true;
    const at = this.#now();
    try {
      await this.#store.markStart(sessionId, at);
      await this.#store.removeLocal(sessionId);
      this.#cache.clear();
    } catch (error) {
      this.#started = false;
      throw error;
    }
  }

  /** 解析并缓存根会话 id; 解析不到回 `undefined`（不抛错）。 */
  #rootSessionId(): string | undefined {
    if (this.#rootResolved) return this.#rootSession;
    const sessionId = pickRootSession(
      this.#getSessions(),
      this.#config.sessionId,
      (key, message) => this.#warnOnce(key, message),
    );
    if (sessionId === undefined) return undefined;
    this.#rootSession = sessionId;
    this.#rootResolved = true;
    return sessionId;
  }

  /** 取根会话 id, 取不到即抛明示例外（不静默兜底）。 */
  #requireRootSession(): string {
    const sessionId = this.#rootSessionId();
    if (sessionId === undefined) {
      throw new ChannelError(
        "unavailable",
        "取不到本会话的根会话（宿主 sessions 未就绪或登记表为空）, send / receive 暂不可用",
      );
    }
    return sessionId;
  }

  /** 分配序号：租约内「现有最大序号加一」; 租约拿不到时退化为时刻加计数。 */
  async #allocateSeq(target: string): Promise<string> {
    const sync = this.#getSync();
    if (sync === undefined) return this.#fallbackSeq();
    let lease: SyncLease | undefined;
    try {
      lease = await sync.exclusive(
        `c-channel/seq/${target}`,
        SEQ_LOCK.leaseMs,
        SEQ_LOCK.heartbeatMs,
        SEQ_LOCK.waitMs,
      );
    } catch (error) {
      this.#warnOnce(
        "seq-lock-failed",
        `[c-channel] warn: 序号租约不可用, 退化为时刻加计数（只保证 id 唯一, 不保证序号严格单调）：${errorTextOf(error)}`,
      );
      return this.#fallbackSeq();
    }
    try {
      const highest = await this.#store.highestSeq(target);
      return formatSeq(highest + 1);
    } finally {
      try {
        await lease.release();
      } catch {
        // 释放失败由租约到期兜底。
      }
    }
  }

  /** 退化序号：到达毫秒乘一千加进程内计数（定宽后字符串序仍可用）。 */
  #fallbackSeq(): string {
    this.#seqFallback = (this.#seqFallback + 1) % 1000;
    return formatSeq(this.#now() * 1000 + this.#seqFallback);
  }

  /** 并入本地缓冲并按到达时刻裁剪。 */
  #absorb(records: readonly ChannelMessageRecord[]): void {
    for (const record of records) this.#cache.set(record.id, record);
    if (this.#cache.size <= CACHE_LIMIT) return;
    const ordered = [...this.#cache.values()].sort(
      (left, right) => left.at - right.at,
    );
    const overflow = ordered.length - CACHE_LIMIT;
    for (let index = 0; index < overflow; index += 1) {
      const record = ordered[index];
      if (record !== undefined) this.#cache.delete(record.id);
    }
  }

  /** 目标是否在本进程宿主登记表里活着。 */
  #locallyAlive(sessionId: string): boolean {
    const sessions = this.#getSessions();
    if (sessions === undefined) return false;
    try {
      const session = sessions.get(sessionId);
      return session !== undefined && session !== null;
    } catch {
      return false;
    }
  }

  /** 当前时刻（cSync 在时用它的时钟）。 */
  #now(): number {
    const sync = this.#getSync();
    return nowOf(sync === undefined ? undefined : () => sync.now());
  }

  /** 卸载后一律回明示例外。 */
  #assertActive(action: string): void {
    if (this.#disposed) {
      throw new ChannelError("closed", `服务面已卸载, ${action} 不可用`);
    }
  }
}

/** 错误文案（不改写前缀, 只压成字符串）。 */
function errorTextOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
