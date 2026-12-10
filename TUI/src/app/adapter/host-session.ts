// TUI/src/app/adapter/host-session.ts — 提交通道（用户输入 → 宿主 agent）
//
// 两条宿主投递面（宿主 `Agent` 契约，见 `docs/host/DSH-CTX-API.md` §4）：
//   - `agent.followup(message)`：排一个**普通回合**（next-turn 队列；回合开始时认领）；
//   - `agent.steer(message)`：投递到**最近 step 边界**（next-step 队列；运行中下一 step 认领，
//     空闲时立即起一轮），宿主缺此方法时降级 followup。
// 目标由调用方按输入模式给：`<`（followup）→ next-turn、`>`（steer 默认）运行中 → next-step。
// 另提供 `cancel()`（`agent.cancel({kind:'user'})`，供 `!` 打断模式）。

import { randomUUID } from "node:crypto";
import type { DshAgentLike, DshUserMessageLike } from "./types/runtime.ts";

/** 投递目标：next-turn = `followup`；next-step = `steer`（宿主无 steer 时降级 followup）。 */
export type SubmitTarget = "next-turn" | "next-step";

/** 提交结果：实际走了哪个宿主通道；`none` = 宿主 agent 不可用，调用方据此提示。 */
export type SubmitChannel = "followup" | "steer" | "none";

/** 结构型用户消息（必须带唯一 id：宿主持久化校验按消息 id 判定 identified）。 */
export function buildUserMessage(text: string): DshUserMessageLike {
  return {
    id: randomUUID(),
    role: "user",
    content: [{ type: "text", text }],
    source: { kind: "user" },
  };
}

/** 把宿主 `agents.create` / `agents.resume` 的 agent 句柄窄化为结构面。 */
export function asAgentLike(value: unknown): DshAgentLike | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const agent = value as {
    session?: { id?: unknown };
    followup?: unknown;
    steer?: unknown;
  };
  const id = agent.session?.id;
  if (typeof id !== "string" || id === "") return undefined;
  const followup =
    typeof agent.followup === "function"
      ? (agent.followup as (message: DshUserMessageLike) => void)
      : undefined;
  const steer =
    typeof agent.steer === "function"
      ? (agent.steer as (message: DshUserMessageLike) => void)
      : undefined;
  if (followup === undefined && steer === undefined) return undefined;
  // 宿主 Agent 的方法是**依赖 this** 的类方法（内部调 `this.send` / `this.wakeDriver`）：
  // 从对象上摘下来裸调用会抛 `this.send is not a function`（真机 2026-12-10 已复现，
  // 表现为提交后无回合、无报错）。故一律以原对象为 receiver 转发。
  return {
    session: { id },
    followup:
      followup === undefined
        ? (message: DshUserMessageLike): void => {
            steer?.call(value, message);
          }
        : (message: DshUserMessageLike): void => {
            followup.call(value, message);
          },
    ...(steer === undefined
      ? {}
      : {
          steer: (message: DshUserMessageLike): void => {
            steer.call(value, message);
          },
        }),
  };
}

/** 提交通道：入参只是一个可能缺失的 agent 句柄。 */
export interface Submitter {
  /**
   * 发送一条用户消息；失败/不可用返回 `none`（调用方自行提示，不抛错）。
   * `target` 缺省 = next-turn（`followup`）；next-step 时宿主无 steer → 降级 followup。
   */
  submit(text: string, target?: SubmitTarget): SubmitChannel;
  /** 打断当前回合（宿主 `agent.cancel({kind:'user'})`；缺失则忽略）。 */
  cancel(): boolean;
  /** 宿主 agent 是否具备官方 steer（false 时调用方提示降级）。 */
  canSteer(): boolean;
  readonly sessionId: string | undefined;
}

/** 建提交通道：`next-step` 走 steer（宿主有），其余走 followup。 */
export function createSubmitter(agent: unknown): Submitter {
  const like = asAgentLike(agent);
  const raw = agent as
    { cancel?: (cause: { kind: "user" }) => unknown } | undefined;
  const steer = like?.steer;
  let busy = false;
  return {
    sessionId: like?.session.id,
    canSteer(): boolean {
      return steer !== undefined;
    },
    submit(text: string, target: SubmitTarget = "next-turn"): SubmitChannel {
      if (like === undefined || text.trim() === "" || busy) return "none";
      busy = true;
      try {
        if (target === "next-step" && steer !== undefined) {
          steer(buildUserMessage(text));
          return "steer";
        }
        like.followup(buildUserMessage(text));
        return "followup";
      } catch {
        return "none";
      } finally {
        busy = false;
      }
    },
    cancel(): boolean {
      if (typeof raw?.cancel !== "function") return false;
      try {
        raw.cancel({ kind: "user" });
        return true;
      } catch {
        return false;
      }
    },
  };
}
