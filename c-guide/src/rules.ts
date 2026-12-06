/**
 * c-guide 的规则表: 注册期校验、归一、按节点取规则与 `list` 快照。
 *
 * 职责: 把登记入参归一为只读规则项落进按 id 的 `Map`, 拒绝查得出的非法规则(空 id、空匹配文本、
 * 空节点、枚举外取值、空正文、频控冲突、超上限、同 id 重复), 并给 `list` 冻结视图。
 * 边界: 不判定事件、不去重、不投递(分别在 c-guide/src/match.ts、dedupe.ts、deliver.ts)。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 的 c-guide 段与 5.11。
 */

import {
  DEFAULT_DELIVERY,
  DEFAULT_TIMES_PER_TURN,
  GUIDE_DELIVERIES,
  GUIDE_NODES,
} from "./types.ts";
import type {
  GuideDelivery,
  GuideNode,
  GuideRuleInput,
  GuideRuleView,
} from "./types.ts";
import { describeError } from "./faces.ts";
import type { WarnOnce } from "./faces.ts";
import type { ResolvedGuideConfig } from "./types.ts";

/** 注册期拒绝: 规则字段不合法(PLAN.md 第 2 节「规则表结构」第 2 条)。 */
export class GuideRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GuideRuleError";
  }
}

/** 归一后的规则项(只读, 注册期一次性算出)。 */
export interface NormalizedRule {
  readonly id: string;
  /** 匹配文本: 已去空白、转小写、去重。 */
  readonly match: readonly string[];
  /** 命中判定的节点(去重、按声明序)。 */
  readonly nodes: readonly GuideNode[];
  /** 注入正文(已按 `textMaxChars` 截断)。 */
  readonly text: string;
  readonly delivery: GuideDelivery;
  readonly timesPerTurn?: number;
  readonly turnsPerTime?: number;
  readonly source: string;
}

/** 规则表的依赖: 上限与告警。 */
export interface RuleTableOptions {
  readonly config: ResolvedGuideConfig;
  readonly warn: WarnOnce;
}

/** 校验 id: 非空字符串且不含空白。 */
function normalizeId(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new GuideRuleError("规则 id 必须是非空字符串");
  }
  const id = value.trim();
  if (/\s/.test(id)) throw new GuideRuleError(`规则 id 不能含空白: ${id}`);
  return id;
}

/** 校验匹配文本: 单条或列表, 每条非空, 转小写并去重。 */
function normalizeMatch(value: unknown, maxMatches: number): readonly string[] {
  const raw = typeof value === "string" ? [value] : value;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new GuideRuleError("匹配文本至少给一条(字符串或非空字符串列表)");
  }
  if (raw.length > maxMatches) {
    throw new GuideRuleError(
      `匹配文本条数 ${raw.length} 超过上限 ${maxMatches}(配置 maxMatches)`,
    );
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || item.trim().length === 0) {
      throw new GuideRuleError("每条匹配文本都必须是非空字符串");
    }
    const lowered = item.trim().toLowerCase();
    if (seen.has(lowered)) continue;
    seen.add(lowered);
    normalized.push(lowered);
  }
  return Object.freeze(normalized);
}

/** 校验节点列表: 至少一个, 取值在五个之内, 去重保序。 */
function normalizeNodes(value: unknown): readonly GuideNode[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new GuideRuleError("节点列表至少给一个");
  }
  const seen = new Set<GuideNode>();
  const normalized: GuideNode[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !GUIDE_NODES.includes(item as GuideNode)) {
      throw new GuideRuleError(
        `节点取值不合法: ${String(item)}(只收 ${GUIDE_NODES.join(" / ")})`,
      );
    }
    const node = item as GuideNode;
    if (seen.has(node)) continue;
    seen.add(node);
    normalized.push(node);
  }
  return Object.freeze(normalized);
}

/** 校验投递方式: 缺省 `steer`。 */
function normalizeDelivery(value: unknown): GuideDelivery {
  if (value === undefined) return DEFAULT_DELIVERY;
  if (
    typeof value !== "string" ||
    !GUIDE_DELIVERIES.includes(value as GuideDelivery)
  ) {
    throw new GuideRuleError(
      `投递方式不合法: ${String(value)}(只收 ${GUIDE_DELIVERIES.join(" / ")})`,
    );
  }
  return value as GuideDelivery;
}

/** 正整数校验(频控参数用)。 */
function normalizeFrequencyValue(
  value: unknown,
  name: "timesPerTurn" | "turnsPerTime",
): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new GuideRuleError(`${name} 必须是正整数: ${String(value)}`);
  }
  return value;
}

