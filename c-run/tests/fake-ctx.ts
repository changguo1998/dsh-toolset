/**
 * c-run 用例的假宿主 ctx 与假服务面(不启宿主进程)。
 *
 * 职责: 提供服务面表(`provide` 写入, `get` 读取)、假审批 / 假 cBoundary / 假 cTool / 假
 *   cParse / 假 cPath、告警出口(对象形态或真宿主可调用形态)、`ctx.effect` 记录与故障开关
 *   (缺面 / 注册抛错)。
 * 边界: 只服务本包用例; 不模拟会话历史、不起子进程、不写宿主日志。
 */

import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type {
  BoundaryContext,
  BoundaryRegistration,
  JudgeResult,
} from "@dsh-toolset/c-boundary";
import type { CParse } from "@dsh-toolset/c-parse";
import type { CPath } from "@dsh-toolset/c-path";

import type { ApprovalFace } from "../src/approval.ts";
import type {
  ToolFaceLike,
  ToolHandleLike,
  ToolRegistrationLike,
} from "../src/tool.ts";

/** 假审批服务: 记请求, 按可改裁定回执。 */
export class FakeApproval implements ApprovalFace {
  /** 收到的请求。 */
  readonly requests: Array<{ toolName: string; reason: string }> = [];
  /** 裁定词。 */
  outcome: unknown = "allowed-once";
  /** `true` 时请求抛错。 */
  throwOnRequest = false;

  request(request: { toolName: string; reason: string }): unknown {
    this.requests.push(request);
    if (this.throwOnRequest) throw new Error("fake: 审批请求失败(用例造)");
    return this.outcome;
  }
}

/** 假 cBoundary: 记注册项, 可按执行前语义跑判别。 */
export class FakeBoundary {
  /** 已登记项(按注册序)。 */
  readonly registrations: BoundaryRegistration[] = [];
  /** `true` 时注册抛错。 */
  failRegister = false;

  register(registration: BoundaryRegistration): () => void {
    if (this.failRegister) throw new Error("fake: register 拒绝(用例造)");
    this.registrations.push(registration);
    return () => {
      const index = this.registrations.indexOf(registration);
      if (index >= 0) this.registrations.splice(index, 1);
    };
  }

  /** 按注册序跑判别者, 回首个判定(与执行前链短路口径一致)。 */
  async judge(context: BoundaryContext): Promise<JudgeResult | undefined> {
    for (const registration of [...this.registrations]) {
      const verdict = await registration.callback(context);
      if (verdict !== undefined) return verdict;
    }
    return undefined;
  }
}

/** 假 cTool: 记登记项, 注销即摘除。 */
export class FakeTool implements ToolFaceLike {
  /** 已登记项(按注册序)。 */
  readonly registrations: ToolRegistrationLike[] = [];
  /** `true` 时登记抛错。 */
  failRegister = false;

  register(registration: ToolRegistrationLike): ToolHandleLike {
    if (this.failRegister) throw new Error("fake: register 拒绝(用例造)");
    this.registrations.push(registration);
    return {
      name: registration.name,
      dispose: () => {
        const index = this.registrations.indexOf(registration);
        if (index >= 0) this.registrations.splice(index, 1);
      },
    };
  }
}

/** 假 cParse: `structure` / `detectLanguage` 的返回可改, 记调用入参。 */
export class FakeParse {
  /** `structure` 的返回(按需改)。 */
  structureResult: unknown = {
    language: "shell",
    kind: "commandline",
    nodes: [],
    commands: [],
  };
  /** `true` 时 `structure` 抛错。 */
  structureThrows = false;
  /** `detectLanguage` 的返回语言。 */
  detectedLanguage = "shell";
  /** `detectLanguage` 的返回置信度。 */
  detectedConfidence = 1;
  /** `structure` 收到的入参。 */
  readonly structureCalls: Array<Record<string, unknown>> = [];
  /** `detectLanguage` 收到的入参。 */
  readonly detectCalls: Array<Record<string, unknown>> = [];

