/**
 * c-constrain 插件入口（DSH bundle 接入面）。
 *
 * 职责: 声明 bundle 条目与服务面 `cConstrain`, 装配规则表与 cBoundary 判别登记, 返回卸载函数;
 *   `apply` 只做装配与卸载。服务面两个方法: `register` 登记静态约束, `list` 只读列出规则。
 * 边界: 不 import 依赖包源码（一律 `ctx.get` 加结构类型）; 不定义模型工具、库、宿主包装与
 *   slash 命令（`docs/new-generation/PACKAGES.md` 第 12 节）; 装配期异常只告警, 不掀翻宿主启动。
 * 失败语义: cBoundary 判别面不可用时服务面照挂, `register` 一律抛明确错误（fail-closed）,
 *   装配期告警一次; dispose 幂等。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1（c-constrain 段）与 5.12。
 */

import {
  installJudge,
  JUDGE_UNAVAILABLE_MESSAGE,
  readBoundaryFace,
} from "./boundary.ts";
import { normalizeInput, upperCaseTools } from "./normalize.ts";
import { RuleTable } from "./rules.ts";
import type { CConstrain, ConstrainInput, ConstrainRule } from "./types.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "c-constrain";

/** 服务面挂载声明: 其他包经 `ctx.get("cConstrain")` 取用。 */
export const provide = ["cConstrain"];

/**
 * 依赖声明（cordis `inject` = 服务名数组, 全部就绪才激活）: 静态约束只有挂在 `cBoundary`
 * 判别链上才生效; 判别面缺失时 `register` 一律 fail-closed, 故声明式等它就绪而不是
 * 装配期降级出一张永不生效的规则表。
 */
export const inject = ["cBoundary"];

export type {
  BoundaryFaceLike,
  BoundaryRegistrationLike,
  CConstrain,
  ConstrainInput,
  ConstrainRule,
  JudgeContextLike,
  JudgeVerdict,
} from "./types.ts";
export { MESSAGE_SEPARATOR, RuleTable } from "./rules.ts";
export type { RuleEntry } from "./rules.ts";
export {
  normalizeInput,
  normalizeMessage,
  normalizeTools,
  upperCaseTools,
} from "./normalize.ts";
export type { NormalizedInput } from "./normalize.ts";
export {
  buildJudge,
  JUDGE_ID,
  JUDGE_STAGE,
  JUDGE_USE,
  toolNameOf,
} from "./judge.ts";
export {
  installJudge,
  JUDGE_UNAVAILABLE_MESSAGE,
  readBoundaryFace,
} from "./boundary.ts";

/** 服务面实现: 规则表投影加判别面可用性门。 */
class CConstrainService implements CConstrain {
  readonly #table: RuleTable;
  readonly #available: () => boolean;
  readonly #warnOnce: (key: string, message: string) => void;

  constructor(
    table: RuleTable,
    available: () => boolean,
    warnOnce: (key: string, message: string) => void,
  ) {
    this.#table = table;
    this.#available = available;
    this.#warnOnce = warnOnce;
  }

  register(input: ConstrainInput): () => void {
    // fail-closed: 判别面不可用时不静默登记一张永不生效的规则
    if (!this.#available()) throw new Error(JUDGE_UNAVAILABLE_MESSAGE);
    const { tools, message } = normalizeInput(input);
    for (const tool of upperCaseTools(tools)) {
      this.#warnOnce(
        `upper-case:${tool}`,
        `静态约束名单项含大写字母 ${tool}: 判定按去首尾空白后精确匹配, 不折叠大小写, 写错名会漏拦`,
      );
    }
    return this.#table.add(tools, message);
  }

  list(): readonly ConstrainRule[] {
    return this.#table.list();
  }
}

/** 告警前缀（同时作为宿主 logger 的 scope）。 */
const WARN_SCOPE = "c-constrain";

/**
 * 解析宿主 logger 告警出口: 先 `logger(scope).warn`（真宿主 Cordis `LoggerService` 形态）,
 * 取不到或抛错再试 `logger.warn`（对象或函数对象）; 都没有返回 `undefined`, 由调用方回落 stderr。
 */
