/**
 * c-push 回合末触发：订阅 `turn/end` 并把根会话的交推进周期。
 *
 * 职责: 经 cCascade 的 notify 订阅 `turn/end`（实参 `(session, event)`）, 只处理根会话; 按结束原因
 *   决定是否交推进周期: `completed` / `max-tokens` 与网络连接类 `error` 续推, `aborted` / `blocked` /
 *   其余 `error` / `interrupted` / `forked` 跳过并告警一次（用户 2026-12-15 口径）。周期延后一拍
 *   微任务再跑，让同一 `turn/end` 的其它订阅者先登记本轮待决工作（回合末门闸据此等待）。
 * 边界: 不维护活跃标志（在 `c-push/src/active.ts`）, 不做心跳定时（在 `c-push/src/timer.ts`）;
 *   不回写宿主事件, 判定异常一律在周期内消化; 注入前等宿主空闲与门闸在 `c-push/src/cycle.ts` 与
 *   `c-push/src/inject.ts`。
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

/** 网络/连接类错误码：`error` 回合仍按自动推进续推（用户 2026-12-15 口径）。 */
export const TRANSIENT_ERROR_CODES: readonly string[] = Object.freeze([
  "TRANSPORT",
  "TIMEOUT",
  "STREAM_CLOSED",
  "SERVER",
  "RATE_LIMIT",
  "EMPTY_RESPONSE",
  "MALFORMED_RESPONSE",
]);

/** HTTP 瞬时错误：408 超时 / 429 限流 / 5xx 服务端。 */
function isTransientHttpCode(code: string): boolean {
  const match = /^HTTP_(\d{3})$/.exec(code);
  const digits = match?.[1];
  if (digits === undefined) return false;
  const status = Number(digits);
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

/** 是否属于网络波动、连接中断等可续推的瞬时错误码。 */
export function isTransientErrorCode(code: unknown): code is string {
  if (typeof code !== "string" || code.length === 0) return false;
  return TRANSIENT_ERROR_CODES.includes(code) || isTransientHttpCode(code);
}

/** `turn/end` 载荷里本包用到的字段。 */
export interface TurnEndInfo {
  /** 结束原因 kind；缺省表示载荷没给原因。 */
  readonly kind?: string | undefined;
  /** `kind === "error"` 时 `reason.error.code`；缺省表示没给。 */
  readonly errorCode?: string | undefined;
}

/** 从 `turn/end` 的 notify 实参取结束原因与错误码（结构面读取, 缺字段回 undefined）。 */
export function turnEndInfoOf(args: readonly unknown[]): TurnEndInfo {
  const field = (value: unknown, key: string): unknown =>
    value !== null && typeof value === "object"
      ? (value as Record<string, unknown>)[key]
      : undefined;
  const reason = field(field(args[1], "data"), "reason");
  const kindRaw = field(reason, "kind");
  const kind =
    typeof kindRaw === "string" && kindRaw.length > 0 ? kindRaw : undefined;
  const codeRaw = field(field(reason, "error"), "code");
  const errorCode =
    typeof codeRaw === "string" && codeRaw.length > 0 ? codeRaw : undefined;
  return {
    ...(kind === undefined ? {} : { kind }),
    ...(errorCode === undefined ? {} : { errorCode }),
  };
}

/** 兼容旧调用：只取结束原因 kind。 */
export function turnEndReasonOf(args: readonly unknown[]): string | undefined {
  return turnEndInfoOf(args).kind;
}

/** 回合末判定结果：`continue` 或跳过（带告警键与文案）。 */
type TurnEndDecision =
  | { readonly action: "continue"; readonly transientErrorCode?: string }
  | {
      readonly action: "skip";
      readonly warningKey: string;
      readonly warning: string;
    };

/** 按结束原因判定是否续推：completed / max-tokens / 网络类 error 续推，其余跳过。 */
function decideTurnEnd(info: TurnEndInfo): TurnEndDecision {
  const kind = info.kind;
  // 载荷没给原因时沿用旧口径，不因形状不全吞掉本该发生的推进
  if (kind === undefined) return { action: "continue" };
  if (kind === "completed" || kind === "max-tokens") {
    return { action: "continue" };
  }
  if (kind === "error") {
    const code = info.errorCode;
    if (isTransientErrorCode(code)) {
      return { action: "continue", transientErrorCode: code };
    }
    const codeText = code === undefined ? "" : `，code=${code}`;
    return {
      action: "skip",
      warningKey: "turn-end-error",
      warning: `回合以错误结束（turn/end 的 reason.kind 为 error${codeText}），本次不注入推进消息（避免错误回合自我循环）`,
    };
  }
  if (kind === "aborted") {
    return {
      action: "skip",
      warningKey: "turn-end-aborted",
      warning:
        "回合被中断（turn/end 的 reason.kind 为 aborted），本次不注入推进消息（人工打断/取消不续推）",
    };
  }
  if (kind === "blocked") {
    return {
      action: "skip",
      warningKey: "turn-end-blocked",
      warning:
        "回合以 blocked 结束（turn/end 的 reason.kind 为 blocked），本次不注入推进消息（任务阻塞不续推）",
    };
  }
  return {
    action: "skip",
    warningKey: `turn-end-${kind}`,
    warning: `回合结束原因为 ${kind}（turn/end 的 reason.kind 为 ${kind}），本次不注入推进消息（非正常完成回合不续推）`,
  };
}

/** 回合末触发依赖。 */
export interface TurnDeps {
  /** 唯一一份推进状态。 */
  readonly state: PushState;
  /** 告警去重面。 */
  readonly warner: Warner;
  /** 跑一次推进周期（心跳与回合末共用同一入口）。 */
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
        const decision = decideTurnEnd(turnEndInfoOf(args));
        if (decision.action === "skip") {
          deps.warner.warnOnce(decision.warningKey, decision.warning);
          return;
        }
        if (decision.transientErrorCode !== undefined) {
          deps.warner.warnOnce(
            "turn-end-transient",
            `回合因网络/连接类错误结束（code=${decision.transientErrorCode}），仍按自动推进续推`,
          );
        }
        // 延后一拍微任务再跑周期：让同一 turn/end 的其它订阅者（如 c-flow）先登记本轮推进结算，
        // 回合末门闸才能等到本轮待决工作；微任务里所有同步 notify 回调都已返回。
        queueMicrotask(() => {
          void deps.runCycle("turn-end").catch((error: unknown) => {
            deps.warner.warnOnce(
              "cycle-failed",
              `回合末触发跑判定周期时抛错（已忽略, 不改宿主事件）：${String(error)}`,
            );
          });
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
