/**
 * c-push 判定链：登记表与逐个调用。
 *
 * 职责: 按注册序调用判定回调, Promise 回调逐个 `await` 保序; 单次超时 5 秒跳过并告警一次;
 *   抛错与拒绝捕获后继续问下一个; 首个 `inject: true` 且正文非空者即止; 空正文跳过并结束本轮。
 * 边界: 只决定「要不要注入、注入什么」, 不碰状态、事件与注入通道（`c-push/PLAN.md` 第 2 节）。
 */

import type { Warner } from "./log.ts";
import type { PushDecision, PushJudge, PushTrigger } from "./types.ts";

/** 单次判定回调的超时（毫秒）；超时按跳过处理（`IMPLEMENTATION.md` 5.13 落地要点 6）。 */
export const JUDGE_TIMEOUT_MS = 5000;

/** 登记表：注册序 + 幂等注销。 */
export class JudgeRegistry {
  readonly #entries: PushJudge[] = [];

  /** 登记一条判定回调；返回幂等注销函数。 */
  add(judge: PushJudge): () => void {
    const entry = judge;
    this.#entries.push(entry);
    let disposed = false;
    return (): void => {
      if (disposed) return;
      disposed = true;
      const index = this.#entries.indexOf(entry);
      if (index >= 0) this.#entries.splice(index, 1);
    };
  }

  /** 按注册序取当前登记项（本包内部用）。 */
  entries(): readonly PushJudge[] {
    return this.#entries;
  }

  /** 已登记条数。 */
  get size(): number {
    return this.#entries.length;
  }

  /** 全部注销（卸载用）。 */
  clear(): void {
    this.#entries.length = 0;
  }
}

/** 判定链结果：命中正文 / 无人注入 / 命中空正文。 */
export type AskOutcome =
  | { readonly kind: "hit"; readonly text: string }
  | { readonly kind: "none" }
  | { readonly kind: "empty" };

/** 判定链依赖。 */
export interface AskDeps {
  /** 登记表当前项（按注册序）。 */
  readonly entries: readonly PushJudge[];
  /** 触发时机。 */
  readonly trigger: PushTrigger;
  /** 根会话 id。 */
  readonly sessionId: string;
  /** 单次超时（毫秒）。 */
  readonly timeoutMs: number;
  /** 告警去重面。 */
  readonly warner: Warner;
}

/** 超时哨兵。 */
const TIMED_OUT = Symbol("c-push:judge-timeout");

/** 带超时等一次回调；同步抛错原样冒泡给调用方。 */
async function callJudge(
  judge: PushJudge,
  trigger: PushTrigger,
  sessionId: string,
  timeoutMs: number,
): Promise<PushDecision | typeof TIMED_OUT> {
  let handle: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    handle = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
    handle.unref?.();
  });
  try {
    return await Promise.race([
      Promise.resolve(judge(trigger, sessionId)),
      timeout,
    ]);
  } finally {
    if (handle !== undefined) clearTimeout(handle);
  }
}

/** 结果形态校验：非对象按「不注入」处理并告警一次。 */
function isDecision(value: unknown): value is PushDecision {
  return value !== null && typeof value === "object";
}

/**
 * 按注册序逐个问判定回调。
 *
 * 超时与抛错按「本次不注入」跳过并告警一次, 继续下一个登记方; 命中空正文即结束本轮（不注入, 不问下一个）。
 */
export async function askJudges(deps: AskDeps): Promise<AskOutcome> {
  for (const [index, judge] of deps.entries.entries()) {
    let decision: PushDecision | typeof TIMED_OUT;
    try {
      decision = await callJudge(
        judge,
        deps.trigger,
        deps.sessionId,
        deps.timeoutMs,
      );
    } catch (error) {
      deps.warner.warnOnce(
        `judge-error:${index}`,
        `第 ${index + 1} 个判定回调抛错，本次按不注入处理并继续问下一个：${String(error)}`,
      );
      continue;
    }
    if (decision === TIMED_OUT) {
      deps.warner.warnOnce(
        `judge-timeout:${index}`,
        `第 ${index + 1} 个判定回调超过 ${deps.timeoutMs} 毫秒未返回，本次跳过并继续问下一个`,
      );
      continue;
    }
    if (!isDecision(decision)) {
      deps.warner.warnOnce(
        `judge-invalid:${index}`,
        `第 ${index + 1} 个判定回调返回的不是对象，本次按不注入处理`,
      );
      continue;
    }
    if (decision.inject !== true) continue;
    const text = decision.text;
    if (typeof text !== "string" || text.trim().length === 0) {
      deps.warner.warnOnce(
        "judge-empty-text",
        "判定回调要求注入但正文为空，本次跳过注入（本包不替上层编文案）",
      );
      return { kind: "empty" };
    }
    return { kind: "hit", text };
  }
  return { kind: "none" };
}
