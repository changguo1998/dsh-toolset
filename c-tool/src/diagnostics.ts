/**
 * c-tool 的装配期公共小件: 服务面防御式读取、告警去重、异常文本归一。
 *
 * 职责: 从 `ctx` 取宿主 / 同批服务面（`tools` / `agents` / `cBoundary` / `cMemory`）,
 *   提供「同一原因只告警一次」的告警器, 以及 `describeError` 的异常文本归一。
 * 边界: 不认识任何服务的方法语义（各消费点自持结构类型）; 不读写磁盘、不发事件。
 * 出处: 与 `c-memory/src/faces.ts` 同一套路（代理宿主上未 inject 的属性读也可能抛）。
 */

/** 告警出口: 同一 `key` 只写一次。 */
export type WarnOnce = (key: string, message: string) => void;

/** 无操作句柄（冻结后的空登记、缺面降级都用它）。 */
export const NOOP = (): void => {};

/**
 * 可选读取宿主服务面: 先试 `ctx.get(name)`, 失败或空值再试直接属性读;
 * `get` 本身抛错也要保护。
 */
export function readService<T>(
  ctx: unknown,
  serviceName: string,
): T | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const record = ctx as Record<string, unknown>;
  let getter: ((key: string) => unknown) | undefined;
  try {
    const raw = record["get"];
    if (typeof raw === "function") getter = raw as (key: string) => unknown;
  } catch {
    getter = undefined;
  }
  if (getter !== undefined) {
    try {
      const service = getter.call(ctx, serviceName);
      if (service !== undefined && service !== null) return service as T;
    } catch {
      /* 严格模式读取异常 → 视为缺失 */
    }
    // 有 get 的 ctx 一律只走 get: cordis 严格模式下读未 inject 的属性会抛。
    return undefined;
  }
  try {
    const direct = record[serviceName];
    if (direct !== undefined && direct !== null) return direct as T;
  } catch {
    /* 不可读即视为缺失 */
  }
  return undefined;
}

/** 原始告警出口（不去重）。 */
export type Warn = (message: string) => void;

/** 告警出口集合。 */
export interface Diagnostics {
  /** 同一 `key` 只写一条。 */
  readonly warnOnce: WarnOnce;
  /** 不去重地写一条。 */
  readonly warn: Warn;
}

/** 告警前缀（同时作为宿主 logger 的 scope）。 */
const WARN_SCOPE = "c-tool";

/** 写一行 stderr 告警（缺省出口）。 */
function stderrWarn(message: string): void {
  process.stderr.write(`[${WARN_SCOPE}] warn: ${message}\n`);
}

/**
 * 解析宿主 logger 告警出口: 先 `logger(scope).warn`（真宿主 Cordis `LoggerService` 形态）,
 * 取不到或抛错再试 `logger.warn`（对象或函数对象）; 都没有返回 `undefined`。
 */
function resolveLoggerWarn(
  logger: unknown,
  ctx: unknown,
  scope: string,
): ((line: string) => void) | undefined {
  /** 取对象 / 函数对象的 `.warn` 并绑定其接收者。 */
  const boundWarn = (target: unknown): ((line: string) => void) | undefined => {
    if (
      target === null ||
      (typeof target !== "object" && typeof target !== "function")
    ) {
      return undefined;
    }
    const warn = (target as { warn?: unknown }).warn;
    if (typeof warn !== "function") return undefined;
    return (line: string): void => {
      (warn as (value: string) => void).call(target, line);
    };
  };
  if (typeof logger === "function") {
    try {
      const scoped = (logger as (name: string) => unknown).call(ctx, scope);
      const fromScoped = boundWarn(scoped);
      if (fromScoped !== undefined) return fromScoped;
    } catch {
      // 取具名 logger 抛错 → 退回函数对象 / 对象的 .warn
    }
  }
  return boundWarn(logger);
}

/**
 * 建告警器: 优先宿主 logger（`logger(scope).warn` 或 `logger.warn`）, 缺省写 stderr。
 *
 * @param ctx 插件 ctx（结构面读取 logger）。
 * @param write 自定义出口（测试用来收集告警条数）。
 */
export function createDiagnostics(
  ctx: unknown,
  write: (message: string) => void = stderrWarn,
): Diagnostics {
  const writer = write;
  let loggerWarn: ((line: string) => void) | undefined;
  if (ctx !== null && typeof ctx === "object") {
    let logger: unknown;
    try {
      logger = (ctx as Record<string, unknown>)["logger"];
    } catch {
      logger = undefined;
    }
    loggerWarn = resolveLoggerWarn(logger, ctx, WARN_SCOPE);
  }
  const emit: Warn = (message) => {
    if (loggerWarn === undefined) {
      writer(message);
      return;
    }
    try {
      // 宿主 logger 的 scope 已输出 `[c-tool] `, 消息不再自加前缀
      loggerWarn(message);
    } catch {
      writer(message);
    }
  };
  const seen = new Set<string>();
  return {
    warn: emit,
    warnOnce: (key, message) => {
      if (seen.has(key)) return;
      seen.add(key);
      emit(message);
    },
  };
}

/** 异常文本: Error 取 message, 其余 String 化。 */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 撤销一个注销函数（幂等, 失败忽略）。 */
export function disposeQuietly(dispose: unknown): void {
  if (typeof dispose !== "function") return;
  try {
    (dispose as () => void)();
  } catch {
    /* 已回收 / 宿主拒绝, 忽略 */
  }
}