function resolveLoggerWarn(
  logger: unknown,
  ctx: unknown,
  scope: string,
): ((line: string) => void) | undefined {
  /** 取对象 / 函数对象的 `.warn` 并绑定其接收者。 */
  const boundWarn = (target: unknown): ((line: string) => void) | undefined => {
    if (
      target === null ||
      (typeof target !== "object" && typeof target !== "function")
    ) {
      return undefined;
    }
    const warn = (target as { warn?: unknown }).warn;
    if (typeof warn !== "function") return undefined;
    return (line: string): void => {
      (warn as (value: string) => void).call(target, line);
    };
  };
  if (typeof logger === "function") {
    try {
      const scoped = (logger as (name: string) => unknown).call(ctx, scope);
      const fromScoped = boundWarn(scoped);
      if (fromScoped !== undefined) return fromScoped;
    } catch {
      // 取具名 logger 抛错 → 退回函数对象 / 对象的 .warn
    }
  }
  return boundWarn(logger);
}

/** 写一行告警（宿主 logger 优先, 缺省写 stderr）。 */
function makeWarn(ctx: Record<string, unknown>): (message: string) => void {
  const fallback = (message: string): void => {
    process.stderr.write(`[${WARN_SCOPE}] warn: ${message}\n`);
  };
  let logger: unknown;
  try {
    logger = ctx["logger"];
  } catch {
    return fallback;
  }
  const hostWarn = resolveLoggerWarn(logger, ctx, WARN_SCOPE);
  if (hostWarn === undefined) return fallback;
  return (message: string): void => {
    try {
      // 宿主 logger 的 scope 已输出 `[c-constrain] `, 消息不再自加前缀
      hostWarn(message);
    } catch {
      fallback(message);
    }
  };
}

/**
 * 挂载: 装配规则表、判别接线与服务面, 返回幂等卸载函数。
 *
 * 姿态: ctx 不合法、服务面注册失败、判别面缺失都只告警; 判别面缺失时服务面照挂, `register`
 * 抛明确错误（fail-closed, 已定裁定见 `c-constrain/PLAN.md` 第 5 节）。
 */
export function apply(ctx: unknown): () => void {
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write(
      "[c-constrain] warn: ctx 不可用, 服务面 cConstrain 未注册\n",
    );
    return () => {};
  }
  const c = ctx as Record<string, unknown>;
  const warn = makeWarn(c);
  const warned = new Set<string>();
  const warnOnce = (key: string, message: string): void => {
    if (warned.has(key)) return;
    warned.add(key);
    warn(message);
  };

  const table = new RuleTable();
  let available = false;
  let unwire = (): void => {};

  const face = readBoundaryFace(c);
  if (face === undefined) {
    warnOnce(
      "boundary-unavailable",
      "cBoundary 判别面不可用: 服务面照挂, 静态约束登记将一律抛错(fail-closed)",
    );
  } else {
    try {
      unwire = installJudge({
        face,
        lookup: (tool) => table.lookup(tool),
      });
      available = true;
    } catch (error) {
      warnOnce(
        "boundary-register-failed",
        `cBoundary 判别注册失败: ${String(error)}（静态约束登记将一律抛错）`,
      );
    }
  }

  const service = new CConstrainService(table, () => available, warnOnce);

  // 服务面挂载: cordis `provide` 优先, 极简 ctx 退回属性挂载并告警（消费方经 ctx.get 取不到）
  const provideFn = c["provide"];
  if (typeof provideFn === "function") {
    try {
      provideFn.call(ctx, "cConstrain", service);
    } catch (error) {
      warn(`服务面注册失败：${String(error)}`);
    }
  } else {
    warn(
      "ctx 无 provide, 服务面 cConstrain 退回属性挂载（消费方经 ctx.get 取不到）",
    );
    try {
      c["cConstrain"] = service;
    } catch (error) {
      warn(`服务面注册失败：${String(error)}`);
    }
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    available = false;
    try {
      unwire();
    } catch (error) {
      warn(`卸载异常：${String(error)}`);
    }
    table.clear();
    warned.clear();
  };
}
