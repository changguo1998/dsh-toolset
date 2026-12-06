/**
 * c-guide 的回合定位、去重合并键与频控(本包自持, 不经 c-cascade)。
 *
 * 职责: 维护每会话的当前回合号与回合内合并键计数, 提供「正文加投递方式」的合并键,
 * 按 `timesPerTurn`(每回合上限)与 `turnsPerTime`(每隔几回合一次)判定本次是否投递。
 * 边界: 不订阅、不抽文本、不投递; 计数按会话分区、回合切换整片清掉。
 * 口径: 合并键取「投递方式 + NUL + 注入正文」, 不按规则 id(PLAN.md 第 7 节第 2 条)。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.11 落地要点 4。
 */

import { DEFAULT_TIMES_PER_TURN } from "./types.ts";
import type { GuideDelivery } from "./types.ts";

/** 无回合号时的分区值。 */
export const NO_TURN = -1;

/** 参与频控与去重的规则字段。 */
export interface GateRule {
  readonly id: string;
  readonly delivery: GuideDelivery;
  readonly text: string;
  readonly timesPerTurn?: number;
  readonly turnsPerTime?: number;
}

/** 一个会话的分区: 当前回合号与该回合内的合并键计数。 */
interface TurnPartition {
  turn: number;
  readonly counts: Map<string, number>;
}

/** 合并键: 投递方式与注入正文以 NUL 分隔(正文里不会出现 NUL)。 */
export function deliveryKey(delivery: GuideDelivery, text: string): string {
  return `${delivery}\u0000${text}`;
}

/** 从会话对象/载荷取会话 id(`id` 或 `sessionId`)。 */
export function sessionIdOf(value: unknown): string | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const direct = record["id"] ?? record["sessionId"];
  if (typeof direct === "string" && direct.length > 0) return direct;
  const nested = record["session"];
  if (nested !== undefined && nested !== value) return sessionIdOf(nested);
  return undefined;
}

/** 从事件载荷取回合号(数值 `turn` 或 `turnIndex`)。 */
export function turnOf(value: unknown): number | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  for (const key of ["turn", "turnIndex"] as const) {
    const turn = record[key];
    if (typeof turn === "number" && Number.isFinite(turn) && turn >= 0) {
      return Math.floor(turn);
    }
  }
  const nested = record["data"] ?? record["payload"];
  return nested === undefined ? undefined : turnOf(nested);
}

/** 频率控制与去重判定器。 */
export class DeliveryGate {
  readonly #partitions = new Map<string, TurnPartition>();
  /** 每条规则最近一次投递的回合号(`turnsPerTime` 用)。 */
  readonly #lastTurn = new Map<string, number>();

  /**
   * 观测当前回合号并返回它。
   *
   * 回合号变化时清掉该会话的回合内计数; 事件不带回合号时沿用已知回合号, 从未见过则落
   * 「无回合」桶; 首个真实回合号来到时并入该桶(视为同一回合), 不清计数 —— 宿主常在
   * `turn/start` 之前先投 `user/message`, 那条消息属于即将开始的这一回合。
   */
  observeTurn(sessionId: string, turn: number | undefined): number {
    let partition = this.#partitions.get(sessionId);
    if (partition === undefined) {
      partition = { turn: turn ?? NO_TURN, counts: new Map() };
      this.#partitions.set(sessionId, partition);
      return partition.turn;
    }
    if (turn === undefined) return partition.turn;
    if (partition.turn === NO_TURN) {
      partition.turn = turn;
      return turn;
    }
    if (turn !== partition.turn) {
      partition.turn = turn;
      partition.counts.clear();
    }
    return partition.turn;
  }

  /** 某会话当前回合号(未观测过回「无回合」)。 */
  currentTurn(sessionId: string): number {
    return this.#partitions.get(sessionId)?.turn ?? NO_TURN;
  }

  /**
   * 本次是否放行: 先按规则的 `turnsPerTime` 闸, 再按合并键的回合内计数闸。
   *
   * 放行即计入(投递失败也不回退, 免得同一内容反复注入, PLAN.md 第 5 节第 3 条)。
   */
  shouldDeliver(rule: GateRule, sessionId: string): boolean {
    const turn = this.currentTurn(sessionId);
    if (rule.turnsPerTime !== undefined) {
      const last = this.#lastTurn.get(rule.id);
      if (last !== undefined && turn - last < rule.turnsPerTime) return false;
    }
    const partition = this.#partitionOf(sessionId);
    const key = deliveryKey(rule.delivery, rule.text);
    const limit = rule.timesPerTurn ?? DEFAULT_TIMES_PER_TURN;
    const used = partition.counts.get(key) ?? 0;
    if (used >= limit) return false;
    partition.counts.set(key, used + 1);
    this.#lastTurn.set(rule.id, turn);
    return true;
  }

  /** 摘掉某规则的频控记录(规则注销时调用, 幂等)。 */
  forget(ruleId: string): void {
    this.#lastTurn.delete(ruleId);
  }

  /** 清空全部会话分区(卸载时调用)。 */
  clear(): void {
    this.#partitions.clear();
    this.#lastTurn.clear();
  }

  /** 取会话分区, 缺失时建「无回合」桶。 */
  #partitionOf(sessionId: string): TurnPartition {
    const existing = this.#partitions.get(sessionId);
    if (existing !== undefined) return existing;
    const created: TurnPartition = { turn: NO_TURN, counts: new Map() };
    this.#partitions.set(sessionId, created);
    return created;
  }
}
