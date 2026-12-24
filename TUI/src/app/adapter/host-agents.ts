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

import { randomUUID } from "node:crypto";

/** `ctx.agents` 的最小面（本包用到的四项）。 */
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
  /** rc.4 注册表读取面：按会话 id 取 live agent（回合审查反馈注入用；缺失时注入跳过） */
  get?(sessionId: string): unknown;
}

/** 形状守卫：`create` / `resume` / `createFromData` / `get` 任一可调用即视为 `agents` 服务面。 */
export function asAgentsFace(value: unknown): AgentsFace | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const face = value as Record<string, unknown>;
  const create = typeof face["create"] === "function";
  const resume = typeof face["resume"] === "function";
  const createFromData = typeof face["createFromData"] === "function";
  const get = typeof face["get"] === "function";
  if (!create && !resume && !createFromData && !get) return undefined;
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

// ---------------- followup 注入面（符号规范审查反馈等插件消息） ----------------

/** 注入消息的 `source.kind`：符号规范审查反馈（与真实用户输入 `user` 区分）。 */
export const SYMBOL_FEEDBACK_SOURCE_KIND = "symbol-normalizer";

/**
 * 宿主 `UserMessage` 的结构子集（形状同 `host-session.buildUserMessage`）。
 * `followup` 收对象而不是纯文本：纯字符串在宿主读 `message.source.kind` 时抛错，
 * 并把 `agent/inbox/spliced` 写成不合 v4 格式的记录（整份会话日志不可加载，c-push 真机事故）。
 */
export interface InjectedUserMessage {
  /** 唯一消息 id：宿主持久化按 id 判 identified，缺了会被拒 */
  readonly id: string;
  readonly role: "user";
  readonly content: readonly [{ readonly type: "text"; readonly text: string }];
  readonly source: { readonly kind: string };
}

/** 构造注入用结构化 user 消息（唯一 id + 文本块 + 来源 kind）。 */
export function buildInjectedUserMessage(
  text: string,
  sourceKind: string = SYMBOL_FEEDBACK_SOURCE_KIND,
): InjectedUserMessage {
  return {
    id: randomUUID(),
    role: "user",
    content: [{ type: "text", text }],
    source: { kind: sourceKind },
  };
}

/** `agents.get(sessionId)` 的 followup 面（`whenIdle` 一并取回：回合末注入前等宿主空闲）。 */
export interface AgentFollowupFace {
  followup(message: InjectedUserMessage): unknown;
  /** 宿主 `Agent.whenIdle`（可选；缺面或失败退回一拍宏任务） */
  whenIdle?(): unknown;
}

/**
 * 归一 followup 面：须带 `followup` 方法；以原对象为 receiver 转发（宿主方法是依赖 `this`
 * 的类方法，摘下来裸调用会抛 `this.send is not a function`，真机 2026-12-10 已复现）。
 */
export function asAgentFollowup(value: unknown): AgentFollowupFace | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const followup = record["followup"];
  if (typeof followup !== "function") return undefined;
  const whenIdle = record["whenIdle"];
  return {
    followup: (message: InjectedUserMessage): unknown =>
      (followup as (message: InjectedUserMessage) => unknown).call(
        value,
        message,
      ),
    ...(typeof whenIdle === "function"
      ? {
          whenIdle: (): unknown => (whenIdle as () => unknown).call(value),
        }
      : {}),
  };
}

/** 取会话的 followup 注入面：`agents.get(sessionId)` → 归一；缺 `get` / 取不到 / 无 `followup` → undefined。 */
export function agentFollowupOf(
  agents: AgentsFace | undefined,
  sessionId: string,
): AgentFollowupFace | undefined {
  if (agents === undefined || typeof agents.get !== "function")
    return undefined;
  try {
    return asAgentFollowup(agents.get(sessionId));
  } catch {
    return undefined;
  }
}

/** 延后一拍注入的告警口（与 `createWarner` 同签名：key 去重由调用方负责）。 */
export type FollowupWarn = (key: string, message: string) => void;

/** 延后一拍注入的选项。 */
export interface FollowupAfterIdleOptions {
  readonly agents: AgentsFace | undefined;
  readonly sessionId: string;
  readonly message: InjectedUserMessage;
  /** 等空闲后的最后一道复查（返回 false 放弃本次注入，如等待期间 `/symbol-unify` 关掉）。 */
  readonly shouldInject?: (() => boolean) | undefined;
  readonly warn: FollowupWarn;
}

/** 一拍宏任务：宿主缺 `whenIdle` 或等待失败时的兜底，让当前回合收尾的微任务先跑完。 */
function nextMacrotask(): Promise<void> {
  return new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

/**
 * 等宿主 agent 空闲：有 `whenIdle` 用它，抛错告警一次后退回一拍宏任务；缺面同样退回。
 *
 * 宿主 `turn()` 在 `turn/end` 发布后同步判 inbox，随后 `kick` 才把 phase 置 idle；
 * 在这个窗口里 `followup` 不会被宿主当成有效唤醒，故回合末注入前先等空闲（c-push 同款口径）。
 */
export async function waitForAgentIdle(
  agent: AgentFollowupFace,
  warn: FollowupWarn,
): Promise<void> {
  if (typeof agent.whenIdle === "function") {
    try {
      await agent.whenIdle();
      return;
    } catch (error) {
      warn(
        "when-idle",
        `等待宿主 agent 空闲失败，退回一拍宏任务后继续注入：${String(error)}`,
      );
    }
  }
  await nextMacrotask();
}

/**
 * 延后一拍注入：先等宿主 agent 空闲（`whenIdle` 优先；缺面 / 失败退回一拍宏任务），
 * 再复查 `shouldInject` 后调 `followup`。返回是否真的交出。
 *
 * 取不到 agent、`shouldInject` 拒绝、`followup` 抛错或返回被拒 Promise 都只告警并返回
 * false / 跳过，不向调用方抛错（回合事件回调里不掀翻主流程）。
 */
export async function followupAfterIdle(
  options: FollowupAfterIdleOptions,
): Promise<boolean> {
  const { agents, sessionId, message, warn } = options;
  const agent = agentFollowupOf(agents, sessionId);
  if (agent === undefined) {
    warn(
      `agent:${sessionId}`,
      `会话 ${sessionId} 无可用 agent（agents.get / followup 缺失），注入跳过`,
    );
    return false;
  }
  await waitForAgentIdle(agent, warn);
  if (options.shouldInject !== undefined && !options.shouldInject())
    return false;
  try {
    const returned = agent.followup(message);
    if (
      returned !== null &&
      (typeof returned === "object" || typeof returned === "function") &&
      typeof (returned as PromiseLike<unknown>).then === "function"
    ) {
      void Promise.resolve(returned).catch((error: unknown) => {
        warn(
          "followup:async",
          `followup 返回的 Promise 被拒绝，本次注入视为失败：${String(error)}`,
        );
      });
    }
    return true;
  } catch (error) {
    warn(
      "followup:throw",
      `followup 调用抛错，本次注入失败（不重试）：${String(error)}`,
    );
    return false;
  }
}
