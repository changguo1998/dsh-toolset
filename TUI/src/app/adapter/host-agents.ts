// TUI/src/app/adapter/host-agents.ts — 宿主 `agents` 面（会话切换、新建与分叉的结构化读写）
//
// 形状按宿主契约手写（不 import 宿主包）：`ctx.get("agents")` 的三项
//   create({ sessionId, meta?, agentOptions? }) / resume({ resumeSessionId, agentOptions? })
//   / createFromData(data, { mode, agentOptions? })
// 都返回 `AgentHandle = { agent, dispose() }`。`agent` 本身仍是结构面，由 `host-session.ts`
// 的 `asAgentLike` 窄化；本模块只负责「拿到句柄、取 agent、交出幂等释放动作」。
//
// 每次装配只在同一个宿主 agent 上工作，故活跃句柄状态由调用方（App）持有：切换会话时先释放旧句柄
// 再取新句柄（顺序与旧代一致：旧会话不再活跃，resume 失败也回明确错误而不是双活句柄）；
// `/fork` 产出的子 Agent 句柄也交 App 登记，在切换 / 退出 / 卸载时统一释放。

/** `ctx.agents` 的最小面（只取本包用到的三项）。 */
export interface AgentsFace {
  create?(options: {
    sessionId: string;
    meta?: { cwd?: string };
    agentOptions?: Record<string, unknown>;
  }): Promise<unknown>;
  resume?(options: {
    resumeSessionId: string;
    agentOptions?: Record<string, unknown>;
  }): Promise<unknown>;
  /** rc.4 新面：在已取得可写会话数据上建 Agent（`/fork` 走 sessionData.fork 后调用） */
  createFromData?(
    data: unknown,
    options: {
      mode: "create" | "restore";
      agentOptions?: Record<string, unknown>;
    },
  ): Promise<unknown>;
}

/** 形状守卫：`create` / `resume` / `createFromData` 任一可调用即视为 `agents` 服务面。 */
export function asAgentsFace(value: unknown): AgentsFace | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const face = value as Record<string, unknown>;
  const create = typeof face["create"] === "function";
  const resume = typeof face["resume"] === "function";
  const createFromData = typeof face["createFromData"] === "function";
  if (!create && !resume && !createFromData) return undefined;
  return value as AgentsFace;
}

/** 会话句柄（`agents.create` / `agents.resume` 的返回面）。 */
export interface AgentSessionHandle {
  agent: unknown;
  /** 释放动作（幂等；重复调用由调用方自行防护） */
  dispose?: (() => unknown) | undefined;
}

/** 句柄归一：取 `agent` 与 `dispose`，`agent` 缺失视为无效句柄（返回 undefined）。 */
export function asAgentSessionHandle(
  value: unknown,
): AgentSessionHandle | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const agent = record["agent"];
  if (agent === null || agent === undefined) return undefined;
  const dispose = record["dispose"];
  return {
    agent,
    ...(typeof dispose === "function"
      ? { dispose: (): unknown => (dispose as () => unknown).call(value) }
      : {}),
  };
}

/**
 * 恢复一个持久化会话：`agents.resume({ resumeSessionId })` → 归一化句柄。
 *
 * 服务缺失 / 无 `resume` / 回执不成形 / 抛错都抛 `Error`（调用方落面板 error 阶段或 notice），
 * 不静默退回当前会话——面板显示「切换到该会话」时用户期待的就是切换本身。
 */
export async function resumeAgentSession(options: {
  agents: AgentsFace | undefined;
  sessionId: string;
  agentOptions?: Record<string, unknown> | undefined;
}): Promise<AgentSessionHandle> {
  const agents = options.agents;
  if (agents === undefined || typeof agents.resume !== "function") {
    throw new Error("agents 未暴露 resume（宿主未配置会话持久化）");
  }
  const raw = await agents.resume({
    resumeSessionId: options.sessionId,
    ...(options.agentOptions === undefined
      ? {}
      : { agentOptions: options.agentOptions }),
  });
  const handle = asAgentSessionHandle(raw);
  if (handle === undefined) {
    await disposeHandle(undefined);
    throw new Error("resume 未返回有效 agent");
  }
  return handle;
}

/** 新建一个会话：`agents.create({ sessionId })` → 归一化句柄（失败语义同上）。 */
export async function createAgentSession(options: {
  agents: AgentsFace | undefined;
  sessionId: string;
  cwd?: string | undefined;
  agentOptions?: Record<string, unknown> | undefined;
}): Promise<AgentSessionHandle> {
  const agents = options.agents;
  if (agents === undefined || typeof agents.create !== "function") {
    throw new Error("agents 未暴露 create（宿主未配置会话创建）");
  }
  const raw = await agents.create({
    sessionId: options.sessionId,
    ...(options.cwd === undefined ? {} : { meta: { cwd: options.cwd } }),
    ...(options.agentOptions === undefined
      ? {}
      : { agentOptions: options.agentOptions }),
  });
  const handle = asAgentSessionHandle(raw);
  if (handle === undefined) {
    throw new Error("create 未返回有效 agent");
  }
  return handle;
}

/**
 * 在已取得可写会话数据上创建 Agent：`agents.createFromData(data, { mode: 'create', agentOptions? })`
 * → 归一化句柄（`/fork` 经 `sessionData.fork` 拿到子数据后调用）。
 *
 * 宿主 `AgentRegistry.createFromData` 内部以自身 ctx 作 `ownerCtx`（无工厂时先关闭 data 再抛错），
 * 调用方只交数据与选项；失败时由调用方兜底关闭 data 并映射提示。
 */
export async function createAgentFromData(options: {
  agents: AgentsFace | undefined;
  data: unknown;
  agentOptions?: Record<string, unknown> | undefined;
}): Promise<AgentSessionHandle> {
  const agents = options.agents;
  if (agents === undefined || typeof agents.createFromData !== "function") {
    throw new Error("agents 未暴露 createFromData（宿主未配置 agent 创建）");
  }
  const raw = await agents.createFromData(options.data, {
    mode: "create",
    ...(options.agentOptions === undefined
      ? {}
      : { agentOptions: options.agentOptions }),
  });
  const handle = asAgentSessionHandle(raw);
  if (handle === undefined) {
    throw new Error("createFromData 未返回有效 agent");
  }
  return handle;
}

/** 释放句柄（释放失败不阻断切换：旧会话已不再被本进程驱动）。 */
export async function disposeHandle(
  handle: AgentSessionHandle | undefined,
): Promise<void> {
  if (handle?.dispose === undefined) return;
  try {
    await Promise.resolve(handle.dispose());
  } catch {
    // 句柄已释放 / 宿主侧抛错：切换照旧继续
  }
}

/** 新会话 id（不引入额外依赖：时间戳 + 随机串足够唯一，前缀与插件入口一致）。 */
export function newSessionId(now: number = Date.now()): string {
  return `tui-${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
