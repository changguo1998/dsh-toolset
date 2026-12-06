/**
 * 配置归一与缺省值、超时钳位。
 *
 * 职责: 把宿主透传的 config 收敛成全字段版本(第 6 条表九个键), 非法值回退缺省并告警一次;
 *   提供调用方超时的钳位函数(1000 至 `maxTimeoutMs`)。
 * 边界: 不读宿主、不碰子进程; 审批缺省定稿 `never`, 配置可改 `ask`(第 7 节第 1 项)。
 */

import type { WarnSink } from "./faces.ts";

/** 审批缺省方式(第 7 节第 1 项)。 */
export const DEFAULT_APPROVAL = "never" as const;

/** 缺省超时: 1 分钟(第 7 节第 5 项)。 */
export const DEFAULT_TIMEOUT_MS = 60000;

/** 超时上限: 10 分钟(第 7 节第 5 项)。 */
export const DEFAULT_MAX_TIMEOUT_MS = 600000;

/** SIGTERM 后的宽限: 3 秒(第 7 节第 5 项)。 */
export const DEFAULT_TIMEOUT_GRACE_MS = 3000;

/** 单流保留字符上限。 */
export const DEFAULT_MAX_OUTPUT_CHARS = 100000;

/** 溢写目录保留个数。 */
export const DEFAULT_SPILL_KEEP = 20;

/** 超时下限(小于该值的调用方传值按该值钳位)。 */
export const MIN_TIMEOUT_MS = 1000;

/** 审批方式。 */
export type ApprovalMode = "never" | "ask";

/** 插件配置(profile 的 cordis.patch.yml 在本条目下 config 键)。 */
export interface CRunConfig {
  /** 审批缺省方式(never / ask); 缺省 `never`。 */
  approval?: ApprovalMode;
  /** 缺省超时(毫秒, 1000 至 `maxTimeoutMs`); 缺省 60000。 */
  timeoutMs?: number;
  /** 超时上限(毫秒); 缺省 600000。 */
  maxTimeoutMs?: number;
  /** SIGTERM 后等多久转 SIGKILL(毫秒); 缺省 3000。 */
  timeoutGraceMs?: number;
  /** 单流保留字符上限; 缺省 100000。 */
  maxOutputChars?: number;
  /** 溢写目录保留个数; 缺省 20。 */
  spillKeep?: number;
  /** python 解释器覆盖(不可执行即判缺失, 不回落)。 */
  pythonPath?: string;
  /** node 解释器覆盖(不可执行即判缺失, 不回落)。 */
  nodePath?: string;
  /** bash 解释器覆盖(不可执行即判缺失, 不回落)。 */
  bashPath?: string;
}

/** 归一后的配置(全字段就位)。 */
export interface ResolvedCRunConfig {
  readonly approval: ApprovalMode;
  readonly timeoutMs: number;
  readonly maxTimeoutMs: number;
  readonly timeoutGraceMs: number;
  readonly maxOutputChars: number;
  readonly spillKeep: number;
  readonly pythonPath: string | undefined;
  readonly nodePath: string | undefined;
  readonly bashPath: string | undefined;
}

/** 取对象形态的原始配置(非对象一律当空配置)。 */
function recordOf(config: CRunConfig | undefined): Record<string, unknown> {
  if (config === null || typeof config !== "object") return {};
  return config as Record<string, unknown>;
}

/** 非空字符串(去首尾空白后为空视为未给)。 */
function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** 正整数(非整数 / 非正 / 非有限一律视为未给)。 */
function positiveInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  return Number.isInteger(rounded) && rounded > 0 ? rounded : undefined;
}

/** 非负整数(0 合法: `timeoutGraceMs` 允许立即 SIGKILL)。 */
function nonNegativeInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  return Number.isInteger(rounded) && rounded >= 0 ? rounded : undefined;
}

/**
 * 归一配置: 非法值回退缺省并告警一次(同一键只告警一次)。
 *
 * `warn` 缺省写 stderr; 配置归一本身不抛错 —— 装配期不能因一项配置写坏就停下宿主启动。
 */
export function resolveConfig(
  config?: CRunConfig,
  warn: WarnSink = (message: string) => process.stderr.write(`${message}\n`),
): ResolvedCRunConfig {
  const raw = recordOf(config);
  const warned = new Set<string>();
  const fallback = <T>(key: string, value: unknown, fallbackValue: T): T => {
    if (value === undefined) return fallbackValue;
    if (!warned.has(key)) {
      warned.add(key);
      warn(
        `[c-run] warn: 配置项 ${key} 非法(收到 ${JSON.stringify(value)}), 已回退缺省值 ${JSON.stringify(fallbackValue)}`,
      );
    }
    return fallbackValue;
  };

  const approval =
    raw["approval"] === "never" || raw["approval"] === "ask"
      ? raw["approval"]
      : fallback("approval", raw["approval"], DEFAULT_APPROVAL);

  const maxTimeoutMs =
    positiveInt(raw["maxTimeoutMs"]) ??
    fallback("maxTimeoutMs", raw["maxTimeoutMs"], DEFAULT_MAX_TIMEOUT_MS);

  const requestedTimeout =
    positiveInt(raw["timeoutMs"]) ??
    fallback("timeoutMs", raw["timeoutMs"], DEFAULT_TIMEOUT_MS);

  const timeoutMs = clampTimeout(requestedTimeout, maxTimeoutMs);

  const timeoutGraceMs =
    nonNegativeInt(raw["timeoutGraceMs"]) ??
    fallback("timeoutGraceMs", raw["timeoutGraceMs"], DEFAULT_TIMEOUT_GRACE_MS);

  const maxOutputChars =
    positiveInt(raw["maxOutputChars"]) ??
    fallback("maxOutputChars", raw["maxOutputChars"], DEFAULT_MAX_OUTPUT_CHARS);

  const spillKeep =
    positiveInt(raw["spillKeep"]) ??
    fallback("spillKeep", raw["spillKeep"], DEFAULT_SPILL_KEEP);

  return {
    approval,
    timeoutMs,
    maxTimeoutMs,
    timeoutGraceMs,
    maxOutputChars,
    spillKeep,
    pythonPath: nonEmptyString(raw["pythonPath"]),
    nodePath: nonEmptyString(raw["nodePath"]),
    bashPath: nonEmptyString(raw["bashPath"]),
  };
}

/** 超时钳位: 下限 `MIN_TIMEOUT_MS`, 上限 `maxTimeoutMs`(调用方传值一律按此收窄)。 */
export function clampTimeout(requested: number, maxTimeoutMs: number): number {
  const upper = Math.max(MIN_TIMEOUT_MS, maxTimeoutMs);
  return Math.min(Math.max(requested, MIN_TIMEOUT_MS), upper);
}
