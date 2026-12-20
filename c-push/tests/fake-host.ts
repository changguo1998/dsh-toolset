/**
 * c-push 用例的假面：假 ctx、假 cCascade、假 cSync（`ManualClock`）、假 agent 与假 cCommand。
 *
 * 边界：不起宿主进程、不连 Redis；`ctx.effect` 与 `ctx.get` 的语义按 cordis 4.x 的实现裁剪，
 *   `ManualClock` 直接当假 cSync 的排期面用（拨钟即到期）。
 */
import assert from "node:assert/strict";

import { ManualClock } from "@dsh-toolset/c-sync";
import type {
  CascadeCallback,
  CascadeEventName,
  CascadeKind,
  CCascade,
  SubscribeOptions,
} from "@dsh-toolset/c-cascade";

import { apply } from "../src/index.ts";
import type { PushConfig } from "../src/index.ts";
import type { PushCommandSpec } from "../src/command.ts";
import type { CPush } from "../src/types.ts";

/** 会话事件载荷（只取用例关心的 `type` / `data`）。 */
export interface Emitted {
  readonly type: string;
  readonly data: unknown;
}

/** 造一个 `session/event` 载荷。 */
export function sessionEvent(type: string, data: unknown): Emitted {
  return { type, data };
}

/** 假 cCascade：按事件名记订阅者，`emit` 同步按登记序回调。 */
export class FakeCascade implements CCascade {
  readonly #subs = new Map<string, CascadeCallback[]>();
  /** 已登记过的订阅总数（含已注销的，供断言「摘干净了」）。 */
  registered = 0;

  subscribe(
    event: CascadeEventName,
    _kind: CascadeKind,
    callback: CascadeCallback,
    _options?: SubscribeOptions,
  ): () => void {
    const list = this.#subs.get(event) ?? [];
    list.push(callback);
    this.#subs.set(event, list);
    this.registered += 1;
    let disposed = false;
    return (): void => {
      if (disposed) return;
      disposed = true;
      const current = this.#subs.get(event);
      if (current === undefined) return;
      const index = current.indexOf(callback);
      if (index >= 0) current.splice(index, 1);
      if (current.length === 0) this.#subs.delete(event);
    };
  }

