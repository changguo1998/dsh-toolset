/**
 * c-tool 用例的假宿主 ctx（不启宿主进程）。
 *
 * 职责: 按 rc.4 根注册表口径模拟宿主工具面 —— 全局层登记、`getAll(scope)` 可见视图、
 *   `AgentToolRegistry` 式的条件工具（默认不提供, 可显式 offer 给代理）、agent 作用域影子与
 *   `restrict({ deny })`、PTC 根模拟、根未就绪（TOOL_REGISTRY_UNAVAILABLE）模拟; 以及假代理
 *   注册表、假 cBoundary、假 cMemory、假事件订阅, 并记录告警行（对象或可调用 logger）。
 * 边界: 只服务本包用例; 不模拟会话日志与真实执行管线; 故障开关只用于造失败与残留。
 * 口径: agent 可见 = 全局非条件工具 + 已 offer 的条件工具 + 本作用域影子 - 本作用域 deny
 *   （`leakDeny` 打开时 deny 不生效, 用来造残留）; 静态移出只影响继承面, 本作用域影子豁免。
 */

import type { BoundaryRegistrationLike } from "../src/gate.ts";
import type { HostToolDefinitionLike, HostToolsLike } from "../src/host.ts";

/** 一条订阅记录。 */
export interface FakeHandlerEntry {
  /** 监听器。 */
  readonly handler: (...args: unknown[]) => unknown;
}

/** 一个 agent 作用域的登记层。 */
interface Layer {
  /** 本作用域登记的影子（按名盖过继承面）。 */
  readonly shadows: Map<string, HostToolDefinitionLike>;
  /** 本作用域静态移出的继承工具名。 */
  readonly deny: Set<string>;
  /** 本作用域已获提供的条件工具名。 */
  readonly offered: Set<string>;
}

/** 根未就绪异常（与宿主 ToolRegistryUnavailableError 同 code/name/message 口径）。 */
export function registryUnavailableError(): Error & { code: string } {
  const error = new Error(
    "The selected tool registry is unavailable. Load a native or PTC tool registry in this composition before running the agent.",
  ) as Error & { code: string };
  error.name = "ToolRegistryUnavailableError";
  error.code = "TOOL_REGISTRY_UNAVAILABLE";
  return error;
}

/** 假工具服务面（全局视图或某个 agent 作用域, rc.4 根注册表口径）。 */
export class FakeToolsFace implements HostToolsLike {
  readonly #host: FakeHost;
  readonly #agentId: string | undefined;

  constructor(host: FakeHost, agentId?: string) {
    this.#host = host;
    this.#agentId = agentId;
  }

