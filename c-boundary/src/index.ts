/**
 * c-boundary 插件入口（DSH bundle 接入面）。
 *
 * 职责: 声明 bundle 条目与服务面 `cBoundary`, 装配上下文聚合、注册表、三个时机的判定链与
 *   宿主观测面; 挂载失败只告警, 不掀翻宿主启动。`apply` 只做装配与卸载。
 * 边界: 不定义规则（规则由注册方提供; 静态名单归 c-constrain, 阶段门禁归 c-flow）,
 *   不包装宿主工具, 无模型面、无库、无 slash 命令。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.3; 时序与状态机见 `c-boundary/DESIGN.md`。
 */

import { CallStore } from "./context.ts";
import { HostBinding } from "./host.ts";
import { BoundaryRegistry } from "./registry.ts";
import type {
  BoundaryListItem,
  BoundaryRegistration,
  CBoundary,
} from "./types.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "c-boundary";

/** 服务面挂载声明：其他包经 `ctx.get("cBoundary")` 取用。 */
export const provide = ["cBoundary"];

export type {
  BoundaryApproval,
  BoundaryCallback,
  BoundaryContext,
  BoundaryEntry,
  BoundaryExecutionResult,
  BoundaryFace,
  BoundaryFaceStatus,
  BoundaryListItem,
  BoundaryRegistration,
  BoundaryStage,
  BoundaryUse,
  BoundaryVerdict,
  CBoundary,
  JudgeResult,
} from "./types.ts";
export { BoundaryRegistry, PRIORITY_OWNERS } from "./registry.ts";
export type { RegistryEntry } from "./registry.ts";
export {
  agentKeyOf,
  CallStore,
  contextOf,
  DEFAULT_IDLE_TTL_MS,
  DEFAULT_MAX_CALLS_PER_SESSION,
  sessionIdOf,
  sessionKeyOf,
  SUMMARY_MAX_CHARS,
  summarizeCall,
} from "./context.ts";
export type {
  CallDescriptor,
  CallRecord,
  CallState,
  CallStoreOptions,
  ContextExtras,
} from "./context.ts";
export {
  runApprovalChain,
  runObservers,
  runPostExecuteChain,
  runPreExecuteChain,
} from "./chain.ts";
export type { ChainDeps, ChainOutcome } from "./chain.ts";
export { HostBinding } from "./host.ts";
export type { HostDeps } from "./host.ts";

/** 服务面实现: 注册表投影 + 宿主观测面缺面报告。 */
class CBoundaryService implements CBoundary {
  readonly #registry: BoundaryRegistry;
  readonly #host: HostBinding;

  constructor(registry: BoundaryRegistry, host: HostBinding) {
    this.#registry = registry;
    this.#host = host;
  }

  register(registration: BoundaryRegistration): () => void {
    return this.#registry.register(registration);
  }

  async list(): Promise<readonly BoundaryListItem[]> {
    return [...this.#registry.listEntries(), ...this.#host.faceStatuses()];
  }
}

/** 告警前缀（同时作为宿主 logger 的 scope）。 */
const WARN_SCOPE = "c-boundary";

/**
 * 解析宿主 logger 告警出口: 先 `logger(scope).warn`（真宿主 Cordis `LoggerService` 形态）,
 * 取不到或抛错再试 `logger.warn`（对象或函数对象）; 都没有返回 `undefined`, 由调用方回落 stderr。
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

/** 写一行告警（宿主 logger 优先, 缺省写 stderr）。 */
function makeWarn(ctx: Record<string, unknown>): (message: string) => void {
  const fallback = (message: string): void => {
    process.stderr.write(`[${WARN_SCOPE}] warn: ${message}\n`);
  };
  let logger: unknown;
  try {
    logger = ctx["logger"];
  } catch {
    return fallback;
  }
  const hostWarn = resolveLoggerWarn(logger, ctx, WARN_SCOPE);
  if (hostWarn === undefined) return fallback;
  return (message: string): void => {
    try {
      // 宿主 logger 的 scope 已输出 `[c-boundary] `, 消息不再自加前缀
      hostWarn(message);
    } catch {
      fallback(message);
    }
  };
}

/**
 * 挂载: 装配服务面与宿主观测面, 返回卸载函数。
 *
 * 姿态: 防御式挂载 —— ctx 不合法或服务面注册失败只告警; 钩子订阅失败按 fail-open 处理,
 * 同时经 `list()` 报告该面不可用（已定裁定, 见 `c-boundary/PLAN.md` 第 5 节）。
 */
export function apply(ctx: unknown): () => void {
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write(
      "[c-boundary] warn: ctx 不可用，服务面 cBoundary 未注册\n",
    );
    return () => {};
  }
  const c = ctx as Record<string, unknown>;
  const warn = makeWarn(c);
  const warned = new Set<string>();
  const warnOnce = (key: string, message: string): void => {
    if (warned.has(key)) return;
    warned.add(key);
    warn(message);
  };

  const registry = new BoundaryRegistry();
  const store = new CallStore({ warnOnce });
  const host = new HostBinding({ registry, store, warn, warnOnce });
  const service = new CBoundaryService(registry, host);

  // 服务面挂载: cordis `provide` 优先, 极简 ctx 退回属性挂载并告警（消费方经 ctx.get 取不到）
  const provideFn = c["provide"];
  if (typeof provideFn === "function") {
    try {
      provideFn.call(ctx, "cBoundary", service);
    } catch (error) {
      warn(`服务面注册失败：${String(error)}`);
    }
  } else {
    warn(
      "ctx 无 provide，服务面 cBoundary 退回属性挂载（消费方经 ctx.get 取不到）",
    );
    try {
      c["cBoundary"] = service;
    } catch (error) {
      warn(`服务面注册失败：${String(error)}`);
    }
  }

  // 宿主观测面: 订阅四个面; 装配异常同样只告警
  let dispose = (): void => {};
  try {
    dispose = host.install(ctx);
  } catch (error) {
    warn(`宿主观测面装配失败（服务面仍可用）：${String(error)}`);
  }

  return () => {
    try {
      dispose();
    } catch (error) {
      warn(`卸载异常：${String(error)}`);
    }
    registry.clear();
    store.clear();
  };
}
