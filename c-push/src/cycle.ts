/**
 * c-push 一次推进周期：三道闸 + 判定链 + 注入通道。
 *
 * 职责: 查模式、活跃标志（只对定时触发）与重入标记, 都通过后跑判定链, 命中正文交注入通道;
 *   任何一步不通过都回明确的跳过原因（不抛错、不打断事件派发与定时排期）。
 * 边界: 不订阅事件、不排期、不碰命令面; 事件入口在 `c-push/src/turn.ts` 与 `c-push/src/timer.ts`。
 */

import { askJudges } from "./judge.ts";
import type { JudgeRegistry } from "./judge.ts";
import type { InjectDeps } from "./inject.ts";
import { findRootSession, injectText } from "./inject.ts";
import type { Warner } from "./log.ts";
import { claimRootSession } from "./state.ts";
import type { PushState } from "./state.ts";
import type { PushTrigger } from "./types.ts";

/** 跳过原因：暂停 / 会话活跃 / 正在判定 / 没有根会话 / 无人要求注入 / 空正文 / 无可用 agent。 */
export type CycleSkipReason =
  | "paused"
  | "active"
  | "reentry"
  | "no-session"
  | "no-decision"
  | "empty-text"
  | "no-agent";

/** 一次推进周期的结果。 */
export type CycleOutcome =
  | { readonly injected: true; readonly text: string }
  | { readonly injected: false; readonly reason: CycleSkipReason };

/** 推进周期依赖。 */
export interface CycleDeps {
  /** 唯一一份推进状态。 */
  readonly state: PushState;
  /** 判定回调登记表。 */
  readonly judges: JudgeRegistry;
  /** 注入通道依赖。 */
  readonly inject: InjectDeps;
  /** 读钟（经 cSync, 缺面退回系统时间）。 */
  readonly now: () => number;
  /** 单次判定超时（毫秒）。 */
  readonly timeoutMs: number;
  /** 告警去重面。 */
  readonly warner: Warner;
}

/** 计时触发的追加条件：会话活跃时不触发。 */
export interface CycleOptions {
  /** 定时触发传 `true`：回合进行中不额外注入（5.13 落地要点 1）。 */
  readonly skipWhenActive?: boolean;
}

/**
 * 跑一次推进周期。
 *
 * 顺序: 模式 → 活跃标志（仅定时）→ 重入标记 → 判定链 → 注入；`inFlight` 在 `finally` 里复位。
 */
export async function runCycle(
  deps: CycleDeps,
  trigger: PushTrigger,
  options: CycleOptions = {},
): Promise<CycleOutcome> {
  const { state } = deps;
  if (state.mode !== "automatic") return { injected: false, reason: "paused" };
  if (options.skipWhenActive === true && state.active) {
    return { injected: false, reason: "active" };
  }
  if (state.judging) return { injected: false, reason: "reentry" };
  let sessionId = state.rootSessionId;
  if (sessionId === undefined) {
    // 回合事件未到（cCascade 缺面或首个回合还没结束）时, 用 agents 面补认一次根会话
    const hint = findRootSession(deps.inject);
    if (hint === undefined) {
      deps.warner.warnOnce(
        "root-session-unknown",
        "尚未见到根会话，本次触发跳过（推进状态只服务根会话）",
      );
      return { injected: false, reason: "no-session" };
    }
    claimRootSession(state, hint.sessionId, hint.session);
    sessionId = hint.sessionId;
  }
  state.judging = true;
  try {
    state.lastCycleAt = deps.now();
    const outcome = await askJudges({
      entries: deps.judges.entries(),
      trigger,
      sessionId,
      timeoutMs: deps.timeoutMs,
      warner: deps.warner,
    });
    if (outcome.kind === "none") {
      return { injected: false, reason: "no-decision" };
    }
    if (outcome.kind === "empty") {
      return { injected: false, reason: "empty-text" };
    }
    const delivered = injectText(
      deps.inject,
      state.rootSession,
      state.rootSessionId,
      outcome.text,
    );
    if (!delivered) return { injected: false, reason: "no-agent" };
    return { injected: true, text: outcome.text };
  } finally {
    state.judging = false;
  }
}
