/**
 * c-guide 的节点到事件对应、惰性订阅与逐条注销。
 *
 * 职责: 把当前规则用到的节点映射成 5.5 表里的 notify 事件(边界节点落 4 个事件), 只为用到的事件
 * 注册 cCascade 订阅, 事件不再被任何规则使用时摘掉订阅; 卸载时逐个注销且幂等。
 * 边界: 不判定命中、不去重、不投递(在 c-guide/src/engine.ts 与兄弟文件); 不订阅 hook 通道。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.5 事件名表与 5.11 落地要点 2。
 */

import type { CascadeEventName, CCascade } from "@dsh-toolset/c-cascade";

import { describeError } from "./faces.ts";
import type { WarnOnce } from "./faces.ts";
import type { GuideNode } from "./types.ts";

/** 节点到事件的对应(取自 5.5 事件名表; 边界节点挂 4 个事件)。 */
export const NODE_EVENTS: Readonly<
  Record<GuideNode, readonly CascadeEventName[]>
> = {
  "user-message": ["user/message"],
  "assistant-text": ["assistant/message"],
  "tool-call": ["tool/call"],
  "tool-result": ["tool/result"],
  boundary: ["session/created", "turn/start", "step/start", "step/end"],
};

/** 订阅回调: 已按事件归到节点, 实参原样交给判定主循环。 */
export type NodeHandler = (
  node: GuideNode,
  event: CascadeEventName,
  args: readonly unknown[],
) => void;

/** 一个事件上的订阅记录。 */
interface ActiveSubscription {
  readonly node: GuideNode;
  readonly stop: () => void;
}

/** 订阅装配: 按「当前用到的节点」增量维护事件订阅。 */
export class GuideSubscriptions {
  readonly #cascade: CCascade | undefined;
  readonly #handler: NodeHandler;
  readonly #warn: WarnOnce;
  /** 调用方 ctx（可选）：订阅注销随它释放 */
  readonly #ctx: unknown;
  readonly #active = new Map<CascadeEventName, ActiveSubscription>();

  constructor(
    cascade: CCascade | undefined,
    handler: NodeHandler,
    warn: WarnOnce,
    ctx?: unknown,
  ) {
    this.#cascade = cascade;
    this.#handler = handler;
    this.#warn = warn;
    this.#ctx = ctx;
  }

  /** 按当前规则用到的节点增量订阅与摘除; cCascade 缺面时什么也不做。 */
  refresh(nodes: readonly GuideNode[]): void {
    if (this.#cascade === undefined) return;
    const needed = new Map<CascadeEventName, GuideNode>();
    for (const node of nodes) {
      for (const event of NODE_EVENTS[node]) {
        if (!needed.has(event)) needed.set(event, node);
      }
    }
    for (const [event, entry] of [...this.#active.entries()]) {
      if (needed.has(event)) continue;
      this.#active.delete(event);
      stopQuietly(entry.stop);
    }
    for (const [event, node] of needed) {
      if (this.#active.has(event)) continue;
      this.#subscribe(event, node);
    }
  }

  /** 当前生效的订阅数(观测面, 用例用)。 */
  get activeCount(): number {
    return this.#active.size;
  }

  /** 当前生效的事件名(观测面, 用例用)。 */
  get activeEvents(): readonly CascadeEventName[] {
    return [...this.#active.keys()];
  }

  /** 卸载: 逐个注销并清表, 重复调用幂等。 */
  dispose(): void {
    const entries = [...this.#active.values()];
    this.#active.clear();
    for (const entry of entries) stopQuietly(entry.stop);
  }

  /** 注册单个事件的 notify 订阅; 失败只告警一次并跳过该事件。 */
  #subscribe(event: CascadeEventName, node: GuideNode): void {
    const cascade = this.#cascade;
    if (cascade === undefined) return;
    try {
      const stop = cascade.subscribe(
        event,
        "notify",
        (...args: unknown[]) => {
          this.#invoke(node, event, args);
        },
        { ctx: this.#ctx },
      );
      this.#active.set(event, { node, stop });
    } catch (error) {
      this.#warn(
        `subscribe:${event}`,
        `事件 ${event} 订阅失败, 该事件不判定: ${describeError(error)}`,
      );
    }
  }

  /** 回调隔离: 判定异常只记日志, 不抛回宿主与其他订阅者。 */
  #invoke(node: GuideNode, event: CascadeEventName, args: unknown[]): void {
    try {
      this.#handler(node, event, args);
    } catch (error) {
      this.#warn(
        `handle:${event}`,
        `事件 ${event} 的判定异常, 已隔离: ${describeError(error)}`,
      );
    }
  }
}

/** 调用注销函数; 宿主已摘除或抛错都不影响其他订阅收尾。 */
function stopQuietly(stop: () => void): void {
  try {
    stop();
  } catch {
    /* 重复摘除或 fiber 失效: 不影响其他订阅 */
  }
}
