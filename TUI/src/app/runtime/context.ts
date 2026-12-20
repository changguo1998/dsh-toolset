// TUI/src/app/runtime/context.ts — 宿主 ctx 的读取面（服务、事件、卸载登记、告警）
//
// 宿主能力一律经 `ctx.get(名字)` 取，宿主面用本地结构类型描述，不 import 宿主包。
// 缺面 / 读取抛错都回 `undefined`：装配失败只告警，不掀翻宿主启动。

/** 受保护读取 `ctx.get` 的服务面：缺 `get`、抛错或空值都回 `undefined`。 */
export function readService<T>(ctx: unknown, name: string): T | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const get = (ctx as Record<string, unknown>)["get"];
  if (typeof get !== "function") return undefined;
  try {
    const value = (get as (key: string) => unknown).call(ctx, name);
    if (value === null || value === undefined) return undefined;
    return value as T;
  } catch {
    return undefined;
  }
}

/**
 * 把卸载动作登记到 `ctx.effect`（cordis 会立即执行回调并要求返回注销函数）。
 * 返回是否登记成功；缺 `effect` 或抛错时由调用方自行保留注销句柄。
 */
export function attachEffect(ctx: unknown, dispose: () => void): boolean {
  if (ctx === null || typeof ctx !== "object") return false;
  const effect = (ctx as Record<string, unknown>)["effect"];
  if (typeof effect !== "function") return false;
  try {
    (effect as (execute: () => () => void) => unknown).call(ctx, () => dispose);
    return true;
  } catch {
    return false;
  }
}

/** 订阅宿主事件，返回幂等注销函数（宿主返回的句柄是函数、对象或空值都归一）。 */
export function onHostEvent(
  ctx: unknown,
  event: string,
  listener: (...args: unknown[]) => unknown,
): () => void {
  if (ctx === null || typeof ctx !== "object") return () => {};
  const on = (ctx as Record<string, unknown>)["on"];
  if (typeof on !== "function") return () => {};
  let returned: unknown;
  try {
    returned = (on as (name: string, cb: unknown) => unknown).call(
      ctx,
      event,
      listener,
    );
  } catch {
    return () => {};
  }
  const off =
    typeof returned === "function"
      ? (returned as () => unknown)
      : typeof (returned as { dispose?: unknown } | undefined)?.dispose ===
          "function"
        ? (): unknown => (returned as { dispose: () => unknown }).dispose()
        : undefined;
  if (off === undefined) return () => {};
  return (): void => {
    try {
      off();
    } catch {
      // 重复注销或 fiber 已失效：不影响收尾
    }
  };
}

/** 告警出口：优先宿主 `ctx.logger(scope).warn`，否则写 stderr。 */
export function pickWarn(
  ctx: unknown,
  scope: string,
): (message: string) => void {
  const ownPrefix = `[${scope}] `;
  const writeStderr = (message: string): void => {
    // 消息已带 `[scope] ` 则原样写出, 缺失补 `[scope] warn: `
    const line = message.startsWith(ownPrefix)
      ? message
      : `${ownPrefix}warn: ${message}`;
    process.stderr.write(`${line}\n`);
  };
  if (ctx !== null && typeof ctx === "object") {
    const loggerFactory = (ctx as Record<string, unknown>)["logger"];
    if (typeof loggerFactory === "function") {
      try {
        const logger = (loggerFactory as (name: string) => unknown).call(
          ctx,
          scope,
        );
        const warn = (logger as { warn?: unknown } | undefined)?.warn;
        if (typeof warn === "function") {
          return (message: string): void => {
            // 宿主 logger 的 scope 已输出 `[scope] `, 剥离消息自带的前缀避免双前缀
            const hostMessage = message.startsWith(ownPrefix)
              ? message.slice(ownPrefix.length)
              : message;
            try {
              (warn as (line: string) => void).call(logger, hostMessage);
            } catch {
              writeStderr(message);
            }
          };
        }
      } catch {
        // 落到 stderr 出口
      }
    }
  }
  return writeStderr;
}

/** 同一 key 只告警一次（装配期缺面/兼容降级用，避免刷屏）。 */
export function createWarner(
  warn: (message: string) => void,
): (key: string, message: string) => void {
  const seen = new Set<string>();
  return (key: string, message: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    warn(message);
  };
}

/** 宿主启动参数服务（`ctx.get("cmdlineArgs")`）的结构面。 */
export interface CmdlineArgsService {
  get?: () => unknown;
}

/** 读取宿主内层启动参数：服务缺失 / 取值异常 / 非字符串数组都回空列表。 */
export function readCmdlineArgs(ctx: unknown): string[] {
  const svc = readService<CmdlineArgsService>(ctx, "cmdlineArgs");
  if (svc === undefined || typeof svc.get !== "function") return [];
  try {
    const value = svc.get();
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}
