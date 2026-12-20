/**
 * c-constrain 用例的假宿主 ctx（不启宿主进程）。
 *
 * 职责: 提供服务面表（`provide` 写入, `get` 读取）、假 cBoundary（记注册项、可按执行前语义
 *   跑判别）、告警出口（对象形态或真宿主可调用形态）与故障开关（缺面 / 注册抛错 / 无 provide /
 *   无 get / 无 logger）。
 * 边界: 只服务本包用例; 不模拟会话、钩子与工具执行。
 */

import type {
  BoundaryFaceLike,
  BoundaryRegistrationLike,
  JudgeVerdict,
} from "../src/types.ts";

/** 假 cBoundary: 记注册项, 可按执行前语义跑判别（全弃权回 `undefined`）。 */
export class FakeBoundary implements BoundaryFaceLike {
  /** 已登记项（按注册序）。 */
  readonly registrations: BoundaryRegistrationLike[] = [];
  /** 故障开关: `register` 抛错。 */
  failRegister = false;

  register(registration: BoundaryRegistrationLike): () => void {
    if (this.failRegister) {
      throw new Error("fake: cBoundary.register 拒绝（用例造）");
    }
    this.registrations.push(registration);
    return () => {
      const index = this.registrations.indexOf(registration);
      if (index >= 0) this.registrations.splice(index, 1);
    };
  }

  /** 按注册序跑一遍判别者, 返回首个拦下（与执行前链的短路口径一致）。 */
  judge(context: unknown): JudgeVerdict | undefined {
    for (const registration of this.registrations) {
      const verdict = registration.callback(context as never);
      if (verdict !== undefined) return verdict;
    }
    return undefined;
  }
}

/** 假 ctx 的可选面开关（缺省全部可用）。 */
export interface FakeCtxOptions {
  /** `false` 时不挂 cBoundary 服务面（造缺面）。 */
  readonly withBoundary?: boolean;
  /** `false` 时没有 `provide`（造极简 ctx, 服务面退回属性挂载）。 */
  readonly withProvide?: boolean;
  /** `false` 时没有 `get`（造取不到服务面的 ctx）。 */
  readonly withGet?: boolean;
  /** `false` 时没有 `logger`（告警退回 stderr）。 */
  readonly withLogger?: boolean;
  /** logger 形态（缺省 `object` 旧对象替身）。 */
  readonly loggerMode?: FakeLoggerMode;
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

/** 假宿主 ctx。 */
export class FakeCtx {
  /** 服务面表（`provide` 写入, `get` 读取）。 */
  readonly services = new Map<string, unknown>();
  /** 告警出口收到的行（按真宿主 logger 输出补 `[scope] ` 前缀）。 */
  readonly logs: string[] = [];
  /** 可调用 logger 工厂收到的 scope（验证按包名取具名 logger）。 */
  readonly loggerScopes: string[] = [];
  /** 假 cBoundary（`withBoundary: false` 时为 `undefined`）。 */
  readonly boundary: FakeBoundary | undefined;
  /** 告警出口（缺省对象形态；`loggerMode` 可换真宿主可调用形态或兜底开关）。 */
  readonly logger: FakeLogger | undefined;

  constructor(options: FakeCtxOptions = {}) {
    this.boundary =
      options.withBoundary === false ? undefined : new FakeBoundary();
    if (this.boundary !== undefined) {
      this.services.set("cBoundary", this.boundary);
    }
    if (options.withProvide === false) {
      Object.defineProperty(this, "provide", { value: undefined });
    }
    if (options.withGet === false) {
      Object.defineProperty(this, "get", { value: undefined });
    }
    if (options.withLogger === false) {
      this.logger = undefined;
    } else {
      this.logger = makeLogger(this, options.loggerMode ?? "object");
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

  /** 取已挂的服务面（`provide` 与服务面属性挂载两路都查; 取不到直接抛）。 */
  service(): Record<string, unknown> {
    const service =
      this.services.get("cConstrain") ??
      (this as unknown as Record<string, unknown>)["cConstrain"];
    if (service === null || typeof service !== "object") {
      throw new Error("用例断言: 服务面 cConstrain 未挂到 ctx");
    }
    return service as Record<string, unknown>;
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
    callable.warn = scopedLog("c-constrain");
    return callable;
  }
  if (mode === "callable-factory-throws") {
    const callable: FakeCallableLogger = () => {
      throw new Error("fake: logger(scope) 抛错（用例造）");
    };
    callable.warn = scopedLog("c-constrain");
    return callable;
  }
  if (mode === "callable-empty-scoped") {
    const callable: FakeCallableLogger = (scope) => {
      ctx.loggerScopes.push(scope);
      return {};
    };
    callable.warn = scopedLog("c-constrain");
    return callable;
  }
  return { warn: scopedLog("c-constrain") };
}
