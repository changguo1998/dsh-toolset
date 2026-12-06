/**
 * c-constrain 用例的假宿主 ctx（不启宿主进程）。
 *
 * 职责: 提供服务面表（`provide` 写入, `get` 读取）、假 cBoundary（记注册项、可按执行前语义
 *   跑判别）、告警出口与故障开关（缺面 / 注册抛错 / 无 provide / 无 get / 无 logger）。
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
}

/** 假宿主 ctx。 */
export class FakeCtx {
  /** 服务面表（`provide` 写入, `get` 读取）。 */
  readonly services = new Map<string, unknown>();
  /** 告警出口收到的行（`logger.warn`）。 */
  readonly logs: string[] = [];
  /** 假 cBoundary（`withBoundary: false` 时为 `undefined`）。 */
  readonly boundary: FakeBoundary | undefined;

  /** 告警出口（宿主 `ctx.logger.warn` 形态）。 */
  readonly logger = {
    warn: (line: string): void => {
      this.logs.push(line);
    },
  };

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
      Object.defineProperty(this, "logger", { value: undefined });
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
