/**
 * c-tool 的宿主工具面接入（rc.4 根注册表）: 收编、影子注册、条件工具显式移出、自检与回退。
 *
 * 职责: 按 Agent 作用域读 `getAll(agent)` 的可见定义, 把「非初始、非条件、未经 cTool.register」
 *   的工具收编进 catalog 并对该根代理注册同名影子（短说明 + 宽松占位 + 派发前严格校验）;
 *   按显式 `conditionalTools` 名单与 `allowedWhenTools` / `plainWhenTools` 分类条件工具,
 *   对白名单外的条件工具在 Agent 作用域 `restrict({ deny })` 预先移出; 静态移出后核对
 *   `getAll(agent)` 无残留、影子说明与短说明一致; 撤销影子即恢复原状。
 * 边界: 只对根代理生效（已定口径: 影子注册只做根代理, 子代理沿用宿主原定义）; 不判冻结、
 *   不做揭示、不投递全文; 宿主面全部按结构类型访问（不 import 宿主包）。
 * 失败语义: 根未就绪（TOOL_REGISTRY_UNAVAILABLE）抛 phase=root 供接线层延迟重试; PTC 根抛
 *   phase=ptc 供接线层跳过接管; 自检、静态移出或残留核对失败即抛 HostSurfaceError, 由接线层
 *   整体回退。
 */

import type { Catalog } from "./catalog.ts";
import { isSubagentSession, matchGlob, type ResolvedConfig } from "./config.ts";
import { describeError } from "./diagnostics.ts";
import {
  deriveShortDescription,
  placeholderParameters,
  wrapExecute,
} from "./present.ts";
import type { CatalogEntry, ToolExecutionContext } from "./types.ts";

/** 宿主工具定义（结构面: 只取本包用到的字段, 其余原样透传）。 */
export interface HostToolDefinitionLike {
  /** 工具名。 */
  readonly name: string;
  /** 完整说明。 */
  readonly description?: unknown;
  /** 完整参数 schema。 */
  readonly parameters?: unknown;
  /** 执行回调（宿主 `execute(args, exec)`）。 */
  readonly execute?: unknown;
  /** 宿主定义的其他字段（透传）。 */
  readonly [key: string]: unknown;
}

/** 宿主工具服务（`ctx.get("tools")` 的最小面, rc.4 根注册表口径）。 */
export interface HostToolsLike {
  /** 登记工具, 返回注销函数。 */
  register?(definition: HostToolDefinitionLike): unknown;
  /** 读根注册表条目; 省略 scope 为 unscoped 视图, 传 Agent 为该 Agent 的可见视图。 */
  getAll?(scope?: unknown): readonly HostToolDefinitionLike[] | undefined;
  /** 按 agent 作用域限制继承工具（宿主只允许在 agent.ctx 调用）。 */
  restrict?(filter: {
    readonly allow?: readonly string[];
    readonly deny?: readonly string[];
  }): unknown;
}

/** 宿主 agent（结构面）。 */
export interface HostAgentLike {
  /** agent id。 */
  readonly id?: unknown;
  /** agent 自己的 ctx（其 `tools` 为 agent 作用域）。 */
  readonly ctx?: unknown;
  /** 会话句柄（`header.origin` / `delegationDepth` 判子代理）。 */
  readonly session?: unknown;
}

/** 宿主代理注册表（`ctx.get("agents")` 的最小面）。 */
export interface HostAgentsLike {
  /** 列当前代理。 */
  list?(): readonly HostAgentLike[] | undefined;
}

/** 宿主工具面接入失败（接线层据此整体不接管、延迟重试或跳过 PTC）。 */
export class HostSurfaceError extends Error {
  /** 失败环节。 */
  readonly phase: "self-check" | "root" | "ptc" | "deny" | "residual";
  /** 原始异常（如 TOOL_REGISTRY_UNAVAILABLE）。 */
  override readonly cause?: unknown;

