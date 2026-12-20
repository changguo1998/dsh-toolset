/**
 * c-tool 插件入口（DSH bundle 接入面）。
 *
 * 职责: 声明 bundle 条目与服务面 `cTool`, 装配 catalog、会话授权集、冻结态、未揭示门禁
 *   与宿主工具面（收编 / 影子 / 条件工具静态移出）, 并返回卸载函数; 登记入口
 *   `register` 内部完成「判面可注册 → 短说明加宽松占位 → 全文收 catalog → 调宿主注册」。
 * 边界: 不定义判别规则（规则本体在 `c-tool/src/gate.ts`, 钩子链由 c-boundary 持有）; 不包装
 *   宿主工具的执行结果; 无库、无 slash 命令; 不落盘、不缓存跨进程。
 * 失败语义: 缺 cBoundary 或任一自检、静态移除、残留核对失败即整体不接管、回退宿主默认
 *   并告警恰一条（IMPLEMENTATION 5.4 第 5 条, PLAN 第 6 节第 8 条）。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1（c-tool 段）与 5.4;
 *   时序与状态机见 `c-tool/DESIGN.md`。
 */

import { Catalog } from "./catalog.ts";
import { resolveConfig } from "./config.ts";
import {
  createDiagnostics,
  describeError,
  NOOP,
  readService,
  type Diagnostics,
  type WarnOnce,
} from "./diagnostics.ts";
import {
  FreezeState,
  FROZEN_REASON,
  isFirstMessageEvent,
  sessionIdOf,
} from "./freeze.ts";
import { installGate, type BoundaryFaceLike } from "./gate.ts";
import {
  contextFromExec,
  HostSurfaceError,
  hostOutput,
  installHostSurfaces,
  isRegistryUnavailable,
  resolveHostTools,
  type HostAgentLike,
  type HostSurfaces,
  type HostToolDefinitionLike,
  type HostToolsLike,
} from "./host.ts";
import {
  deriveShortDescription,
  placeholderParameters,
  wrapExecute,
} from "./present.ts";
import {
  RevealGrants,
  loadGrants,
  persistGrants,
  redeliverGrants,
  revokeAllRevealed,
  revokeRevealed,
  type MemoryFaceLike,
  type RevealDeps,
} from "./reveal.ts";
import { buildQueryTool } from "./tool.ts";
import {
  ToolRegistrationError,
  type CatalogEntry,
  type CTool,
  type CToolConfig,
  type RejectedRegistration,
  type ToolExecutionContext,
  type ToolHandle,
  type ToolRegistration,
} from "./types.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "c-tool";

/** 服务面挂载声明: 其他包经 `ctx.get("cTool")` 取用。 */
export const provide = ["cTool"];

/**
 * 依赖声明（cordis `inject` = 服务名数组, 全部就绪才激活）:
 * `tools` 是宿主工具面（收编 / 影子注册的前提）, `cBoundary` 是未揭示门禁的持有方;
 * 缺任一即整体不接管, 故声明式等待而不是靠重试。
 */
export const inject = ["tools", "cBoundary"];

export type {
  CatalogEntry,
  CTool,
  CToolConfig,
  RejectedRegistration,
  ToolExecutionContext,
  ToolHandle,
  ToolRegistration,
} from "./types.ts";
export { ToolRegistrationError } from "./types.ts";
export type { Scope } from "./config.ts";
export { Catalog } from "./catalog.ts";
export { RevealGrants, revealOwner, revealText } from "./reveal.ts";
export { FreezeState, REJECTED_LIMIT } from "./freeze.ts";
export {
  deriveShortDescription,
  placeholderParameters,
  validateArguments,
} from "./present.ts";
export {
  buildHostDefinition,
  contextFromExec,
  HostSurfaceError,
  installHostSurfaces,
  isRootAgent,
  resolveHostAgents,
  resolveHostTools,
} from "./host.ts";
export { GATE_ID, installGate, unrevealedReason } from "./gate.ts";
export { QUERY_TOOL_NAME } from "./tool.ts";