  /** 当前可见定义（条件工具需已 offer; 已去静态移出; 本作用域影子盖过继承面）。 */
  visible(): Map<string, HostToolDefinitionLike> {
    const host = this.#host;
    const visible = new Map<string, HostToolDefinitionLike>();
    if (this.#agentId === undefined) {
      for (const [name, definition] of host.global)
        visible.set(name, definition);
      return visible;
    }
    const layer = host.layerOf(this.#agentId);
    const denyOn = !host.leakDeny;
    for (const [name, definition] of host.global) {
      if (host.conditional.has(name) && !layer.offered.has(name)) continue;
      if (denyOn && layer.deny.has(name)) continue;
      visible.set(name, definition);
    }
    for (const [name, definition] of layer.shadows)
      visible.set(name, definition);
    return visible;
  }

  /** rc.4 `getAll(scope)`; 省略 scope 为 unscoped 视图（含未 offer 的条件工具）。 */
  getAll(scope?: unknown): readonly HostToolDefinitionLike[] | undefined {
    const host = this.#host;
    if (host.rootReady === false) throw registryUnavailableError();
    if (host.ptcRoot) {
      return [
        {
          name: "run_code",
          description: "PTC run_code",
          parameters: {},
          execute: async () => undefined,
        },
      ];
    }
    if (scope === undefined) return [...this.unscoped()];
    const agentId = host.agentIdOfScope(scope);
    if (agentId === undefined) throw new Error("fake: getAll 需要 agent scope");
    return [...new FakeToolsFace(host, agentId).visible().values()];
  }

  /** unscoped 视图: 全局层全部定义（含未 offer 的条件工具）。 */
  unscoped(): readonly HostToolDefinitionLike[] {
    return [...this.#host.global.values()];
  }

  get(name: string, scope?: unknown): HostToolDefinitionLike | undefined {
    if (this.#agentId !== undefined) return this.visible().get(name);
    if (scope === undefined) return this.#host.global.get(name);
    const agentId = this.#host.agentIdOfScope(scope);
    if (agentId === undefined) return undefined;
    return new FakeToolsFace(this.#host, agentId).visible().get(name);
  }

  register(definition: HostToolDefinitionLike): () => void {
    const host = this.#host;
    if (host.failRegister)
      throw new Error("fake: tools.register 拒绝（用例造）");
    if (this.#agentId === undefined) {
      if (host.global.has(definition.name))
        throw new Error(`fake: 全局层已有同名工具 ${definition.name}`);
      host.global.set(definition.name, definition);
      return () => {
        if (host.global.get(definition.name) === definition)
          host.global.delete(definition.name);
      };
    }
    const layer = host.layerOf(this.#agentId);
    if (layer.shadows.has(definition.name))
      throw new Error(`fake: 本作用域已有同名工具 ${definition.name}`);
    layer.shadows.set(definition.name, definition);
    return () => {
      if (layer.shadows.get(definition.name) === definition)
        layer.shadows.delete(definition.name);
    };
  }

  restrict(filter: {
    readonly allow?: readonly string[];
    readonly deny?: readonly string[];
  }): () => void {
    const host = this.#host;
    if (this.#agentId === undefined)
      throw new Error("fake: tools.restrict 需要 agent 作用域");
    if (host.failRestrict)
      throw new Error("fake: tools.restrict 拒绝（用例造）");
    const layer = host.layerOf(this.#agentId);
    // rc.4: deny 接受任意名字（即使当前无人提供）; allow 只认继承名。
    if (filter.allow !== undefined) {
      const inherited = new Set<string>();
      for (const name of host.global.keys()) {
        if (host.conditional.has(name) && !layer.offered.has(name)) continue;
        inherited.add(name);
      }
      for (const name of filter.allow) {
        if (!inherited.has(name))
          throw new Error(`fake: allow 含未继承的工具 ${name}`);
      }
    }
    const previous = new Set(layer.deny);
    for (const name of filter.deny ?? []) layer.deny.add(name);
    if (filter.allow !== undefined) {
      const allow = new Set(filter.allow);
      for (const name of host.global.keys())
        if (!allow.has(name)) layer.deny.add(name);
    }
    return () => {
      layer.deny.clear();
      for (const name of previous) layer.deny.add(name);
    };
  }
}

/** 假代理。 */
export interface FakeAgent {
  /** agent id。 */
  readonly id: string;
  /** agent 自己的 ctx（其 `tools` 为 agent 作用域）。 */
  readonly ctx: Record<string, unknown>;
  /** 会话句柄（`header` 判子代理）。 */
  readonly session: {
    readonly id: string;
    readonly header: Record<string, unknown>;
  };
}

/** 假宿主: 工具面 + 代理注册表 + 故障开关。 */
export class FakeHost {
  /** 全局层定义。 */
  readonly global = new Map<string, HostToolDefinitionLike>();
  /** 条件工具名（AgentToolRegistry 式: unscoped 可见, 默认不对 Agent 提供）。 */
  readonly conditional = new Set<string>();
  /** 代理 id → 登记层。 */
  readonly layers = new Map<string, Layer>();
  /** 代理 id → 假代理。 */
  readonly agents = new Map<string, FakeAgent>();
  /** 插件级工具面（全局视图）。 */
  readonly tools = new FakeToolsFace(this);
  /** 故障开关: `register` 一律抛错。 */
  failRegister = false;
  /** 故障开关: `restrict` 一律抛错。 */
  failRestrict = false;
  /** 故障开关: 静态移出后模型面仍残留（造残留失败）。 */
  leakDeny = false;
  /** 根未就绪开关: false 时 `getAll` 抛 TOOL_REGISTRY_UNAVAILABLE。 */
  rootReady = true;
  /** PTC 根开关: true 时 `getAll` 只回 run_code。 */
  ptcRoot = false;

  constructor(
    options: { agents?: readonly { id: string; subagent?: boolean }[] } = {},
  ) {
    for (const spec of options.agents ?? []) this.createAgent(spec);
  }

  /** 取（或建）某代理的登记层。 */
  layerOf(agentId: string): Layer {
    let layer = this.layers.get(agentId);
    if (layer === undefined) {
      layer = { shadows: new Map(), deny: new Set(), offered: new Set() };
      this.layers.set(agentId, layer);
    }
    return layer;
  }

  /** 由 scope 实参取 agent id（支持 FakeAgent 对象或 id 字符串）。 */
  agentIdOfScope(scope: unknown): string | undefined {
    if (typeof scope === "string") return scope;
    if (scope !== null && typeof scope === "object") {
      const id = (scope as { id?: unknown }).id;
      if (typeof id === "string") return id;
    }
    return undefined;
  }

  /** 登记一个全局工具（模拟其他包 / 宿主自带）。 */
  addTool(definition: HostToolDefinitionLike): void {
    this.global.set(definition.name, definition);
  }

  /** 把条件工具提供给某代理（模拟 AgentToolRegistry.set 开放可见性）。 */
  offer(agentId: string, name: string): void {
    this.layerOf(agentId).offered.add(name);
  }

  /** 撤回某代理的条件工具可见性（模拟 set 缩名单）。 */
  withdraw(agentId: string, name: string): void {
    this.layerOf(agentId).offered.delete(name);
  }

  /** 建一个假代理并挂进注册表。 */
  createAgent(spec: { id: string; subagent?: boolean }): FakeAgent {
    const tools = new FakeToolsFace(this, spec.id);
    const agentCtx: Record<string, unknown> = {
      get: (name: string): unknown => (name === "tools" ? tools : undefined),
      tools,
    };
    const agent: FakeAgent = {
      id: spec.id,
      ctx: agentCtx,
      session: {
        id: `s-${spec.id}`,
        header:
          spec.subagent === true
            ? { origin: "subagent", delegationDepth: 1 }
            : {},
      },
    };
    this.agents.set(spec.id, agent);
    return agent;
  }

  /** 某代理作用域的工具定义。 */
  agentTools(agentId: string): FakeToolsFace {
    if (!this.agents.has(agentId)) this.createAgent({ id: agentId });
    return new FakeToolsFace(this, agentId);
  }

  /** 某作用域的模型面 schema 投影（省略 agentId 为全局 unscoped 视图）。 */
  schemasOf(agentId?: string): readonly {
    name: string;
    description: string;
    parameters: unknown;
  }[] {
    const definitions =
      agentId === undefined
        ? [...this.global.values()]
        : [...new FakeToolsFace(this, agentId).visible().values()];
    return definitions.map((definition) => ({
      name: definition.name,
      description:
        typeof definition.description === "string"
          ? definition.description
          : "",
      parameters: definition.parameters,
    }));
  }

  /** 某作用域的工具名集合（按名排序）。 */
  namesOf(agentId?: string): readonly string[] {
    return this.schemasOf(agentId)
      .map((schema) => schema.name)
      .sort((a, b) => a.localeCompare(b));
  }
}

/** 假 cBoundary: 记注册项, 可按时机跑判别链。 */
export class FakeBoundary {
  /** 已登记项（按注册序）。 */
  readonly registrations: BoundaryRegistrationLike[] = [];
  /** 故障开关: `register` 抛错。 */
  failRegister = false;

  register(registration: BoundaryRegistrationLike): () => void {
    if (this.failRegister)
      throw new Error("fake: cBoundary.register 拒绝（用例造）");
    this.registrations.push(registration);
    return () => {
      const index = this.registrations.indexOf(registration);
      if (index >= 0) this.registrations.splice(index, 1);
    };
  }

  /** 跑执行前判别链: 返回首个拦下结果（全弃权回 undefined）。 */
  judge(context: unknown): { verdict: string; reason?: string } | undefined {
    for (const registration of this.registrations) {
      const verdict = registration.callback(context as never);
      if (verdict !== undefined) return verdict;
    }
    return undefined;
  }
}

/** 假 cMemory: 记保持位（owner → 正文）。 */
export class FakeMemory {
  /** 保持位表。 */
  readonly holds = new Map<string, string>();
  /** `memorize` 收到的调用序列。 */
  readonly calls: Array<{ owner: string; text: string }> = [];
  /** S 级条目表（`等级|分类|键|会话` → 正文）。 */
  readonly entries = new Map<string, string>();
  /** `write` 收到的调用序列。 */
  readonly writes: Array<Record<string, unknown>> = [];
  /** 故障开关: `memorize` 抛错。 */
  fail = false;

  /** S 级键：等级 / 分类 / 键 / 会话 id 四元组。 */
  static entryKey(input: {
    level: string;
    category: string;
    key: string;
    sessionId?: string | undefined;
  }): string {
    return [input.level, input.category, input.key, input.sessionId ?? ""].join(
      "|",
    );
  }

  memorize(owner: string, text: string): void {
    if (this.fail) throw new Error("fake: memorize 拒绝（用例造）");
    this.holds.set(owner, text);
    this.calls.push({ owner, text });
  }

  write(input: {
    level: string;
    category: string;
    key: string;
    text: string;
    sessionId?: string | undefined;
  }): void {
    this.writes.push({ ...input });
    this.entries.set(FakeMemory.entryKey(input), input.text);
  }

  read(
    levels: readonly string[],
    category?: string,
    sessionId?: string,
  ): readonly Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (const [key, text] of this.entries) {
      const [level, entryCategory, entryKey, entrySession] = key.split("|");
      if (!levels.includes(level ?? "")) continue;
      if (category !== undefined && entryCategory !== category) continue;
      if ((entrySession ?? "") !== (sessionId ?? "")) continue;
      out.push({
        level,
        category: entryCategory,
        key: entryKey,
        text,
        sessionId: entrySession,
        updatedAt: 0,
      });
    }
    return out;
  }

  /** 取某 owner 的正文。 */
  textOf(owner: string): string | undefined {
    return this.holds.get(owner);
  }
}

/** 假 logger 形态: 旧对象替身、真宿主可调用 logger 与兜底触发开关。 */
export type FakeLoggerMode =
  | "object"
  | "callable"
  | "callable-factory-throws"
  | "callable-empty-scoped"
  | "throwing"
  | "none";

/** 可调用 logger（真宿主 Cordis `LoggerService` 形态: 函数对象带 `.warn`）。 */
export interface FakeCallableLogger {
  (scope: string): { warn?: (line: string) => void } | undefined;
  warn?: (line: string) => void;
}

/** 宿主 logger 结构面（对象形态或可调用函数对象）。 */
export type FakeLogger = { warn?: (line: string) => void } | FakeCallableLogger;

/** 假宿主 ctx。 */
export class FakeCtx {
  /** 事件 → 监听器。 */
  readonly handlers = new Map<string, FakeHandlerEntry[]>();
  /** 服务面表（`provide` 写入, `get` 读取）。 */
  readonly services = new Map<string, unknown>();
  /** 告警出口收到的行（按真宿主 logger 输出补 `[scope] ` 前缀）。 */
  readonly logs: string[] = [];
  /** 可调用 logger 工厂收到的 scope（验证按包名取具名 logger）。 */
  readonly loggerScopes: string[] = [];
  /** 假宿主工具面。 */
  readonly host: FakeHost;
  /** 假 cBoundary（`withBoundary: false` 时不挂）。 */
  readonly boundary: FakeBoundary | undefined;
  /** 假 cMemory（`withMemory: false` 时不挂）。 */
  readonly memory: FakeMemory | undefined;
  /** 订阅这些事件时抛错（造缺面用）。 */
  readonly failOn = new Set<string>();
  /** 告警出口（缺省对象形态；`loggerMode` 可换真宿主可调用形态或兜底开关）。 */
  readonly logger: FakeLogger | undefined;

  constructor(
    options: {
      agents?: readonly { id: string; subagent?: boolean }[];
      withBoundary?: boolean;
      withMemory?: boolean;
      withOn?: boolean;
      withTools?: boolean;
      loggerMode?: FakeLoggerMode;
    } = {},
  ) {
    this.host = new FakeHost({
      ...(options.agents === undefined ? {} : { agents: options.agents }),
    });
    if (options.withTools !== false)
      this.services.set("tools", this.host.tools);
    this.services.set("agents", {
      list: (): readonly FakeAgent[] => [...this.host.agents.values()],
    });
    if (options.withBoundary !== false) {
      this.boundary = new FakeBoundary();
      this.services.set("cBoundary", this.boundary);
    }
    if (options.withMemory !== false) {
      this.memory = new FakeMemory();
      this.services.set("cMemory", this.memory);
    }
    this.logger = makeLogger(this, options.loggerMode ?? "object");
    if (options.withOn === false)
      Object.defineProperty(this, "on", { value: undefined });
  }

  /** `ctx.on`: 记订阅, 返回卸载函数; `failOn` 命中时抛错。 */
  on(event: string, handler: (...args: unknown[]) => unknown): () => void {
    if (this.failOn.has(event)) throw new Error(`订阅 ${event} 失败（用例造）`);
    const entry: FakeHandlerEntry = { handler };
    const list = this.handlers.get(event) ?? [];
    list.push(entry);
    this.handlers.set(event, list);
    return () => {
      const current = this.handlers.get(event) ?? [];
      const index = current.indexOf(entry);
      if (index >= 0) current.splice(index, 1);
    };
  }

  /** `ctx.provide`。 */
  provide(name: string, value: unknown): void {
    this.services.set(name, value);
  }

  /** `ctx.get`。 */
  get(name: string): unknown {
    return this.services.get(name);
  }

  /** 某事件的订阅。 */
  handlersOf(event: string): readonly FakeHandlerEntry[] {
    return this.handlers.get(event) ?? [];
  }

  /** 逐个调用监听器（通知类事件）。 */
  async emit(event: string, ...args: unknown[]): Promise<void> {
    for (const entry of [...this.handlersOf(event)])
      await entry.handler(...args);
  }

  /** 投递一条会话事件（`session/event` 的宿主签名: session, event）。 */
  async emitSessionEvent(session: unknown, event: unknown): Promise<void> {
    await this.emit("session/event", session, event);
  }
}

/** 按形态造宿主 logger（`callable` 系模拟真宿主 `ctx.logger(scope)` 与函数对象 `.warn`）。 */
function makeLogger(
  ctx: FakeCtx,
  mode: FakeLoggerMode,
): FakeLogger | undefined {
  if (mode === "none") return undefined;
  const scopedLog =
    (scope: string) =>
    (line: string): void => {
      ctx.logs.push(`[${scope}] ${line}`);
    };
  if (mode === "throwing") {
    return {
      warn: (): void => {
        throw new Error("fake: logger.warn 抛错（用例造）");
      },
    };
  }
  if (mode === "callable") {
    const callable: FakeCallableLogger = (scope) => {
      ctx.loggerScopes.push(scope);
      return { warn: scopedLog(scope) };
    };
    callable.warn = scopedLog("c-tool");
    return callable;
  }
  if (mode === "callable-factory-throws") {
    const callable: FakeCallableLogger = () => {
      throw new Error("fake: logger(scope) 抛错（用例造）");
    };
    callable.warn = scopedLog("c-tool");
    return callable;
  }
  if (mode === "callable-empty-scoped") {
    const callable: FakeCallableLogger = (scope) => {
      ctx.loggerScopes.push(scope);
      return {};
    };
    callable.warn = scopedLog("c-tool");
    return callable;
  }
  return { warn: scopedLog("c-tool") };
}
