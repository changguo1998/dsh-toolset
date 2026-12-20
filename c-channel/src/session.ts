/**
 * 根会话解析：本会话固定取宿主进程的根会话。
 *
 * 职责: 从宿主 `sessions` 的登记表里挑出顶层会话（不是子代理会话）当根会话, 供
 *   `send` 记发送方、`receive` 定收件箱; 配置给了 `sessionId` 时直接用它。
 * 边界: 只读宿主登记表; 不建会话、不改登记。
 * 口径: 顶层 = `header.origin` 既不是 `subagent` 也不是 `side` 且 `delegationDepth` 缺省或为 0
 *   （宿主 `SessionHeader` 判据; `rewind` 保持普通会话）; 多个顶层会话取创建最早的一个并告警一次,
 *   不猜「当前」会话; 全部候选被排除时不回落到被排除会话, 由调用方按缺根路径处理。
 */

import type { HostSessionLike, HostSessionsLike } from "./faces.ts";

/** 取会话 id（`header.id` 优先, 再取顶层 `id`）。 */
export function sessionIdOf(session: HostSessionLike): string | undefined {
  const headerId = session.header?.id;
  if (typeof headerId === "string" && headerId !== "") return headerId;
  const topId = session.id;
  if (typeof topId === "string" && topId !== "") return topId;
  return undefined;
}

/** 是否顶层会话（`origin` 为 `subagent` / `side` 或 `delegationDepth` 大于 0 均不算；`rewind` 保持普通会话）。 */
export function isTopLevel(session: HostSessionLike): boolean {
  const header = session.header;
  if (header === undefined) return true;
  if (header.origin === "subagent" || header.origin === "side") return false;
  const depth = header.delegationDepth;
  if (typeof depth === "number" && depth > 0) return false;
  return true;
}

/** 取创建时刻（缺省排到最后）。 */
function createdAtOf(session: HostSessionLike): number {
  const value = session.header?.createdAt;
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : Number.POSITIVE_INFINITY;
}

/**
 * 选根会话 id：可钉住（`pinned`）, 否则从宿主登记表挑顶层会话。
 *
 * 只从顶层会话里挑：全部候选被排除（全为 side / 子代理）时不回落到被排除会话,
 * 返回 `undefined`; 返回 `undefined` 也表示宿主面不可用或登记表为空 —— 调用方据此抛明示例外。
 */
export function pickRootSession(
  sessions: HostSessionsLike | undefined,
  pinned: string | undefined,
  warn: (key: string, message: string) => void,
): string | undefined {
  if (pinned !== undefined) return pinned;
  if (sessions === undefined) {
    warn(
      "sessions-missing",
      "[c-channel] warn: 宿主 sessions 未就绪, 取不到根会话（send / receive 暂不可用）",
    );
    return undefined;
  }
  if (typeof sessions.list !== "function") {
    warn(
      "sessions-list-missing",
      "[c-channel] warn: 宿主 sessions 不带 list, 取不到根会话（send / receive 暂不可用）",
    );
    return undefined;
  }
  let listed: readonly HostSessionLike[];
  try {
    listed = sessions.list();
  } catch (error) {
    warn(
      "sessions-list-failed",
      `[c-channel] warn: 读宿主 sessions.list 失败, 取不到根会话：${String(error)}`,
    );
    return undefined;
  }
  const candidates = listed
    .filter((session) => isTopLevel(session))
    .map((session) => ({ id: sessionIdOf(session), at: createdAtOf(session) }))
    .filter(
      (entry): entry is { id: string; at: number } => entry.id !== undefined,
    )
    .sort((left, right) => left.at - right.at);
  const first = candidates[0];
  if (first === undefined) return undefined;
  if (candidates.length > 1) {
    warn(
      "multiple-roots",
      `[c-channel] warn: 本进程有 ${String(candidates.length)} 个顶层会话, 根会话取创建最早的 ${first.id}（部署要串行多会话时用配置项 sessionId 钉住）`,
    );
  }
  return first.id;
}
