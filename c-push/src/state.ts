/**
 * c-push 两态状态机与唯一一份推进状态。
 *
 * 职责: 暂停 / 自动推进两态的幂等迁移, 活跃标志与重入标记的读写, 根会话锁定, 心跳间隔与句柄集合。
 * 边界: 纯状态与纯函数, 不碰事件、命令与心跳定时实现; 推进状态只有一份（根会话那份, 见 `c-push/PLAN.md` 第 7 节 7.2）。
 */

import { DEFAULT_HEARTBEAT_INTERVAL_MS } from "./timer.ts";
import type { PushMode } from "./types.ts";

/** 根会话锁定结果：首次锁定 / 同一会话 / 另有根会话。 */
export type ClaimOutcome = "locked" | "same" | "other";

/** 唯一一份推进状态。 */
export interface PushState {
  /** 两态：`paused`（初值）与 `automatic`；心跳与回合末触发都由它同时开关。 */
  mode: PushMode;
  /** 回合进行中（会话活跃）为真；由 `turn/start` 置位、`turn/end` 清位。 */
  active: boolean;
  /** 正在判定；后到的触发直接跳过（`c-push/PLAN.md` 第 7 节 7.5）。 */
  judging: boolean;
  /** 当前心跳间隔（毫秒）：配置缺省或 `/heartbeat` 覆盖。 */
  heartbeatIntervalMs: number;
  /** 心跳定时句柄；`pause` 与卸载时撤销。 */
  timers: Set<() => void>;
  /** 心跳是否已按当前间隔排期。 */
  armed: boolean;
  /** 根会话 id，首个非子代理会话锁定。 */
  rootSessionId: string | undefined;
  /** 根会话对象（注入时取 `session.agent`）；未锁定时为 `undefined`。 */
  rootSession: unknown;
  /** 最近一次判定的时刻（经 cSync 读钟）；未判定过为 `undefined`。 */
  lastCycleAt: number | undefined;
}

/** 初值：暂停态、非活跃、未排期、未锁定根会话；心跳间隔取配置缺省。 */
export function createState(
  heartbeatIntervalMs: number = DEFAULT_HEARTBEAT_INTERVAL_MS,
): PushState {
  return {
    mode: "paused",
    active: false,
    judging: false,
    heartbeatIntervalMs,
    timers: new Set(),
    armed: false,
    rootSessionId: undefined,
    rootSession: undefined,
    lastCycleAt: undefined,
  };
}

/** 切到自动推进；返回是否发生变化（重复调用为 `false`）。 */
export function advanceMode(state: PushState): boolean {
  if (state.mode === "automatic") return false;
  state.mode = "automatic";
  return true;
}

/** 切到暂停；返回是否发生变化（重复调用为 `false`）。 */
export function pauseMode(state: PushState): boolean {
  if (state.mode === "paused") return false;
  state.mode = "paused";
  return true;
}

/** 锁定根会话：首次调用记下 id 与对象，之后只接受同一 id。 */
export function claimRootSession(
  state: PushState,
  sessionId: string,
  session: unknown,
): ClaimOutcome {
  if (state.rootSessionId === undefined) {
    state.rootSessionId = sessionId;
    state.rootSession = session;
    return "locked";
  }
  return state.rootSessionId === sessionId ? "same" : "other";
}

/** 复位到初值（卸载用）；不改已排期句柄，句柄撤销由调用方先做。 */
export function resetState(state: PushState): void {
  state.mode = "paused";
  state.active = false;
  state.judging = false;
  state.heartbeatIntervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS;
  state.timers.clear();
  state.armed = false;
  state.rootSessionId = undefined;
  state.rootSession = undefined;
  state.lastCycleAt = undefined;
}
