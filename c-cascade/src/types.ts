/**
 * c-cascade 公共类型面：服务面签名与 18 个事件名的字面量联合。
 *
 * 边界：只描述订阅面类型；通道映射在 channels.ts，分派在 dispatch.ts，订阅表在 registry.ts。
 * 契约：`docs/new-generation/IMPLEMENTATION.md` 5.0.1 与 5.5（由 index.ts 转发导出）。
 */

/** 订阅类别：notify 原样转发宿主实参；hook 额外收 `next`，返回值原样交回宿主。 */
export type CascadeKind = "notify" | "hook";

/** 18 个可订阅事件名（5.5 表全路径名）。 */
export type CascadeEventName =
  | "session/created"
  | "session/disposed"
  | "turn/start"
  | "turn/end"
  | "step/start"
  | "step/end"
  | "user/message"
  | "assistant/message"
  | "developer/message"
  | "tool/call"
  | "tool/result"
  | "compaction/end"
  | "approval/asked"
  | "approval/decided"
  | "agent/pre-step"
  | "approval/request"
  | "tools/pre-execute"
  | "tools/post-execute";

/** hook 的 `next`：调用即交回同链下一环（本包后续订阅者或宿主默认行为）。 */
export type CascadeNext = () => unknown;

/** notify 回调：收宿主实参原样（`(session)` 或 `(session, event)`），返回值忽略。 */
export type CascadeNotifyCallback = (...args: unknown[]) => void;

/** hook 回调：宿主实参原样在前，最后一个参数是 `next`；返回值即宿主判定对象。 */
export type CascadeHookCallback = (...args: unknown[]) => unknown;

/** 订阅回调；调用方按 `kind` 选其中一种形态。 */
export type CascadeCallback = CascadeNotifyCallback | CascadeHookCallback;

/** 订阅选项。 */
export interface SubscribeOptions {
  /** 仅 hook 生效：置前注册（对应宿主 `prepend`）。 */
  prepend?: boolean;
  /**
   * 调用方 ctx（可选）：给了且它带 `effect` 时，本包把注销挂到该 ctx 上 ——
   * 插件卸载即自动撤销订阅（`IMPLEMENTATION.md` 5.5 第 4 条「订阅随调用方 ctx 释放」）。
   * 不给仍返回注销函数（向后兼容）。
   */
  ctx?: unknown;
}

/** 服务面；语义见 `docs/new-generation/IMPLEMENTATION.md` 5.5 与 PLAN.md。 */
export interface CCascade {
  subscribe(
    event: CascadeEventName,
    kind: CascadeKind,
    callback: CascadeCallback,
    options?: SubscribeOptions,
  ): () => void;
}
