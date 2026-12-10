/**
 * 宿主面与依赖面的容错读取、告警出口与公共小件。
 *
 * 职责: `ctx.get(<服务名>)` 的容错读取(缺面 / 抛错都回 `undefined`)、告警出口(优先宿主
 *   `logger.warn`, 否则 stderr)、告警去重、`ctx.effect` 挂载、错误文案归一与平台判定。
 * 边界: 不 import 依赖包实现(依赖包只 `import type` 公共类型); 不读配置、不碰子进程。
 * 装配期缺面只告警一次(第 7 节第 2 项), 不阻断宿主启动。
 */

/** 错误文案前缀(本包全部明示例外以此起头)。 */
export const ERROR_PREFIX = "c-run:";

/** 告警出口。 */
export type WarnSink = (message: string) => void;

/** 去重后的告警出口: 按键去重, `count()` 供用例断言告警条数。 */
export interface WarnOnce {
  (key: string, message: string): void;
  count(): number;
}

/** 受保护读取 `ctx.get` 的服务面(缺面 / 抛错都回 `undefined`)。 */
export function readService<T>(
  ctx: unknown,
  serviceName: string,
): T | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const get = (ctx as Record<string, unknown>)["get"];
  if (typeof get !== "function") return undefined;
  try {
    const value = (get as (key: string) => unknown).call(ctx, serviceName);
    return value === null || value === undefined ? undefined : (value as T);
  } catch {
    return undefined;
  }
}

/** 告警出口: 优先宿主 `logger.warn`, 否则写 stderr。 */
export function pickWarn(ctx: unknown, scope = "c-run"): WarnSink {
  if (ctx !== null && typeof ctx === "object") {
    const logger = (ctx as Record<string, unknown>)["logger"];
    const loggerWarn =
      logger !== null && typeof logger === "object"
        ? (logger as Record<string, unknown>)["warn"]
        : undefined;
    if (typeof loggerWarn === "function") {
      return (message: string) => {
        try {
          (loggerWarn as (line: string) => void).call(logger, message);
        } catch {
          process.stderr.write(`${message}\n`);
        }
      };
    }
  }
  return (message: string) => process.stderr.write(`[${scope}] ${message}\n`);
}

/** 告警去重: 同一键只放行第一次。 */
export function createWarnOnce(warn: WarnSink): WarnOnce {
  const seen = new Set<string>();
  const once = (key: string, message: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    warn(message);
  };
  return Object.assign(once, { count: () => seen.size });
}

/** 把撤销动作挂到 `ctx.effect`(无 effect / 抛错回 false)。 */
export function attachEffect(ctx: unknown, dispose: () => void): boolean {
  if (ctx === null || typeof ctx !== "object") return false;
  const effect = (ctx as Record<string, unknown>)["effect"];
  if (typeof effect !== "function") return false;
  try {
    // cordis 的 effect 会**立即执行**回调并用其返回值当注销函数：直接把 dispose 传进去
    // 等于当场注销（真机 2026-12-10 复现：工具登记后被立刻摘除），故必须包一层。
    (effect as (execute: () => () => void) => unknown).call(ctx, () => dispose);
    return true;
  } catch {
    return false;
  }
}

/** 错误文案归一为 `c-run:` 起头。 */
export function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.startsWith(ERROR_PREFIX)
    ? message
    : `${ERROR_PREFIX} ${message}`;
}

/** 以 `c-run:` 起头的明示例外。 */
export function fail(message: string): never {
  throw new Error(
    message.startsWith(ERROR_PREFIX) ? message : `${ERROR_PREFIX} ${message}`,
  );
}

/** 是否 POSIX 平台(进程组、信号与 `bash -s` 语义都只在 POSIX 成立)。 */
export function isPosixPlatform(): boolean {
  return process.platform !== "win32";
}

/** 结构面读对象。 */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : undefined;
}

/** 结构面读非空字符串。 */
export function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}
