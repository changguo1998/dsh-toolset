/**
 * c-guide 的两个投递方向: 一次性经宿主 agent 的 followup / steer, 持久经 c-memory 保持位。
 *
 * 职责: 取会话的 agent 实例并投递一条 user 消息; 维护 `retain` 规则集合, 按命中序拼接正文
 * 后整篇重写 c-memory 的保持位; 投递异常一律收敛为告警一次, 不抛回事件回调。
 * 边界: 不判定命中、不去重(在 c-guide/src/match.ts 与 dedupe.ts); 不渲染保持位快照(c-memory 负责)。
 * 消息形状: 宿主 `UserMessage` 的结构子集 —— `role: "user"` 加文本块, `source.kind` 写
 *   `c-guide:<规则 id>`(PLAN.md 第 2 节「投递通道」第 1 条)。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.11 落地要点 3。
 */

import { randomUUID } from "node:crypto";

import { describeError } from "./faces.ts";
import type { WarnOnce } from "./faces.ts";
import { RETAIN_OWNER } from "./types.ts";
import type { GuideDelivery } from "./types.ts";

/**
 * 默认的「延后一拍」执行器: 微任务。
 *
 * 宿主在发布 append 期间禁止再 append，而命中回调就在该发布过程中执行，所以默认投递必须
 * 推到当前发布之后；用例用 `setDeliveryDefer` 换成同步执行器以便断言。
 */
let defaultDefer: (run: () => void) => void = (run) => {
  queueMicrotask(run);
};

/** 替换默认延后执行器（用例注入同步执行器用；生产不调用）。 */
export function setDeliveryDefer(run: (task: () => void) => void): void {
  defaultDefer = run;
}

/** 宿主 agent 实例(结构面): 一次性投递的两个方法。 */
export interface HostAgentLike {
  followup?(message: unknown): unknown;
  steer?(message: unknown): unknown;
}

/** 宿主代理注册表(`ctx.get("agents")` 的最小面)。 */
export interface HostAgentsLike {
  get?(sessionId: string): unknown;
}

/** c-memory 服务面的消费侧结构类型。 */
export interface MemoryFaceLike {
  memorize(owner: string, text: string): unknown;
}

/** 投递段依赖。 */
export interface DelivererOptions {
  readonly agents: HostAgentsLike | undefined;
  readonly memory: MemoryFaceLike | undefined;
  readonly textMaxChars: number;
  readonly warn: WarnOnce;
  /**
   * 把投递推迟到「当前发布结束之后」的执行器。
   *
   * 宿主在发布 append 期间禁止再 append（`session append cannot reenter while another
   * append is being published`），而 c-guide 的命中回调正是在一次 append 的发布过程中跑的，
   * 所以实际投递必须延后一拍（微任务），否则 steer / followup 双双被拒。
   */
  readonly defer?: ((run: () => void) => void) | undefined;
}

/** 一次投递的入参。 */
export interface DeliverInput {
  readonly ruleId: string;
  readonly delivery: GuideDelivery;
  readonly text: string;
  readonly sessionId: string | undefined;
}

/** 投递器: 一次性方向与持久方向共用一个实例。 */
export class Deliverer {
  readonly #options: DelivererOptions;
  /** `retain` 规则集合: 规则 id → 正文, 按首次命中序(重写同一规则不改序)。 */
  readonly #retained = new Map<string, string>();

  constructor(options: DelivererOptions) {
    this.#options = options;
  }

  /** 一次性方向: 取 agent 实例后按通道回落投递（steer ↔ followup → 保持位清单）。 */
  deliverOnce(input: DeliverInput): void {
    const { warn } = this.#options;
    const { sessionId, delivery, ruleId, text } = input;
    if (sessionId === undefined) {
      warn("agent:no-session", "事件未带会话 id, 一次性投递跳过");
      return;
    }
    const agents = this.#options.agents;
    if (agents === undefined || typeof agents.get !== "function") {
      warn("agents", 'ctx.get("agents") 不可用, 一次性投递跳过');
      return;
    }
    let agent: unknown;
    try {
      agent = agents.get(sessionId);
    } catch (error) {
      warn(
        `agent:get:${sessionId}`,
        `取会话 ${sessionId} 的 agent 失败, 一次性投递跳过: ${describeError(error)}`,
      );
      return;
    }
    if (agent === undefined || agent === null) {
      warn(
        `agent:${sessionId}`,
        `会话 ${sessionId} 没有可用 agent, 一次性投递跳过`,
      );
      return;
    }
    const message = buildMessage(ruleId, text);
    // 宿主禁止在 append 发布期间再 append: 命中回调就发生在发布过程中, 故投递推迟一拍。
    // 一次性提示丢了模型与用户都看不到（真机表现为「没看到有新信息」只有一条告警）。
    const defer = this.#options.defer ?? defaultDefer;
    defer(() => {
      this.#deliverNow(agent, message, delivery, ruleId, text);
    });
  }

