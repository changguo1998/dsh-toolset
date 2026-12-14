/**
 * c-flow 配置归一。
 *
 * 职责: 把 profile 的 `config` 归一为全部给值的 `ResolvedFlowConfig`; 非法值回退缺省、不抛错
 *   （装配不因配置形状失败）。
 * 边界: 不读文件、不校验语义（上限比较留执行处）; 配置键口径见 `c-flow/PLAN.md` 第 7.14 节。
 */

import type { FlowConfig, ResolvedFlowConfig } from "./types.ts";
import type { Warner } from "./log.ts";

/** 子代理 provider 缺省名（宿主 `dsh-subagent-spawn-in-process` 的注册名）。 */
export const DEFAULT_SUBAGENT_PROVIDER = "spawn";

/** 打回上限缺省（对齐旧代 `maxRetries`, PLAN 第 7.6 节）。 */
export const DEFAULT_MAX_RETRIES = 8;

/** 验收命令超时缺省（沿用 c-run 的 60000, PLAN 第 7.14 节）。 */
export const DEFAULT_COMMAND_TIMEOUT_MS = 60000;

/** 验收命令超时上限（沿用 c-run 的 600000）。 */
export const MAX_COMMAND_TIMEOUT_MS = 600000;

/** 一次性提示的缺省匹配文本（c-push 的推进消息原文）; 本包自带一份, 两处文案须同步。 */
export const DEFAULT_PUSH_MESSAGE = "继续当前任务：查询并完成正在进行的任务";

/** 正整数归一: 非正、非有限或非数一律回退缺省。 */
function positiveInt(
  value: unknown,
  fallback: number,
  warner: Warner,
  key: string,
): number {
  if (value === undefined) return fallback;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  warner.warnOnce(
    `bad-${key}`,
    `${key} 配置不合法（收到 ${String(value)}），已按缺省 ${fallback} 处理`,
  );
  return fallback;
}

/** 非负整数归一（0 合法）: 非数、负值或非有限一律回退缺省。 */
function nonNegativeInt(
  value: unknown,
  fallback: number,
  warner: Warner,
  key: string,
): number {
  if (value === undefined) return fallback;
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  warner.warnOnce(
    `bad-${key}`,
    `${key} 配置不合法（收到 ${String(value)}），已按缺省 ${fallback} 处理`,
  );
  return fallback;
}

/** 归一配置: 非法值回退缺省, 不抛错。 */
export function resolveConfig(
  config?: FlowConfig,
  warner?: Warner,
): ResolvedFlowConfig {
  const sink: Warner = warner ?? {
    warn: (): void => {},
    warnOnce: (): void => {},
    count: (): number => 0,
  };
  const maxRetries = positiveInt(
    config?.maxRetries,
    DEFAULT_MAX_RETRIES,
    sink,
    "maxRetries",
  );
  const rawTimeout = positiveInt(
    config?.commandTimeoutMs,
    DEFAULT_COMMAND_TIMEOUT_MS,
    sink,
    "commandTimeoutMs",
  );
  const commandTimeoutMs = Math.min(rawTimeout, MAX_COMMAND_TIMEOUT_MS);
  const rawMessage = config?.pushMessage;
  let pushMessage = DEFAULT_PUSH_MESSAGE;
  if (rawMessage !== undefined) {
    if (typeof rawMessage === "string" && rawMessage.trim().length > 0) {
      pushMessage = rawMessage;
    } else {
      sink.warnOnce(
        "bad-pushMessage",
        `pushMessage 配置不合法（收到 ${String(rawMessage)}），已按缺省文案处理`,
      );
    }
  }
  const rawProvider = config?.subagentProvider;
  let subagentProvider = DEFAULT_SUBAGENT_PROVIDER;
  if (rawProvider !== undefined) {
    if (typeof rawProvider === "string" && rawProvider.trim().length > 0) {
      subagentProvider = rawProvider.trim();
    } else {
      sink.warnOnce(
        "bad-subagentProvider",
        `subagentProvider 配置不合法（收到 ${String(rawProvider)}），已按缺省 ${DEFAULT_SUBAGENT_PROVIDER} 处理`,
      );
    }
  }
  // 只读阶段放行的只读命令名白名单：非字符串或空串一律跳过；形状不对告警一次
  const rawAllow = config?.readonlyShellAllow;
  const readonlyShellAllow: string[] = [];
  if (rawAllow !== undefined) {
    if (Array.isArray(rawAllow)) {
      for (const name of rawAllow) {
        if (typeof name === "string" && name.trim() !== "") {
          readonlyShellAllow.push(name.trim());
        }
      }
    } else {
      sink.warnOnce(
        "bad-readonlyShellAllow",
        `readonlyShellAllow 配置不合法（收到 ${String(rawAllow)}），已按不启用白名单处理`,
      );
    }
  }
  const stagesKeep = nonNegativeInt(config?.stagesKeep, 0, sink, "stagesKeep");
  const logsKeep = nonNegativeInt(config?.logsKeep, 0, sink, "logsKeep");
  return {
    maxRetries,
    commandTimeoutMs,
    pushMessage,
    subagentProvider,
    readonlyShellAllow,
    stagesKeep,
    logsKeep,
  };
}
