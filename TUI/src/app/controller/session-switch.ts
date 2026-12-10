// TUI/src/app/controller/session-switch.ts — 会话切换与新建（自 App 控制器搬出, 行为不变）
//
// 职责: 采纳新 agent 句柄（换提交通道、丢旧会话的事件作用域）、`agents.resume` 切到持久化会话、
//   `agents.create` 新建会话。
// 边界: 只经 `SessionSwitchDeps` 结构面读写句柄与提交通道; 会话装配（`#start` / `#stop`）仍在控制器。

import {
  asAgentsFace,
  createAgentSession,
  disposeHandle,
  newSessionId,
  resumeAgentSession,
  type AgentSessionHandle,
} from "../adapter/host-agents.ts";
import {
  asAgentLike,
  createSubmitter,
  type Submitter,
} from "../adapter/host-session.ts";
import type { HostEventNormalizer } from "../adapter/host-events.ts";

/** 控制器交给会话切换层的结构面。 */
export interface SessionSwitchDeps {
  /** `agents` 服务惰读。 */
  readonly agents: (() => unknown) | undefined;
  /** 建/恢复会话时透传的模型路由。 */
  readonly agentOptions: Record<string, unknown> | undefined;
  now(): number;
  /** 当前 agent 句柄（释放用；`undefined` = 无）。 */
  handle(): AgentSessionHandle | undefined;
  setHandle(handle: AgentSessionHandle | undefined): void;
  /** 采纳句柄：换 agent、换提交通道、丢事件作用域（控制器实现）。 */
  adopt(handle: AgentSessionHandle): string | undefined;
  setSubmitter(submitter: Submitter): void;
  readonly normalizer: HostEventNormalizer;
  setAgent(agent: unknown): void;
}

/**
 * 采纳一个新 agent 句柄（切换 / 新建共用）：换提交通道、丢旧会话的事件作用域。
 *
 * @returns 新会话 id（读不到回 `undefined`）
 */
export function adoptHandle(
  deps: SessionSwitchDeps,
  handle: AgentSessionHandle,
): string | undefined {
  deps.setHandle(handle);
  deps.setAgent(handle.agent);
  deps.setSubmitter(createSubmitter(handle.agent));
  deps.normalizer.setActiveSession();
  return asAgentLike(handle.agent)?.session.id;
}

/** 切到持久化会话：先释放旧句柄（旧会话不再活跃），再 `agents.resume`。 */
export async function resumeHostSession(
  deps: SessionSwitchDeps,
  id: string,
): Promise<void> {
  const agents = asAgentsFace(deps.agents?.());
  if (agents === undefined) throw new Error("agents 服务不可用");
  await disposeHandle(deps.handle());
  deps.setHandle(undefined);
  const handle = await resumeAgentSession({
    agents,
    sessionId: id,
    ...(deps.agentOptions === undefined
      ? {}
      : { agentOptions: deps.agentOptions }),
  });
  adoptHandle(deps, handle);
}

/** 新建会话：先释放旧句柄，再 `agents.create`（旧会话已持久化，可经 /session 切回）。 */
export async function createHostSession(
  deps: SessionSwitchDeps,
): Promise<{ id: string }> {
  const agents = asAgentsFace(deps.agents?.());
  if (agents === undefined) throw new Error("agents 服务不可用");
  await disposeHandle(deps.handle());
  deps.setHandle(undefined);
  const sessionId = newSessionId(deps.now());
  const handle = await createAgentSession({
    agents,
    sessionId,
    cwd: process.cwd(),
    ...(deps.agentOptions === undefined
      ? {}
      : { agentOptions: deps.agentOptions }),
  });
  const adopted = adoptHandle(deps, handle);
  return { id: adopted ?? sessionId };
}
