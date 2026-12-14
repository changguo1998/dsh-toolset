/**
 * c-tool 的宿主工具面接入: 收编、影子注册、条件工具静态移出、自检与回退。
 *
 * 职责: 读 `definitions()`, 把「非初始、非条件、未经 `cTool.register`」的工具收编进
 *   catalog 并对根代理注册同名影子（短说明 + 宽松占位 + 派发前严格校验）; 条件工具分
 *   豁免 / 白名单保留 / 其余一次性静态移出（`restrict({ deny })`）; 静态移出后核对
 *   `schemas()` 无残留、影子呈现与短说明一致; 撤销影子即恢复原状。
 * 边界: 只对根代理生效（已定口径: 影子注册只做根代理, 子代理沿用宿主原定义）;
 *   不判冻结、不做揭示、不投递全文; 宿主面全部按结构类型访问（不 import 宿主包）。
 * 失败语义: 自检、静态移出或残留核对失败即抛 `HostSurfaceError`, 由接线层整体回退。
 */

import type { Catalog } from "./catalog.ts";
import {
  expandInitialTools,
  isSubagentSession,
  type ResolvedConfig,
} from "./config.ts";
import {
  deriveShortDescription,
  placeholderParameters,
  wrapExecute,
} from "./present.ts";
import type { CatalogEntry, ToolExecutionContext } from "./types.ts";

/** 宿主工具 schema 投影（模型面可见字段）。 */
export interface HostToolSchemaLike {
  /** 工具名。 */
  readonly name?: unknown;
  /** 模型面说明。 */
  readonly description?: unknown;
  /** 模型面参数 schema。 */
  readonly parameters?: unknown;
}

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

/** 宿主工具服务（`ctx.get("tools")` 的最小面）。 */
export interface HostToolsLike {
  /** 登记工具, 返回注销函数。 */
  register?(definition: HostToolDefinitionLike, options?: unknown): unknown;
  /** 读可见定义（省略 scope 为全局视图）。 */
  definitions?(scope?: unknown): readonly HostToolDefinitionLike[] | undefined;
  /** 读模型面 schema 投影。 */
  schemas?(scope?: unknown): readonly HostToolSchemaLike[] | undefined;
  /** 按 agent 作用域限制全局工具（宿主只允许在 agent.ctx 调用）。 */
  restrict?(filter: {
    readonly allow?: readonly string[];
    readonly deny?: readonly string[];
  }): unknown;
  /** 按名取可执行定义（条件工具此处回 undefined）。 */
  executable?(
    name: string,
    scope?: unknown,
  ): HostToolDefinitionLike | undefined;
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

/** 宿主工具面接入失败（接线层据此整体不接管）。 */
export class HostSurfaceError extends Error {
  /** 失败环节（自检 / 静态移出 / 残留核对）。 */
  readonly phase: "self-check" | "deny" | "residual";

