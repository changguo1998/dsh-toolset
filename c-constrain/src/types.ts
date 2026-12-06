/**
 * c-constrain 公共类型面（服务面入参与返回、判别上下文与注册项、cBoundary 服务面结构面）。
 *
 * 职责: 定义 `cConstrain.register` / `cConstrain.list` 的结构, 以及本包向 cBoundary 注册判别者
 *   所需的结构类型; 由 `c-constrain/src/index.ts` 转发导出, 消费方只 `import type`。
 * 边界: 不含规则的具体存储（在 `c-constrain/src/rules.ts`）, 不 import 依赖包源码 ——
 *   cBoundary 侧一律按结构声明, 见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 与 5.12。
 * 口径: 不加来源字段（用户 2026-12-05 裁定）, 故规则视图只有工具名单与固定提示。
 */

/** 登记入参: 工具名单（单名或名单同义）加固定提示。 */
export interface ConstrainInput {
  /** 要拦的工具名: 单个字符串或字符串数组, 逐项去首尾空白后精确匹配。 */
  readonly tools: readonly string[] | string;
  /** 拦截时回给模型的固定提示（去首尾空白后须非空）。 */
  readonly message: string;
}

/** `list()` 的规则视图: 工具名单与固定提示（按登记顺序, 不含来源字段）。 */
export interface ConstrainRule {
  /** 该次登记归一去重后的工具名（已去首尾空白）。 */
  readonly tools: readonly string[];
  /** 该次登记的固定提示（原样, 不改写）。 */
  readonly message: string;
}

/** 服务面; 语义见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1（c-constrain 段）与 5.12。 */
export interface CConstrain {
  /**
   * 登记静态约束。
   *
   * @returns 注销函数（幂等, 只摘除本次登记写进规则表的那几项）。
   * @throws {TypeError} 名单为空、含非字符串项或空白项、提示为空时。
   * @throws {Error} cBoundary 判别面不可用时（fail-closed, 不静默登记一张永不生效的规则）。
   */
  register(input: ConstrainInput): () => void;
  /** 只读列出全部已登记静态约束（按登记顺序）。 */
  list(): readonly ConstrainRule[];
}

/** cBoundary 交给判别者的上下文（只取本包用到的字段, 其余字段不读）。 */
export interface JudgeContextLike {
  /** 工具名（模型面名称）。 */
  readonly toolName?: unknown;
}

/** 判别回执: 拦下加固定提示（放行用 `undefined` 弃权）。 */
export interface JudgeVerdict {
  /** 判定词: 本包只回拦。 */
  readonly verdict: "deny";
  /** 拦下原因: 该工具命中的固定提示（多处登记时按登记顺序拼接）。 */
  readonly reason: string;
}

/** 本包注册进 cBoundary 的注册项（结构面, 不 import 对方包）。 */
export interface BoundaryRegistrationLike {
  /** 判别 id（约定 `<包名>:<用途>`）。 */
  readonly id: string;
  /** 用途: 判别。 */
  readonly use: "judge";
  /** 时机: 工具执行前。 */
  readonly stage: "pre-execute";
  /** 判别回调: 返回拦下或 `undefined` 弃权。 */
  readonly callback: (context: JudgeContextLike) => JudgeVerdict | undefined;
}

/** cBoundary 服务面的消费侧结构类型。 */
export interface BoundaryFaceLike {
  /** 注册判别者, 返回注销函数。 */
  register(registration: BoundaryRegistrationLike): unknown;
}
