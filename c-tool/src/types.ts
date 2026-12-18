/**
 * c-tool 公共类型面（服务面入参与返回、catalog 条目、被拒登记记录）。
 *
 * 职责: 定义 `cTool.register` / `cTool.rejectedRegistrations` 的结构与执行上下文,
 *   由 `c-tool/src/index.ts` 转发导出, 消费方只 `import type`。
 * 边界: 不含宿主类型（宿主工具面按结构访问）, 不含 catalog 与冻结的实现。
 *
 * 可选字段一律写成 `?: T | undefined` 形式（本仓开了 `exactOptionalPropertyTypes`）,
 * 这样「字段存在且值为 undefined」与「字段缺省」两种写法都合法。
 */

/** 工具执行上下文: c-tool 透传给登记方的调用信息。 */
export interface ToolExecutionContext {
  /** 宿主调用 id（`tool/call` 取到就带）。 */
  readonly callId?: string | undefined;
  /** 发起调用的 agent（结构面透传）。 */
  readonly agent?: unknown;
  /** 会话 id（会话可见时带; 揭示授权与被拒登记按它区分）。 */
  readonly sessionId?: string | undefined;
}

/** 工具登记入参; 字段级约定见 `c-tool/DESIGN.md` 第 2 节。 */
export interface ToolRegistration {
  /** 模型面名称（唯一且非空）。 */
  readonly name: string;
  /** 完整说明, 收进 catalog。 */
  readonly description: string;
  /** 完整参数说明（JSON Schema 子集）。 */
  readonly parameters: unknown;
  /** 执行回调: 收工具参数与执行上下文。 */
  readonly execute: (
    input: unknown,
    context?: ToolExecutionContext,
  ) => Promise<unknown>;
  /** 模型面首屏呈现的短说明; 缺省取完整说明首个非空行。 */
  readonly shortDescription?: string | undefined;
  /** 可用条件: 回 false 时不登记且不进 catalog。 */
  readonly available?: (() => boolean) | undefined;
  /** 是否初始工具: 初始工具保留完整定义, 不走短说明与未揭示门禁。 */
  readonly initial?: boolean | undefined;
  /** 来源包（记入 catalog 与被拒登记; 缺省 `unknown`）。 */
  readonly source?: string | undefined;
}

/** 工具句柄: 名称与注销方法。 */
export interface ToolHandle {
  /** 与登记声明同名的工具名。 */
  readonly name: string;
  /** 注销（幂等）; 冻结后的空句柄调用它无副作用。 */
  dispose(): void;
}

/** catalog 条目: 全文、完整参数 schema 与呈现用的短说明。 */
export interface CatalogEntry {
  /** 工具名。 */
  readonly name: string;
  /** 完整说明（揭示后投递）。 */
  readonly description: string;
  /** 完整参数 schema（严格校验与揭示后投递都读它）。 */
  readonly parameters: unknown;
  /** 模型面首屏短说明。 */
  readonly shortDescription: string;
  /** 是否初始工具。 */
  readonly initial: boolean;
  /** 来源包（`host` 表示由宿主面收编, 不是经 `cTool.register` 登记）。 */
  readonly source: string;
  /** 可用条件（原样保存, 不参与揭示）。 */
  readonly available?: (() => boolean) | undefined;
}

/** 被拒登记记录: 冻结后的一次登记尝试。 */
export interface RejectedRegistration {
  /** 尝试登记的工具名。 */
  readonly name: string;
  /** 来源包。 */
  readonly source: string;
  /** 拒绝时刻（Unix 毫秒）。 */
  readonly at: number;
  /** 拒绝原因。 */
  readonly reason: string;
}

/** 服务面; 语义见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 与 `c-tool/PLAN.md`。 */
export interface CTool {
  /** 登记工具, 返回工具句柄。 */
  register(registration: ToolRegistration): ToolHandle;
  /** 只读查询冻结后被拒的登记（只增不减, 随服务实例销毁）。 */
  rejectedRegistrations(): readonly RejectedRegistration[];
}

/** 插件配置（profile 的 cordis.patch.yml 在本条目下 config 键）。 */
export interface CToolConfig {
  /** 管理范围: 只到根代理（缺省）或含全部代理（`all` 留待后续批次）。 */
  readonly scope?: "root" | "all" | undefined;
  /** 初始工具通配名单（fnmatch: `*` / `?`）。 */
  readonly initialTools?: readonly string[] | undefined;
  /** 条件工具显式名单（rc.4 无 `when` 标记；支持精确名与 `*`/`?` 通配，缺省为 rc.4 已知条件工具全集）。 */
  readonly conditionalTools?: readonly string[] | undefined;
  /** 条件工具白名单: 命中的条件工具保留宿主原样，不做静态移出也不注册影子。 */
  readonly allowedWhenTools?: readonly string[] | undefined;
  /** 条件豁免名单: 命中的工具按普通工具处理（非初始时注册影子并走揭示门禁）。 */
  readonly plainWhenTools?: readonly string[] | undefined;
  /** 总开关（缺省 true）。 */
  readonly enabled?: boolean | undefined;
}

/** 登记入参非法（名称空、参数不是对象、execute 不是函数）时抛出的错误。 */
export class ToolRegistrationError extends Error {
  /** 出错的登记字段。 */
  readonly field: string;

  constructor(field: string, message: string) {
    super(`c-tool: ${message}`);
    this.name = "ToolRegistrationError";
    this.field = field;
  }
}
