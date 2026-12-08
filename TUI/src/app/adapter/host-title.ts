// TUI/src/app/adapter/host-title.ts — 会话标题写面（`/rename`）
//
// 宿主 `ctx.get("sessionTitle")`（`@deepseek-ai/dsh-session-title`）的 `rename(session, title)`
// 首参是 **live Session 对象**（不是 id），写一条 `session/title` 日志事件（source.kind='user'，
// 显式重命名会钉住标题、停掉自动生成）。TUI 侧只负责调用；标题栏与面板标题由既有
// `session/title` 事件链路刷新，**不手工改 state**。
//
// 服务未挂载 / 当前 agent 无 live Session / 标题非法（宿主 SessionTitleInvalidError）都抛错，
// 调用方据此给一条 warn 提示，不静默。

import type { SessionTitleLike, SessionTitleSnapshotLike } from "./types.ts";

/** 形状守卫：有可调用的 `rename` 才当作会话标题服务。 */
export function asSessionTitle(value: unknown): SessionTitleLike | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const face = value as Record<string, unknown>;
  if (typeof face["rename"] !== "function") return undefined;
  return value as SessionTitleLike;
}

/**
 * 重命名当前会话标题（宿主 `sessionTitle.rename(live Session, title)`）。
 *
 * live Session 取自当前 agent 句柄（`agent.session`，原样透传，TUI 不读其字段）。
 * 服务缺失 / agent 无 session → 抛错（调用方提示「会话标题服务不可用」）。
 */
export function renameSessionTitle(options: {
  sessionTitle: unknown;
  agent: unknown;
  title: string;
}): SessionTitleSnapshotLike {
  const service = asSessionTitle(options.sessionTitle);
  if (service === undefined || typeof service.rename !== "function") {
    throw new Error("sessionTitle 服务不可用（宿主无会话标题服务）");
  }
  const session = (options.agent as { session?: unknown } | undefined)?.session;
  if (session === null || typeof session !== "object") {
    throw new Error("当前会话不可用（agent 无 live Session）");
  }
  return service.rename(session as Record<string, unknown>, options.title);
}