/** 空句柄: 冻结后登记与可用条件不成立时返回（`dispose` 无副作用）。 */
function emptyHandle(toolName: string): ToolHandle {
  return { name: toolName, dispose: NOOP };
}

/** 登记入参的形状校验（非法即抛 `ToolRegistrationError`）。 */
function assertRegistration(registration: ToolRegistration): {
  readonly name: string;
  readonly description: string;
  readonly source: string;
} {
  if (registration === null || typeof registration !== "object")
    throw new ToolRegistrationError("registration", "登记入参必须是对象");
  const rawName = (registration as { name?: unknown }).name;
  if (typeof rawName !== "string" || rawName.trim().length === 0)
    throw new ToolRegistrationError("name", "工具名必须是非空字符串");
  const name = rawName.trim();
  const rawDescription = (registration as { description?: unknown })
    .description;
  if (typeof rawDescription !== "string")
    throw new ToolRegistrationError(
      "description",
      `工具 ${name} 的 description 必须是字符串`,
    );
  const rawParameters = (registration as { parameters?: unknown }).parameters;
  if (rawParameters === null || typeof rawParameters !== "object")
    throw new ToolRegistrationError(
      "parameters",
      `工具 ${name} 的 parameters 必须是 JSON Schema 对象`,
    );
  if (typeof (registration as { execute?: unknown }).execute !== "function")
    throw new ToolRegistrationError(
      "execute",
      `工具 ${name} 的 execute 必须是函数`,
    );
  const rawShort = (registration as { shortDescription?: unknown })
    .shortDescription;
  if (rawShort !== undefined && typeof rawShort !== "string")
    throw new ToolRegistrationError(
      "shortDescription",
      `工具 ${name} 的 shortDescription 必须是字符串`,
    );
  const rawSource = (registration as { source?: unknown }).source;
  return {
    name,
    description: rawDescription,
    source:
      typeof rawSource === "string" && rawSource.trim().length > 0
        ? rawSource.trim()
        : "unknown",
  };
}

/** 可用条件求值: 回 false 或抛错都按不可用处理。 */
function isAvailable(registration: ToolRegistration, warn: WarnOnce): boolean {
  const available = registration.available;
  if (typeof available !== "function") return true;
  try {
    return available() !== false;
  } catch (error) {
    warn(
      `available:${registration.name}`,
      `工具 ${registration.name} 的可用条件抛错, 按不可用处理: ${describeError(error)}`,
    );
    return false;
  }
}

/** 把登记回调包成宿主执行面（透传 `arguments` / `callId` / `agent` / 会话 id）。 */
function hostDispatch(
  registration: ToolRegistration,
): (input: unknown, exec: unknown) => Promise<unknown> {
  return async (input: unknown, exec: unknown): Promise<unknown> => {
    const context: ToolExecutionContext = contextFromExec(exec);
    return registration.execute({ arguments: input, ...context }, context);
  };
}

/** 登记一次的运行时状态（服务实例内）。 */
interface ServiceState {
  /** 是否已接管（否则回退宿主默认登记）。 */
  takeover: boolean;
  /** 宿主工具面接入结果（未接管时缺省）。 */
  surfaces: HostSurfaces | undefined;
  /** 经本包登记的非初始工具名（门禁判定用）。 */
  readonly managed: Set<string>;
  /** 经本包登记的工具名（宿主面收编与影子跳过的名单）。 */
  readonly owned: Set<string>;
  /** 经本包声明的初始工具名。 */
  readonly declaredInitial: Set<string>;
  /** 已登记工具名 → 注销手段。 */
  readonly disposers: Map<string, () => void>;
  /** 已卸载（卸载后的登记按冻结口径忽略）。 */
  disposed: boolean;
}