  /** 按登记序同步派发一次事件。 */
  emit(event: CascadeEventName, ...args: unknown[]): void {
    for (const callback of [...(this.#subs.get(event) ?? [])])
      callback(...args);
  }

  /** 当前某事件的订阅条数。 */
  count(event: CascadeEventName): number {
    return (this.#subs.get(event) ?? []).length;
  }

  /** 当前仍在册的订阅条数。 */
  get activeCount(): number {
    let total = 0;
    for (const list of this.#subs.values()) total += list.length;
    return total;
  }
}

/** 从注入消息里抽正文块（用例沿用 `texts` 断言正文透传）。 */
function messageTextOf(message: unknown): string {
  const record =
    message !== null && typeof message === "object"
      ? (message as Record<string, unknown>)
      : undefined;
  const content = record?.["content"];
  if (!Array.isArray(content)) return "";
  let text = "";
  for (const block of content) {
    if (block === null || typeof block !== "object") continue;
    const item = block as Record<string, unknown>;
    if (item["type"] !== "text") continue;
    if (typeof item["text"] === "string") text += item["text"];
  }
  return text;
}

/** 假 agent：记下每次 `followup` 的消息对象（`texts` 由消息内容派生），可指定抛错。 */
export class FakeAgent {
  readonly id: string;
  /** 交给 `followup` 的原始消息对象（按调用序）。 */
  readonly messages: unknown[] = [];
  /** 非 `undefined` 时 `followup` 抛这个错。 */
  throwOnFollowup: unknown = undefined;
  /** 为真时 `followup` 返回一个被拒绝的 Promise。 */
  rejectOnFollowup = false;
  /** `whenIdle` 门控：非 `undefined` 时返回它，用于模拟宿主回合收尾尚未完成。 */
  whenIdleGate: Promise<void> | undefined = undefined;
  /** `whenIdle` 被调用次数（断言等待顺序用）。 */
  whenIdleCalls = 0;

  constructor(id: string) {
    this.id = id;
  }

  /** 收到的正文（从结构型消息的 text 块拼出），旧断言按正文比较。 */
  get texts(): string[] {
    return this.messages.map((message) => messageTextOf(message));
  }

  followup(message: unknown): Promise<void> {
    if (this.throwOnFollowup !== undefined) {
      throw this.throwOnFollowup;
    }
    this.messages.push(message);
    return this.rejectOnFollowup
      ? Promise.reject(new Error("followup 被拒绝"))
      : Promise.resolve();
  }

  /** 模拟宿主 `Agent.whenIdle`：可由用例用 `whenIdleGate` 控制何时空闲。 */
  whenIdle(): Promise<void> {
    this.whenIdleCalls += 1;
    return this.whenIdleGate ?? Promise.resolve();
  }
}

/** 假宿主 agents 面：`get` 与 `list` 两种反查路径都提供。 */
export class FakeAgents {
  readonly entries: readonly FakeAgent[];

  constructor(entries: readonly FakeAgent[]) {
    this.entries = entries;
  }

  get(id: string): FakeAgent | undefined {
    return this.entries.find((entry) => entry.id === id);
  }

  list(): readonly FakeAgent[] {
    return this.entries;
  }
}

/** 假 cCommand：只收声明并允许按名字取回，注销即摘除。 */
export class FakeCommand {
  readonly specs: PushCommandSpec[] = [];
  /** 非空时 `register` 抛这个错。 */
  throwOnRegister: unknown = undefined;

  register(spec: PushCommandSpec): () => void {
    if (this.throwOnRegister !== undefined) throw this.throwOnRegister;
    this.specs.push(spec);
    let disposed = false;
    return (): void => {
      if (disposed) return;
      disposed = true;
      const index = this.specs.indexOf(spec);
      if (index >= 0) this.specs.splice(index, 1);
    };
  }

  find(name = "push"): PushCommandSpec | undefined {
    return this.specs.find((spec) => spec.name === name);
  }
}

/** 假宿主 ctx：`provide` / `get` / `effect` / `on("ready")` 与 logger 出口。 */
export class FakeHost {
  readonly #services = new Map<string, unknown>();
  readonly #effects: Array<() => void> = [];
  readonly #readyHandlers: Array<() => void> = [];
  /** logger 出口收到的告警行。 */
  readonly warnings: string[] = [];

  /** 直接装一个服务（模拟其他包先装配）。 */
  install(name: string, service: unknown): void {
    this.#services.set(name, service);
  }

  /** cordis provide。 */
  provide(name: string, service: unknown): void {
    this.#services.set(name, service);
  }

  /** cordis get。 */
  get<T>(name: string): T | undefined {
    return this.#services.get(name) as T | undefined;
  }

  /** 宿主 logger 工厂。 */
  logger(_scope: string): { info(text: string): void } {
    return {
      info: (text: string): void => {
        this.warnings.push(text);
      },
    };
  }

  /** cordis effect：立即执行回调并登记它返回的注销函数。 */
  effect(execute: () => unknown): () => void {
    const result = execute();
    const dispose =
      typeof result === "function" ? (result as () => void) : (): void => {};
    this.#effects.push(dispose);
    return (): void => {
      const index = this.#effects.indexOf(dispose);
      if (index >= 0) this.#effects.splice(index, 1);
      dispose();
    };
  }

  /** cordis on：本包只用 `ready`。 */
  on(name: string, listener: () => void): () => void {
    if (name !== "ready") return (): void => {};
    this.#readyHandlers.push(listener);
    return (): void => {
      const index = this.#readyHandlers.indexOf(listener);
      if (index >= 0) this.#readyHandlers.splice(index, 1);
    };
  }

  /** 模拟宿主发 `ready`。 */
  ready(): void {
    for (const handler of this.#readyHandlers.splice(0)) handler();
  }

  /** 模拟插件 fiber 卸载：按登记逆序跑 effect 清理。 */
  dispose(): void {
    for (const dispose of this.#effects.splice(0).reverse()) dispose();
  }
}

/** 装配参数：缺省面齐全，传 `false` 表示该面缺省。 */
export interface AppOptions {
  /** 假 cCascade；`false` 表示 cCascade 缺面。 */
  readonly cascade?: FakeCascade | false;
  /** 假 cSync 的排期面（`ManualClock`）；`false` 表示 cSync 缺面。 */
  readonly clock?: ManualClock | false;
  /** 假 agents 面；缺省按 `agent` 造一个 `get` / `list` 都能命中的面。 */
  readonly agents?: FakeAgents | false;
  /** 假 cCommand；`false` 表示 cCommand 缺面。 */
  readonly command?: FakeCommand | false;
  /** 会话对象上是否带 `agent`（缺省带）。 */
  readonly agentOnSession?: boolean;
  /** 装配配置。 */
  readonly config?: PushConfig;
  /** 根会话对象（缺省 `{ id: "s-root" }` 加 agent）。 */
  readonly session?: Record<string, unknown>;
}

/** 装配好的一层用例环境。 */
export interface App {
  readonly host: FakeHost;
  readonly service: CPush;
  readonly cascade: FakeCascade | undefined;
  readonly clock: ManualClock | undefined;
  readonly agent: FakeAgent;
  readonly command: FakeCommand | undefined;
  readonly session: Record<string, unknown>;
  /** 卸载（`apply` 返回的函数）。 */
  readonly dispose: () => void;
  /** 派发根会话的 `turn/start`。 */
  turnStart(session?: Record<string, unknown>): void;
  /** 派发根会话的 `turn/end`；`data` 缺省为 `{ turn: 1 }`（无 `reason`，即正常结束）。 */
  turnEnd(session?: Record<string, unknown>, data?: unknown): void;
}

/** 起一层装配：默认 cCascade / cSync / agents / cCommand 都在。 */
export function makeApp(options: AppOptions = {}): App {
  const host = new FakeHost();
  const cascade =
    options.cascade === false
      ? undefined
      : (options.cascade ?? new FakeCascade());
  const clock =
    options.clock === false
      ? undefined
      : (options.clock ?? new ManualClock(1000));
  const agent = new FakeAgent("s-root");
  const agents =
    options.agents === false
      ? undefined
      : (options.agents ?? new FakeAgents([agent]));
  const command =
    options.command === false
      ? undefined
      : (options.command ?? new FakeCommand());

  if (cascade !== undefined) host.install("cCascade", cascade);
  if (clock !== undefined) host.install("cSync", clock);
  if (agents !== undefined) host.install("agents", agents);
  if (command !== undefined) host.install("cCommand", command);

  const session: Record<string, unknown> = options.session ?? { id: "s-root" };
  if (options.agentOnSession !== false && session["agent"] === undefined) {
    session["agent"] = agent;
  }

  const dispose = apply(host, options.config);
  const service = host.get<CPush>("cPush");
  assert.ok(service !== undefined, "服务面 cPush 未挂载");

  const emit = (
    type: "turn/start" | "turn/end",
    target: Record<string, unknown>,
    data: unknown = { turn: 1 },
  ): void => {
    cascade?.emit(type, target, sessionEvent(type, data));
  };

  return {
    host,
    service,
    cascade,
    clock,
    agent,
    command,
    session,
    dispose,
    turnStart: (target = session): void => emit("turn/start", target),
    turnEnd: (target = session, data = { turn: 1 }): void =>
      emit("turn/end", target, data),
  };
}

/** 造一个子代理会话对象（`header.origin` 与 `delegationDepth` 都标上）。 */
export function subagentSession(id = "s-child"): Record<string, unknown> {
  return { id, header: { origin: "subagent", delegationDepth: 1 } };
}

/** 造一个 side 会话对象（侧边对话，`header.origin === "side"`）：不参与根会话推进。 */
export function sideSession(id = "s-side"): Record<string, unknown> {
  return { id, header: { id, origin: "side" } };
}

/** 冲刷一轮微任务（判定链是异步的，事件派发是同步的）。 */
export async function settle(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

/** 等真实毫秒（只给退回进程内定时器的用例用）。 */
export async function sleep(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}
