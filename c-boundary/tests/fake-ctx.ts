/**
 * c-boundary 用例的假宿主 ctx（不启宿主进程）。
 *
 * 职责: 记录 `ctx.on` 订阅（含 prepend 顺序）、按 waterfall 语义派发钩子（`next` 串链）、
 *   提供 `provide` / `get` / `logger`（对象形态或真宿主可调用形态）与一个可配置结果的假审批服务。
 * 边界: 只服务本包用例; 不模拟会话、不落盘。
 */

/** 一条订阅记录。 */
export interface FakeHandlerEntry {
  /** 监听器。 */
  handler: (...args: unknown[]) => unknown;
  /** 是否置前注册。 */
  prepend: boolean;
}

/** 假审批服务（`ctx.approval` 结构面）。 */
export interface FakeApprovalService {
  request(request: Record<string, unknown>): unknown;
}

/** 假 logger 形态: 旧对象替身、真宿主可调用 logger 与兜底触发开关。 */
export type FakeLoggerMode =
  | "object"
  | "callable"
  | "callable-factory-throws"
  | "callable-empty-scoped"
  | "throwing"
  | "none";

/** 可调用 logger（真宿主 Cordis `LoggerService` 形态: 函数对象带 `.warn`）。 */
export interface FakeCallableLogger {
  (scope: string): { warn?: (line: string) => void } | undefined;
  warn?: (line: string) => void;
}

/** 宿主 logger 结构面（对象形态或可调用函数对象）。 */
export type FakeLogger = { warn?: (line: string) => void } | FakeCallableLogger;

/** 假宿主 ctx 的构造开关。 */
export interface FakeCtxOptions {
  /** `false` 时不挂 `ctx.on`（造缺面）。 */
  readonly withOn?: boolean;
  /** logger 形态（缺省 `object` 旧对象替身）。 */
  readonly loggerMode?: FakeLoggerMode;
}

/** 假宿主 ctx。 */
export class FakeCtx {
  /** 事件 → 监听器（置前注册的排在同事件最前）。 */
  readonly handlers = new Map<string, FakeHandlerEntry[]>();
  /** 服务面表（`provide` 写入, `get` 读取）。 */
  readonly services = new Map<string, unknown>();
  /** `logger.warn` / `logger(scope).warn` 收到的行（按真宿主输出补 `[scope] ` 前缀）。 */
  readonly logs: string[] = [];
  /** 可调用 logger 工厂收到的 scope（验证按包名取具名 logger）。 */
  readonly loggerScopes: string[] = [];
  /** 假审批服务收到的请求。 */
  readonly approvalRequests: Array<Record<string, unknown>> = [];
  /** 假审批服务的裁定。 */
  approvalOutcome = "allowed-once";
  /** 订阅这些事件时抛错（造缺面用）。 */
  readonly failOn = new Set<string>();
  /** 告警出口（缺省对象形态；`loggerMode` 可换真宿主可调用形态或兜底开关）。 */
  readonly logger: FakeLogger | undefined;

  constructor(options: FakeCtxOptions = {}) {
    const withOn = options.withOn !== false;
    if (!withOn) {
      // 极简 ctx: 没有 on, 用于验证缺面姿态
      Object.defineProperty(this, "on", { value: undefined });
    }
    this.logger = makeLogger(this, options.loggerMode ?? "object");
    this.services.set("approval", {
      request: (request: Record<string, unknown>): unknown => {
        this.approvalRequests.push(request);
        return this.approvalOutcome;
      },
    } satisfies FakeApprovalService);
  }

  /** `ctx.on`: 记订阅, 返回卸载函数; `failOn` 命中时抛错。 */
  on(
    event: string,
    handler: (...args: unknown[]) => unknown,
    options?: { prepend?: boolean } | undefined,
  ): () => void {
    if (this.failOn.has(event)) throw new Error(`订阅 ${event} 失败（用例造）`);
    const entry: FakeHandlerEntry = {
      handler,
      prepend: options?.prepend === true,
    };
    const list = this.handlers.get(event) ?? [];
    if (entry.prepend) list.unshift(entry);
    else list.push(entry);
    this.handlers.set(event, list);
    return () => {
      const current = this.handlers.get(event) ?? [];
      const index = current.indexOf(entry);
      if (index >= 0) current.splice(index, 1);
    };
  }

  /** `ctx.provide`。 */
  provide(name: string, value: unknown): void {
    this.services.set(name, value);
  }

  /** `ctx.get`。 */
  get(name: string): unknown {
    return this.services.get(name);
  }

  /** 某事件的订阅（按派发顺序）。 */
  handlersOf(event: string): readonly FakeHandlerEntry[] {
    return this.handlers.get(event) ?? [];
  }

  /** 逐个调用监听器（通知类事件, 不串 `next`）。 */
  async emit(event: string, ...args: unknown[]): Promise<void> {
    for (const entry of [...this.handlersOf(event)]) {
      await entry.handler(...args);
    }
  }

  /** 按 waterfall 语义派发: 监听器把 `next` 当"交下一位"。 */
  async waterfall(event: string, ...args: unknown[]): Promise<unknown> {
    const entries = [...this.handlersOf(event)];
    const run = async (index: number): Promise<unknown> => {
      const entry = entries[index];
      if (entry === undefined) return undefined;
      const next = (): Promise<unknown> => run(index + 1);
      return await entry.handler(...args, next);
    };
    return await run(0);
  }
}

/** 按形态造宿主 logger（`callable` 系模拟真宿主 `ctx.logger(scope)` 与函数对象 `.warn`）。 */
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
        throw new Error("fake: logger.warn 抛错（用例造）");
      },
    };
  }
  if (mode === "callable") {
    const callable: FakeCallableLogger = (scope) => {
      ctx.loggerScopes.push(scope);
      return { warn: scopedLog(scope) };
    };
    callable.warn = scopedLog("c-boundary");
    return callable;
  }
  if (mode === "callable-factory-throws") {
    const callable: FakeCallableLogger = () => {
      throw new Error("fake: logger(scope) 抛错（用例造）");
    };
    callable.warn = scopedLog("c-boundary");
    return callable;
  }
  if (mode === "callable-empty-scoped") {
    const callable: FakeCallableLogger = (scope) => {
      ctx.loggerScopes.push(scope);
      return {};
    };
    callable.warn = scopedLog("c-boundary");
    return callable;
  }
  return { warn: scopedLog("c-boundary") };
}