/** 已登记工具的运行时记录（接管延迟成功时用于重呈现）。 */
interface OwnedRecord {
  /** 原始登记声明（重呈现时复用）。 */
  readonly registration: ToolRegistration;
  /** 校验归一后的核心字段。 */
  readonly checked: {
    readonly name: string;
    readonly description: string;
    readonly source: string;
  };
  /** 是否初始工具。 */
  readonly initial: boolean;
  /** 当前 host 定义是否为短呈现。 */
  readonly presented: boolean;
  /** 当前登记的注销函数。 */
  readonly dispose: () => void;
}

/** 服务面实现: 登记入口、catalog 与只读的被拒登记投影。 */
class CToolService implements CTool {
  readonly #catalog: Catalog;
  readonly #freeze: FreezeState;
  readonly #diagnostics: Diagnostics;
  readonly #tools: HostToolsLike | undefined;
  readonly #state: ServiceState;
  /** 经本包登记的工具记录；接管延迟成功时按此把完整定义重呈现为短定义。 */
  readonly #records = new Map<string, OwnedRecord>();

  constructor(options: {
    readonly catalog: Catalog;
    readonly freeze: FreezeState;
    readonly diagnostics: Diagnostics;
    readonly tools: HostToolsLike | undefined;
    readonly state: ServiceState;
  }) {
    this.#catalog = options.catalog;
    this.#freeze = options.freeze;
    this.#diagnostics = options.diagnostics;
    this.#tools = options.tools;
    this.#state = options.state;
  }