  constructor(
    phase: "self-check" | "root" | "ptc" | "deny" | "residual",
    message: string,
    cause?: unknown,
  ) {
    super(`c-tool: ${message}`);
    this.name = "HostSurfaceError";
    this.phase = phase;
    if (cause !== undefined) this.cause = cause;
  }
}

/** 异常是否为「工具根未就绪」（rc.4 TOOL_REGISTRY_UNAVAILABLE）。 */
export function isRegistryUnavailable(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current !== undefined; depth += 1) {
    if (typeof current !== "object" || current === null) break;
    if (seen.has(current)) break;
    seen.add(current);
    const record = current as Record<string, unknown>;
    if (
      record["code"] === "TOOL_REGISTRY_UNAVAILABLE" ||
      record["name"] === "ToolRegistryUnavailableError"
    )
      return true;
    const message = record["message"];
    if (
      typeof message === "string" &&
      (message.includes("TOOL_REGISTRY_UNAVAILABLE") ||
        message.includes("selected tool registry is unavailable"))
    )
      return true;
    current = record["cause"];
  }
  return false;
}

/** 从宿主执行对象取执行上下文（`callId` / `agent` / 会话 id）。 */
export function contextFromExec(exec: unknown): ToolExecutionContext {
  if (exec === null || typeof exec !== "object") return {};
  const record = exec as Record<string, unknown>;
  const callId = record["callId"];
  const agent = record["agent"];
  const sessionId = sessionIdOfAgent(agent);
  return {
    ...(typeof callId === "string" ? { callId } : {}),
    ...(agent === undefined ? {} : { agent }),
    ...(sessionId === undefined ? {} : { sessionId }),
  };
}

/** 从 agent 结构取会话 id。 */
export function sessionIdOfAgent(agent: unknown): string | undefined {
  if (agent === null || typeof agent !== "object") return undefined;
  const session = (agent as Record<string, unknown>)["session"];
  if (session === null || typeof session !== "object") return undefined;
  const id = (session as Record<string, unknown>)["id"];
  return typeof id === "string" && id.length > 0 ? id : undefined;
}

/**
 * 取宿主工具服务: 宿主 ctx 一律只走 `ctx.get("tools")`。
 *
 * cordis 严格模式下读未 inject 的属性会抛 `cannot get property ... without inject`,
 * 故只在 ctx 根本没有 `get` 的极简 ctx（用例 / 非 cordis 宿主）上才读属性。
 */
export function resolveHostTools(ctx: unknown): HostToolsLike | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const record = ctx as Record<string, unknown>;
  const getter = record["get"];
  if (typeof getter !== "function") return asToolsFace(record["tools"]);
  try {
    return asToolsFace(
      (getter as (name: string) => unknown).call(ctx, "tools"),
    );
  } catch {
    return undefined;
  }
}

/** 归一工具面: 不是对象即视为缺失。 */
function asToolsFace(value: unknown): HostToolsLike | undefined {
  if (value === null || typeof value !== "object") return undefined;
  return value as HostToolsLike;
}

/** 取宿主代理注册表。 */
export function resolveHostAgents(ctx: unknown): HostAgentsLike | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const record = ctx as Record<string, unknown>;
  const getter = record["get"];
  if (typeof getter !== "function") return undefined;
  try {
    const service = (getter as (name: string) => unknown).call(ctx, "agents");
    if (service === null || typeof service !== "object") return undefined;
    return service as HostAgentsLike;
  } catch {
    return undefined;
  }
}

/**
 * 从任意 ctx（插件 ctx 或 agent.ctx）取工具服务。
 *
 * 与 `resolveHostTools` 同口径: 有 `get` 就只走 `get`, 不回退读裸属性。
 */
export function toolsFaceOf(ctx: unknown): HostToolsLike | undefined {
  return resolveHostTools(ctx);
}

/** agent 是否为根代理（`scope: "root"` 时只接管这些）。 */
export function isRootAgent(agent: HostAgentLike): boolean {
  if (typeof agent.id !== "string" || agent.id.length === 0) return false;
  const session = agent.session;
  const header =
    session !== null && typeof session === "object"
      ? ((session as Record<string, unknown>)["header"] as
          { origin?: string; delegationDepth?: number } | undefined)
      : undefined;
  return !isSubagentSession(header);
}

