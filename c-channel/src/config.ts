/**
 * c-channel 配置归一与缺省值。
 *
 * 职责: 把宿主透传的 config 收敛成全字段版本 —— `sessionId`（可选, 钉住根会话）/
 *   `pollIntervalMs`（拉取间隔）/ `maxMessageChars`（正文字符上限）/ `keyPrefix`
 *   （收件箱键空间前缀）。非法值回退缺省并告警, 不抛错、不掀翻宿主启动。
 * 边界: 不读宿主、不碰 Redis; 消息不设保留期限, 故没有 TTL 与清理轮相关配置。
 */

import type { WarnSink } from "./types.ts";

/** 后台拉取缺省间隔（毫秒）：5 秒, 见 `IMPLEMENTATION.md` 5.10 落地要点 2。 */
export const DEFAULT_POLL_INTERVAL_MS = 5000;

/** 正文缺省上限（字符数）：8000。 */
export const DEFAULT_MAX_MESSAGE_CHARS = 8000;

/** 收件箱键空间缺省前缀：`c-channel/inbox/<会话 id>/<序号>`。 */
export const DEFAULT_KEY_PREFIX = "c-channel/inbox/";

/** 插件配置（profile 的 cordis.patch.yml 在本条目下 config 键）。 */
export interface CChannelConfig {
  /** 钉住根会话 id：给了就不查宿主 `sessions`（多顶层会话的部署与用例用）。 */
  readonly sessionId?: string;
  /** 后台拉取间隔（毫秒, 正整数）; 缺省 5000。 */
  readonly pollIntervalMs?: number;
  /** 正文字符上限（正整数）; 缺省 8000。 */
  readonly maxMessageChars?: number;
  /** 收件箱键空间前缀（非空字符串, 自动补尾部 `/`）; 缺省 `c-channel/inbox/`。 */
  readonly keyPrefix?: string;
}

/** 归一后的配置（全字段就位）。 */
export interface ResolvedCChannelConfig {
  readonly sessionId: string | undefined;
  readonly pollIntervalMs: number;
  readonly maxMessageChars: number;
  readonly keyPrefix: string;
}

/** 取对象形态的原始配置（非对象一律当空配置）。 */
function recordOf(config: CChannelConfig | undefined): Record<string, unknown> {
  if (config === null || typeof config !== "object") return {};
  return config as Record<string, unknown>;
}

/** 非空字符串（去首尾空白后为空视为未给）。 */
function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** 正整数（非整数 / 非正 / 非有限一律视为未给）。 */
function positiveInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  return Number.isInteger(rounded) && rounded > 0 ? rounded : undefined;
}

/** 键空间前缀: 去首尾空白、补尾部 `/`。 */
function normalizePrefix(value: unknown): string | undefined {
  const text = nonEmptyString(value);
  if (text === undefined) return undefined;
  return text.endsWith("/") ? text : `${text}/`;
}

/**
 * 归一配置：非法值回退缺省并告警一次（同一键只告警一次）。
 *
 * `warn` 缺省写 stderr; 配置归一本身不抛错 —— 装配期不能因一项配置写坏就停下宿主启动。
 */
export function resolveConfig(
  config?: CChannelConfig,
  warn: WarnSink = (message: string) => process.stderr.write(`${message}\n`),
): ResolvedCChannelConfig {
  const raw = recordOf(config);
  const warned = new Set<string>();
  const fallback = <T>(key: string, value: unknown, fallbackValue: T): T => {
    if (value === undefined) return fallbackValue;
    if (!warned.has(key)) {
      warned.add(key);
      warn(
        `[c-channel] warn: 配置项 ${key} 非法（收到 ${JSON.stringify(value)}）, 已回退缺省值 ${JSON.stringify(fallbackValue)}`,
      );
    }
    return fallbackValue;
  };

  const sessionId = nonEmptyString(raw["sessionId"]);
  const pollIntervalMs =
    positiveInt(raw["pollIntervalMs"]) ??
    fallback("pollIntervalMs", raw["pollIntervalMs"], DEFAULT_POLL_INTERVAL_MS);
  const maxMessageChars =
    positiveInt(raw["maxMessageChars"]) ??
    fallback(
      "maxMessageChars",
      raw["maxMessageChars"],
      DEFAULT_MAX_MESSAGE_CHARS,
    );
  const keyPrefix =
    normalizePrefix(raw["keyPrefix"]) ??
    fallback("keyPrefix", raw["keyPrefix"], DEFAULT_KEY_PREFIX);

  return { sessionId, pollIntervalMs, maxMessageChars, keyPrefix };
}