  register(registration: ToolRegistration): ToolHandle {
    const rawName =
      registration !== null && typeof registration === "object"
        ? (registration as { name?: unknown }).name
        : undefined;
    const fallbackName =
      typeof rawName === "string" && rawName.length > 0 ? rawName : "(未命名)";
    const rawSource =
      registration !== null && typeof registration === "object"
        ? (registration as { source?: unknown }).source
        : undefined;
    const fallbackSource =
      typeof rawSource === "string" && rawSource.trim().length > 0
        ? rawSource.trim()
        : "unknown";

    // 冻结后（或已卸载）: 忽略、告警恰一次、写一条被拒登记、返回可 dispose 的空句柄。
    if (this.#freeze.frozen || this.#state.disposed) {
      this.#diagnostics.warnOnce(
        "frozen-register",
        `工具表已在会话首条消息前冻结, ${fallbackName} 等后续登记被忽略`,
      );
      this.#freeze.reject({
        name: fallbackName,
        source: fallbackSource,
        reason: FROZEN_REASON,
      });
      return emptyHandle(fallbackName);
    }

    const checked = assertRegistration(registration);
    if (!isAvailable(registration, this.#diagnostics.warnOnce))
      return emptyHandle(checked.name);

    const tools = this.#tools;
    if (tools === undefined || typeof tools.register !== "function")
      throw new Error("c-tool: 宿主工具服务不可用, 无法登记工具");

    // 同名重复登记在冻结前按后者替换（先撤旧登记再装新的）。
    const previous = this.#state.disposers.get(checked.name);
    if (previous !== undefined) {
      this.#state.disposers.delete(checked.name);
      previous();
    }

    const initial = registration.initial === true;
    const presented = this.#state.takeover && !initial;
    return this.#installOwned(registration, checked, initial, presented);
  }

  /** 登记一次到宿主并记录状态；调用方负责冻结/重复检查与注销旧登记。 */
  #installOwned(
    registration: ToolRegistration,
    checked: {
      readonly name: string;
      readonly description: string;
      readonly source: string;
    },
    initial: boolean,
    presented: boolean,
  ): ToolHandle {
    const tools = this.#tools;
    if (tools === undefined || typeof tools.register !== "function")
      throw new Error("c-tool: 宿主工具服务不可用, 无法登记工具");
    const shortDescription = deriveShortDescription(
      checked.name,
      checked.description,
      registration.shortDescription,
    );

    // 接管态: 非初始工具走短说明 + 宽松占位, 全文与完整 schema 收进 catalog。
    if (presented) {
      const entry: CatalogEntry = {
        name: checked.name,
        description: checked.description,
        parameters: registration.parameters,
        shortDescription,
        initial: false,
        source: checked.source,
        ...(registration.available === undefined
          ? {}
          : { available: registration.available }),
      };
      this.#catalog.put(entry);
    }

    const definition: HostToolDefinitionLike = {
      name: checked.name,
      description: presented ? shortDescription : checked.description,
      parameters: presented ? placeholderParameters() : registration.parameters,
      execute: wrapExecute(registration.parameters, hostDispatch(registration)),
      output: hostOutput(),
    };

    let disposeHost: unknown;
    try {
      disposeHost = tools.register.call(tools, definition);
    } catch (error) {
      if (presented) this.#catalog.remove(checked.name);
      throw error;
    }

    let active = true;
    const dispose = (): void => {
      if (!active) return;
      active = false;
      if (this.#state.disposers.get(checked.name) === dispose)
        this.#state.disposers.delete(checked.name);
      this.#state.owned.delete(checked.name);
      if (initial) this.#state.declaredInitial.delete(checked.name);
      this.#state.managed.delete(checked.name);
      if (presented) this.#catalog.remove(checked.name);
      const record = this.#records.get(checked.name);
      if (record !== undefined && record.dispose === dispose)
        this.#records.delete(checked.name);
      if (typeof disposeHost === "function") {
        try {
          (disposeHost as () => void)();
        } catch {
          /* 宿主已回收, 忽略 */
        }
      } else if (
        disposeHost !== null &&
        typeof disposeHost === "object" &&
        typeof (disposeHost as { dispose?: unknown }).dispose === "function"
      ) {
        try {
          (disposeHost as { dispose: () => void }).dispose();
        } catch {
          /* 忽略 */
        }
      }
    };

    this.#state.disposers.set(checked.name, dispose);
    this.#state.owned.add(checked.name);
    if (presented) this.#state.managed.add(checked.name);
    if (initial) this.#state.declaredInitial.add(checked.name);
    this.#records.set(checked.name, {
      registration,
      checked,
      initial,
      presented,
      dispose,
    });
    return { name: checked.name, dispose };
  }

  /**
   * 接管延迟成功时，把等待期间按完整定义登记的 cTool 工具重呈现为短定义。
   *
   * 冻结后不再改工具面（保持冻结口径）; 重呈现失败回退完整定义并告警。
   */
  rePresentPending(): void {
    const pending = [...this.#records.values()].some(
      (record) => !record.initial && !record.presented,
    );
    if (!pending) return;
    if (this.#freeze.frozen) {
      this.#diagnostics.warnOnce(
        "re-present-frozen",
        "工具表已冻结, 接管延迟成功后不再重呈现已登记工具（保持完整定义）",
      );
      return;
    }
    for (const [name, record] of [...this.#records]) {
      if (record.initial || record.presented) continue;
      record.dispose();
      try {
        this.#installOwned(record.registration, record.checked, false, true);
      } catch (error) {
        this.#diagnostics.warnOnce(
          `re-present-failed:${name}`,
          `接管延迟成功后重呈现 ${name} 失败（${describeError(error)}）, 回退完整定义`,
        );
        try {
          this.#installOwned(record.registration, record.checked, false, false);
        } catch (restoreError) {
          this.#diagnostics.warnOnce(
            `re-present-restore-failed:${name}`,
            `重新登记 ${name} 失败（${describeError(restoreError)}）`,
          );
        }
      }
    }
  }

  rejectedRegistrations(): readonly RejectedRegistration[] {
    return this.#freeze.rejected();
  }
}

