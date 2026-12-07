// TUI/src/app/adapter/host-session.ts — 提交通道（用户输入 → 宿主 agent）
//
// 7a 语义：agent 空闲时把输入作为一轮消息发出（优先 `followup`，缺它才用 `steer`）。
// 繁忙排队（next-turn / next-step 的排队块）留 7b；本段不做。

import { randomUUID } from "node:crypto";
import type { DshAgentLike, DshUserMessageLike } from "./types/runtime.ts";

/** 提交结果：投递走了哪个通道；`none` = 宿主 agent 不可用，调用方据此提示。 */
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
  return {
    session: { id },
    followup:
      followup ?? ((message: DshUserMessageLike): void => steer?.(message)),
    ...(steer === undefined ? {} : { steer }),
  };
}

/** 提交通道：入参只是一个可能缺失的 agent 句柄。 */
export interface Submitter {
  /** 发送一条用户消息；失败/不可用返回 `none`（调用方自行提示，不抛错）。 */
  submit(text: string): SubmitChannel;
  /** 打断当前回合（宿主 `agent.cancel({kind:'user'})`；缺失则忽略）。 */
  cancel(): boolean;
  readonly sessionId: string | undefined;
}

/** 建提交通道（宿主面读法：优先 followup，缺它才用 steer）。 */
export function createSubmitter(agent: unknown): Submitter {
  const like = asAgentLike(agent);
  const raw = agent as
    { cancel?: (cause: { kind: "user" }) => unknown } | undefined;
  let busy = false;
  return {
    sessionId: like?.session.id,
    submit(text: string): SubmitChannel {
      if (like === undefined || text.trim() === "" || busy) return "none";
      busy = true;
      try {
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
