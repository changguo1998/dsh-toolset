// TUI/src/app/controller/session-switch.ts — 会话切换与新建（自 App 控制器搬出, 行为不变）
//
// 职责: 采纳新 agent 句柄（换提交通道、丢旧会话的事件作用域）、`agents.resume` 切到持久化会话、
//   `agents.create` 新建会话; 并在会话忙时拒绝切换/新建（`SessionSwitchBusyError`）。
// 边界: 只经 `SessionSwitchDeps` 结构面读写句柄与提交通道; 会话装配（`#start` / `#stop`）仍在控制器。
// 句柄口径: 切换/新建一律「先取新句柄、成功后释放旧句柄」, 失败时释放已取到的新句柄并保留旧句柄,
//   任何时刻本 TUI 至多持有一个活跃句柄（用户 2026-12-12 裁定 2a）；`/fork` 产出的子句柄是
//   额外在册的 live 子会话，切换/新建成功后一并释放（`releaseForkHandles`）；`/session` 选中
//   在册 fork 子会话时走 `adoptForkHostSession`，先从在册表取出该句柄再采纳，不调 `agents.resume`。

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

/** 会话忙时拒绝切换/新建（提示行由调用方出; 判据只取宿主运行态, 裁定 1a）。 */
export class SessionSwitchBusyError extends Error {
  constructor() {
    super("当前会话正在跑任务，等它停下再切换会话");
    this.name = "SessionSwitchBusyError";
  }
}

/** 控制器交给会话切换层的结构面。 */
export interface SessionSwitchDeps {
  /** `agents` 服务惰读。 */
  readonly agents: (() => unknown) | undefined;
  /** 建/恢复会话时透传的模型路由。 */
  readonly agentOptions: Record<string, unknown> | undefined;
  /** 新建会话的工作目录（`config.cwd ?? process.cwd()`；缺省 `process.cwd()`）。 */
  readonly cwd?: string | undefined;
  /** 当前会话是否在跑（宿主运行态; 忙时拒绝切换与新建）。 */
  busy?(): boolean;
  now(): number;
  /** 当前 agent 句柄（释放用；`undefined` = 无）。 */
  handle(): AgentSessionHandle | undefined;
  setHandle(handle: AgentSessionHandle | undefined): void;
  /** 取出在册的 `/fork` 子 Agent 句柄（采纳切换用；取到即从在册表移除）。 */
  takeForkHandle?: ((id: string) => AgentSessionHandle | undefined) | undefined;
  /** 采纳失败时把取出的子句柄放回在册表（留待后续释放）。 */
  putForkHandle?:
    ((id: string, handle: AgentSessionHandle) => void) | undefined;
  /** 释放本控制器在册的 `/fork` 子 Agent 句柄（切换/新建成功后调用；缺省不做事）。 */
  releaseForkHandles?: (() => Promise<void> | void) | undefined;
  /** 采纳句柄：换 agent、换提交通道、丢事件作用域（控制器实现）。 */
  adopt(handle: AgentSessionHandle): string | undefined;
  setSubmitter(submitter: Submitter): void;
  readonly normalizer: HostEventNormalizer;
  setAgent(agent: unknown): void;
}

/** 会话忙时抛 {@link SessionSwitchBusyError}。 */
function assertIdle(deps: SessionSwitchDeps): void {
  if (deps.busy?.() === true) throw new SessionSwitchBusyError();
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

/**
 * 采纳在册的 `/fork` 子会话为活跃会话（`/session` 选中 live fork 子会话）：
 * 先取出已持有句柄（不调 `agents.resume`），采纳后释放旧活跃句柄与其余在册子句柄。
 * 忙时抛 {@link SessionSwitchBusyError}；目标不在册时抛错，保留原活跃会话。
 */
export async function adoptForkHostSession(
  deps: SessionSwitchDeps,
  id: string,
): Promise<void> {
  assertIdle(deps);
  const child = deps.takeForkHandle?.(id);
  if (child === undefined) {
    throw new Error("该 live 会话不在本 TUI 在册句柄中，无法切换");
  }
  const previous = deps.handle();
  try {
    adoptHandle(deps, child);
  } catch (error) {
    deps.putForkHandle?.(id, child);
    throw error;
  }
  if (previous !== undefined && previous !== child) {
    await disposeHandle(previous);
  }
  await deps.releaseForkHandles?.();
}

/** 切到持久化会话：先 `agents.resume` 取新句柄, 采纳后再释放旧句柄（失败释放新句柄）。 */
export async function resumeHostSession(
  deps: SessionSwitchDeps,
  id: string,
): Promise<void> {
  assertIdle(deps);
  const agents = asAgentsFace(deps.agents?.());
  if (agents === undefined) throw new Error("agents 服务不可用");
  const previous = deps.handle();
  let handle: AgentSessionHandle | undefined;
  try {
    handle = await resumeAgentSession({
      agents,
      sessionId: id,
      ...(deps.agentOptions === undefined
        ? {}
        : { agentOptions: deps.agentOptions }),
    });
  } catch (error) {
    await disposeHandle(handle);
    throw error;
  }
  adoptHandle(deps, handle);
  if (previous !== undefined && previous !== handle) {
    await disposeHandle(previous);
  }
  await deps.releaseForkHandles?.();
}

/** 新建会话：先 `agents.create` 取新句柄, 采纳后再释放旧句柄（失败释放新句柄）。 */
export async function createHostSession(
  deps: SessionSwitchDeps,
): Promise<{ id: string }> {
  assertIdle(deps);
  const agents = asAgentsFace(deps.agents?.());
  if (agents === undefined) throw new Error("agents 服务不可用");
  const previous = deps.handle();
  const sessionId = newSessionId(deps.now());
  let handle: AgentSessionHandle | undefined;
  try {
    handle = await createAgentSession({
      agents,
      sessionId,
      cwd: deps.cwd ?? process.cwd(),
      ...(deps.agentOptions === undefined
        ? {}
        : { agentOptions: deps.agentOptions }),
    });
  } catch (error) {
    await disposeHandle(handle);
    throw error;
  }
  const adopted = adoptHandle(deps, handle);
  if (previous !== undefined && previous !== handle) {
    await disposeHandle(previous);
  }
  await deps.releaseForkHandles?.();
  return { id: adopted ?? sessionId };
}
