/**
 * 寻址：把会话 id / 别名解析为在线目标。
 *
 * 职责: 三级解析 —— 先按 cSync 别名表的别名精确匹配, 再按会话 id 命中别名表, 最后按
 *   本进程宿主 `sessions.get` 与 cSync 的会话资源登记判在线; 三级都不中回 `undefined`。
 * 边界: 只读别名表、会话登记与宿主登记表; 上报与撤销归会话自身（`cSync.report` /
 *   `aliasClear`）, 本包不代写。
 */

import type { CSync, SyncAlias } from "@dsh-toolset/c-sync";

import type { HostSessionsLike } from "./faces.ts";
import { ChannelError, type CChannelTarget } from "./types.ts";

/** 寻址依赖（全部按需读取, 装配期缺面不报错）。 */
export interface LookupDeps {
  readonly getSync: () => CSync | undefined;
  readonly getSessions: () => HostSessionsLike | undefined;
}

/** 目标是否在本进程宿主登记表里（取不到即不在）。 */
function locallyOnline(
  sessions: HostSessionsLike | undefined,
  sessionId: string,
): boolean {
  if (sessions === undefined) return false;
  try {
    const session = sessions.get(sessionId);
    return session !== undefined && session !== null;
  } catch {
    return false;
  }
}

/** 别名条目转目标视图（`online` = 别名表判定或本进程在线）。 */
function toTarget(
  entry: SyncAlias,
  sessions: HostSessionsLike | undefined,
): CChannelTarget {
  const online = entry.online || locallyOnline(sessions, entry.sessionId);
  return {
    sessionId: entry.sessionId,
    alias: entry.alias,
    online,
  };
}

/** 解析目标; `undefined` 表示解析不到（不抛错, 由调用方决定是否报错）。 */
export async function lookupTarget(
  target: string,
  deps: LookupDeps,
): Promise<CChannelTarget | undefined> {
  if (typeof target !== "string") {
    throw new ChannelError("invalid", "目标必须是字符串（会话 id 或别名）");
  }
  const wanted = target.trim();
  if (wanted === "") {
    throw new ChannelError("invalid", "目标不能为空（会话 id 或别名）");
  }
  const sync = deps.getSync();
  if (sync === undefined) {
    throw new ChannelError(
      "unavailable",
      "cSync 未就绪, 寻址不可用（别名表与会话登记都在 cSync 侧）",
    );
  }
  const sessions = deps.getSessions();
  let aliases: readonly SyncAlias[];
  try {
    aliases = await sync.aliasList();
  } catch (error) {
    throw new ChannelError(
      "unavailable",
      `读别名表失败, 寻址不可用：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const byAlias = aliases.find((entry) => entry.alias === wanted);
  if (byAlias !== undefined) return toTarget(byAlias, sessions);
  const bySession = aliases.find((entry) => entry.sessionId === wanted);
  if (bySession !== undefined) return toTarget(bySession, sessions);
  if (locallyOnline(sessions, wanted)) {
    return { sessionId: wanted, online: true };
  }
  try {
    const snapshot = await sync.status({ kind: "session", key: wanted });
    if (snapshot.resources.length > 0) {
      return { sessionId: wanted, online: true };
    }
  } catch {
    // 会话登记读不到时按「解析不到」处理, 不把不可用说成不在线。
    return undefined;
  }
  return undefined;
}