/** 把服务面挂到 ctx（cordis `provide` 优先, 极简 ctx 退回属性挂载）。 */
function mountService(
  ctx: unknown,
  service: CToolService,
  diagnostics: Diagnostics,
): void {
  const record = ctx as Record<string, unknown>;
  const provideFn = record["provide"];
  if (typeof provideFn === "function") {
    try {
      (provideFn as (name: string, value: unknown) => unknown).call(
        ctx,
        "cTool",
        service,
      );
      return;
    } catch (error) {
      diagnostics.warnOnce(
        "provide-failed",
        `服务面 cTool 注册失败（${describeError(error)}）`,
      );
      return;
    }
  }
  diagnostics.warnOnce(
    "no-provide",
    "ctx 无 provide, 服务面 cTool 退回属性挂载（消费方经 ctx.get 取不到）",
  );
  try {
    record["cTool"] = service;
  } catch (error) {
    diagnostics.warnOnce(
      "provide-failed",
      `服务面 cTool 注册失败（${describeError(error)}）`,
    );
  }
}

/** 订阅一个 ctx 事件; 返回是否订阅成功。 */
function subscribe(
  ctx: unknown,
  event: string,
  callback: (...args: unknown[]) => void,
  diagnostics: Diagnostics,
): (() => void) | undefined {
  const onFn = (ctx as Record<string, unknown>)["on"];
  if (typeof onFn !== "function") return undefined;
  try {
    const returned = (onFn as (name: string, fn: unknown) => unknown).call(
      ctx,
      event,
      callback,
    );
    if (typeof returned === "function") return returned as () => void;
    return NOOP;
  } catch (error) {
    diagnostics.warnOnce(
      `subscribe:${event}`,
      `订阅 ${event} 失败（${describeError(error)}）`,
    );
    return NOOP;
  }
}

/**
 * 挂载: 装配服务面、catalog、冻结态、未揭示门禁与宿主工具面, 返回卸载函数。
 *
 * 姿态: 防御式挂载 —— 缺 ctx / 缺宿主工具面 / 缺 cBoundary / 任一自检失败只告警一次并
 *   回退宿主默认, 不掀翻宿主启动（PLAN 第 5 节第 1、2 条）。
 */