  constructor(phase: "self-check" | "deny" | "residual", message: string) {
    super(`c-tool: ${message}`);
    this.name = "HostSurfaceError";
    this.phase = phase;
  }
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

/** 一条要接入的宿主作用域。 */
interface SurfaceTarget {
  /** 目标键（agent id, 或 `ctx` 表示插件级兜底）。 */
  readonly key: string;
  /** 该作用域的工具服务。 */
  readonly tools: HostToolsLike;
  /** 传给 `schemas()` 的 scope 实参。 */
  readonly scope: unknown;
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
  /** 插件 ctx（取代理注册表与兜底作用域）。 */
  readonly ctx: unknown;
  /** 宿主工具服务（插件级）。 */
  readonly tools: HostToolsLike;
  /** 工具全文注册表（收编工具写入此处）。 */
  readonly catalog: Catalog;
  /** 归一化配置。 */
  readonly config: ResolvedConfig;
  /** 经 `cTool.register` 登记的工具名（跳过影子与收编）。 */
  readonly owned: ReadonlySet<string>;
  /** 经 `cTool.register` 声明为初始的工具名。 */
  readonly declaredInitial: ReadonlySet<string>;
  /** 同一原因只告警一次。 */
  readonly warnOnce: (key: string, message: string) => void;
  /** 不去重告警。 */
  readonly warn: (message: string) => void;
}

/** 自检宿主工具面的必需方法。 */
function selfCheck(tools: HostToolsLike): void {
  if (typeof tools.definitions !== "function")
    throw new HostSurfaceError("self-check", "tools.definitions 不可用");
  if (typeof tools.register !== "function")
    throw new HostSurfaceError("self-check", "tools.register 不可用");
  if (typeof tools.schemas !== "function")
    throw new HostSurfaceError("self-check", "tools.schemas 不可用");
}

/** 读全局定义并按名索引。 */
function globalDefinitions(
  tools: HostToolsLike,
): Map<string, HostToolDefinitionLike> {
  const list = tools.definitions?.() ?? [];
  const defs = new Map<string, HostToolDefinitionLike>();
  for (const definition of list) {
    if (typeof definition?.name === "string" && definition.name.length > 0)
      defs.set(definition.name, definition);
  }
  return defs;
}

/**
 * 读一个作用域的可见定义：全局视图 ∪ 该作用域视图。
 *
 * 宿主工具按作用域可见，`definitions()` 的全局视图在装配早期可能为空（实测 0 个），
 * 故收编时一律按目标作用域重读，不能依赖装配期的全局快照。
 */
function definitionsFor(
  tools: HostToolsLike,
  scope: unknown,
): Map<string, HostToolDefinitionLike> {
  const merged = globalDefinitions(tools);
  if (scope === undefined) return merged;
  let visible: readonly HostToolDefinitionLike[] | undefined;
  try {
    visible =
      typeof tools.definitions === "function"
        ? tools.definitions.call(tools, scope)
        : undefined;
  } catch {
    visible = undefined;
  }
  for (const definition of Array.isArray(visible) ? visible : []) {
    if (typeof definition?.name === "string" && definition.name.length > 0)
      merged.set(definition.name, definition);
  }
  return merged;
}

/** 计算条件工具与被静态移出的工具。 */
function classifyConditional(
  tools: HostToolsLike,
  definitions: ReadonlyMap<string, HostToolDefinitionLike>,
  config: ResolvedConfig,
  owned: ReadonlySet<string>,
): { conditional: ReadonlySet<string>; denied: ReadonlySet<string> } {
  const conditional = new Set<string>();
  const executable = tools.executable;
  if (typeof executable === "function") {
    const plain = new Set(config.plainWhenTools);
    for (const name of definitions.keys()) {
      if (owned.has(name) || plain.has(name)) continue;
      let result: HostToolDefinitionLike | undefined;
      try {
        result = executable.call(tools, name);
      } catch {
        result = undefined;
      }
      if (result === undefined) conditional.add(name);
    }
  }
  const allowed = new Set(config.allowedWhenTools);
  const denied = new Set([...conditional].filter((name) => !allowed.has(name)));
  return { conditional, denied };
}

/** 读 `schemas()` 投影（不可读或非数组时回 undefined）。 */
function schemaProjection(
  tools: HostToolsLike,
  scope: unknown,
): readonly HostToolSchemaLike[] | undefined {
  const schemas = tools.schemas;
  if (typeof schemas !== "function") return undefined;
  try {
    const visible =
      scope === undefined ? schemas.call(tools) : schemas.call(tools, scope);
    return Array.isArray(visible) ? visible : undefined;
  } catch {
    return undefined;
  }
}

/** 从 `schemas()` 投影取名字集合。 */
function schemaNames(
  projection: readonly HostToolSchemaLike[] | undefined,
): readonly string[] {
  if (projection === undefined) return [];
  return projection
    .map((schema) => schema.name)
    .filter((name): name is string => typeof name === "string");
}

/**
 * 接入宿主工具面。
 *
 * @returns 接入结果（已含撤销手段）。
 * @throws `HostSurfaceError` 时已回退（撤掉本函数做过的全部登记）。
 */
export function installHostSurfaces(options: InstallHostOptions): HostSurfaces {
  const { tools, catalog, config, owned, declaredInitial, warnOnce } = options;
  selfCheck(tools);

  const definitions = globalDefinitions(tools);
  // 装配期的全局视图只作初值: 每建立作用域时会按该作用域重读（见 definitionsFor）。
  const denied = new Set<string>(
    classifyConditional(tools, definitions, config, owned).denied,
  );

  // 初始集: 通配展开 ∪ 显式声明的初始工具, 去掉被静态移出的条件工具。
  const known = [...new Set([...definitions.keys(), ...owned])];
  const expanded = expandInitialTools(config.initialTools, known);
  if (expanded.unknown.length > 0)
    warnOnce(
      "initial-patterns",
      `initialTools 未命中任何工具: ${expanded.unknown.join(", ")}`,
    );
  const initial = new Set<string>([...expanded.names, ...declaredInitial]);
  const hiddenInitial = [...initial].filter((name) => denied.has(name));
  if (hiddenInitial.length > 0) {
    warnOnce(
      "initial-hidden",
      `initialTools 含白名单外条件工具: ${hiddenInitial.join(", ")}; 已按静态移出处理`,
    );
    for (const name of hiddenInitial) initial.delete(name);
  }

  // 作用域: 根代理各自一份（`scope: "all"` 时连子代理一起管）; 无代理注册表时退回插件级。
  const scopeAll = config.scope === "all";
  const targets: SurfaceTarget[] = [];
  const agents = resolveHostAgents(options.ctx);
  const rootAgents: HostAgentLike[] = [];
  if (agents !== undefined && typeof agents.list === "function") {
    for (const agent of agents.list() ?? []) {
      if (scopeAll || isRootAgent(agent)) rootAgents.push(agent);
    }
  }
  for (const agent of rootAgents) {
    const agentTools = toolsFaceOf(agent.ctx);
    if (agentTools === undefined) continue;
    targets.push({ key: String(agent.id), tools: agentTools, scope: agent });
  }
  if (targets.length === 0 && rootAgents.length === 0)
    targets.push({ key: "ctx", tools, scope: undefined });

  const installs = new Map<string, TargetInstall>();
  const managed = new Set<string>();
  const disposed = { value: false };
  const adopted: string[] = [];

  /** 撤掉全部已做的登记（影子 / 静态移出）并移除收编条目。 */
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
    for (const name of adopted.splice(0)) catalog.remove(name);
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
    adopted.push(name);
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

  /** 接入一个作用域（静态移出 + 影子 + 残留核对）。 */
  const installTarget = (target: SurfaceTarget): void => {
    if (installs.has(target.key)) return;
    if (
      typeof target.tools.register !== "function" ||
      typeof target.tools.schemas !== "function"
    )
      throw new HostSurfaceError(
        "self-check",
        `作用域 ${target.key} 缺少 tools.register / tools.schemas`,
      );
    const record: TargetInstall = { disposers: [], adopted: [] };
    installs.set(target.key, record);

    // 本作用域的可见定义与判定: 宿主工具按作用域可见, 装配早期的全局视图可能为空,
    // 故收编名单一律按目标作用域重读, 不复用装配期的全局快照。
    const local = definitionsFor(target.tools, target.scope);
    const localClass = classifyConditional(target.tools, local, config, owned);
    const localInitial = new Set<string>([
      ...expandInitialTools(config.initialTools, [
        ...new Set([...local.keys(), ...owned]),
      ]).names,
      ...declaredInitial,
    ]);
    for (const name of localClass.denied) localInitial.delete(name);

    // 静态移出: 白名单外的条件工具一次性从本作用域模型面移除。
    // 宿主只允许在 agent 作用域上 restrict, 无作用域时退化为「按普通工具收编, 不隐藏」。
    const hidden = new Set<string>();
    if (localClass.denied.size > 0) {
      if (target.scope === undefined) {
        warnOnce(
          `deny-unscoped:${target.key}`,
          `作用域 ${target.key} 无法静态移出条件工具（${[...localClass.denied].sort((a, b) => a.localeCompare(b)).join(", ")}）: 已按普通工具收编, 未隐藏`,
        );
      } else {
        if (typeof target.tools.restrict !== "function")
          throw new HostSurfaceError(
            "deny",
            `作用域 ${target.key} 缺少 tools.restrict, 无法隐藏条件工具`,
          );
        let dispose: unknown;
        try {
          dispose = target.tools.restrict.call(target.tools, {
            deny: [...localClass.denied].sort((a, b) => a.localeCompare(b)),
          });
        } catch (error) {
          throw new HostSurfaceError(
            "deny",
            `静态移出条件工具失败（${String(error)}）`,
          );
        }
        record.disposers.push(asDisposer(dispose));
        for (const name of localClass.denied) hidden.add(name);
      }
    }

    // 残留核对: 模型面不得再出现被移出的条件工具名。
    const afterDeny = schemaProjection(target.tools, target.scope);
    if (afterDeny === undefined)
      throw new HostSurfaceError(
        "residual",
        `无法核对 schemas(${target.key}), 不能确认条件工具已隐藏`,
      );
    const leaked = schemaNames(afterDeny).filter((name) => hidden.has(name));
    if (leaked.length > 0)
      throw new HostSurfaceError(
        "residual",
        `静态移出后模型面仍有残留: ${leaked.join(", ")}`,
      );

    // 影子注册: 非初始、非条件、非本包登记的工具收短呈现。
    const shadowed: string[] = [];
    for (const name of [...local.keys()].sort((a, b) => a.localeCompare(b))) {
      // 条件工具不动: 白名单内的保留宿主原样, 白名单外的已被静态移出。
      if (
        owned.has(name) ||
        localInitial.has(name) ||
        localClass.conditional.has(name) ||
        hidden.has(name)
      )
        continue;
      const definition = local.get(name);
      if (definition === undefined) continue;
      const entry = adopt(name, definition);
      record.adopted.push(name);
      managed.add(name);
      try {
        const dispose = target.tools.register?.(
          shadowDefinition(definition, entry),
        );
        record.disposers.push(asDisposer(dispose));
        shadowed.push(name);
      } catch (error) {
        // 注册失败也纳管: 未揭示先拒绝, 揭示后放行（宁多拦不绕过门禁）。
        warnOnce(
          `shadow-failed:${target.key}:${name}`,
          `工具 ${name} 的短定义注册失败（${String(error)}）; 仍按未揭示拒绝`,
        );
      }
    }

    // 影子自检: 已注册影子的说明必须等于短说明。
    if (shadowed.length > 0) {
      const projection = schemaProjection(target.tools, target.scope);
      if (projection === undefined)
        throw new HostSurfaceError(
          "residual",
          `无法核对 schemas(${target.key}), 不能确认短说明已生效`,
        );
      const byName = new Map(
        projection
          .filter((schema) => typeof schema.name === "string")
          .map((schema) => [schema.name as string, schema]),
      );
      for (const name of shadowed) {
        const entry = catalog.get(name);
        const schema = byName.get(name);
        if (entry === undefined || schema === undefined) {
          throw new HostSurfaceError(
            "residual",
            `影子自检失败: ${name} 不在 schemas(${target.key}) 视图内`,
          );
        }
        if (schema.description !== entry.shortDescription) {
          throw new HostSurfaceError(
            "residual",
            `影子自检失败: ${name} 的模型面说明与短说明不一致`,
          );
        }
      }
    }

    // 汇总到整包视图（返回值的 initial / denied 供门禁与诊断读取）。
    for (const name of localInitial) initial.add(name);
    for (const name of localClass.denied) denied.add(name);
  };

  try {
    for (const target of targets) installTarget(target);
  } catch (error) {
    rollback();
    throw error;
  }

  return {
    managed,
    denied,
    initial,
    targets: [...targets.map((target) => target.key)],
    dispose(): void {
      if (disposed.value) return;
      disposed.value = true;
      rollback();
    },
    admit(agent: HostAgentLike): void {
      if (disposed.value) return;
      if (!scopeAll && !isRootAgent(agent)) return;
      const agentTools = toolsFaceOf(agent.ctx);
      if (agentTools === undefined) return;
      const key = String(agent.id);
      try {
        installTarget({ key, tools: agentTools, scope: agent });
      } catch (error) {
        // 该代理不接管: 撤掉本作用域已做的登记, 其他代理照常。
        const record = installs.get(key);
        installs.delete(key);
        if (record !== undefined) {
          for (const dispose of record.disposers.splice(0).reverse()) {
            try {
              dispose();
            } catch {
              /* 忽略 */
            }
          }
          for (const name of record.adopted) {
            managed.delete(name);
            catalog.remove(name);
          }
        }
        warnOnce(
          `agent-admit:${key}`,
          `代理 ${key} 接入失败（${String(error)}）; 本代理不接管`,
        );
      }
    },
    release(agentId: string): void {
      const record = installs.get(agentId);
      if (record === undefined) return;
      installs.delete(agentId);
      for (const dispose of record.disposers.splice(0).reverse()) {
        try {
          dispose();
        } catch {
          /* 忽略 */
        }
      }
      for (const name of record.adopted)
        if (
          ![...installs.values()].some((other) => other.adopted.includes(name))
        ) {
          managed.delete(name);
          catalog.remove(name);
        }
    },
  };
}
