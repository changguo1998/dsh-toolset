/**
 * c-memory 的宿主服务面读取与告警去重（装配期公共小件）。
 *
 * 职责：从 `ctx` 防御式取宿主 / 同批服务面（`systemPrompt` / `cCascade` / `cTool` /
 * `cCommand` / `cPath`），以及「同一原因只告警一次」的告警器。
 * 边界：不认识任何服务的方法语义（各消费点自持结构类型）；不读写磁盘、不发事件。
 * 出处：`readService` 与 `c-path` 的同名件同套路（代理宿主上未 inject 的属性读也可能抛）。
 */

/** 告警出口（装配期注入 stderr 写入）。 */
export type Warn = (message: string) => void;

/**
 * 可选读取宿主服务面：先试 `ctx.get(name)`，失败或空值再试直接属性读；
 * `get` 本身抛错也要保护（代理宿主上未 inject 的属性读可能抛）。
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

/** 告警器：同一 `key` 只写一次，避免订阅进出刷屏。 */
export interface WarnOnce {
  (key: string, message: string): void;
}

/** 造一个告警器：写 stderr 带 `[c-memory] warn:` 前缀。 */
export function createWarnOnce(): WarnOnce {
  const warned = new Set<string>();
  return (key, message) => {
    if (warned.has(key)) return;
    warned.add(key);
    process.stderr.write(`[c-memory] warn: ${message}\n`);
  };
}

/** 原样告警（不去重；服务面异常路径用）。 */
export const warnAlways: Warn = (message) => {
  process.stderr.write(`[c-memory] warn: ${message}\n`);
};

/** 异常文本：Error 取 message，其余 String 化。 */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