export function apply(ctx: unknown, config?: CToolConfig): () => void {
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write("[c-tool] warn: ctx 不可用，服务面 cTool 未注册\n");
    return NOOP;
  }
  const diagnostics = createDiagnostics(ctx);
  const resolved = resolveConfig(config);
  for (const notice of resolved.notices)
    diagnostics.warnOnce(`config:${notice}`, `配置回退缺省: ${notice}`);
  if (!resolved.enabled) return NOOP;

  const catalog = new Catalog();
  const grants = new RevealGrants();
  const freeze = new FreezeState();
  // 初始工具集: 仓内声明 `initial: true` 的工具在注册期写入（不进 catalog）；宿主初始工具由
  // HostSurfaces.initial 提供（含 config.initialTools 精确名与通配展开，已扣除静态移出项）。
  const declaredInitial = new Set<string>();
  const configInitialExact = new Set(
    resolved.initialTools.filter((pattern) => !/[*?]/u.test(pattern)),
  );
  const tools = resolveHostTools(ctx);
  const boundary = readService<BoundaryFaceLike>(ctx, "cBoundary");
  const state: ServiceState = {
    takeover: false,
    surfaces: undefined,
    managed: new Set<string>(),
    owned: new Set<string>(),
    declaredInitial,
    disposers: new Map<string, () => void>(),
    disposed: false,
  };
  // 初始工具判据（只影响 c_tool_query 失败提示的措辞）：仓内声明初始、宿主面初始集；
  // 接管前/尚无作用域时回退到 config.initialTools 精确名，并排除已静态移出的条件工具。
  const isInitialTool = (name: string): boolean => {
    if (declaredInitial.has(name)) return true;
    const surfaces = state.surfaces;
    if (surfaces === undefined) return configInitialExact.has(name);
    return (
      surfaces.initial.has(name) ||
      (configInitialExact.has(name) && !surfaces.denied.has(name))
    );
  };
  const revealDeps: RevealDeps = {
    grants,
    catalog,
    memory: () => readService<MemoryFaceLike>(ctx, "cMemory"),
    warnOnce: diagnostics.warnOnce,
    isInitial: isInitialTool,
  };
  /**
   * 待补投的揭示全文：会话 id → 重启读回后暂未能补投的工具名。
   * catalog 尚未就绪或 cMemory 暂不可用时挂起, 在接管 / admit 与后续会话事件时重试。
   */
  const pendingRedeliveries = new Map<string, readonly string[]>();
  const queuePendingRedeliveries = (
    sessionId: string,
    pending: readonly string[],
  ): void => {
    if (pending.length === 0) pendingRedeliveries.delete(sessionId);
    else pendingRedeliveries.set(sessionId, pending);
  };
  const retryPendingRedeliveries = (): void => {
    if (state.disposed || pendingRedeliveries.size === 0) return;
    for (const [sessionId, names] of [...pendingRedeliveries]) {
      queuePendingRedeliveries(
        sessionId,
        redeliverGrants(revealDeps, sessionId, names),
      );
    }
  };
  const service = new CToolService({
    catalog,
    freeze,
    diagnostics,
    tools,
    state,
  });
  mountService(ctx, service, diagnostics);

  let gateDispose: () => void = NOOP;
  let rootPending = false;
  let takingOver = false;

  /** 撤销一次未完成的接管（门禁与工具面）。 */
  const clearTakeover = (): void => {
    gateDispose();
    gateDispose = NOOP;
    state.surfaces?.dispose();
    state.surfaces = undefined;
    state.takeover = false;
  };

  /** 尝试接管; 根未就绪时置 rootPending 等 tools/change 重试。 */
  const attemptTakeover = (): void => {
    if (state.disposed || state.takeover || takingOver) return;
    if (tools === undefined || typeof tools.register !== "function") return;
    if (boundary === undefined || typeof boundary.register !== "function")
      return;
    takingOver = true;
    let surfaces: HostSurfaces | undefined;
    try {
      surfaces = installHostSurfaces({
        ctx,
        tools,
        catalog,
        config: resolved,
        owned: state.owned,
        declaredInitial: state.declaredInitial,
        warnOnce: diagnostics.warnOnce,
        warn: diagnostics.warn,
      });
      const isManaged = (toolName: string): boolean =>
        surfaces !== undefined &&
        (surfaces.managed.has(toolName) || state.managed.has(toolName));
      const gate = installGate({
        boundary,
        isManaged,
        isRevealed: (sessionId, toolName) => grants.has(sessionId, toolName),
      });
      state.surfaces = surfaces;
      state.takeover = true;
      gateDispose = gate;
      rootPending = false;
      // 接管态登记 `c_tool_query`（初始工具, 不受未揭示门禁）。
      try {
        service.register(buildQueryTool(revealDeps));
      } catch (error) {
        diagnostics.warnOnce(
          "query-register-failed",
          `c_tool_query 登记失败（${describeError(error)}）, 本包整体不接管`,
        );
        clearTakeover();
        return;
      }
      // 等待根就绪期间已按完整定义登记的 cTool 工具, 在接管成功后重呈现为短定义。
      try {
        service.rePresentPending();
      } catch (error) {
        diagnostics.warnOnce(
          "re-present-failed",
          `接管延迟成功后重呈现已登记工具失败（${describeError(error)}）`,
        );
      }
      retryPendingRedeliveries();
    } catch (error) {
      surfaces?.dispose();
      state.takeover = false;
      state.surfaces = undefined;
      gateDispose = NOOP;
      if (
        (error instanceof HostSurfaceError && error.phase === "root") ||
        isRegistryUnavailable(error)
      ) {
        rootPending = true;
        diagnostics.warnOnce(
          "root-pending",
          "工具根尚未就绪（TOOL_REGISTRY_UNAVAILABLE）, 等待 tools/change 后重试接管",
        );
        return;
      }
      if (error instanceof HostSurfaceError && error.phase === "ptc") {
        rootPending = false;
        diagnostics.warnOnce(
          "ptc-unsupported",
          "检测到 PTC 工具根（仅 run_code）, c-tool 不接管 PTC 工具面, 保持宿主原样",
        );
        return;
      }
      rootPending = false;
      diagnostics.warnOnce(
        "takeover-failed",
        `宿主工具面接入失败（${describeError(error)}）, 本包整体不接管, 回退宿主默认`,
      );
    } finally {
      takingOver = false;
    }
  };

  // 冻结订阅与代理 / 会话生命周期订阅（缺 ctx.on 时冻结不生效, 告警一次）。
  const subscriptionDisposers: Array<() => void> = [];
  // 根注册表选择/卸载会发 tools/change（emit）; 根未就绪时据此重试接管。
  // 监听器不能抛错: 宿主会把它算作根选择失败并回滚。
  const onToolsChange = subscribe(
    ctx,
    "tools/change",
    (): void => {
      if (state.disposed || state.takeover || !rootPending) return;
      try {
        attemptTakeover();
      } catch (error) {
        diagnostics.warnOnce(
          "root-retry-failed",
          `工具根就绪后重试接管失败（${describeError(error)}）`,
        );
      }
    },
    diagnostics,
  );
  /** 已从 S 级读回过授权的会话（每会话只读一次） */
  const loadedSessions = new Set<string>();
  const onEvent = subscribe(
    ctx,
    "session/event",
    (session: unknown, event: unknown): void => {
      // 首见会话：先从 S 级把上次退出时写入的授权读回（重启后不必重新揭示）
      const eventSessionId = sessionIdOf(session);
      if (eventSessionId !== undefined && !loadedSessions.has(eventSessionId)) {
        loadedSessions.add(eventSessionId);
        void loadGrants(revealDeps, eventSessionId)
          .then(() => {
            if (state.disposed) return;
            queuePendingRedeliveries(
              eventSessionId,
              redeliverGrants(revealDeps, eventSessionId),
            );
          })
          .catch(() => undefined);
      }
      retryPendingRedeliveries();
      if (freeze.frozen) return;
      if (!isFirstMessageEvent(event)) return;
      freeze.freeze(sessionIdOf(session));
    },
    diagnostics,
  );
  const onSessionDisposed = subscribe(
    ctx,
    "session/disposed",
    (session: unknown): void => {
      const sessionId = sessionIdOf(session);
      if (sessionId === undefined) return;
      pendingRedeliveries.delete(sessionId);
      // 先把授权落 S 级（重启后可读回），再撤销保持位与进程内集合
      persistGrants(revealDeps, sessionId);
      for (const toolName of grants.names(sessionId))
        revokeRevealed(revealDeps, sessionId, toolName);
      grants.clearSession(sessionId);
    },
    diagnostics,
  );
  // rc.4 实测: 条件工具提供方（如 tool-agent-team）的 agent/created 监听器可能晚于 c-tool
  // 运行; 立即 admit 会漏掉随后才 set(agent, names) 的 team_task_*。故新代理的接管延后到
  // 当前宏任务末尾（全部同步创建监听器已跑完）, 并在首条收件/认领事件前兜底补做。
  const pendingAdmits = new Map<string, ReturnType<typeof setTimeout>>();
  const agentOfPayload = (payload: unknown): HostAgentLike | undefined => {
    const candidate = (payload as { agent?: unknown } | undefined)?.agent;
    return candidate !== null && typeof candidate === "object"
      ? (candidate as HostAgentLike)
      : undefined;
  };
  const scheduleAdmit = (agent: HostAgentLike): void => {
    const id = typeof agent.id === "string" ? agent.id : "";
    if (id.length === 0 || pendingAdmits.has(id)) return;
    const timer = setTimeout(() => {
      pendingAdmits.delete(id);
      if (!state.disposed) {
        state.surfaces?.admit(agent);
        retryPendingRedeliveries();
      }
    }, 0);
    pendingAdmits.set(id, timer);
  };
  const admitBeforeStep = (payload: unknown): void => {
    const agent = agentOfPayload(payload);
    if (agent === undefined || state.disposed) return;
    const id = typeof agent.id === "string" ? agent.id : "";
    const timer = pendingAdmits.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      pendingAdmits.delete(id);
    }
    state.surfaces?.admit(agent);
    retryPendingRedeliveries();
  };
  const onAgentCreated = subscribe(
    ctx,
    "agent/created",
    (payload: unknown): void => {
      const agent = agentOfPayload(payload);
      if (agent === undefined) return;
      scheduleAdmit(agent);
    },
    diagnostics,
  );
  const onInboxInserted = subscribe(
    ctx,
    "agent/inbox/inserted",
    admitBeforeStep,
    diagnostics,
  );
  const onInboxClaimed = subscribe(
    ctx,
    "agent/inbox/claimed",
    admitBeforeStep,
    diagnostics,
  );
  const onAgentDisposed = subscribe(
    ctx,
    "agent/disposed",
    (payload: unknown): void => {
      const candidate = (payload as { agent?: { id?: unknown } } | undefined)
        ?.agent;
      const id = candidate?.id;
      if (typeof id !== "string") return;
      const timer = pendingAdmits.get(id);
      if (timer !== undefined) {
        clearTimeout(timer);
        pendingAdmits.delete(id);
      }
      state.surfaces?.release(id);
    },
    diagnostics,
  );
  for (const dispose of [
    onEvent,
    onSessionDisposed,
    onAgentCreated,
    onInboxInserted,
    onInboxClaimed,
    onAgentDisposed,
    onToolsChange,
  ]) {
    if (dispose !== undefined) subscriptionDisposers.push(dispose);
  }
  // 首次接管尝试（订阅先就位, 根未就绪时等 tools/change）。
  if (tools === undefined || typeof tools.register !== "function") {
    diagnostics.warnOnce(
      "no-tools",
      "宿主工具服务不可用, 本包整体不接管（登记面仍可用, 按宿主默认登记）",
    );
  } else if (
    boundary === undefined ||
    typeof boundary.register !== "function"
  ) {
    diagnostics.warnOnce(
      "no-c-boundary",
      "cBoundary 服务面不可用, 本包整体不接管（未揭示调用无法拦, 接管即成门禁漏洞）",
    );
  } else {
    attemptTakeover();
  }
  if (
    (ctx as Record<string, unknown>)["on"] === undefined ||
    typeof (ctx as Record<string, unknown>)["on"] !== "function"
  )
    diagnostics.warnOnce(
      "no-on",
      "ctx.on 不可用, 工具表不会被首条消息冻结（登记面与揭示照常）",
    );

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    state.disposed = true;
    for (const timer of pendingAdmits.values()) clearTimeout(timer);
    pendingAdmits.clear();
    pendingRedeliveries.clear();
    for (const dispose of subscriptionDisposers.splice(0).reverse()) {
      try {
        dispose();
      } catch {
        /* 忽略 */
      }
    }
    gateDispose();
    gateDispose = NOOP;
    state.surfaces?.dispose();
    state.surfaces = undefined;
    for (const dispose of [...state.disposers.values()].reverse()) {
      try {
        dispose();
      } catch {
        /* 忽略 */
      }
    }
    state.disposers.clear();
    state.managed.clear();
    state.owned.clear();
    state.declaredInitial.clear();
    // 卸载前把各会话的授权落 S 级（重启后读回），再撤销保持位与进程内集合
    for (const sessionId of grants.sessions())
      persistGrants(revealDeps, sessionId);
    revokeAllRevealed(revealDeps);
    grants.clear();
    catalog.clear();
    freeze.clear();
  };
}