/** 把 unknown 形态的注销函数归一为函数（幂等）。 */
function asDisposer(returned: unknown): () => void {
  if (typeof returned === "function") return returned as () => void;
  if (returned !== null && typeof returned === "object") {
    const dispose = (returned as Record<string, unknown>)["dispose"];
    if (typeof dispose === "function")
      return () => {
        (dispose as () => void).call(returned);
      };
  }
  return () => {};
}

/** 把任意返回值渲染成一段文本（宿主 `output.render` 用）。 */
function renderValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "";
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : text;
  } catch {
    return String(value);
  }
}

/** 未声明 `output` 的登记声明用的输出契约（值一律按文本呈现）。 */
export function hostOutput(): {
  schema: Record<string, unknown>;
  render: (
    args: unknown,
    value: unknown,
  ) => Array<{ type: "text"; text: string }>;
} {
  return {
    schema: {},
    render: (_args: unknown, value: unknown) => [
      { type: "text", text: renderValue(value) },
    ],
  };
}

/**
 * 造一条要交给宿主 `register` 的定义。
 *
 * @param name 工具名。
 * @param description 模型面说明（初始工具为完整说明, 其余为短说明）。
 * @param parameters 模型面参数 schema（初始工具为完整 schema, 其余为宽松占位）。
 * @param run 执行回调（已按需包好严格校验）。
 * @param extra 定义里透传的其他字段（宿主 `output` 等）。
 */
export function buildHostDefinition(options: {
  readonly name: string;
  readonly description: string;
  readonly parameters: unknown;
  readonly run: (input: unknown, exec: unknown) => Promise<unknown>;
  readonly extra?: Record<string, unknown> | undefined;
}): HostToolDefinitionLike {
  const extra = options.extra ?? {};
  return {
    ...extra,
    name: options.name,
    description: options.description,
    parameters: options.parameters,
    execute: options.run,
    output: extra["output"] ?? hostOutput(),
  };
}

/** 一条要接入的宿主作用域（带头 Agent）。 */
interface SurfaceTarget {
  /** 目标键（agent id）。 */
  readonly key: string;
  /** 该作用域的工具服务。 */
  readonly tools: HostToolsLike;
  /** 传给 `getAll()` 的 scope 实参（Agent）。 */
  readonly scope: HostAgentLike;
}

/** 单个作用域已安装的内容。 */
interface TargetInstall {
  /** 注销函数（影子 / 静态移出）。 */
  readonly disposers: Array<() => void>;
  /** 本作用域收编进 catalog 的工具名。 */
  readonly adopted: string[];
}

/** 接入结果。 */
export interface HostSurfaces {
  /** 撤销全部影子与静态移出（恢复原状）, 并移除收编条目。 */
  dispose(): void;
  /** 受管工具名（非初始、非静态移出）: 未揭示门禁据此判定。 */
  readonly managed: ReadonlySet<string>;
  /** 被一次性静态移出的条件工具名。 */
  readonly denied: ReadonlySet<string>;
  /** 初始工具名（完整定义保留, 门禁不拦）。 */
  readonly initial: ReadonlySet<string>;
  /** 已接入的作用域键。 */
  readonly targets: readonly string[];
  /** 新根代理出现时补做; 失败只告警（本代理不接管）。 */
  admit(agent: HostAgentLike): void;
  /** 代理释放时撤掉该作用域的全部登记。 */
  release(agentId: string): void;
}