  /** 真正执行投递: 通道回落 + 保持位兜底（在 append 发布结束之后调用）。 */
  #deliverNow(
    agent: unknown,
    message: unknown,
    delivery: GuideDelivery,
    ruleId: string,
    text: string,
  ): void {
    const { warn } = this.#options;
    const order: readonly ("steer" | "followup")[] =
      delivery === "steer" ? ["steer", "followup"] : ["followup", "steer"];
    const failures: string[] = [];
    for (const channel of order) {
      const method = (agent as Record<string, unknown>)[channel];
      if (typeof method !== "function") {
        failures.push(`${channel}=缺失`);
        continue;
      }
      try {
        const result = (method as (arg: unknown) => unknown).call(
          agent,
          message,
        );
        if (isThenable(result)) {
          void Promise.resolve(result).catch((error: unknown) => {
            // 异步失败已经错过同步回落窗口: 补写保持位清单兜底
            warn(
              `deliver:${channel}`,
              `agent.${channel} 异步异常, 已回落到保持位清单: ${describeError(error)}`,
            );
            this.retain(`fallback:${ruleId}`, text);
          });
        }
        if (failures.length > 0) {
          warn(
            `deliver-fallback:${channel}`,
            `agent.${channel} 投递成功（${failures.join(", ")} 已跳过）`,
          );
        }
        return;
      } catch (error) {
        failures.push(`${channel}=${describeError(error)}`);
      }
    }
    // 两个通道都不行: 落到保持位清单（用户与模型下一轮仍能看到）
    warn(
      `deliver:${delivery}`,
      `agent.${delivery} 投递失败（${failures.join(", ")}），已回落到保持位清单`,
    );
    this.retain(`fallback:${ruleId}`, text);
  }

  /** 持久方向: 登记该规则的正文并整篇重写保持位。 */
  retain(ruleId: string, text: string): void {
    this.#retained.set(ruleId, text);
    this.#writeRetain();
  }

  /** 规则注销: 从集合摘除并按剩余集合重算(集合空时写空串撤销)。 */
  release(ruleId: string): void {
    if (!this.#retained.delete(ruleId)) return;
    this.#writeRetain();
  }

  /** 卸载: 清空集合并撤销保持位(幂等)。 */
  clear(): void {
    if (this.#retained.size === 0) return;
    this.#retained.clear();
    this.#writeRetain();
  }

  /** 当前保持位正文(观测面, 用例用)。 */
  get retainText(): string {
    return this.#composeRetainText();
  }

  /** 拼接正文: 按命中序空行分隔, 整篇按 `textMaxChars` 截断。 */
  #composeRetainText(): string {
    const joined = [...this.#retained.values()].join("\n\n");
    const max = this.#options.textMaxChars;
    return joined.length > max ? joined.slice(0, max) : joined;
  }

  /** 写保持位; 缺面或抛错只告警一次。 */
  #writeRetain(): void {
    const { memory, warn } = this.#options;
    if (memory === undefined || typeof memory.memorize !== "function") {
      warn("memory", 'ctx.get("cMemory") 不可用, 保持位投递跳过');
      return;
    }
    try {
      const result = memory.memorize(RETAIN_OWNER, this.#composeRetainText());
      if (isThenable(result)) {
        void Promise.resolve(result).catch((error: unknown) => {
          warn(
            "retain:write",
            `cMemory.memorize 异步异常, 已隔离: ${describeError(error)}`,
          );
        });
      }
    } catch (error) {
      warn(
        "retain:write",
        `cMemory.memorize 写入失败, 已隔离: ${describeError(error)}`,
      );
    }
  }
}

/** 构造宿主 `UserMessage` 的结构子集。 */
function buildMessage(ruleId: string, text: string): unknown {
  return {
    id: randomUUID(),
    role: "user",
    content: [{ type: "text", text }],
    source: { kind: `c-guide:${ruleId}` },
  };
}

/** 是否 thenable(`memorize` 与 agent 投递都可能回 Promise)。 */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  if (value === null) return false;
  if (typeof value !== "object" && typeof value !== "function") return false;
  return typeof (value as { then?: unknown }).then === "function";
}
