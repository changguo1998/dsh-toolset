/**
 * c-flow 用例的假面: 假 ctx、假 cMemory、假 cCascade、假 cPush、假 cGuide、假 cBoundary、
 * 假 cTool、假 cCommand、假 cRun 与两个假宿主可选面。
 *
 * 边界: 不起宿主进程、不连 Redis、不起真子代理; `ctx.effect` / `ctx.get` / `ctx.on("ready")`
 *   的语义按 cordis 4.x 的实现裁剪。假 cMemory 按会话分别存条目并记录写删顺序, 供用例断言
 *   「记录 → 日志 → 节点与元数据」的写次序。
 */

import assert from "node:assert/strict";

import { apply } from "../src/index.ts";
import type {
  CFlow,
  FlowConfig,
  FlowStatus,
  FlowTreeStatus,
} from "../src/types.ts";
import type { FlowCommandSpec } from "../src/commands.ts";
import type {
  MemoryDeleteLike,
  MemoryEntryLike,
  MemoryWriteLike,
} from "../src/store.ts";

/** 记一次写或删的调用（断言写顺序）。 */
export interface MemoryCall {
  /** 动作。 */
  readonly op: "write" | "delete";
  /** 分类。 */
  readonly category: string;
  /** 键。 */
  readonly key: string;
  /** 会话 id（未给时为空串）。 */
  readonly sessionId: string;
}

/** 假 cMemory: 按会话 → 分类 → 键三层存文本, 并记录调用顺序。 */
export class FakeMemory {
  readonly #data = new Map<string, Map<string, Map<string, string>>>();
  /** 写与删的调用顺序。 */
  readonly calls: MemoryCall[] = [];
  /** `memorize` 的调用顺序。 */
  readonly memorizeCalls: Array<{
    readonly owner: string;
    readonly text: string;
  }> = [];
  /** 非 `undefined` 时 `write` 抛这个错。 */
  failOnWrite: unknown = undefined;
  /** 非 `undefined` 时 `memorize` 抛这个错。 */
  failOnMemorize: unknown = undefined;

  #session(sessionId: string): Map<string, Map<string, string>> {
    let categories = this.#data.get(sessionId);
    if (categories === undefined) {
      categories = new Map();
      this.#data.set(sessionId, categories);
    }
    return categories;
  }

  #category(sessionId: string, category: string): Map<string, string> {
    const categories = this.#session(sessionId);
    let bucket = categories.get(category);
    if (bucket === undefined) {
      bucket = new Map();
      categories.set(category, bucket);
    }
    return bucket;
  }

  async read(
    _levels: readonly string[],
    category?: string,
    sessionId?: string,
  ): Promise<readonly MemoryEntryLike[]> {
    const categories = this.#session(sessionId ?? "");
    const names = category === undefined ? [...categories.keys()] : [category];
    const entries: MemoryEntryLike[] = [];
    for (const name of names) {
      for (const [key, text] of categories.get(name) ?? []) {
        entries.push({ category: name, key, text });
      }
    }
    return entries;
  }

  async write(input: MemoryWriteLike): Promise<unknown> {
    if (this.failOnWrite !== undefined) throw this.failOnWrite;
    const sessionId = input.sessionId ?? "";
    this.calls.push({
      op: "write",
      category: input.category,
      key: input.key,
      sessionId,
    });
    this.#category(sessionId, input.category).set(input.key, input.text);
    return { ...input, updatedAt: Date.now() };
  }

  async delete(input: MemoryDeleteLike): Promise<number> {
    const sessionId = input.sessionId ?? "";
    this.calls.push({
      op: "delete",
      category: input.category,
      key: input.key ?? "",
      sessionId,
    });
    const bucket = this.#category(sessionId, input.category);
    if (input.key === undefined) {
      const count = bucket.size;
      bucket.clear();
      return count;
    }
    return bucket.delete(input.key) ? 1 : 0;
  }

  async memorize(owner: string, text: string): Promise<void> {
    if (this.failOnMemorize !== undefined) throw this.failOnMemorize;
    this.memorizeCalls.push({ owner, text });
  }

  /** 某分类全部键（按写入顺序）。 */
  keys(category: string, sessionId?: string): readonly string[] {
    return [
      ...(this.#session(sessionId ?? "").get(category) ?? new Map()).keys(),
    ];
  }

  /** 某分类某个键的正文。 */
  text(category: string, key: string, sessionId?: string): string | undefined {
    return this.#session(sessionId ?? "")
      .get(category)
      ?.get(key);
  }

  /** 某分类全部条目的正文快照（断言「未改动」用）。 */
  snapshot(category: string, sessionId?: string): readonly string[] {
    const bucket = this.#session(sessionId ?? "").get(category);
    return bucket === undefined ? [] : [...bucket.values()];
  }

  /** 最近一次 `memorize` 的正文。 */
  lastChecklist(): string | undefined {
    return this.memorizeCalls.at(-1)?.text;
  }
}

