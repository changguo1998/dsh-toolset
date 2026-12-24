/**
 * c-push 注入通道：解析宿主 agent 并调 `followup`。
 *
 * 职责: 三级解析 agent（`session.agent` → `ctx.get("agents")` 按 id 反查 → `agents.list()` 匹配）,
 *   把判定回调给的正文包成宿主认的结构型用户消息后交 `followup`; 取不到 agent 或 `followup`
 *   失败都只告警一次并跳过。
 * 边界: 不经 c-guide、不写保持位、不加工正文（`c-push/PLAN.md` 第 2 节「注入实现」）。
 *
 * 载荷形状: 宿主 `followup(message: UserMessage)` 收的是对象而不是字符串（`dsh-agent` 的
 *   `runtime-types.d.ts`）；纯字符串在回合首步读 `message.source.kind` 时抛
 *   `Cannot read properties of undefined (reading 'kind')`，并会把 `agent/inbox/spliced`
 *   写成不合 v4 格式的记录（整份会话日志因此不可加载，2026-12-12 真机事故）。
 */

import { randomUUID } from "node:crypto";

import type { Warner } from "./log.ts";
import { readService } from "./ctx.ts";
import { isSideSession, isSubagentSession } from "./session.ts";

/** 注入消息的 `source.kind`：写进消息里标来源，便于宿主日志与界面区分。 */
export const PUSH_SOURCE_KIND = "c-push";

/** 宿主 `UserMessage` 的结构子集（与 `c-guide/src/deliver.ts` 的 `buildMessage` 同形）。 */
export interface OutgoingMessage {
  /** 唯一消息 id：宿主持久化按 id 判「identified」，缺了会被拒。 */
  readonly id: string;
  readonly role: "user";
  readonly content: readonly [{ readonly type: "text"; readonly text: string }];
  readonly source: { readonly kind: string };
}

/** 宿主 agent 最小契约：`followup` 收结构型消息，不收纯文本。 */
export interface AgentLike {
  readonly id?: unknown;
  followup(message: OutgoingMessage): unknown;
  /**
   * 等当前整段活动结束（宿主 `Agent.whenIdle`）；回合末注入前用来避开 turn/end
   * 发布后的收尾窗口（宿主 `turn()` 同步判 inbox、`kick` 尚未转 idle 的竞态）。
   */
  whenIdle?(): Promise<void>;
}

/** 把注入正文包成宿主认的结构型用户消息。 */
export function buildPushMessage(text: string): OutgoingMessage {
  return {
    id: randomUUID(),
    role: "user",
    content: [{ type: "text", text }],
    source: { kind: PUSH_SOURCE_KIND },
  };
}

/** 注入通道依赖。 */
export interface InjectDeps {
  /** 宿主 ctx（`ctx.get("agents")` 从这里取）。 */
  readonly ctx: unknown;
  /** 告警去重面。 */
  readonly warner: Warner;
}

/** agent 的 `agents` 登记面（duck type）。 */
interface AgentsLike {
  get?(id: string): unknown;
  list?(): unknown;
}

/** 有 `followup` 函数即视作 agent。 */
function asAgent(value: unknown): AgentLike | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const followup = (value as Record<string, unknown>)["followup"];
  if (typeof followup !== "function") return undefined;
  return value as AgentLike;
}

/** 归一 `agents.list()` 的条目：`{agent, session}` 包装或 agent 本身。 */
function entryAgent(entry: unknown): AgentLike | undefined {
  const direct = asAgent(entry);
  if (direct !== undefined) return direct;
  if (entry === null || typeof entry !== "object") return undefined;
  return asAgent((entry as Record<string, unknown>)["agent"]);
}

/** 取对象上的 `session` 字段（`agents.list()` 条目可能是 `{agent, session}` 包装）。 */
function sessionOf(value: unknown): unknown {
  if (value === null || typeof value !== "object") return undefined;
  return (value as Record<string, unknown>)["session"];
}

/** 取对象上的字符串 `id`（agent 与 session 都用同一读法）。 */
function idOf(value: unknown): string | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const id = (value as Record<string, unknown>)["id"];
  return typeof id === "string" && id.length > 0 ? id : undefined;
}

/** 条目是否属于该会话：agent 自身的 `id` 或包装里的 `session.id` 命中都算。 */
function matchesSession(entry: unknown, sessionId: string): boolean {
  if (entry === null || typeof entry !== "object") return false;
  const record = entry as Record<string, unknown>;
  const agent = asAgent(entry) ?? asAgent(record["agent"]);
  const agentId = agent?.id;
  if (typeof agentId === "string" && agentId === sessionId) return true;
  const session = record["session"];
  if (session !== null && typeof session === "object") {
    const id = (session as Record<string, unknown>)["id"];
    if (typeof id === "string" && id === sessionId) return true;
  }
  return false;
}

/**
 * 三级解析 agent：会话对象上的 `agent` → `agents.get(sessionId)` → `agents.list()` 按会话 id 匹配。
 *
 * 取不到即 `undefined`, 由调用方告警一次并跳过本次注入。
 */
