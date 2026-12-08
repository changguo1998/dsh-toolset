// TUI/src/app/adapter/host-history.ts — 历史会话面板的数据面（列出 / 读内容 / 读标题 / 删除）
//
// 三件事分开：
//   1. 服务面形状守卫（`sessionQuery` / `sessions`），一律结构类型，不 import 宿主包；
//   2. 读取：列表走既有 `session-records.ts`（编辑时间倒序、标题兜底、空会话探针），
//      内容走 `readSurface`（surface fold）→ `readSession`（完整日志）两级回落；
//   3. 删除：守卫「当前活跃 / live」后交 `deleteSessionDir`（单段 id + realpath 包含性校验）。

import { normalizeHistoryMessages } from "./history-normalize.ts";
import { deleteSessionDir, listSessionRecords } from "./session-records.ts";
import type {
  HistoryMessage,
  SessionDeleteResult,
  SessionInfo,
  SessionQueryLike,
  SessionStoreLike,
} from "./types.ts";

/** 形状守卫：有可调用的 `listSessions` 才当作会话查询服务。 */
export function asSessionQuery(value: unknown): SessionQueryLike | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const face = value as Record<string, unknown>;
  if (typeof face["listSessions"] !== "function") return undefined;
  return value as SessionQueryLike;
}

/** 形状守卫：有可调用的 `get` 才当作会话存储（`sessions`）服务。 */
export function asSessionStore(value: unknown): SessionStoreLike | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const face = value as Record<string, unknown>;
  if (typeof face["get"] !== "function") return undefined;
  return value as SessionStoreLike;
}

/**
 * 历史会话列表（编辑时间从晚到早）。
 *
 * 读内容面用于标题兜底与空会话判定；缺 `readMessages` 时跳过该探针（只按官方标题展示）。
 * 服务缺失由调用方先行守卫，这里只把异常抛给面板的 error 阶段。
 */
export async function readHistoryRecords(options: {
  sessionQuery: SessionQueryLike;
  readMessages?: ((id: string) => Promise<HistoryMessage[]>) | undefined;
  activeSessionId?: string | undefined;
}): Promise<SessionInfo[]> {
  return listSessionRecords({
    sessionQuery: options.sessionQuery,
    ...(options.readMessages === undefined
      ? {}
      : { readMessages: options.readMessages }),
    ...(options.activeSessionId === undefined
      ? {}
      : { activeSessionId: options.activeSessionId }),
  });
}

/**
 * 一个会话的归一化消息（只读浏览 / 恢复后的历史重放共用）。
 *
 * 读取顺序与宿主契约一致：`readSurface`（surface fold，persisted 会话可用）→
 * `readSession`（完整日志，作为最后兜底）。两者都不可用则抛错（面板落 error 阶段）。
 */
export async function readHistoryMessages(options: {
  sessionQuery: SessionQueryLike;
  sessionStore?: SessionStoreLike | undefined;
  sessionId: string;
}): Promise<HistoryMessage[]> {
  const query = options.sessionQuery;
  // live 会话优先读内存事件（含最新未持久化内容）；缺失事件时回落到 persisted 读取面
  const live = options.sessionStore?.get(options.sessionId);
  if (
    live !== undefined &&
    Array.isArray(live.events) &&
    live.events.length > 0
  ) {
    return normalizeHistoryMessages(live.events);
  }
  if (typeof query.readSurface === "function") {
    const snap = await query.readSurface(options.sessionId);
    return normalizeHistoryMessages(snap.events);
  }
  if (typeof query.readSession === "function") {
    const snap = await query.readSession(options.sessionId);
    return normalizeHistoryMessages(snap.events);
  }
  throw new Error(
    "sessionQuery 未暴露 readSession/readSurface，无法读取会话内容",
  );
}

/** 官方标题（`sessionQuery.readTitle`；缺失 / 抛错 / 空标题都回 undefined，调用方本地兜底）。 */
export async function readHistoryTitle(
  sessionQuery: SessionQueryLike | undefined,
  sessionId: string,
): Promise<string | undefined> {
  if (sessionQuery === undefined) return undefined;
  if (typeof sessionQuery.readTitle !== "function") return undefined;
  try {
    const snapshot = await sessionQuery.readTitle(sessionId);
    const title = snapshot?.title;
    return typeof title === "string" && title !== "" ? title : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 删除一个持久化会话目录。
 *
 * 守卫与旧代一致：当前活跃会话 / 内存中的 live 会话一律拒绝（面板侧另有可删性前置判断）；
 * 其余交 `deleteSessionDir` 做路径安全校验与 rm。
 */
export function deleteHistorySession(options: {
  sessionId: string;
  activeSessionId?: string | undefined;
  sessionStore?: SessionStoreLike | undefined;
}): SessionDeleteResult {
  if (
    options.activeSessionId !== undefined &&
    options.sessionId === options.activeSessionId
  ) {
    return { ok: false, reason: "当前活跃会话不可删除" };
  }
  if (options.sessionStore?.get(options.sessionId) !== undefined) {
    return {
      ok: false,
      reason: "live 会话不可删除（仅可删除已持久化且不在内存中的会话）",
    };
  }
  const outcome = deleteSessionDir(options.sessionId);
  return outcome.ok ? { ok: true } : { ok: false, reason: outcome.reason };
}
