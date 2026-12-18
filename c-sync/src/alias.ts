/**
 * c-sync 会话上报与别名映射。
 *
 * 职责: `report` 分配别名并写双向映射（别名 → 会话 id、会话 id → 别名）, `aliasList` 读同一映射,
 * `aliasClear` 双路清除；上报同时登记 `session` 资源, 供在线状态跨进程可见。
 * 边界: 不做队列与锁；Redis 不可用时只服务本进程的别名表, 不阻塞。
 */

import { CSyncError, type SyncAlias } from "./types.ts";
import {
  ALIAS_PREFIX_TUI,
  ALIAS_SUFFIX_TRIES,
  aliasCandidate,
  aliasSuffixedCandidate,
} from "./alias-words.ts";
import type { StoreChoice } from "./resource.ts";

/** 会话在线登记的存活时长（毫秒）：上报即写, 到期自动下线。 */
export const DEFAULT_ONLINE_TTL_MS = 60_000;

export interface AliasDeps {
  select(): Promise<StoreChoice>;
  now(): number;
  onlineTtlMs?: number;
}

/** 会话上报与别名映射的实现。 */
export class AliasManager {
  #reported = new Set<string>();
  private readonly deps: AliasDeps;

  constructor(deps: AliasDeps) {
    this.deps = deps;
  }

  /**
   * 会话上报：已有别名就复用, 否则分配新别名并写双向映射与在线登记。
   *
   * 命名（用户 2026-12-12 裁定）：`<前缀><词表词>`，前缀由调用方按会话类型给（用户会话
   * `tui-`、子代理会话 `sub-`，缺省 `tui-`）；撞名时在原名后接 `-<随机 4 位 hex>`，
   * 最多试 `ALIAS_SUFFIX_TRIES` 次。
   */
  async report(
    sessionId: string,
    options?: { prefix?: string | undefined } | undefined,
  ): Promise<string> {
    if (typeof sessionId !== "string" || sessionId.length === 0) {
      throw new CSyncError(
        "invalid",
        `c-sync: 会话 id 必须是非空字符串（收到 ${String(sessionId)}）`,
      );
    }
    const choice = await this.deps.select();
    const onlineTtl = this.deps.onlineTtlMs ?? DEFAULT_ONLINE_TTL_MS;
    const existing = await choice.store.aliasReverseGet(sessionId);
    if (existing !== undefined) {
      await this.#markOnline(choice, sessionId, existing, onlineTtl);
      this.#reported.add(sessionId);
      return existing;
    }
    const prefix = normalAliasPrefix(options?.prefix);
    const base = aliasCandidate(prefix, sessionId, 0);
    const alias = await this.#freeAlias(choice, base);
    await choice.store.aliasSet(alias, sessionId);
    await this.#markOnline(choice, sessionId, alias, onlineTtl);
    this.#reported.add(sessionId);
    return alias;
  }

  /** 取一个未占用的别名：先试纯词名, 撞名再试带随机后缀的名字。 */
  async #freeAlias(choice: StoreChoice, base: string): Promise<string> {
    if ((await choice.store.aliasGet(base)) === undefined) return base;
    for (let attempt = 0; attempt < ALIAS_SUFFIX_TRIES; attempt += 1) {
      const candidate = aliasSuffixedCandidate(base);
      if ((await choice.store.aliasGet(candidate)) === undefined) {
        return candidate;
      }
    }
    throw new CSyncError(
      "invalid",
      `c-sync: 别名 ${base} 及其 ${ALIAS_SUFFIX_TRIES} 个随机后缀候选都被占用`,
    );
  }

  /** 别名列表：别名、会话 id 与在线状态（在线取 `session` 资源登记）。 */
  async aliasList(): Promise<readonly SyncAlias[]> {
    const choice = await this.deps.select();
    const entries = await choice.store.aliasEntries();
    const registrations = await choice.store.registrations("session");
    const now = this.deps.now();
    const onlineIds = new Set<string>();
    for (const entry of registrations) {
      if (entry.record.expiresAt !== undefined && entry.record.expiresAt <= now)
        continue;
      onlineIds.add(entry.key);
    }
    return entries.map((entry) => ({
      alias: entry.alias,
      sessionId: entry.sessionId,
      online:
        onlineIds.has(entry.sessionId) || this.#reported.has(entry.sessionId),
    }));
  }

  /** 清除别名：按别名 / 会话 id / 全量三路, 返回清除数量。 */
  async aliasClear(filter?: {
    alias?: string;
    sessionId?: string;
  }): Promise<number> {
    const choice = await this.deps.select();
    const alias = filter?.alias;
    const sessionId = filter?.sessionId;
    if (alias === undefined && sessionId === undefined) {
      const entries = await choice.store.aliasEntries();
      for (const entry of entries) {
        await choice.store.aliasRemove(entry.alias, entry.sessionId);
        await this.#markOffline(choice, entry.sessionId);
      }
      this.#reported.clear();
      return entries.length;
    }
    if (alias !== undefined) {
      const found = await choice.store.aliasGet(alias);
      if (found === undefined) return 0;
      if (sessionId !== undefined && found !== sessionId) return 0;
      await choice.store.aliasRemove(alias, found);
      await this.#markOffline(choice, found);
      this.#reported.delete(found);
      return 1;
    }
    if (sessionId !== undefined) {
      const found = await choice.store.aliasReverseGet(sessionId);
      if (found === undefined) return 0;
      if (alias !== undefined && found !== alias) return 0;
      await choice.store.aliasRemove(found, sessionId);
      await this.#markOffline(choice, sessionId);
      this.#reported.delete(sessionId);
      return 1;
    }
    return 0;
  }

  /** 撤销本进程全部上报（卸载时调用）。 */
  async clearReported(): Promise<void> {
    const choice = await this.deps.select();
    for (const sessionId of [...this.#reported]) {
      const alias = await choice.store.aliasReverseGet(sessionId);
      if (alias !== undefined) await choice.store.aliasRemove(alias, sessionId);
      await this.#markOffline(choice, sessionId);
    }
    this.#reported.clear();
  }

  /** 写在线登记（`session` 资源键, 别名作持有者）。 */
  async #markOnline(
    choice: StoreChoice,
    sessionId: string,
    alias: string,
    onlineTtlMs: number,
  ): Promise<void> {
    const now = this.deps.now();
    await choice.store.register(
      {
        kind: "session",
        key: sessionId,
        record: {
          handleId: `alias:${sessionId}`,
          owner: alias,
          updatedAt: now,
          expiresAt: now + onlineTtlMs,
        },
      },
      onlineTtlMs,
    );
  }

  /** 摘在线登记。 */
  async #markOffline(choice: StoreChoice, sessionId: string): Promise<void> {
    await choice.store.unregister("session", sessionId, `alias:${sessionId}`);
  }
}

/** 前缀归一：只接受 `[a-z0-9-]` 且非空、≤8 字符，其余一律回落 `tui-`。 */
export function normalAliasPrefix(prefix: string | undefined): string {
  if (prefix === undefined) return ALIAS_PREFIX_TUI;
  const trimmed = prefix.trim().toLowerCase();
  if (trimmed === "" || trimmed.length > 8) return ALIAS_PREFIX_TUI;
  const normalized = trimmed.endsWith("-") ? trimmed : `${trimmed}-`;
  return /^[a-z0-9-]+$/u.test(normalized) ? normalized : ALIAS_PREFIX_TUI;
}