export function resolveAgent(
  deps: InjectDeps,
  session: unknown,
  sessionId: string | undefined,
): AgentLike | undefined {
  if (session !== null && typeof session === "object") {
    const own = asAgent((session as Record<string, unknown>)["agent"]);
    if (own !== undefined) return own;
  }
  if (sessionId === undefined) return undefined;
  const agents = readService<AgentsLike>(deps.ctx, "agents");
  if (agents === undefined) return undefined;
  if (typeof agents.get === "function") {
    try {
      const hit = asAgent(agents.get(sessionId));
      if (hit !== undefined) return hit;
    } catch (error) {
      deps.warner.warnOnce(
        "agents-get-failed",
        `按会话 id 反查 agent 失败，改从 agents.list() 匹配：${String(error)}`,
      );
    }
  }
  if (typeof agents.list === "function") {
    try {
      const listed = agents.list();
      if (Array.isArray(listed)) {
        for (const entry of listed) {
          if (!matchesSession(entry, sessionId)) continue;
          const agent = entryAgent(entry);
          if (agent !== undefined) return agent;
        }
      }
    } catch (error) {
      deps.warner.warnOnce(
        "agents-list-failed",
        `列 agents 失败，本次注入跳过：${String(error)}`,
      );
    }
  }
  return undefined;
}

/**
 * 从 `agents.list()` 里认一个根会话（会话头既不是子代理也不是 side 的那个）。
 *
 * 用途: cCascade 缺面时回合事件进不来, 根会话 id 无从获得; 心跳触发先用这条路径补认一次,
 * 让「只有心跳」的降级路径也能注入（`c-push/PLAN.md` 第 5 节第 1 条）。
 */
export function findRootSession(
  deps: InjectDeps,
): { readonly sessionId: string; readonly session: unknown } | undefined {
  const agents = readService<AgentsLike>(deps.ctx, "agents");
  if (agents === undefined || typeof agents.list !== "function")
    return undefined;
  try {
    const listed = agents.list();
    if (!Array.isArray(listed)) return undefined;
    for (const entry of listed) {
      const agent = entryAgent(entry);
      if (agent === undefined) continue;
      const session = sessionOf(entry) ?? sessionOf(agent);
      if (isSubagentSession(session) || isSideSession(session)) continue;
      const sessionId = idOf(session) ?? idOf(agent);
      if (sessionId === undefined) continue;
      return { sessionId, session };
    }
  } catch (error) {
    deps.warner.warnOnce(
      "agents-list-failed",
      `列 agents 失败，本次注入跳过：${String(error)}`,
    );
  }
  return undefined;
}

/** 注入选项。 */
export interface InjectOptions {
  /** 回合末触发传 true：先等宿主 agent 空闲再 `followup`, 避免落入回合收尾竞态。 */
  readonly waitForIdle?: boolean;
  /**
   * 等待空闲后的最后一道复查：返回 `false` 时放弃本次注入（如等待期间 `pause`）。
   * 判定与注入之间不再复查模式时可不传。
   */
  readonly shouldInject?: () => boolean;
}

/** 一拍宏任务：宿主缺 `whenIdle` 或等待失败时的兜底，让当前回合收尾的微任务先跑完。 */
function nextMacrotask(): Promise<void> {
  return new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

/**
 * 等宿主 agent 空闲：有 `whenIdle` 用它，抛错告警一次后回退一拍宏任务；缺面同样回退。
 *
 * 宿主 `turn()` 在 `turn/end` 发布后同步检查 inbox，随后 `kick` 才把 phase 置 idle；
 * 在这个窗口里 `followup` 不会被宿主当成有效唤醒，故回合末路径注入前先等空闲。
 */
export async function waitForAgentIdle(
  agent: AgentLike,
  warner: Warner,
): Promise<void> {
  if (typeof agent.whenIdle === "function") {
    try {
      await agent.whenIdle();
      return;
    } catch (error) {
      warner.warnOnce(
        "when-idle-failed",
        `等待宿主 agent 空闲失败，退回一拍宏任务后继续注入：${String(error)}`,
      );
    }
  }
  await nextMacrotask();
}

/** 把正文交给已解析的 agent：`followup` 抛错或返回被拒 Promise 都只告警一次。 */
function deliverToAgent(
  deps: InjectDeps,
  agent: AgentLike,
  text: string,
): boolean {
  try {
    const returned = agent.followup(buildPushMessage(text));
    if (
      returned !== null &&
      typeof returned === "object" &&
      typeof (returned as PromiseLike<unknown>).then === "function"
    ) {
      (returned as PromiseLike<unknown>).then(undefined, (error: unknown) => {
        deps.warner.warnOnce(
          "followup-rejected",
          `followup 返回的 Promise 被拒绝，本次注入视为失败：${String(error)}`,
        );
      });
    }
    return true;
  } catch (error) {
    deps.warner.warnOnce(
      "followup-threw",
      `调 followup 抛错，本次注入失败（不重试）：${String(error)}`,
    );
    return false;
  }
}

/**
 * 注入一条正文：正文包成结构型用户消息交 `followup`, 不排队、不合并、不加工。
 *
 * `options.waitForIdle` 为真时先等宿主 agent 空闲再注入（回合末路径）；`options.shouldInject`
 * 在等空闲之后、真正交付前复查（返回 `false` 时跳过本次注入）；返回是否真的交出去了，
 * 取不到 agent、复查未通过或调用抛错都回 `false`（取不到 agent/抛错时告警一次）。
 */
export async function injectText(
  deps: InjectDeps,
  session: unknown,
  sessionId: string | undefined,
  text: string,
  options: InjectOptions = {},
): Promise<boolean> {
  const agent = resolveAgent(deps, session, sessionId);
  if (agent === undefined) {
    deps.warner.warnOnce(
      "no-agent",
      "没有可用的宿主 agent，本次注入跳过（推进状态不变）",
    );
    return false;
  }
  if (options.waitForIdle === true) {
    await waitForAgentIdle(agent, deps.warner);
  }
  if (options.shouldInject !== undefined && !options.shouldInject()) {
    return false;
  }
  return deliverToAgent(deps, agent, text);
}
