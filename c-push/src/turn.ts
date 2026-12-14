/**
 * c-push 回合末触发：订阅 `turn/end` 并把根会话的交推进周期。
 *
 * 职责: 经 cCascade 的 notify 订阅 `turn/end`（实参 `(session, event)`）, 只处理根会话, 交推进周期;
 *   回合以错误结束（`event.data.reason.kind === "error"`）时不推进, 告警一次并跳过。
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
    options?: { readonly ctx?: unknown },
  ): unknown;
}

/**
 * 从 `turn/end` 的 notify 实参取回合结束原因（`event.data.reason.kind`）。
 *
 * 结构面读取: 取不到（缺 `data` / 缺 `reason` / `kind` 非字符串）一律回 `undefined`,
 * 按「没给原因」处理——不因为载荷形状不全就吞掉本该发生的推进。
 */
export function turnEndReasonOf(args: readonly unknown[]): string | undefined {
  const field = (value: unknown, key: string): unknown =>
    value !== null && typeof value === "object"
      ? (value as Record<string, unknown>)[key]
      : undefined;
  const reason = field(field(args[1], "data"), "reason");
  const kind = field(reason, "kind");
  return typeof kind === "string" && kind.length > 0 ? kind : undefined;
}

/** 回合末触发依赖。 */
export interface TurnDeps {
  /** 唯一一份推进状态。 */
  readonly state: PushState;
  /** 告警去重面。 */
  readonly warner: Warner;
  /** 跑一次推进周期（定时与回合末共用同一入口）。 */
  readonly runCycle: (trigger: PushTrigger) => Promise<unknown>;
  /** 调用方 ctx（可选）：订阅注销随它释放。 */
  readonly ctx?: unknown;
}

/** 订阅回合末事件；返回幂等注销函数。 */
export function subscribeTurnEnd(
  cascade: CascadeLike,
  deps: TurnDeps,
): () => void {
  const dispose = asDisposer(
    cascade.subscribe(
      "turn/end",
      "notify",
      (...args: unknown[]) => {
        const target = resolveRootSession(deps.state, args, deps.warner);
        if (target.kind !== "root") return;
        if (turnEndReasonOf(args) === "error") {
          // 错误回合没有跑完：再推进只会立刻起一轮同样的错误，形成自我循环
          deps.warner.warnOnce(
            "turn-end-error",
            "回合以错误结束（turn/end 的 reason.kind 为 error），本次不注入推进消息（避免错误回合自我循环）",
          );
          return;
        }
        void deps.runCycle("turn-end").catch((error: unknown) => {
          deps.warner.warnOnce(
            "cycle-failed",
            `回合末触发跑判定周期时抛错（已忽略, 不改宿主事件）：${String(error)}`,
          );
        });
      },
      { ctx: deps.ctx },
    ),
  );
  let disposed = false;
  return (): void => {
    if (disposed) return;
    disposed = true;
    dispose();
  };
}