  async structure(input: Record<string, unknown>): Promise<unknown> {
    this.structureCalls.push(input);
    if (this.structureThrows) throw new Error("fake: structure 失败(用例造)");
    return this.structureResult;
  }

  async detectLanguage(
    input: Record<string, unknown>,
  ): Promise<{ language: string; confidence: number }> {
    this.detectCalls.push(input);
    return {
      language: this.detectedLanguage,
      confidence: this.detectedConfidence,
    };
  }

  async extractTargets(): Promise<unknown> {
    return { language: "unknown", targets: [] };
  }

  /** 按 `CParse` 结构面用(用例内部转换)。 */
  asCParse(): CParse {
    return this as unknown as CParse;
  }
}

/** 假 cPath: 会话目录落在用例自己的临时根下。 */
export class FakePath implements CPath {
  /** 会话目录根(用例建临时目录)。 */
  readonly root: string;
  /** `ensure` 收到的会话 id。 */
  readonly ensured: string[] = [];
  /** `true` 时 `ensure` 抛错(造不可写)。 */
  failEnsure = false;

  constructor(root: string) {
    this.root = root;
  }

  async resolve(sessionId: string): Promise<string> {
    return join(this.root, sessionId);
  }

  async ensure(sessionId: string): Promise<string> {
    if (this.failEnsure) throw new Error("fake: 会话目录不可写(用例造)");
    this.ensured.push(sessionId);
    const dir = join(this.root, sessionId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  async projectCwd(): Promise<string> {
    return this.root;
  }

  async ensureDir(dir: string): Promise<string> {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  /** 只读列举（本包用例不经过它，回空数组即可）。 */
  async listSessions(): Promise<
    readonly { sessionId: string; dir: string; mtimeMs: number }[]
  > {
    return [];
  }
}

/** 假 ctx 的可选面开关(缺省全部可用)。 */
export interface FakeCtxOptions {
  /** `false` 时不挂审批面。 */
  readonly withApproval?: boolean;
  /** `false` 时不挂 cBoundary。 */
  readonly withBoundary?: boolean;
  /** `false` 时不挂 cTool。 */
  readonly withTool?: boolean;
  /** `false` 时不挂 cParse。 */
  readonly withParse?: boolean;
  /** `false` 时不挂 cPath。 */
  readonly withPath?: boolean;
  /** `false` 时没有 `provide`(造极简 ctx)。 */
  readonly withProvide?: boolean;
  /** `false` 时没有 `get`。 */
  readonly withGet?: boolean;
  /** `false` 时没有 `effect`。 */
  readonly withEffect?: boolean;
  /** `false` 时没有 `logger`。 */
  readonly withLogger?: boolean;
  /** logger 形态(缺省 `object` 旧对象替身)。 */
  readonly loggerMode?: FakeLoggerMode;
  /** 假 cPath 的会话目录根。 */
  readonly sessionRoot?: string;
}

/** 假 logger 形态: 旧对象替身、真宿主可调用 logger 与兜底触发开关。 */
export type FakeLoggerMode =
  | "object"
  | "callable"
  | "callable-factory-throws"
  | "callable-empty-scoped"
  | "throwing"
  | "none";

/** 可调用 logger(真宿主 Cordis `LoggerService` 形态: 函数对象带 `.warn`)。 */
export interface FakeCallableLogger {
  (scope: string): { warn?: (line: string) => void } | undefined;
  warn?: (line: string) => void;
}

/** 宿主 logger 结构面(对象形态或可调用函数对象)。 */
export type FakeLogger = { warn?: (line: string) => void } | FakeCallableLogger;

/** 假宿主 ctx。 */
export class FakeCtx {
  /** 服务面表。 */
  readonly services = new Map<string, unknown>();
  /** 告警出口收到的行(按真宿主 logger 输出补 `[scope] ` 前缀)。 */
  readonly logs: string[] = [];
  /** 可调用 logger 工厂收到的 scope(验证按包名取具名 logger)。 */
  readonly loggerScopes: string[] = [];
  /** `ctx.effect` 收到的撤销函数。 */
  readonly effects: Array<() => void> = [];
  /** 假审批面。 */
  readonly approval: FakeApproval | undefined;
  /** 假 cBoundary。 */
  readonly boundary: FakeBoundary | undefined;
  /** 假 cTool。 */
  readonly tool: FakeTool | undefined;
  /** 假 cParse。 */
  readonly parse: FakeParse | undefined;
  /** 假 cPath。 */
  readonly path: FakePath | undefined;

  /** 告警出口(缺省对象形态; `loggerMode` 可换真宿主可调用形态或兜底开关)。 */
  readonly logger: FakeLogger | undefined;

  constructor(options: FakeCtxOptions = {}) {
    this.approval =
      options.withApproval === false ? undefined : new FakeApproval();
    this.boundary =
      options.withBoundary === false ? undefined : new FakeBoundary();
    this.tool = options.withTool === false ? undefined : new FakeTool();
    this.parse = options.withParse === false ? undefined : new FakeParse();
    this.path =
      options.withPath === false
        ? undefined
        : new FakePath(options.sessionRoot ?? "/tmp/c-run-fake-session");
    if (this.approval !== undefined) {
      this.services.set("approval", this.approval);
    }
    if (this.boundary !== undefined) {
      this.services.set("cBoundary", this.boundary);
    }
    if (this.tool !== undefined) this.services.set("cTool", this.tool);
    if (this.parse !== undefined) this.services.set("cParse", this.parse);
    if (this.path !== undefined) this.services.set("cPath", this.path);

    this.logger =
      options.withLogger === false
        ? undefined
        : makeLogger(this, options.loggerMode ?? "object");
    if (options.withProvide === false) {
      Object.defineProperty(this, "provide", { value: undefined });
    }
    if (options.withGet === false) {
      Object.defineProperty(this, "get", { value: undefined });
    }
    if (options.withEffect === false) {
      Object.defineProperty(this, "effect", { value: undefined });
    }
  }

  /** `ctx.provide`。 */
  provide(name: string, value: unknown): void {
    this.services.set(name, value);
  }

  /** `ctx.get`。 */
  get(name: string): unknown {
    return this.services.get(name);
  }

  /** `ctx.effect`（cordis 语义：立即执行回调，保存其返回值作为撤销函数）。 */
  effect(execute: () => () => void): void {
    this.effects.push(execute());
  }
}

/** 按形态造宿主 logger(`callable` 系模拟真宿主 `ctx.logger(scope)` 与函数对象 `.warn`)。 */
function makeLogger(
  ctx: FakeCtx,
  mode: FakeLoggerMode,
): FakeLogger | undefined {
  if (mode === "none") return undefined;
  const scopedLog =
    (scope: string) =>
    (line: string): void => {
      ctx.logs.push(`[${scope}] ${line}`);
    };
  if (mode === "throwing") {
    return {
      warn: (): void => {
        throw new Error("fake: logger.warn 抛错(用例造)");
      },
    };
  }
  if (mode === "callable") {
    const callable: FakeCallableLogger = (scope) => {
      ctx.loggerScopes.push(scope);
      return { warn: scopedLog(scope) };
    };
    callable.warn = scopedLog("c-run");
    return callable;
  }
  if (mode === "callable-factory-throws") {
    const callable: FakeCallableLogger = () => {
      throw new Error("fake: logger(scope) 抛错(用例造)");
    };
    callable.warn = scopedLog("c-run");
    return callable;
  }
  if (mode === "callable-empty-scoped") {
    const callable: FakeCallableLogger = (scope) => {
      ctx.loggerScopes.push(scope);
      return {};
    };
    callable.warn = scopedLog("c-run");
    return callable;
  }
  return { warn: scopedLog("c-run") };
}
