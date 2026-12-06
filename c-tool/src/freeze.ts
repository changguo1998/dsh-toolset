/**
 * c-tool 的冻结态与被拒登记表。
 *
 * 职责: 会话首条 `user/message` 之前可登记, 之后按已定口径忽略并告警恰一次、返回可
 *   dispose 的空句柄, 同时写一条被拒登记（PLAN 第 2 节第 9、10 条与第 5 节第 7 条）。
 *   被拒登记只增不减（上限 `REJECTED_LIMIT`）, 随服务实例销毁, 经服务面
 *   `rejectedRegistrations()` 只读投影。
 * 边界: 不订阅事件（订阅在 `c-tool/src/index.ts`）, 不碰宿主工具表与 catalog。
 * 字段与时序见 `c-tool/DESIGN.md` 第 5 节。
 */

import type { RejectedRegistration } from "./types.ts";

/** 被拒登记记录上限（只增不减; 超过后丢弃最早的尝试）。 */
export const REJECTED_LIMIT = 64;

/** 冻结拒绝原因（固定文案, 供事后排查）。 */
export const FROZEN_REASON = "工具表已在会话首条消息前冻结, 本次登记被忽略";

/** 会话事件的载荷最小形态（宿主 `session/event` 的第二个实参）。 */
export interface SessionEventLike {
  /** 事件类型（如 `user/message`）。 */
  readonly type?: unknown;
}

/** 会话句柄的最小形态（宿主 `session/event` 的第一个实参）。 */
export interface SessionLike {
  /** 会话 id。 */
  readonly id?: unknown;
}

/** 事件是否为会话首条消息（冻结触发点）。 */
export function isFirstMessageEvent(event: unknown): boolean {
  return (
    event !== null &&
    typeof event === "object" &&
    (event as SessionEventLike).type === "user/message"
  );
}

/** 从会话句柄取 id。 */
export function sessionIdOf(session: unknown): string | undefined {
  if (session === null || typeof session !== "object") return undefined;
  const id = (session as SessionLike).id;
  return typeof id === "string" && id.length > 0 ? id : undefined;
}

/** 冻结态 + 被拒登记表（一个服务实例一份）。 */
export class FreezeState {
  #frozen = false;
  #frozenAt = 0;
  #frozenBy: string | undefined;
  #rejected: RejectedRegistration[] = [];

  /** 工具表是否已定死。 */
  get frozen(): boolean {
    return this.#frozen;
  }

  /** 冻结时刻（Unix 毫秒; 未冻结为 0）。 */
  get frozenAt(): number {
    return this.#frozenAt;
  }

  /** 触发冻结的会话 id。 */
  get frozenBy(): string | undefined {
    return this.#frozenBy;
  }

  /**
   * 冻结工具表（幂等）。
   *
   * @param sessionId 触发冻结的会话 id。
   * @param at 冻结时刻（缺省当前时刻）。
   * @returns 本次是否发生冻结状态迁移。
   */
  freeze(sessionId: string | undefined, at: number = Date.now()): boolean {
    if (this.#frozen) return false;
    this.#frozen = true;
    this.#frozenAt = at;
    if (sessionId !== undefined) this.#frozenBy = sessionId;
    return true;
  }

  /**
   * 记一条被拒登记（只增不减, 超上限丢最早）。
   *
   * @param record 记录内容（不含时刻时取当前时刻）。
   */
  reject(record: {
    readonly name: string;
    readonly source: string;
    readonly reason: string;
    readonly at?: number;
  }): void {
    this.#rejected.push({
      name: record.name,
      source: record.source,
      at: record.at ?? Date.now(),
      reason: record.reason,
    });
    if (this.#rejected.length > REJECTED_LIMIT)
      this.#rejected.splice(0, this.#rejected.length - REJECTED_LIMIT);
  }

  /** 被拒登记快照（只读副本）。 */
  rejected(): readonly RejectedRegistration[] {
    return this.#rejected.map((record) => ({ ...record }));
  }

  /** 清空（卸载用）。 */
  clear(): void {
    this.#rejected = [];
  }
}
