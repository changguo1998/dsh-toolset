/**
 * c-guide 公共类型面: 节点与投递方式取值、规则入参与规则视图、规则句柄、服务面与配置归一。
 *
 * 职责: 定取值表、缺省值、配置项与归一后的配置; 供本包各文件与消费方 `import type`。
 * 边界: 只描述类型与常量, 不做字段校验(在 c-guide/src/rules.ts)、不订阅事件、不投递。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 的 c-guide 段与 5.11;
 *   功能边界见 `docs/new-generation/PACKAGES.md` 第 11 节。
 */

/** 规则可挂的节点。 */
export type GuideNode =
  "user-message" | "assistant-text" | "tool-call" | "tool-result" | "boundary";

/** 投递方式: 一次性经宿主 followup / steer, 持久经 c-memory 保持位。 */
export type GuideDelivery = "followup" | "steer" | "retain";

/** 五个节点的取值表(注册期校验用)。 */
export const GUIDE_NODES: readonly GuideNode[] = [
  "user-message",
  "assistant-text",
  "tool-call",
  "tool-result",
  "boundary",
];

/** 三个投递方式的取值表。 */
export const GUIDE_DELIVERIES: readonly GuideDelivery[] = [
  "followup",
  "steer",
  "retain",
];

/** 缺省投递方式(用户 2026-12-05 裁定: 取 steer)。 */
export const DEFAULT_DELIVERY: GuideDelivery = "steer";

/** 服务面登记的缺省来源。 */
export const DEFAULT_SOURCE = "service";

/** 配置段入表规则的固定来源。 */
export const CONFIG_SOURCE = "config";

/** 未给频控时每回合的注入上限(等同旧口径「每回合一次」)。 */
export const DEFAULT_TIMES_PER_TURN = 1;

/** 注入正文的缺省字符上限。 */
export const DEFAULT_TEXT_MAX_CHARS = 2000;

/** 规则条数缺省上限。 */
export const DEFAULT_MAX_RULES = 64;

/** 单条规则匹配文本条数缺省上限。 */
export const DEFAULT_MAX_MATCHES = 32;

/** 术语检查缺省：同一条提醒每会话最多注入次数（0 = 不限）。 */
export const DEFAULT_TERM_DEDUPE_IN_RECORD = 1;

/** 术语检查缺省：每条反馈最多列出的命中数（0 = 不限）。 */
export const DEFAULT_TERM_MAX_HITS = 8;

/** 持久方向写保持位时的所有者位名(本包独占一个位置)。 */
export const RETAIN_OWNER = "c-guide";

/**
 * `register` 的入参(也是配置段 `rules` 数组的条目形状)。
 *
 * 可选字段未给时不出现(不写 `undefined`), 以配合 `exactOptionalPropertyTypes`。
 */
export interface GuideRuleInput {
  /** 规则 id, 注册方自定义标识, 非空且不含空白。 */
  readonly id: string;
  /** 匹配文本: 单条或列表; 判定为原文子串包含、大小写不敏感。 */
  readonly match: string | readonly string[];
  /** 命中判定的节点列表, 至少一个。 */
  readonly nodes: readonly GuideNode[];
  /** 命中后注入的正文, 非空。 */
  readonly text: string;
  /** 投递方式, 缺省 `steer`。 */
  readonly delivery?: GuideDelivery;
  /** 频控之一: 每回合最多注入几次(正整数); 与 `turnsPerTime` 二选一。 */
  readonly timesPerTurn?: number;
  /** 频控之一: 每隔几回合注入一次(正整数); 与 `timesPerTurn` 二选一。 */
  readonly turnsPerTime?: number;
  /** 规则来源标识, 缺省 `service`; 配置段入表时由本包固定写 `config`。 */
  readonly source?: string;
}

/** 规则视图(`list` 的返回项): 归一后的规则字段加来源。 */
export interface GuideRuleView {
  readonly id: string;
  readonly match: readonly string[];
  readonly nodes: readonly GuideNode[];
  readonly text: string;
  readonly delivery: GuideDelivery;
  readonly timesPerTurn?: number;
  readonly turnsPerTime?: number;
  readonly source: string;
}

/** 规则句柄: `dispose` 幂等, 注销后该规则不再判定与投递。 */
export interface GuideHandle {
  readonly id: string;
  dispose(): void;
}

