/**
 * 测试用假件：cPath、c-memory、LLM 流、临时目录与测试运行时。
 * 不放断言，只提供最小可用的结构面；宿主 ctx 假件在 b4 补入。
 */

import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createAudit,
  type AuditWriter,
  type CPathLike,
  type CMemoryLike,
} from "../src/audit.ts";
import { CallTable } from "../src/calls.ts";
import type { CommandSpecLike } from "../src/command.ts";
import { resolveConfig, type ResolvedConfig } from "../src/config.ts";
import { FingerprintStore } from "../src/fingerprint.ts";
import type { LlmLike, StreamChunkLike, StreamOptions } from "../src/review.ts";
import { createRuntime, type Runtime } from "../src/runtime.ts";
import { SessionObserver } from "../src/sessions.ts";
import type { Reviewer } from "../src/types.ts";

/** 临时目录（每测试一份，自动落在系统 tmp 下）。 */
export function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "auto-approve-test-"));
}

/** 假 `cPath`：`ensure` 建目录并返回 `<root>/<sessionId>`，记住调用次数；`fail` 可让 ensure 抛错。 */
export interface FakeCPath {
  calls: string[];
  ensure(sessionId: string): Promise<string>;
}

export function createFakeCPath(
  root: string,
  options: { fail?: boolean } = {},
): FakeCPath {
  const calls: string[] = [];
  return {
    calls,
    async ensure(sessionId: string): Promise<string> {
      calls.push(sessionId);
      if (options.fail === true) throw new Error("cPath.ensure 失败");
      const dir = join(root, sessionId);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      return dir;
    },
  };
}

/** 假 `c-memory` 写入面：记录 `write` 入参；`fail` 可让 write 抛错。 */
export interface FakeCMemory {
  writes: unknown[];
  write(input: {
    level: "P";
    category: string;
    key: string;
    text: string;
    tags?: readonly string[];
    sessionId?: string;
  }): Promise<unknown>;
}

export function createFakeCMemory(
  options: { fail?: boolean } = {},
): FakeCMemory {
  const writes: unknown[] = [];
  return {
    writes,
    async write(input) {
      if (options.fail === true) throw new Error("cMemory.write 失败");
      writes.push(input);
      return {
        level: input.level,
        category: input.category,
        key: input.key,
        text: input.text,
        updatedAt: Date.now(),
      };
    },
  };
}

/** 假 LLM：按给定片段序列产出流；`calls` 记录每次请求。 */
export interface FakeLlm extends LlmLike {
  calls: StreamOptions[];
}

export function createFakeLlm(
  chunks:
    | readonly StreamChunkLike[]
    | ((options: StreamOptions) => readonly StreamChunkLike[]),
): FakeLlm {
  const calls: StreamOptions[] = [];
  return {
    calls,
    stream(options) {
      calls.push(options);
      const seq = typeof chunks === "function" ? chunks(options) : chunks;
      return (async function* generate() {
        for (const chunk of seq) yield chunk;
      })();
    },
  };
}

/** 一段正常审查回答（文本 + finish）。 */
export function reviewChunks(text: string): StreamChunkLike[] {
  return [
    { type: "text-delta", index: 0, text },
    { type: "finish", reason: { kind: "stop" } },
  ];
}

/** 等待一拍（让 async 写入 / 微任务落地）。 */
export function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** 组装一份测试用运行时（真实 audit + 假 cPath / 可选 cMemory / reviewer）。 */
export function createTestRuntime(
  options: {
    config?: ResolvedConfig;
    reviewer?: Reviewer;
    cPath?: CPathLike | undefined;
    cMemory?: CMemoryLike;
    projectEnabled?: boolean;
    warn?: (message: string) => void;
  } = {},
): {
  runtime: Runtime;
  warnings: string[];
  root: string;
  audit: AuditWriter;
  memory: CMemoryLike | undefined;
} {
  const root = tempDir();
  const warnings: string[] = [];
  const warn = (message: string): void => {
    warnings.push(message);
    options.warn?.(message);
  };
  const config = options.config ?? resolveConfig(undefined);
  // 显式传 `cPath: undefined` 表示「cPath 服务缺席」，据此验证降级路径
  const cPath: CPathLike | undefined =
    "cPath" in options ? options.cPath : createFakeCPath(root);
  const audit = createAudit({
    cPath,
    cMemory: options.cMemory,
    projectEnabled: options.projectEnabled ?? false,
    maxBytes: config.audit.maxBytes,
    warn,
  });
  const runtime = createRuntime({
    config,
    context: {
      config,
      fingerprints: new FingerprintStore(config.fingerprintCapacity),
      audit,
      warn,
      ...(options.reviewer === undefined ? {} : { reviewer: options.reviewer }),
    },
    calls: new CallTable(config.callTableCapacity),
    sessions: new SessionObserver(),
    audit,
    warn,
  });
  return { runtime, warnings, root, audit, memory: options.cMemory };
}

