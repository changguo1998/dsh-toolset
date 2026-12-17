/**
 * c-push 一次推进周期：模式闸 + 活跃标志 + 重入闸 + 回合末门闸 + 判定链 + 注入通道。
 *
 * 职责: 查模式、活跃标志（只对定时触发）与重入标记; 回合末触发先等全部前置门闸（如 c-flow
 *   本轮验收结算）再复查模式; 都通过后跑判定链, 命中正文交注入通道; 任何一步不通过都回明确
 *   的跳过原因（不抛错、不打断事件派发与定时排期）。
 * 边界: 不订阅事件、不排期、不碰命令面; 事件入口在 `c-push/src/turn.ts` 与 `c-push/src/timer.ts`。
 */

import { runTurnEndGates } from "./gate.ts";
import type { GateRegistry } from "./gate.ts";
import { askJudges } from "./judge.ts";
import type { JudgeRegistry } from "./judge.ts";
import type { InjectDeps } from "./inject.ts";
import { findRootSession, injectText } from "./inject.ts";
import type { Warner } from "./log.ts";
import { claimRootSession } from "./state.ts";
import type { PushState } from "./state.ts";
import type { PushTrigger } from "./types.ts";

/** 跳过原因：暂停 / 会话活跃 / 正在判定 / 没有根会话 / 空正文 / 无可用 agent。 */
export type CycleSkipReason =
  "paused" | "active" | "reentry" | "no-session" | "empty-text" | "no-agent";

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
  /** 回合末前置门闸登记表（只对 turn-end 触发等待）。 */
  readonly gates: GateRegistry;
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
 * 默认推进消息：没有任何登记方给出正文时的固定内容。
 *
 * 口径（用户 2026-12-06）：c-push 只在回合末注入一条推进消息, 不管任务状态; 定时（心跳）需由上层
 *   经 `schedule` 显式设定, 默认不轮询。任务内容不在这里, 由 c-flow 经 c-guide 与 c-memory 投递。
 */
export const PUSH_TEXT = "继续当前任务：查询并完成正在进行的任务";

/**
 * 跑一次推进周期。
 *
 * 顺序: 模式 → 活跃标志（仅定时）→ 重入标记 → 判定链 → 注入；`inFlight` 在 `finally` 里复位。
 *   判定链无人给出正文时注入默认推进消息（`PUSH_TEXT`）。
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
    // 回合末先等上层门闸（c-flow 本轮验收 / 推进结算）：结算后才知终态是否 pause、提示是否已登记
    if (trigger === "turn-end") {
      await runTurnEndGates(deps.gates.entries(), deps.warner);
      // 门闸等待后复查模式：等待期间 c-flow 判定终态并 pause 时不再注入（零收尾回合）
      if (state.mode !== "automatic") {
        return { injected: false, reason: "paused" };
      }
    }
    const outcome = await askJudges({
      entries: deps.judges.entries(),
      trigger,
      sessionId,
      timeoutMs: deps.timeoutMs,
      warner: deps.warner,
    });
    if (outcome.kind === "empty") {
      return { injected: false, reason: "empty-text" };
    }
    const text = outcome.kind === "hit" ? outcome.text : PUSH_TEXT;
    // 回合末等宿主 agent 空闲后再注入，等空闲后复查模式：任一时刻 pause 都挡本次注入
    const delivered = await injectText(
      deps.inject,
      state.rootSession,
      state.rootSessionId,
      text,
      {
        waitForIdle: trigger === "turn-end",
        shouldInject: () => state.mode === "automatic",
      },
    );
    if (!delivered) {
      return {
        injected: false,
        reason: state.mode === "automatic" ? "no-agent" : "paused",
      };
    }
    return { injected: true, text };
  } finally {
    state.judging = false;
  }
}
