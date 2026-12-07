/**
 * c-group 配置归一与缺省值。
 *
 * 职责: 把宿主透传的 config 收敛成全字段版本 —— 目前只有 `instructTimeoutMs`（等待回报的
 *   上限, 缺省 60000 毫秒）; 非法值回退缺省并告警一次, 不抛错、不掀翻宿主启动。
 * 边界: 不读宿主、不碰依赖面; 轮询间隔是内部常量（`c-group/src/service.ts`）, 不进配置。
 * 口径: 超时不算错误 —— 到达上限即回执写明「超时未回报」（`IMPLEMENTATION.md` 5.0.2 第 12 条）。
 */

import type { CGroupConfig, ResolvedCGroupConfig, WarnSink } from "./types.ts";

/** 等待上限缺省值（毫秒）: 60000, 见 `IMPLEMENTATION.md` 5.0.2 第 12 条。 */
export const DEFAULT_INSTRUCT_TIMEOUT_MS = 60_000;

/** 取对象形态的原始配置（非对象一律当空配置）。 */
function recordOf(config: CGroupConfig | undefined): Record<string, unknown> {
  if (config === null || typeof config !== "object") return {};
  return config as Record<string, unknown>;
}

/** 正整数（非整数 / 非正 / 非有限一律视为未给）。 */
function positiveInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  return Number.isInteger(rounded) && rounded > 0 ? rounded : undefined;
}

/**
 * 归一配置: 非法值回退缺省并告警一次（同一键只告警一次）。
 *
 * `warn` 缺省写 stderr; 归一本身不抛错 —— 装配期不能因一项配置写坏就停下宿主启动。
 */
export function resolveConfig(
  config?: CGroupConfig,
  warn: WarnSink = (message: string) => process.stderr.write(`${message}\n`),
): ResolvedCGroupConfig {
  const raw = recordOf(config);
  const instructed = positiveInt(raw["instructTimeoutMs"]);
  if (instructed !== undefined) return { instructTimeoutMs: instructed };
  if (raw["instructTimeoutMs"] !== undefined) {
    warn(
      `[c-group] warn: 配置项 instructTimeoutMs 非法（收到 ${JSON.stringify(raw["instructTimeoutMs"])}）, 已回退缺省值 ${String(DEFAULT_INSTRUCT_TIMEOUT_MS)}`,
    );
  }
  return { instructTimeoutMs: DEFAULT_INSTRUCT_TIMEOUT_MS };
}