/** 校验频控: 两个参数至多给一个(二选一, 不同时生效)。 */
function normalizeFrequency(rule: GuideRuleInput): {
  timesPerTurn?: number;
  turnsPerTime?: number;
} {
  if (rule.timesPerTurn !== undefined && rule.turnsPerTime !== undefined) {
    throw new GuideRuleError(
      "频控参数二选一: timesPerTurn 与 turnsPerTime 不能同时给",
    );
  }
  if (rule.timesPerTurn !== undefined) {
    return {
      timesPerTurn: normalizeFrequencyValue(rule.timesPerTurn, "timesPerTurn"),
    };
  }
  if (rule.turnsPerTime !== undefined) {
    return {
      turnsPerTime: normalizeFrequencyValue(rule.turnsPerTime, "turnsPerTime"),
    };
  }
  return {};
}

/** 校验注入正文: 非空, 超 `textMaxChars` 截断。 */
function normalizeText(value: unknown, maxChars: number): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new GuideRuleError("注入正文必须是非空字符串");
  }
  const text = value.trim();
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}

/** 规则表: 按 id 存规则, 按节点取命中集合。 */
export class RuleTable {
  readonly #rules = new Map<string, NormalizedRule>();
  readonly #config: ResolvedGuideConfig;
  readonly #warn: WarnOnce;

  constructor(options: RuleTableOptions) {
    this.#config = options.config;
    this.#warn = options.warn;
  }

  /** 归一后登记一条规则; 非法规则抛 `GuideRuleError` 且不落表。 */
  register(input: GuideRuleInput, source: string): NormalizedRule {
    const id = normalizeId(input.id);
    try {
      this.#assertCapacity(id);
      if (this.#rules.has(id)) {
        throw new GuideRuleError(`规则 id 重复登记: ${id}`);
      }
      const rule = this.#normalize(input, id, source);
      this.#rules.set(id, rule);
      return rule;
    } catch (error) {
      this.#warn(`reject:${id}`, describeError(error));
      throw error;
    }
  }

  /** 注销; 返回是否真的摘掉(重复注销返回 false, 幂等)。 */
  remove(id: string): boolean {
    return this.#rules.delete(id);
  }

  /** 某 id 是否在表内。 */
  has(id: string): boolean {
    return this.#rules.has(id);
  }

  /** 清空整张表(卸载时调用)。 */
  clear(): void {
    this.#rules.clear();
  }

  /** 规则条数。 */
  get size(): number {
    return this.#rules.size;
  }

  /** 某节点上挂的全部规则(按登记序)。 */
  rulesFor(node: GuideNode): readonly NormalizedRule[] {
    const hits: NormalizedRule[] = [];
    for (const rule of this.#rules.values()) {
      if (rule.nodes.includes(node)) hits.push(rule);
    }
    return hits;
  }

  /** 当前规则用到的节点(按五个节点的固定序), 供订阅装配用。 */
  usedNodes(): readonly GuideNode[] {
    const used = new Set<GuideNode>();
    for (const rule of this.#rules.values()) {
      for (const node of rule.nodes) used.add(node);
    }
    return GUIDE_NODES.filter((node) => used.has(node));
  }

  /** 只读快照: 按登记序给出冻结视图, 调用方改不动表。 */
  list(): readonly GuideRuleView[] {
    const views = [...this.#rules.values()].map((rule) => toView(rule));
    return Object.freeze(views);
  }

  /** 条数上限: 按配置 `maxRules` 拒绝超限登记。 */
  #assertCapacity(id: string): void {
    if (this.#rules.size >= this.#config.maxRules) {
      throw new GuideRuleError(
        `规则条数已达上限 ${this.#config.maxRules}(配置 maxRules), 拒绝登记 ${id}`,
      );
    }
  }

  /** 归一一条规则(包含截断告警)。 */
  #normalize(
    input: GuideRuleInput,
    id: string,
    source: string,
  ): NormalizedRule {
    const match = normalizeMatch(input.match, this.#config.maxMatches);
    const nodes = normalizeNodes(input.nodes);
    const delivery = normalizeDelivery(input.delivery);
    const frequency = normalizeFrequency(input);
    const text = normalizeText(input.text, this.#config.textMaxChars);
    if (
      typeof input.text === "string" &&
      text.length < input.text.trim().length
    ) {
      this.#warn(
        `truncate:${id}`,
        `规则 ${id} 的注入正文超过 ${this.#config.textMaxChars} 字符, 已截断`,
      );
    }
    return Object.freeze({
      id,
      match,
      nodes,
      text,
      delivery,
      ...frequency,
      source,
    });
  }
}

/** 规则项转视图: 新对象加冻结, 改视图不影响表。 */
function toView(rule: NormalizedRule): GuideRuleView {
  return Object.freeze({
    id: rule.id,
    match: rule.match,
    nodes: rule.nodes,
    text: rule.text,
    delivery: rule.delivery,
    ...(rule.timesPerTurn === undefined
      ? {}
      : { timesPerTurn: rule.timesPerTurn }),
    ...(rule.turnsPerTime === undefined
      ? {}
      : { turnsPerTime: rule.turnsPerTime }),
    source: rule.source,
  });
}

/** 每回合注入上限: 未给频控时取缺省 1。 */
export function timesPerTurnOf(rule: NormalizedRule): number {
  return rule.timesPerTurn ?? DEFAULT_TIMES_PER_TURN;
}