/** 接入入参。 */
export interface InstallHostOptions {
  /** 插件 ctx（取代理注册表与现有 Agent）。 */
  readonly ctx: unknown;
  /** 宿主工具服务面（根注册表视图）。 */
  readonly tools: HostToolsLike;
  /** catalog。 */
  readonly catalog: Catalog;
  /** 归一化配置。 */
  readonly config: ResolvedConfig;
  /** 经本包登记的工具名（跳过收编与条件判定）。 */
  readonly owned: ReadonlySet<string>;
  /** 经本包声明的初始工具名。 */
  readonly declaredInitial: ReadonlySet<string>;
  /** 告警（同一 key 只写一次）。 */
  readonly warnOnce: (key: string, message: string) => void;
  /** 原始告警出口（保留字段, 当前实现未直接使用）。 */
  readonly warn?: ((message: string) => void) | undefined;
}

/**
 * 自检: 只要求 rc.4 根注册表读面与登记面可用; `restrict` 在存在被移出条件工具时按需检查。
 */
function selfCheck(tools: HostToolsLike): void {
  if (typeof tools.getAll !== "function")
    throw new HostSurfaceError("self-check", "tools.getAll 不可用");
  if (typeof tools.register !== "function")
    throw new HostSurfaceError("self-check", "tools.register 不可用");
}

/** 读根注册表条目; 根未就绪/读失败转 HostSurfaceError。 */
function readAll(
  tools: HostToolsLike,
  scope: unknown,
): readonly HostToolDefinitionLike[] {
  if (typeof tools.getAll !== "function")
    throw new HostSurfaceError("self-check", "tools.getAll 不可用");
  let list: readonly HostToolDefinitionLike[] | undefined;
  try {
    list = scope === undefined ? tools.getAll() : tools.getAll(scope);
  } catch (error) {
    if (isRegistryUnavailable(error))
      throw new HostSurfaceError(
        "root",
        "工具根未就绪（TOOL_REGISTRY_UNAVAILABLE）",
        error,
      );
    throw new HostSurfaceError(
      "root",
      `读工具面失败（${describeError(error)}）`,
      error,
    );
  }
  if (!Array.isArray(list))
    throw new HostSurfaceError(
      "root",
      scope === undefined
        ? "tools.getAll 未返回数组"
        : "tools.getAll(agent) 未返回数组",
    );
  return list;
}

/** 把定义数组转成按名映射; 非对象/空名条目忽略（宿主已做合法性校验）。 */
function byName(
  list: readonly HostToolDefinitionLike[],
): Map<string, HostToolDefinitionLike> {
  const map = new Map<string, HostToolDefinitionLike>();
  for (const definition of list) {
    if (
      definition !== null &&
      typeof definition === "object" &&
      typeof definition.name === "string" &&
      definition.name.length > 0
    )
      map.set(definition.name, definition);
  }
  return map;
}

/** 读 unscoped 全集（用于通配展开）; 失败时退回可见集与自有集。 */
function universeFor(
  tools: HostToolsLike,
  visible: ReadonlyMap<string, HostToolDefinitionLike>,
  owned: ReadonlySet<string>,
): Set<string> {
  const names = new Set<string>([...visible.keys(), ...owned]);
  try {
    const all = tools.getAll?.();
    if (Array.isArray(all)) {
      for (const definition of all) {
        if (
          definition !== null &&
          typeof definition === "object" &&
          typeof definition.name === "string" &&
          definition.name.length > 0
        )
          names.add(definition.name);
      }
    }
  } catch {
    /* 全集只用于通配展开, 读失败时退回可见集与自有集 */
  }
  return names;
}

/** 显式条件名单分类: 条件 / 允许 / 移出。 */
function classifyConditional(
  config: ResolvedConfig,
  owned: ReadonlySet<string>,
  universe: ReadonlySet<string>,
): {
  readonly conditional: ReadonlySet<string>;
  readonly allowed: ReadonlySet<string>;
  readonly denied: ReadonlySet<string>;
} {
  const conditional = new Set<string>();
  for (const pattern of config.conditionalTools) {
    const wildcard = /[*?]/u.test(pattern);
    if (!wildcard) {
      if (!owned.has(pattern)) conditional.add(pattern);
      continue;
    }
    for (const name of universe) {
      if (!owned.has(name) && matchGlob(pattern, name)) conditional.add(name);
    }
  }
  for (const name of config.plainWhenTools) conditional.delete(name);
  const allowed = new Set(config.allowedWhenTools);
  const denied = new Set<string>();
  for (const name of conditional) if (!allowed.has(name)) denied.add(name);
  return { conditional, allowed, denied };
}