/** 假 cCascade: 按事件名记订阅者, `emit` 同步按登记序回调。 */
export class FakeCascade {
  readonly #subs = new Map<string, Array<(...args: unknown[]) => void>>();
  /** 已登记过的订阅总数（含已注销的）。 */
  registered = 0;

  subscribe(
    event: string,
    _kind: string,
    callback: (...args: unknown[]) => void,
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

  emit(event: string, ...args: unknown[]): void {
    for (const callback of [...(this.#subs.get(event) ?? [])])
      callback(...args);
  }

  count(event: string): number {
    return (this.#subs.get(event) ?? []).length;
  }
}

/** 假 cPush: 记调用并收回合末门闸, 不真的注入心跳。 */
export class FakePush {
  advanceCount = 0;
  pauseCount = 0;
  mode: "automatic" | "paused" = "automatic";
  /** 非 `undefined` 时 `pause` 抛这个错。 */
  throwOnPause: unknown = undefined;
  /** 非 `undefined` 时 `status` 抛这个错。 */
  throwOnStatus: unknown = undefined;
  /** 已登记的回合末门闸（按注册序）。 */
  readonly turnEndGates: Array<() => void | Promise<void>> = [];
  /** 非 `undefined` 时 `registerTurnEndGate` 抛这个错。 */
  throwOnGate: unknown = undefined;

  advance(): void {
    this.advanceCount += 1;
    this.mode = "automatic";
  }

  pause(): void {
    this.pauseCount += 1;
    this.mode = "paused";
    if (this.throwOnPause !== undefined) throw this.throwOnPause;
  }

  status(): { readonly mode: "automatic" | "paused" } {
    if (this.throwOnStatus !== undefined) throw this.throwOnStatus;
    return { mode: this.mode };
  }

  registerTurnEndGate(gate: () => void | Promise<void>): () => void {
    if (this.throwOnGate !== undefined) throw this.throwOnGate;
    this.turnEndGates.push(gate);
    let disposed = false;
    return (): void => {
      if (disposed) return;
      disposed = true;
      const index = this.turnEndGates.indexOf(gate);
      if (index >= 0) this.turnEndGates.splice(index, 1);
    };
  }

  /** 模拟 c-push 回合末门闸等待: 按注册序逐个 `await`。 */
  async waitTurnEndGates(): Promise<void> {
    for (const gate of [...this.turnEndGates]) await gate();
  }
}

/** 假宿主 `ctx.agents` 面: 按会话 id 取活 agent（`get`）。 */
export class FakeAgents {
  readonly #byId = new Map<string, unknown>();

  /** 登记某会话的活 agent。 */
  bind(sessionId: string, agent: unknown): void {
    this.#byId.set(sessionId, agent);
  }

  get(id: string): unknown {
    return this.#byId.get(id);
  }
}

/** 假 cGuide 的规则记录。 */
export interface FakeGuideRule {
  readonly id: string;
  readonly match: string | readonly string[];
  readonly nodes: readonly string[];
  readonly text: string;
  readonly delivery?: string;
  readonly timesPerTurn?: number;
  /** 已摘掉。 */
  disposed: boolean;
}

/** 假 cGuide: 记规则并允许按 id 取回, 注销即标 `disposed`。 */
export class FakeGuide {
  readonly rules: FakeGuideRule[] = [];
  /** 非 `undefined` 时 `register` 抛这个错。 */
  throwOnRegister: unknown = undefined;

  register(rule: {
    readonly id: string;
    readonly match: string | readonly string[];
    readonly nodes: readonly string[];
    readonly text: string;
    readonly delivery?: string;
    readonly timesPerTurn?: number;
  }): { readonly id: string; dispose(): void } {
    if (this.throwOnRegister !== undefined) throw this.throwOnRegister;
    const record: FakeGuideRule = {
      ...rule,
      ...(rule.delivery === undefined ? {} : { delivery: rule.delivery }),
      ...(rule.timesPerTurn === undefined
        ? {}
        : { timesPerTurn: rule.timesPerTurn }),
      disposed: false,
    };
    this.rules.push(record);
    return {
      id: rule.id,
      dispose: (): void => {
        record.disposed = true;
      },
    };
  }

  /** 仍在册的规则。 */
  active(): readonly FakeGuideRule[] {
    return this.rules.filter((rule) => !rule.disposed);
  }
}

/** 假 cBoundary: 记注册项, 并提供按工具名触发判别的入口。 */
export class FakeBoundary {
  readonly registrations: Array<{
    readonly id: string;
    readonly use?: string;
    readonly stage: string;
    readonly callback: (context: {
      readonly stage: string;
      readonly toolName: string;
      readonly arguments?: unknown;
      readonly sessionId?: string;
    }) => unknown;
    disposed: boolean;
  }> = [];
  /** 非 `undefined` 时 `register` 抛这个错。 */
  throwOnRegister: unknown = undefined;

  register(registration: {
    readonly id: string;
    readonly use?: string;
    readonly stage: string;
    readonly callback: (context: {
      readonly stage: string;
      readonly toolName: string;
      readonly arguments?: unknown;
      readonly sessionId?: string;
    }) => unknown;
  }): () => void {
    if (this.throwOnRegister !== undefined) throw this.throwOnRegister;
    const record = { ...registration, disposed: false };
    this.registrations.push(record);
    return (): void => {
      record.disposed = true;
    };
  }

  /** 取本包注册的阶段门禁项。 */
  gate():
    | {
        readonly id: string;
        readonly stage: string;
        readonly callback: (context: {
          readonly stage: string;
          readonly toolName: string;
          readonly arguments?: unknown;
          readonly sessionId?: string;
        }) => unknown;
      }
    | undefined {
    return this.registrations.find((item) => item.id === "c-flow:stage");
  }

  /** 模拟宿主在工具执行前问一次判别。 */
  async judge(
    toolName: string,
    args: unknown,
    sessionId?: string,
  ): Promise<unknown> {
    const gate = this.gate();
    if (gate === undefined) return undefined;
    return await gate.callback({
      stage: "pre-execute",
      toolName,
      arguments: args,
      ...(sessionId === undefined ? {} : { sessionId }),
    });
  }
}

/** 假 cTool: 收工具声明并按名取回, 注销即摘除。 */
export class FakeTool {
  readonly specs: Array<{
    readonly name: string;
    readonly description: string;
    readonly parameters: unknown;
    readonly execute: (
      input: unknown,
      context?: { readonly sessionId?: string | undefined },
    ) => Promise<unknown>;
    readonly source?: string;
  }> = [];
  /** 非 `undefined` 时 `register` 抛这个错。 */
  throwOnRegister: unknown = undefined;

  register(spec: FakeTool["specs"][number]): {
    readonly name: string;
    dispose(): void;
  } {
    if (this.throwOnRegister !== undefined) throw this.throwOnRegister;
    this.specs.push(spec);
    let disposed = false;
    return {
      name: spec.name,
      dispose: (): void => {
        if (disposed) return;
        disposed = true;
        const index = this.specs.indexOf(spec);
        if (index >= 0) this.specs.splice(index, 1);
      },
    };
  }

  find(name: string): FakeTool["specs"][number] | undefined {
    return this.specs.find((spec) => spec.name === name);
  }

  /** 调一次工具（模拟宿主派发）。 */
  async call(
    name: string,
    input: unknown,
    sessionId?: string,
  ): Promise<unknown> {
    const spec = this.find(name);
    assert.ok(spec !== undefined, `工具 ${name} 未登记`);
    return await spec.execute(
      input,
      sessionId === undefined ? undefined : { sessionId },
    );
  }
}

/** 假 cCommand: 收命令声明并按名取回, 注销即摘除。 */
export class FakeCommand {
  readonly specs: FlowCommandSpec[] = [];
  /** 非 `undefined` 时 `register` 抛这个错。 */
  throwOnRegister: unknown = undefined;

  register(spec: FlowCommandSpec): () => void {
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

  find(name: string): FlowCommandSpec | undefined {
    return this.specs.find((spec) => spec.name === name);
  }

  /** 调一次命令（`path` 为子命令路径, 缺省空数组; `sessionId` 模拟 c-command 透传）。 */
  async call(
    name: string,
    params: Readonly<Record<string, string | number | boolean>> = {},
    path: readonly string[] = [],
    sessionId?: string,
  ): Promise<unknown> {
    const spec = this.find(name);
    assert.ok(spec !== undefined, `命令 ${name} 未登记`);
    let target = spec;
    for (const segment of path) {
      const child = target.subcommands?.find((item) => item.name === segment);
      assert.ok(child !== undefined, `命令 ${name} 没有子命令 ${segment}`);
      target = child;
    }
    assert.ok(target.execute !== undefined, `命令 ${name} 没有执行回调`);
    return await target.execute({
      path,
      params,
      ...(sessionId === undefined ? {} : { sessionId }),
    });
  }
}

/** 一次假执行。 */
export interface FakeRunCall {
  /** 脚本正文。 */
  readonly script: string;
  /** 显式指定的解释器（断言 bash 用）。 */
  readonly language?: string;
  /** 审批方式（断言 `never` 用）。 */
  readonly approval?: string;
  /** 超时（毫秒）。 */
  readonly timeoutMs?: number;
}

/** 假 cRun: 按脚本片段匹配预设结果, 记下全部入参。 */
export class FakeRun {
  readonly calls: FakeRunCall[] = [];
  readonly #targets: Array<{
    readonly match: string;
    readonly result?: {
      readonly stdout: string;
      readonly stderr: string;
      readonly code: number;
      readonly timedOut?: boolean;
    };
    readonly error?: unknown;
  }> = [];
  /** 缺省结果（没有匹配项时用它）。 */
  defaultResult: {
    readonly stdout: string;
    readonly stderr: string;
    readonly code: number;
  } = { stdout: "", stderr: "", code: 0 };

  /** 给含 `match` 的脚本预设一次结果。 */
  setResult(
    match: string,
    result: {
      readonly stdout?: string;
      readonly stderr?: string;
      readonly code?: number;
      readonly timedOut?: boolean;
    },
  ): void {
    this.#targets.push({
      match,
      result: {
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
        code: result.code ?? 0,
        ...(result.timedOut === undefined ? {} : { timedOut: result.timedOut }),
      },
    });
  }

  /** 给含 `match` 的脚本预设一次抛错。 */
  setError(match: string, error: unknown): void {
    this.#targets.push({ match, error });
  }

  async exec(input: {
    readonly script: string;
    readonly language?: string;
    readonly approval?: "never" | "ask";
    readonly timeoutMs?: number;
  }): Promise<{
    readonly stdout: string;
    readonly stderr: string;
    readonly code: number;
    readonly timedOut?: boolean;
  }> {
    this.calls.push({
      script: input.script,
      ...(input.language === undefined ? {} : { language: input.language }),
      ...(input.approval === undefined ? {} : { approval: input.approval }),
      ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
    });
    const target = this.#targets.find((item) =>
      input.script.includes(item.match),
    );
    if (target?.error !== undefined) throw target.error;
    if (target?.result !== undefined) return target.result;
    return this.defaultResult;
  }
}

/** 一次假子代理拉起。 */
export interface FakeActivation {
  /** 入参。 */
  readonly input: unknown;
}

/** 假 subagents 面: 记入参并按预置文本返回。 */
export class FakeSubagents {
  readonly activations: FakeActivation[] = [];
  /** 回执文本（`awaitActivation` 会拼进去）。 */
  text = "通过";
  /** 非 `undefined` 时 `startActivation` 抛这个错。 */
  throwOnStart: unknown = undefined;
  /** 非 `undefined` 时用它代替 `{ text }` 作回执（模拟宿主 `SubagentResult` 形态）。 */
  resultShape: unknown = undefined;

  startActivation(input: unknown): unknown {
    this.activations.push({ input });
    if (this.throwOnStart !== undefined) throw this.throwOnStart;
    return Promise.resolve(
      this.resultShape === undefined
        ? { text: this.text }
        : { result: Promise.resolve(this.resultShape) },
    );
  }
}

/** 一次假 workflow 运行。 */
export interface FakeWorkflowRun {
  /** 入参。 */
  readonly input: unknown;
  /** 已释放。 */
  disposed: boolean;
}

/** 假 workflowEngine 面: 记入参, `result` 按宿主 `WorkflowResult` 形态给结论, `dispose` 可断言。 */
export class FakeWorkflow {
  readonly runs: FakeWorkflowRun[] = [];
  /** 宿主 `WorkflowResult.value`（脚本返回值）。 */
  value: unknown = "完成";
  /** 是否在结果对象上带 `value` 字段（`false` 模拟无 `value` 的旧假面, 成功摘要回落 `text`）。 */
  withValue = true;
  /** 宿主 `WorkflowResult.stopReason`（可配 `error` / `cancelled`）。 */
  stopReason: "completed" | "cancelled" | "error" = "completed";
  /** 宿主 `WorkflowResult.error`（非 `completed` 时的失败说明, 缺省不带该字段）。 */
  error: string | undefined = undefined;
  /** 回执文本（结果带 `text` 字段时由 `awaitActivation` 读出; 用于无 `value` 或失败兜底）。 */
  text: string | undefined = undefined;
  /** 非 `undefined` 时 `start` 抛这个错。 */
  throwOnStart: unknown = undefined;

  start(input: unknown): unknown {
    if (this.throwOnStart !== undefined) throw this.throwOnStart;
    const run: FakeWorkflowRun = { input, disposed: false };
    this.runs.push(run);
    const result: Record<string, unknown> = {
      stopReason: this.stopReason,
      ...(this.withValue ? { value: this.value } : {}),
      ...(this.error === undefined ? {} : { error: this.error }),
      ...(this.text === undefined ? {} : { text: this.text }),
    };
    return {
      id: `wf-${this.runs.length}`,
      result: Promise.resolve(result),
      dispose: (): void => {
        run.disposed = true;
      },
    };
  }
}

/** 假宿主 ctx: `provide` / `get` / `effect` / `on("ready")` 与 logger 出口。 */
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

  /** cordis effect: 立即执行回调并登记它返回的注销函数。 */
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

  /** cordis on: 本包只用 `ready`。 */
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

  /** 模拟插件 fiber 卸载: 按登记逆序跑 effect 清理。 */
  dispose(): void {
    for (const dispose of this.#effects.splice(0).reverse()) dispose();
  }
}

/** 装配参数: 缺省面齐全, 传 `false` 表示该面缺省。 */
export interface AppOptions {
  /** 假 cMemory；`false` 表示缺面。 */
  readonly memory?: FakeMemory | false;
  /** 假 cCascade；`false` 表示缺面。 */
  readonly cascade?: FakeCascade | false;
  /** 假 cPush；`false` 表示缺面。 */
  readonly push?: FakePush | false;
  /** 假 cGuide；`false` 表示缺面。 */
  readonly guide?: FakeGuide | false;
  /** 假 cRun；`false` 表示缺面。 */
  readonly run?: FakeRun | false;
  /** 假 cBoundary；`false` 表示缺面。 */
  readonly boundary?: FakeBoundary | false;
  /** 假 cTool；`false` 表示缺面。 */
  readonly tool?: FakeTool | false;
  /** 假 cCommand；`false` 表示缺面。 */
  readonly command?: FakeCommand | false;
  /** 假 subagents；`false` 表示缺面。 */
  readonly subagents?: FakeSubagents | false;
  /** 假 workflowEngine；`false` 表示缺面。 */
  readonly workflow?: FakeWorkflow | false;
  /** 假宿主 `agents` 面（取父 agent 的回退入口）；`false` 表示缺面。 */
  readonly agents?: FakeAgents | false;
  /** 装配配置。 */
  readonly config?: FlowConfig;
  /** 根会话对象（缺省 `{ id: "s-root" }` 加 agent）。 */
  readonly session?: Record<string, unknown>;
  /** 会话对象上是否带 `agent`（缺省带）。 */
  readonly agentOnSession?: boolean;
}

/** 装配好的一层用例环境。 */
export interface App {
  readonly host: FakeHost;
  readonly service: CFlow;
  readonly memory: FakeMemory | undefined;
  readonly cascade: FakeCascade | undefined;
  readonly push: FakePush | undefined;
  readonly guide: FakeGuide | undefined;
  readonly run: FakeRun | undefined;
  readonly boundary: FakeBoundary | undefined;
  readonly tool: FakeTool | undefined;
  readonly command: FakeCommand | undefined;
  readonly subagents: FakeSubagents | undefined;
  readonly workflow: FakeWorkflow | undefined;
  readonly agents: FakeAgents | undefined;
  readonly session: Record<string, unknown>;
  /** 会话 id（`s-root`）。 */
  readonly sessionId: string;
  /** 卸载（`apply` 返回的函数）。 */
  readonly dispose: () => void;
  /** 派发根会话的 `turn/end`。 */
  turnEnd(target?: Record<string, unknown>): void;
}

/** 假 agent（只作 `session.agent`, 本包只透传）。 */
export const FAKE_AGENT = { name: "root-agent" };

/** 起一层装配: 默认八面齐全。 */
export function makeApp(options: AppOptions = {}): App {
  const host = new FakeHost();
  const memory =
    options.memory === false ? undefined : (options.memory ?? new FakeMemory());
  const cascade =
    options.cascade === false
      ? undefined
      : (options.cascade ?? new FakeCascade());
  const push =
    options.push === false ? undefined : (options.push ?? new FakePush());
  const guide =
    options.guide === false ? undefined : (options.guide ?? new FakeGuide());
  const run =
    options.run === false ? undefined : (options.run ?? new FakeRun());
  const boundary =
    options.boundary === false
      ? undefined
      : (options.boundary ?? new FakeBoundary());
  const tool =
    options.tool === false ? undefined : (options.tool ?? new FakeTool());
  const command =
    options.command === false
      ? undefined
      : (options.command ?? new FakeCommand());
  const subagents =
    options.subagents === false
      ? undefined
      : (options.subagents ?? new FakeSubagents());
  const workflow =
    options.workflow === false
      ? undefined
      : (options.workflow ?? new FakeWorkflow());
  const agents =
    options.agents === false ? undefined : (options.agents ?? new FakeAgents());

  if (memory !== undefined) host.install("cMemory", memory);
  if (cascade !== undefined) host.install("cCascade", cascade);
  if (push !== undefined) host.install("cPush", push);
  if (guide !== undefined) host.install("cGuide", guide);
  if (run !== undefined) host.install("cRun", run);
  if (boundary !== undefined) host.install("cBoundary", boundary);
  if (tool !== undefined) host.install("cTool", tool);
  if (command !== undefined) host.install("cCommand", command);
  if (subagents !== undefined) host.install("subagents", subagents);
  if (workflow !== undefined) host.install("workflowEngine", workflow);

  const session: Record<string, unknown> = options.session ?? { id: "s-root" };
  if (options.agentOnSession !== false && session["agent"] === undefined) {
    session["agent"] = FAKE_AGENT;
  }
  if (agents !== undefined) {
    agents.bind(
      String(session["id"] ?? "s-root"),
      session["agent"] ?? FAKE_AGENT,
    );
    host.install("agents", agents);
  }

  const disposePlugin = apply(host, options.config);
  const service = host.get<CFlow>("cFlow");
  assert.ok(service !== undefined, "服务面 cFlow 未挂载");

  const turnEnd = (target: Record<string, unknown> = session): void => {
    cascade?.emit("turn/end", target, { type: "turn/end", data: { turn: 1 } });
  };

  return {
    host,
    service,
    memory,
    cascade,
    push,
    guide,
    run,
    boundary,
    tool,
    command,
    subagents,
    workflow,
    agents,
    session,
    sessionId: String(session["id"] ?? "s-root"),
    dispose: disposePlugin,
    turnEnd,
  };
}

/**
 * 起根: 经 `c_flow_run new` 建自由根（唯一建根入口, 建完即暂停推进）。
 *
 * 用例里建树一律走它, 再按需 `app.service.decompose(...)` 分解。
 */
export async function newRoot(
  app: App,
  goal = "总目标",
  sessionId = app.sessionId,
): Promise<void> {
  await app.tool?.call("c_flow_run", { action: "new", goal }, sessionId);
}

/** 开推进: 经 `c_flow_run continue` 把推进状态切到自动（建根后默认暂停）。 */
export async function continueFlow(
  app: App,
  sessionId = app.sessionId,
): Promise<void> {
  await app.tool?.call("c_flow_run", { action: "continue" }, sessionId);
}

/** 造一个子代理会话对象（`header.origin` 与 `delegationDepth` 都标上）。 */
export function subagentSession(id = "s-child"): Record<string, unknown> {
  return { id, header: { origin: "subagent", delegationDepth: 1 } };
}

/** 造一个 side 会话对象（`header.origin: "side"`）。 */
export function sideSession(id = "s-side"): Record<string, unknown> {
  return { id, header: { origin: "side" } };
}

/** 造一个 rewind 会话对象（`header.origin: "rewind"`, 仍是普通会话）。 */
export function rewindSession(id = "s-rewind"): Record<string, unknown> {
  return { id, header: { origin: "rewind" } };
}

/** 冲刷一轮微任务。 */
export async function settle(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

/** 等真实毫秒。 */
export async function sleep(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** 轮询等一个条件成立（推进任务是异步的）。 */
export async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 2000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await sleep(5);
  }
  throw new Error("c-flow 用例: 等待条件超时");
}

/** 取 status 回执里的活跃树（用例断言用; 无活跃树时抛错, 让用例立刻失败）。 */
export function activeTree(status: {
  readonly trees: readonly FlowTreeStatus[];
}): FlowTreeStatus {
  const found = status.trees.find((tree) => tree.active);
  if (found === undefined) throw new Error("用例: status 回执里没有活跃树");
  return found;
}

/** status 回执是否表示活跃树已全部完成（`pending` 为空）。 */
export function isAllDone(status: FlowStatus): boolean {
  return status.pending.length === 0;
}
