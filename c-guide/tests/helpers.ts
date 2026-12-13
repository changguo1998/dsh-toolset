/**
 * c-guide 用例公共素材: 假宿主 ctx 与假 cCascade / 假 cMemory / 假 cCommand / 假 agent。
 *
 * 边界: 只服务 `tests/*.test.ts`, 不参与构建产物; 不起宿主进程、不加载真实 cordis,
 *   只按消费侧结构类型(与 `c-guide/src/faces.ts` 同口径)实现最小面。
 */

import { setDeliveryDefer } from "../src/deliver.ts";
import type {
  CascadeCallback,
  CascadeEventName,
  CascadeKind,
  CCascade,
  SubscribeOptions,
} from "@dsh-toolset/c-cascade";

import type { CommandSpecLike } from "../src/command.ts";
import type { HostAgentsLike } from "../src/deliver.ts";
import type { MemoryFaceLike } from "../src/deliver.ts";

/** 假 cCascade: 记订阅、可按事件名触发, 注销幂等。 */
export class FakeCascade implements CCascade {
  readonly subs: Array<{
    readonly event: CascadeEventName;
    readonly kind: CascadeKind;
    readonly callback: CascadeCallback;
    active: boolean;
  }> = [];

  subscribe(
    event: CascadeEventName,
    kind: CascadeKind,
    callback: CascadeCallback,
    _options?: SubscribeOptions,
  ): () => void {
    const sub = { event, kind, callback, active: true };
    this.subs.push(sub);
    return () => {
      if (!sub.active) return;
      sub.active = false;
      const index = this.subs.indexOf(sub);
      if (index >= 0) this.subs.splice(index, 1);
    };
  }

  /** 当前生效的订阅数。 */
  get activeCount(): number {
    return this.subs.filter((sub) => sub.active).length;
  }

  /** 当前生效的事件名。 */
  get events(): readonly CascadeEventName[] {
    return this.subs.filter((sub) => sub.active).map((sub) => sub.event);
  }

  /** 触发一次 notify(按逻辑事件名匹配订阅)。 */
  emit(event: string, ...args: unknown[]): void {
    for (const sub of [...this.subs]) {
      if (!sub.active || sub.event !== event) continue;
      (sub.callback as (...values: unknown[]) => void)(...args);
    }
  }

  /** 触发一次 `session/event`: 只回调订阅了该会话事件名的订阅者。 */
  emitSession(sessionId: string, type: string, data: unknown): void {
    for (const sub of [...this.subs]) {
      if (!sub.active || sub.event !== type) continue;
      (sub.callback as (...values: unknown[]) => void)(
        { id: sessionId },
        { type, data },
      );
    }
  }
}

/** 假 cMemory: 记 `memorize` 的写入。 */
export class FakeMemory implements MemoryFaceLike {
  readonly writes: Array<{ readonly owner: string; readonly text: string }> =
    [];

  async memorize(owner: string, text: string): Promise<void> {
    this.writes.push({ owner, text });
  }

  /** 最近一次写入的正文。 */
  get lastText(): string | undefined {
    return this.writes.at(-1)?.text;
  }
}

/** cMemory 面缺 `memorize` 的畸形版本(用例用)。 */
export const brokenMemory: MemoryFaceLike = {} as MemoryFaceLike;

/** 假 cCommand: 记声明与注销。 */
export class FakeCommand {
  readonly specs: CommandSpecLike[] = [];
  readonly disposed: string[] = [];

  register(spec: CommandSpecLike): () => void {
    this.specs.push(spec);
    return () => {
      this.disposed.push(spec.name);
    };
  }

  /** 取顶层命令声明。 */
  find(name: string): CommandSpecLike | undefined {
    return this.specs.find((spec) => spec.name === name);
  }

  /** 执行 `guide list` 子命令, 返回回执正文。 */
  runList(): string {
    const root = this.find("guide");
    const sub = root?.subcommands?.find((item) => item.name === "list");
    const result = sub?.execute?.({
      path: ["guide", "list"],
      params: {},
      rawInput: "guide list",
      attachments: [],
    });
    if (result === undefined) return "";
    return result.text ?? "";
  }
}

/** 假 agent: 记两个投递方法的调用; `throwOn` 让指定方法抛错。 */
// 用例里把投递改回同步执行: 生产默认推一拍微任务（避开宿主 append 重入守卫）
setDeliveryDefer((task) => {
  task();
});

export class FakeAgent {
  readonly calls: Array<{
    readonly method: "followup" | "steer";
    readonly message: unknown;
  }> = [];

  private readonly throwOn: "followup" | "steer" | undefined;

  constructor(options: { readonly throwOn?: "followup" | "steer" } = {}) {
    this.throwOn = options.throwOn;
  }

  followup(message: unknown): void {
    this.#record("followup", message);
  }

  steer(message: unknown): void {
    this.#record("steer", message);
  }