/**
 * 初始工具集合: 精确名一律保留（可暂未出现在可见面, 如异步到达的 web_*）; 通配模式按
 * 已知名字展开, 未命中任何工具时告警一次。
 */
function initialSetFor(
  config: ResolvedConfig,
  visible: ReadonlyMap<string, HostToolDefinitionLike>,
  owned: ReadonlySet<string>,
  declaredInitial: ReadonlySet<string>,
  universe: ReadonlySet<string>,
  warnOnce: (key: string, message: string) => void,
): Set<string> {
  const known = new Set<string>([...visible.keys(), ...owned, ...universe]);
  const initial = new Set<string>();
  const unknownPatterns = new Set<string>();
  for (const pattern of config.initialTools) {
    if (!/[*?]/u.test(pattern)) {
      initial.add(pattern);
      continue;
    }
    let hit = false;
    for (const name of known) {
      if (matchGlob(pattern, name)) {
        initial.add(name);
        hit = true;
      }
    }
    if (!hit) unknownPatterns.add(pattern);
  }
  if (unknownPatterns.size > 0)
    warnOnce(
      "initial-patterns",
      `initialTools 未命中任何工具: ${[...unknownPatterns].sort().join(", ")}`,
    );
  for (const name of declaredInitial) initial.add(name);
  return initial;
}

/**
 * 接入宿主工具面。
 *
 * 先探测根注册表（`getAll()`）: 根未就绪抛 phase=root 供接线层延迟重试; PTC 根只暴露
 * `run_code` 时抛 phase=ptc 供接线层跳过接管。随后对已有根 Agent 逐个接入; 新根 Agent
 * 由 `admit` 补做。
 */