type Listener = (...args: never[]) => unknown;

/** 假宿主：监听器按注册顺序保存，`waterfall` 语义为「第一个不调 next 的胜出」。 */
export interface FakeHost {
  on(event: string, listener: Listener): () => void;
  get(name: string): unknown;
  provide(name: string, value: unknown): void;
  logger(namespace: string): { info(message: string): void };
  /** 服务表（`ctx.get` 的返回源）。 */
  services: Map<string, unknown>;
  /** 已提供出去的服务。 */
  provided: Map<string, unknown>;
  /** 监听器（event → 按注册顺序）。 */
  listeners: Map<string, Listener[]>;
  /** 日志行。 */
  logs: string[];
  /** 触发一条 waterfall 事件（按注册顺序链式调用，逐个 await）。 */
  waterfall(
    event: string,
    payload: unknown,
    fallback: () => unknown,
  ): Promise<unknown>;
  /** 触发一条普通事件（逐监听器调用，收集返回值）。 */
  emit(event: string, ...args: unknown[]): unknown[];
  /** 某事件的监听器数量。 */
  count(event: string): number;
}

/** 造假宿主（服务表初始化为 `services`；`provide` 同时写入 `provided` 与服务表）。 */
export function createFakeHost(
  services: Record<string, unknown> = {},
): FakeHost {
  const listeners = new Map<string, Listener[]>();
  const logs: string[] = [];
  const provided = new Map<string, unknown>();
  const table = new Map<string, unknown>(Object.entries(services));
  const host: FakeHost = {
    on(event, listener) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      return () => {
        const current = listeners.get(event) ?? [];
        const index = current.indexOf(listener);
        if (index >= 0) current.splice(index, 1);
      };
    },
    get(name) {
      return table.get(name);
    },
    provide(name, value) {
      provided.set(name, value);
      table.set(name, value);
    },
    logger() {
      return {
        info(message: string) {
          logs.push(message);
        },
      };
    },
    services: table,
    provided,
    listeners,
    logs,
    async waterfall(event, payload, fallback) {
      const chain = [...(listeners.get(event) ?? [])];
      let index = -1;
      const step = async (): Promise<unknown> => {
        index += 1;
        const listener = chain[index];
        if (listener === undefined) return fallback();
        return await (listener as (...args: unknown[]) => unknown)(
          payload,
          step,
        );
      };
      return await step();
    },
    emit(event, ...args) {
      const out: unknown[] = [];
      for (const listener of [...(listeners.get(event) ?? [])]) {
        out.push((listener as (...a: unknown[]) => unknown)(...args));
      }
      return out;
    },
    count(event) {
      return listeners.get(event)?.length ?? 0;
    },
  };
  return host;
}

/** 假 `cCommand` 服务面：记录登记的声明与选项；返回的 disposer 记录撤销过的命令。 */
export interface FakeCCommand {
  /** 已登记的 `CommandSpecLike` 声明（按登记顺序）。 */
  readonly specs: CommandSpecLike[];
  /** 每次登记时传入的选项（与 `specs` 同序）。 */
  readonly registerOptions: Array<{ readonly ctx?: unknown } | undefined>;
  /** 已调用的 disposer 对应的命令名。 */
  readonly disposed: string[];
  register(
    spec: CommandSpecLike,
    options?: { readonly ctx?: unknown },
  ): () => void;
}

/** 假 `cCommand` 面；`throwOnRegister` 可让 `register` 抛错。 */
export function createFakeCCommand(
  options: { throwOnRegister?: boolean } = {},
): FakeCCommand {
  const specs: CommandSpecLike[] = [];
  const registerOptions: Array<{ readonly ctx?: unknown } | undefined> = [];
  const disposed: string[] = [];
  return {
    specs,
    registerOptions,
    disposed,
    register(spec, registration) {
      if (options.throwOnRegister === true) {
        throw new Error("cCommand.register 失败");
      }
      specs.push(spec);
      registerOptions.push(registration);
      return () => {
        disposed.push(spec.name);
      };
    },
  };
}
