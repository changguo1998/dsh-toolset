/**
 * c-push 活跃标志：订阅 `turn/start` 与 `turn/end` 维护「回合进行中」。
 *
 * 职责: 根会话的 `turn/start` 置活跃, `turn/end` 清活跃; 子代理会话与非根会话一律忽略。
 * 边界: 只维护标志, 不跑判定; 回合末触发在 `c-push/src/turn.ts`（5.13 落地要点 1）。
 */

import type { CascadeLike } from "./turn.ts";
import { asDisposer } from "./ctx.ts";
import type { Warner } from "./log.ts";
import { resolveRootSession } from "./session.ts";
import type { PushState } from "./state.ts";

/** 活跃标志依赖。 */
export interface ActiveDeps {
  /** 唯一一份推进状态。 */
  readonly state: PushState;
  /** 告警去重面。 */
  readonly warner: Warner;
  /** 调用方 ctx（可选）：订阅注销随它释放。 */
  readonly ctx?: unknown;
}

/**
 * 订阅两个回合边界事件；返回注销函数（幂等）。
 *
 * notify 实参按 `(session, event)` 原样接收（`IMPLEMENTATION.md` 5.5 表第 2、3 行）。
 */
export function subscribeActiveFlag(
  cascade: CascadeLike,
  deps: ActiveDeps,
): () => void {
  const onStart = asDisposer(
    cascade.subscribe(
      "turn/start",
      "notify",
      (...args: unknown[]) => {
        const target = resolveRootSession(deps.state, args, deps.warner);
        if (target.kind !== "root") return;
        deps.state.active = true;
      },
      { ctx: deps.ctx },
    ),
  );
  const onEnd = asDisposer(
    cascade.subscribe(
      "turn/end",
      "notify",
      (...args: unknown[]) => {
        const target = resolveRootSession(deps.state, args, deps.warner);
        if (target.kind !== "root") return;
        deps.state.active = false;
      },
      { ctx: deps.ctx },
    ),
  );
  let disposed = false;
  return (): void => {
    if (disposed) return;
    disposed = true;
    onEnd();
    onStart();
  };
}