export function installHostSurfaces(options: InstallHostOptions): HostSurfaces {
  const { tools, catalog, config, owned, declaredInitial, warnOnce } = options;
  selfCheck(tools);

  // 根探测: unscoped 视图可读即根已就绪; PTC 根只暴露 run_code, 不接管。
  const rootEntries = readAll(tools, undefined);
  if (
    rootEntries.length > 0 &&
    rootEntries.every(
      (entry) =>
        entry !== null &&
        typeof entry === "object" &&
        entry.name === "run_code",
    )
  )
    throw new HostSurfaceError(
      "ptc",
      "PTC 根仅暴露 run_code, c-tool 不接管 PTC 工具面",
    );

  const managed = new Set<string>();
  const denied = new Set<string>();
  const initial = new Set<string>();
  const installs = new Map<string, TargetInstall>();
  const disposed = { value: false };

  const rollback = (): void => {
    for (const record of [...installs.values()].reverse()) {
      for (const dispose of record.disposers.splice(0).reverse()) {
        try {
          dispose();
        } catch {
          /* 宿主已回收, 忽略 */
        }
      }
    }
    installs.clear();
    for (const name of [...managed]) catalog.remove(name);
    managed.clear();
  };

  /** 收编一个非初始、非条件、非本包登记的工具。 */
  const adopt = (
    name: string,
    definition: HostToolDefinitionLike,
  ): CatalogEntry => {
    const description =
      typeof definition.description === "string" ? definition.description : "";
    const entry: CatalogEntry = {
      name,
      description,
      parameters: definition.parameters ?? {},
      shortDescription: deriveShortDescription(name, description),
      initial: false,
      source: "host",
    };
    catalog.put(entry);
    return entry;
  };

  /** 造影子定义（不复制 catalog 内部字段, 只借宿主原定义的其他字段）。 */
  const shadowDefinition = (
    definition: HostToolDefinitionLike,
    entry: CatalogEntry,
  ): HostToolDefinitionLike => {
    const run =
      typeof definition.execute === "function"
        ? (definition.execute as (input: unknown, exec: unknown) => unknown)
        : undefined;
    const extra = { ...definition } as Record<string, unknown>;
    delete extra["name"];
    delete extra["description"];
    delete extra["parameters"];
    delete extra["execute"];
    return buildHostDefinition({
      name: entry.name,
      description: entry.shortDescription,
      parameters: placeholderParameters(),
      run: wrapExecute(entry.parameters, async (input, exec) =>
        run === undefined ? undefined : run(input, exec),
      ),
      extra,
    });
  };

  /** 登记被拒回滚: 撤掉该作用域已登记项与收编条目。 */
  const cleanupTarget = (key: string): void => {
    const record = installs.get(key);
    installs.delete(key);
    if (record === undefined) return;
    for (const dispose of record.disposers.splice(0).reverse()) {
      try {
        dispose();
      } catch {
        /* 忽略 */
      }
    }
    for (const name of record.adopted) {
      if (
        ![...installs.values()].some((other) => other.adopted.includes(name))
      ) {
        managed.delete(name);
        catalog.remove(name);
      }
    }
  };

  /** 接入一个根 Agent 作用域（显式条件移出 + 影子 + 残留/影子自检）。 */
  const installTarget = (target: SurfaceTarget): void => {
    if (installs.has(target.key)) return;
    const register = target.tools.register;
    if (typeof register !== "function")
      throw new HostSurfaceError(
        "self-check",
        `作用域 ${target.key} 缺少 tools.register`,
      );
    const record: TargetInstall = { disposers: [], adopted: [] };
    installs.set(target.key, record);

    const localVisible = byName(readAll(target.tools, target.scope));
    const universe = universeFor(target.tools, localVisible, owned);
    const localClass = classifyConditional(config, owned, universe);
    const localInitial = initialSetFor(
      config,
      localVisible,
      owned,
      declaredInitial,
      universe,
      warnOnce,
    );
    const hiddenInitial = [...localInitial].filter((name) =>
      localClass.denied.has(name),
    );
    if (hiddenInitial.length > 0) {
      warnOnce(
        "initial-hidden",
        `initialTools 含白名单外条件工具: ${hiddenInitial.join(", ")}; 已按静态移出处理`,
      );
      for (const name of hiddenInitial) localInitial.delete(name);
    }

    // 静态移出: 白名单外的显式条件工具在 Agent 作用域预先 deny（接受尚未提供的名字）。
    if (localClass.denied.size > 0) {
      if (typeof target.tools.restrict !== "function")
        throw new HostSurfaceError(
          "deny",
          `作用域 ${target.key} 缺少 tools.restrict, 无法静态移出条件工具`,
        );
      let dispose: unknown;
      try {
        dispose = target.tools.restrict.call(target.tools, {
          deny: [...localClass.denied].sort((a, b) => a.localeCompare(b)),
        });
      } catch (error) {
        throw new HostSurfaceError(
          "deny",
          `条件工具静态移出失败（${describeError(error)}）`,
          error,
        );
      }
      record.disposers.push(asDisposer(dispose));
      // 残留核对: 模型面不得再出现被移出的条件工具名。
      let afterDeny: Map<string, HostToolDefinitionLike>;
      try {
        afterDeny = byName(readAll(target.tools, target.scope));
      } catch (error) {
        if (error instanceof HostSurfaceError && error.phase === "root")
          throw error;
        throw new HostSurfaceError(
          "residual",
          `无法核对静态移出结果（${describeError(error)}）`,
          error,
        );
      }
      const leaked = [...localClass.denied].filter((name) =>
        afterDeny.has(name),
      );
      if (leaked.length > 0)
        throw new HostSurfaceError(
          "residual",
          `静态移出后模型面仍有残留: ${leaked.join(", ")}`,
        );
    }

    // 影子注册: 非初始、非条件、非本包登记、未被移出的工具收短呈现。
    let afterDeny: Map<string, HostToolDefinitionLike>;
    try {
      afterDeny = byName(readAll(target.tools, target.scope));
    } catch (error) {
      if (error instanceof HostSurfaceError && error.phase === "root")
        throw error;
      throw new HostSurfaceError(
        "residual",
        `无法核对工具面（${describeError(error)}）`,
        error,
      );
    }
    const shadowed: string[] = [];
    for (const name of [...afterDeny.keys()].sort((a, b) =>
      a.localeCompare(b),
    )) {
      if (
        owned.has(name) ||
        localInitial.has(name) ||
        localClass.conditional.has(name) ||
        localClass.denied.has(name)
      )
        continue;
      const definition = afterDeny.get(name);
      if (definition === undefined) continue;
      const entry = adopt(name, definition);
      record.adopted.push(name);
      managed.add(name);
      try {
        const dispose = register.call(
          target.tools,
          shadowDefinition(definition, entry),
        );
        record.disposers.push(asDisposer(dispose));
        shadowed.push(name);
      } catch (error) {
        // 注册失败也纳管: 未揭示先拒绝, 揭示后放行（宁多拦不绕过门禁）。
        warnOnce(
          `shadow-failed:${target.key}:${name}`,
          `工具 ${name} 的短定义注册失败（${describeError(error)}）; 仍按未揭示拒绝`,
        );
      }
    }

    // 影子自检: 已注册影子的说明必须等于短说明（经 getAll(agent) 核对）。
    if (shadowed.length > 0) {
      let projection: Map<string, HostToolDefinitionLike>;
      try {
        projection = byName(readAll(target.tools, target.scope));
      } catch (error) {
        if (error instanceof HostSurfaceError && error.phase === "root")
          throw error;
        throw new HostSurfaceError(
          "residual",
          `无法核对影子呈现（${describeError(error)}）`,
          error,
        );
      }
      for (const name of shadowed) {
        const entry = catalog.get(name);
        const definition = projection.get(name);
        if (entry === undefined || definition === undefined)
          throw new HostSurfaceError(
            "residual",
            `影子自检失败: ${name} 不在 getAll(${target.key}) 视图内`,
          );
        if (definition.description !== entry.shortDescription)
          throw new HostSurfaceError(
            "residual",
            `影子自检失败: ${name} 的模型面说明与短说明不一致`,
          );
      }
    }

    for (const name of localInitial) initial.add(name);
    for (const name of localClass.denied) denied.add(name);
  };

  // 已有根 Agent 在接管时接入; 新 Agent 由 admit 补做。
  const agents = resolveHostAgents(options.ctx);
  const rootAgents: HostAgentLike[] = [];
  if (agents !== undefined && typeof agents.list === "function") {
    for (const agent of agents.list() ?? []) {
      if (config.scope === "all" || isRootAgent(agent)) rootAgents.push(agent);
    }
  }
  const initialTargets: SurfaceTarget[] = [];
  for (const agent of rootAgents) {
    const agentTools = toolsFaceOf(agent.ctx);
    if (agentTools === undefined) continue;
    initialTargets.push({
      key: String(agent.id),
      tools: agentTools,
      scope: agent,
    });
  }

  try {
    for (const target of initialTargets) installTarget(target);
  } catch (error) {
    rollback();
    throw error;
  }

  return {
    managed,
    denied,
    initial,
    get targets(): readonly string[] {
      return [...installs.keys()];
    },
    dispose(): void {
      if (disposed.value) return;
      disposed.value = true;
      rollback();
    },
    admit(agent: HostAgentLike): void {
      if (disposed.value) return;
      if (config.scope !== "all" && !isRootAgent(agent)) return;
      const agentTools = toolsFaceOf(agent.ctx);
      if (agentTools === undefined) return;
      const key = String(agent.id);
      if (installs.has(key)) return;
      try {
        installTarget({ key, tools: agentTools, scope: agent });
      } catch (error) {
        cleanupTarget(key);
        warnOnce(
          `agent-admit:${key}`,
          `代理 ${key} 接入失败（${describeError(error)}）; 本代理不接管`,
        );
      }
    },
    release(agentId: string): void {
      cleanupTarget(agentId);
    },
  };
}