  /** 投递次数。 */
  get count(): number {
    return this.calls.length;
  }

  /** 某方法的投递正文列表。 */
  textsOf(method: "followup" | "steer"): readonly string[] {
    return this.calls
      .filter((call) => call.method === method)
      .map((call) => textOfMessage(call.message));
  }

  #record(method: "followup" | "steer", message: unknown): void {
    this.calls.push({ method, message });
    if (this.throwOn === method) throw new Error(`agent.${method} 失败`);
  }
}

/** 从宿主 `UserMessage` 结构子集取正文。 */
export function textOfMessage(message: unknown): string {
  if (message === null || typeof message !== "object") return "";
  const content = (message as Record<string, unknown>)["content"];
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      if (block === null || typeof block !== "object") return "";
      const text = (block as Record<string, unknown>)["text"];
      return typeof text === "string" ? text : "";
    })
    .join("");
}

/** 从宿主 `UserMessage` 结构子集取来源标记。 */
export function sourceOfMessage(message: unknown): string | undefined {
  if (message === null || typeof message !== "object") return undefined;
  const source = (message as Record<string, unknown>)["source"];
  if (source === null || typeof source !== "object") return undefined;
  const kind = (source as Record<string, unknown>)["kind"];
  return typeof kind === "string" ? kind : undefined;
}

/** 假代理注册表。 */
export class FakeAgents implements HostAgentsLike {
  readonly agents = new Map<string, FakeAgent>();

  get(sessionId: string): unknown {
    return this.agents.get(sessionId);
  }

  /** 挂一个会话的 agent 并返回它。 */
  attach(sessionId: string, agent = new FakeAgent()): FakeAgent {
    this.agents.set(sessionId, agent);
    return agent;
  }
}

/** 宿主监听记录。 */
export interface FakeHook {
  readonly name: string;
  readonly listener: (...args: unknown[]) => unknown;
  active: boolean;
}

/** 假宿主 ctx: `provide` / `get` / `on` / `effect` 四个面加事件触发。 */
export class FakeCtx {
  readonly services = new Map<string, unknown>();
  readonly hooks: FakeHook[] = [];
  readonly effects: Array<() => void> = [];

  constructor(services: Record<string, unknown> = {}) {
    for (const [name, value] of Object.entries(services)) {
      this.services.set(name, value);
    }
  }

  /** 挂服务面。 */
  provide(name: string, value: unknown): void {
    this.services.set(name, value);
  }

  /** 取服务面。 */
  get<T>(name: string): T | undefined {
    return this.services.get(name) as T | undefined;
  }

  /** 注册宿主监听, 回幂等注销函数。 */
  on(name: string, listener: (...args: unknown[]) => unknown): () => void {
    const hook: FakeHook = { name, listener, active: true };
    this.hooks.push(hook);
    return () => {
      if (!hook.active) return;
      hook.active = false;
      const index = this.hooks.indexOf(hook);
      if (index >= 0) this.hooks.splice(index, 1);
    };
  }

  /** 登记卸载钩子: 立即执行 `execute`, 卸载时跑其返回值。 */
  effect(execute: () => () => void): () => void {
    const run = execute();
    this.effects.push(run);
    return () => {
      const index = this.effects.indexOf(run);
      if (index >= 0) this.effects.splice(index, 1);
      run();
    };
  }

  /** 触发一次宿主事件。 */
  emit(name: string, ...args: unknown[]): void {
    for (const hook of [...this.hooks]) {
      if (!hook.active || hook.name !== name) continue;
      hook.listener(...args);
    }
  }

  /** 触发一次 `session/event`。 */
  emitSession(sessionId: string, type: string, data: unknown): void {
    this.emit("session/event", { id: sessionId }, { type, data });
  }

  /** 当前生效的监听数(按通道名过滤)。 */
  hookCount(name?: string): number {
    return this.hooks.filter(
      (hook) => hook.active && (name === undefined || hook.name === name),
    ).length;
  }

  /** 模拟插件 fiber 卸载: 逆序跑 effect 清理并摘掉残留监听。 */
  dispose(): void {
    for (const run of this.effects.splice(0).reverse()) run();
    for (const hook of this.hooks.splice(0)) hook.active = false;
  }
}

/** 捕获 stderr 输出(断言告警只出现一次)。 */
export interface StderrCapture {
  readonly lines: string[];
  text(): string;
  restore(): void;
}

/** 临时接管 stderr; 调用方记得 `restore()`。 */
export function captureStderr(): StderrCapture {
  const original = process.stderr.write;
  const lines: string[] = [];
  process.stderr.write = ((chunk: unknown) => {
    lines.push(typeof chunk === "string" ? chunk : String(chunk));
    return true;
  }) as typeof process.stderr.write;
  return {
    lines,
    text: () => lines.join(""),
    restore: () => {
      process.stderr.write = original;
    },
  };
}
