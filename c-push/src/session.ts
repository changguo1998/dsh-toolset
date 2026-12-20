/**
 * c-push 的会话面结构读取：实参取会话 id、判子代理会话、锁定根会话。
 *
 * 职责: 从 notify 实参 `(session, event)` 取会话 id（`session.id` → `event.sessionId` → `session.sessionId`）,
 *   按 `SessionHeader.origin` / `SessionHeader.delegationDepth` 判子代理与 side 会话, 并把根会话锁进状态。
 * 边界: 只读结构, 不 import 宿主包; 子代理与 side 会话一律不推进（`c-push/PLAN.md` 第 7 节 7.2）。
 */

import type { Warner } from "./log.ts";
import type { PushState } from "./state.ts";
import { claimRootSession } from "./state.ts";

/** `SessionHeader` 里判子代理用到的字段（结构面读取, 不 import 宿主）。 */
export interface SessionHeaderLike {
  /** 会话来源；`subagent` 表示子代理会话, `side` 表示侧边对话（均不参与根会话推进）。 */
  readonly origin?: string | undefined;
  /** 委托深度；大于 0 表示子代理。 */
  readonly delegationDepth?: number | undefined;
}

/** 会话面里本包用到的字段。 */
export interface SessionLike {
  readonly id?: unknown;
  readonly sessionId?: unknown;
  readonly header?: SessionHeaderLike | undefined;
  readonly agent?: unknown;
}

/** 只在对象形态下取字段值。 */
function fieldOf(value: unknown, key: string): unknown {
  if (value === null || typeof value !== "object") return undefined;
  return (value as Record<string, unknown>)[key];
}

/** 是否为子代理会话（`origin: "subagent"` 或 `delegationDepth > 0`）。 */
export function isSubagentSession(session: unknown): boolean {
  const header = fieldOf(session, "header");
  if (header === null || typeof header !== "object") return false;
  const record = header as Record<string, unknown>;
  if (record["origin"] === "subagent") return true;
  const depth = record["delegationDepth"];
  return typeof depth === "number" && depth > 0;
}

/** 是否为 side 会话（`origin: "side"`）：侧边对话不参与根会话推进，也不锁定根会话。 */
export function isSideSession(session: unknown): boolean {
  return fieldOf(fieldOf(session, "header"), "origin") === "side";
}

/** 从 notify 实参取会话 id：`session.id` → `event.sessionId` → `session.sessionId`。 */
export function sessionIdOf(args: readonly unknown[]): string | undefined {
  const session = args[0];
  const event = args[1];
  for (const candidate of [
    fieldOf(session, "id"),
    fieldOf(event, "sessionId"),
    fieldOf(session, "sessionId"),
  ]) {
    if (typeof candidate === "string" && candidate.length > 0) return candidate;
  }
  return undefined;
}

/** 会话事件的归属判定结果。 */
export type SessionTarget =
  | { readonly kind: "root"; readonly sessionId: string }
  | {
      readonly kind: "skip";
      readonly reason: "subagent" | "side" | "no-id" | "other-root";
    };

/**
 * 判定一次会话事件是否属于要推进的根会话，属于时顺手锁定根会话。
 *
 * 子代理与 side 会话静默跳过且不锁根会话；取不到 id、已锁定后出现别的根会话跳过后各告警一次。
 */
export function resolveRootSession(
  state: PushState,
  args: readonly unknown[],
  warner: Warner,
): SessionTarget {
  const session = args[0];
  if (isSubagentSession(session)) return { kind: "skip", reason: "subagent" };
  if (isSideSession(session)) return { kind: "skip", reason: "side" };
  const sessionId = sessionIdOf(args);
  if (sessionId === undefined) {
    warner.warnOnce(
      "session-id-missing",
      "会话事件取不到会话 id，本次触发跳过（会话 id 缺失）",
    );
    return { kind: "skip", reason: "no-id" };
  }
  const claimed = claimRootSession(state, sessionId, session);
  if (claimed === "other") {
    warner.warnOnce(
      "root-session-locked",
      "推进状态只服务一个根会话，别的根会话事件已跳过（推进状态只有一份）",
    );
    return { kind: "skip", reason: "other-root" };
  }
  return { kind: "root", sessionId };
}
