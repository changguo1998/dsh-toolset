/**
 * c-push 回合末触发：订阅 `turn/end` 并把根会话的交推进周期。
 *
 * 职责: 经 cCascade 的 notify 订阅 `turn/end`（实参 `(session, event)`）, 只处理根会话, 交推进周期。
 * 边界: 不维护活跃标志（在 `c-push/src/active.ts`）, 不做定时（在 `c-push/src/timer.ts`）;
 *   不回写宿主事件, 判定异常一律在周期内消化（`c-push/PLAN.md` 第 2 节「两个触发时机」）。
 */

import { asDisposer } from "./ctx.ts";
import type { Warner } from "./log.ts";
import { resolveRootSession } from "./session.ts";
import type { PushState } from "./state.ts";
import type { PushTrigger } from "./types.ts";

/** c-cascade 订阅面里本包用到的两个列表事件。 */
export type CascadeEventName = "turn/start" | "turn/end";

/** c-cascade 订阅面的 duck type（只声明本包用到的形态, 不 import 对方包）。 */
export interface CascadeLike {
  subscribe(
    event: CascadeEventName,
    kind: "notify",
    callback: (...args: unknown[]) => void,
  ): unknown;
}

/** 回合末触发依赖。 */
export interface TurnDeps {
  /** 唯一一份推进状态。 */
  readonly state: PushState;
  /** 告警去重面。 */
  readonly warner: Warner;
  /** 跑一次推进周期（定时与回合末共用同一入口）。 */
  readonly runCycle: (trigger: PushTrigger) => Promise<unknown>;
}

/** 订阅回合末事件；返回幂等注销函数。 */
export function subscribeTurnEnd(
  cascade: CascadeLike,
  deps: TurnDeps,
): () => void {
  const dispose = asDisposer(
    cascade.subscribe("turn/end", "notify", (...args: unknown[]) => {
      const target = resolveRootSession(deps.state, args, deps.warner);
      if (target.kind !== "root") return;
      void deps.runCycle("turn-end").catch((error: unknown) => {
        deps.warner.warnOnce(
          "cycle-failed",
          `回合末触发跑判定周期时抛错（已忽略, 不改宿主事件）：${String(error)}`,
        );
      });
    }),
  );
  let disposed = false;
  return (): void => {
    if (disposed) return;
    disposed = true;
    dispose();
  };
}