/** 服务面; 语义见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 与 5.11。 */
export interface CGuide {
  /** 登记一条注入规则; 非法规则抛 `GuideRuleError`。 */
  register(rule: GuideRuleInput): GuideHandle;
  /** 只读列出已登记规则(冻结快照, 按登记序)。 */
  list(): readonly GuideRuleView[];
}

/**
 * 术语检查配置段（旧代 `term-check` 键；缺省启用，固定 `followup` 注入）。
 *
 * 判定与投递见 `c-guide/src/term-check.ts`；非法值在归一时回退缺省并告警。
 */
export interface TermCheckConfig {
  /** 是否开启检查；缺省 `true`，显式 `false` 关闭。 */
  readonly enabled?: boolean;
  /** 同一条提醒每会话最多注入几次；非负整数，缺省 `1`（`0` = 不限）。 */
  readonly dedupeInRecord?: number;
  /** 每条反馈最多列出几处命中；非负整数，缺省 `8`（`0` = 不限）。 */
  readonly maxHits?: number;
}

/** 归一后的术语检查配置（全部给值）。 */
export interface ResolvedTermCheckConfig {
  readonly enabled: boolean;
  readonly dedupeInRecord: number;
  readonly maxHits: number;
}

/** bundle 条目的配置段。 */
export interface GuideConfig {
  /** 静态规则表; 入表规则的来源固定写 `config`。 */
  readonly rules?: readonly GuideRuleInput[];
  /** 规则条数上限, 缺省 64。 */
  readonly maxRules?: number;
  /** 单条规则的匹配文本条数上限, 缺省 32。 */
  readonly maxMatches?: number;
  /** 注入正文字符上限, 缺省 2000。 */
  readonly textMaxChars?: number;
  /** 术语检查配置段；缺省启用（见 `TermCheckConfig`）。 */
  readonly termCheck?: TermCheckConfig;
}

/** 归一后的配置(全部给值)。 */
export interface ResolvedGuideConfig {
  readonly maxRules: number;
  readonly maxMatches: number;
  readonly textMaxChars: number;
  readonly termCheck: ResolvedTermCheckConfig;
}

/** 正整数归一: 非正、非有限或非数一律回退缺省。 */
function positiveInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : fallback;
}

/** 非负整数归一: 合法按值(0 保留), 非法回退缺省并告警。 */
function nonNegativeInt(
  value: unknown,
  fallback: number,
  label: string,
  warn: ((message: string) => void) | undefined,
): number {
  if (value === undefined) return fallback;
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  warn?.(`配置 termCheck.${label} 非法（须为非负整数），回退缺省 ${fallback}`);
  return fallback;
}

/** 归一术语检查配置: 缺省启用、固定 followup; 非法值回退缺省并告警。 */
export function resolveTermCheckConfig(
  config?: TermCheckConfig,
  warn?: (message: string) => void,
): ResolvedTermCheckConfig {
  const raw: unknown = config;
  if (
    raw !== undefined &&
    (raw === null || typeof raw !== "object" || Array.isArray(raw))
  ) {
    warn?.("配置 termCheck 非法（须为对象），回退缺省");
    return {
      enabled: true,
      dedupeInRecord: DEFAULT_TERM_DEDUPE_IN_RECORD,
      maxHits: DEFAULT_TERM_MAX_HITS,
    };
  }
  let enabled = true;
  if (config?.enabled !== undefined && typeof config.enabled !== "boolean") {
    warn?.("配置 termCheck.enabled 非法（须为布尔值），回退缺省 true");
  } else if (config?.enabled === false) {
    enabled = false;
  }
  return {
    enabled,
    dedupeInRecord: nonNegativeInt(
      config?.dedupeInRecord,
      DEFAULT_TERM_DEDUPE_IN_RECORD,
      "dedupeInRecord",
      warn,
    ),
    maxHits: nonNegativeInt(
      config?.maxHits,
      DEFAULT_TERM_MAX_HITS,
      "maxHits",
      warn,
    ),
  };
}

/** 归一配置: 非法值回退缺省, 不抛错(装配不因配置形状失败)。 */
export function resolveConfig(
  config?: GuideConfig,
  warn?: (message: string) => void,
): ResolvedGuideConfig {
  return {
    maxRules: positiveInt(config?.maxRules, DEFAULT_MAX_RULES),
    maxMatches: positiveInt(config?.maxMatches, DEFAULT_MAX_MATCHES),
    textMaxChars: positiveInt(config?.textMaxChars, DEFAULT_TEXT_MAX_CHARS),
    termCheck: resolveTermCheckConfig(config?.termCheck, warn),
  };
}
