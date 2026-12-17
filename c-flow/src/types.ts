/**
 * c-flow 公共类型面：节点、树元数据、阶段记录、变更日志、推进状态、模式声明与服务面签名。
 *
 * 职责: 只定义跨包可见的数据形状与服务面接口; 由 `c-flow/src/index.ts` 转发导出,
 *   批次 5 的两个模式包只 `import type`。
 * 边界: 不含存续键读写（`c-flow/src/store.ts`）、不含树操作（`c-flow/src/tree.ts`）、
 *   不含推进状态机（`c-flow/src/engine.ts`）。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 c-flow 段、5.0.2 第 9 至 11 条、
 *   5.0.3 第 5 至 8 条与 5.15; 定稿口径见 `c-flow/PLAN.md` 第 7 节。
 *
 * 可选字段一律写成 `?: T | undefined`（本仓开了 `exactOptionalPropertyTypes`）,
 * 这样「字段存在且值为 `undefined`」与「字段缺省」两种写法都合法。
 */

/** 节点状态四值（`c-flow/DESIGN.md` 第 2.1 节）: 未验收 / 已通过 / 失败 / 阻塞。 */
export type FlowNodeStatus = "pending" | "done" | "failed" | "blocked";

/** 验收方式: 机械命令 / 语义子代理 / 无命令（记 skipped 视为通过）。 */
export type FlowAcceptKind = "mechanical" | "semantic" | "skipped";

/** 执行后端三类（5.0.1 c-flow 段第 1 条）。 */
export type FlowBackendKind = "command" | "subagent" | "workflow";

/** 阶段记录结果四值（PLAN 第 2.1 节）。 */
export type FlowStageResult = "passed" | "failed" | "skipped" | "blocked";

/** 变更日志动作七种（PLAN 第 2.1 节）。 */
export type FlowAction =
  "create" | "expand" | "advance" | "accept" | "rollback" | "switch" | "root";

/** 循环状态三值（PLAN 第 1.1 节 `status`）。 */
export type FlowLoopMode = "idle" | "running" | "paused";

/** 模式声明的阶段项: 阶段名、顺序、只读属性与验收口径（5.0.1 c-flow 段 `register`）。 */
export interface FlowStageDecl {
  /** 阶段名。 */
  readonly name: string;
  /** 顺序（1 基）。 */
  readonly order: number;
  /** 是否只读阶段（阶段门禁据此拦写面）。 */
  readonly readonly?: boolean | undefined;
  /** 门禁属性（本批只做只读硬拦, 该字段留作模式包声明）。 */
  readonly gate?: string | undefined;
  /** 验收口径（模式声明的文字口径, 不参与机械验收）。 */
  readonly accept?: string | undefined;
  /**
   * 阶段文案（进入该阶段节点时随一次性提示下发, 纯静态串, 不做占位符替换）。
   *
   * 空串与省略等价（该阶段节点不加这段文案）; 用户 2026-12-14 裁定「阶段不写进提示,
   * 改为按阶段发不同文案」，文案归模式包, c-flow 不硬编码阶段名。
   */
  readonly note?: string | undefined;
}

/** 节点的阶段归属（来自模式声明的阶段表; 自由分解的节点省略）。 */
export interface FlowNodeStage {
  /** 阶段名。 */
  readonly name: string;
  /** 阶段顺序。 */
  readonly order: number;
  /** 是否只读。 */
  readonly readonly: boolean;
  /** 阶段文案（建节点时从阶段声明抄一份, 模式改名或卸载后旧节点仍按原文投递）。 */
  readonly note?: string | undefined;
}

/** 执行后端: command 走 `cRun.exec`, subagent / workflow 走宿主可选面（PLAN 第 7.7 节）。 */
export interface FlowBackend {
  /** 后端类型。 */
  readonly kind: FlowBackendKind;
  /** command 后端的脚本正文。 */
  readonly script?: string | undefined;
  /** subagent / workflow 后端的任务说明。 */
  readonly prompt?: string | undefined;
}

/** 任务节点（落 `flow-node` / 键 `node/<节点 id>`）。 */
export interface FlowNode {
  /** 节点 id: 层级路径 `root` / `root/a1` / `root/a1/b2`（PLAN 第 7.3 节）。 */
  readonly id: string;
  /** 父节点 id; 根为 `null`。 */
  readonly parentId: string | null;
  /** 同父顺序, 1 基。 */
  readonly order: number;
  /** 节点目标（一句话）。 */
  readonly goal: string;
  /** 执行规划条目（按声明顺序）。 */
  readonly plan: readonly string[];
  /** 验收命令（可省略）；语义验收时作验收前先跑的证据命令。 */
  readonly acceptCommand?: string | undefined;
  /** 验收标准（文本；语义验收的判据，只写仓库内可核对的事实）。 */
  readonly acceptCriteria?: string | undefined;
  /** 验收方式。 */
  readonly acceptKind: FlowAcceptKind;
  /** 执行后端。 */
  readonly backend: FlowBackend;
  /** 阶段归属（自由分解的节点省略）。 */
  readonly stage?: FlowNodeStage | undefined;
  /** 节点状态。 */
  readonly status: FlowNodeStatus;
  /** 打回次数（达 `maxRetries` 置 `failed`）。 */
  readonly retries: number;
  /** 建节点时刻（Unix 毫秒）。 */
  readonly createdAt: number;
}

/** 展开时的节点声明（`cFlow.decompose` / `c_flow_decompose` 的节点列表项）。 */
export interface FlowNodeSpec {
  /** 节点目标（必填）。 */
  readonly goal: string;
  /** 执行规划条目。 */
  readonly plan?: readonly string[] | undefined;
  /** 验收命令；给了就按机械验收跑（语义验收时作验收前先跑的证据命令）。 */
  readonly acceptCommand?: string | undefined;
  /** 验收标准（语义验收必填；只写仓库内可核对的事实）。 */
  readonly acceptCriteria?: string | undefined;
  /** 验收方式; 缺省按「有命令即 mechanical, 无命令即 skipped」。 */
  readonly acceptKind?: FlowAcceptKind | undefined;
  /** 执行后端; 缺省 `{ kind: "command" }`（无事可做, 直接进验收）。 */
  readonly backend?: FlowBackend | undefined;
  /** 阶段归属; 分解时一律继承父节点, 显式声明会被拒绝。 */
  readonly stage?: FlowNodeStage | undefined;
}

/** 树元数据（落 `flow-meta` / 键 `meta`）。 */
export interface FlowMeta {
  /** 根节点 id（恒为 `root`）。 */
  readonly rootId: string;
  /** 当前节点 id。 */
  readonly currentNodeId: string;
  /** 模式名; 自由分解的树省略。 */
  readonly mode?: string | undefined;
  /** 建树时刻（Unix 毫秒）。 */
  readonly createdAt: number;
  /** 下一个阶段记录序号游标。 */
  readonly nextStageSeq: number;
  /** 下一个变更日志序号游标。 */
  readonly nextLogSeq: number;
}

/** 阶段记录（落 `flow-stage` / 键 `stage/<序号>`）。 */
export interface FlowStageRecord {
  /** 序号（树内单调递增）。 */
  readonly seq: number;
  /** 节点 id。 */
  readonly nodeId: string;
  /** 阶段名（自由分解的节点取节点 id）。 */
  readonly stage: string;
  /** 结果。 */
  readonly result: FlowStageResult;
  /** 本次验收跑的命令（无命令时省略）。 */
  readonly command?: string | undefined;
  /** 退出码（未跑命令时省略）。 */
  readonly code?: number | undefined;
  /** 标准输出摘要（尾部若干行）。 */
  readonly stdoutSummary: string;
  /** 标准错误摘要（尾部若干行）。 */
  readonly stderrSummary: string;
  /** 验收时刻（Unix 毫秒）。 */
  readonly at: number;
  /** 该节点当时的重试次数。 */
  readonly retries: number;
}

/** 变更日志（落 `flow-log` / 键 `log/<序号>`）。 */
export interface FlowChangeLog {
  /** 序号（树内单调递增）。 */
  readonly seq: number;
  /** 动作时刻（Unix 毫秒）。 */
  readonly at: number;
  /** 动作。 */
  readonly action: FlowAction;
  /** 涉及节点（可省略）。 */
  readonly nodeId?: string | undefined;
  /** 涉及字段名。 */
  readonly fields: readonly string[];
  /** 变更前摘要。 */
  readonly before: string;
  /** 变更后摘要。 */
  readonly after: string;
}

/** 循环状态（`loop` 命令读它, 推进任务每一步落一条）。 */
export interface FlowLoopState {
  /** 循环状态。 */
  readonly state: FlowLoopMode;
  /** 当前节点的打回次数。 */
  readonly retries: number;
  /** 暂停状态（本包最近一次 `cPush.advance` / `cPush.pause` 的结果）。 */
  readonly paused: boolean;
  /** 状态行（最近一次推进的结论或跳过原因）。 */
  readonly message: string;
}

/** `status` 回执里的一棵树（活跃树的节点全给, 已完成树只给计数）。 */
export interface FlowTreeStatus {
  /** 根节点 id（首棵树 `root`, 之后 `root2`、`root3`…）。 */
  readonly rootId: string;
  /** 根节点目标。 */
  readonly goal: string;
  /** 根节点状态（`done` 即整棵树已完成）。 */
  readonly status: FlowNodeStatus;
  /** 是否是当前活跃树（同一时刻最多一棵）。 */
  readonly active: boolean;
  /** 建树时间（取根节点 `createdAt`）。 */
  readonly createdAt: number;
  /** 模式名（只有活跃树带元数据里的模式）。 */
  readonly mode?: string | undefined;
  /** 节点总数（含根）。 */
  readonly nodeCount: number;
  /** 已完成节点数。 */
  readonly doneCount: number;
  /** 节点（先序）; 面板展开后可看节点明细, 折叠时只取 `goal` / `status` / 计数。 */
  readonly nodes: readonly FlowNode[];
}

/**
 * `status` 的返回: 全部树（活跃树在前）、推进状态、阶段记录与变更日志。
 *
 * 多树口径（用户 2026-12-14 裁定）: 一个会话最多一棵活跃树, 已完成的树留在 S 级不限数量;
 * 阶段记录与日志只回活跃树的那部分, 其余树要看细节按 `rootId` 另取。
 */
export interface FlowStatus {
  /** 会话里的全部树（活跃树在前, 其余按建树时间倒序）。 */
  readonly trees: readonly FlowTreeStatus[];
  /** 活跃树的模式名（自由分解的树省略）。 */
  readonly mode?: string | undefined;
  /** 当前节点 id（活跃树的游标）。 */
  readonly currentNodeId: string;
  /** 当前节点目标（`goal` 命令原样取它）。 */
  readonly currentGoal: string;
  /** 当前节点（无树时为 `null`）。 */
  readonly currentNode: FlowNode | null;
  /** 活跃树里尚未完成的节点（先序, 状态非 `done`; 空数组即全部完成）。 */
  readonly pending: readonly FlowNode[];
  /** 循环状态。 */
  readonly loop: FlowLoopState;
  /** 暂停状态（与 `loop.paused` 同值）。 */
  readonly paused: boolean;
  /** 活跃树的阶段记录（按序号升序）。 */
  readonly stages: readonly FlowStageRecord[];
  /** 活跃树的变更日志（按序号升序）。 */
  readonly logs: readonly FlowChangeLog[];
  /** 本次定位到的会话 id（命令面回执用它说明定位范围）。 */
  readonly sessionId?: string | undefined;
}

/** 模式构建回调的入参: 任务描述、模式名与阶段声明。 */
export interface FlowBuildInput {
  /** 任务描述（工具面给的 `task`, 缺省取模式名）。 */
  readonly task: string;
  /** 模式名。 */
  readonly mode: string;
  /** 阶段声明。 */
  readonly stages: readonly FlowStageDecl[];
}

/** 模式构建回调: 收任务与阶段声明, 返回根节点声明。 */
export type FlowModeBuilder = (input: FlowBuildInput) => FlowNodeSpec;

/** `cFlow.register` 的入参。 */
export interface FlowModeInput {
  /** 模式名（`plan` / `pipeline8` / 本包内置 `free`）。 */
  readonly name: string;
  /** 模式说明。 */
  readonly description?: string | undefined;
  /** 阶段列表。 */
  readonly stages?: readonly FlowStageDecl[] | undefined;
  /** 构建回调: 收任务与阶段声明, 返回根节点。 */
  readonly build?: FlowModeBuilder | undefined;
}

/** 已登记模式的只读视图（`select` 与候选清单用它）。 */
export interface FlowModeView {
  /** 模式名。 */
  readonly name: string;
  /** 模式说明。 */
  readonly description: string;
  /** 阶段声明。 */
  readonly stages: readonly FlowStageDecl[];
}

/** `cFlow.decompose` 的入参。 */
export interface FlowDecomposeInput {
  /** 父节点 id（可选）; 缺省取当前任务, 显式给出时必须是当前任务。 */
  readonly parentId?: string | undefined;
  /** 模式（可选）; 给了即在当前任务下按阶段表建阶段骨架（不与 `nodes` 同给）。 */
  readonly mode?: string | undefined;
  /** 子任务列表（可选）; 每项必须显式声明验收方式。 */
  readonly nodes?: readonly FlowNodeSpec[] | undefined;
  /** 会话 id（工具面从执行上下文取, 服务面调用可显式给）。 */
  readonly sessionId?: string | undefined;
}

/** `cFlow.decompose` 的返回: 本次新建的节点与父节点 id。 */
export interface FlowDecomposeResult {
  /** 树根节点 id。 */
  readonly rootId: string;
  /** 父节点 id（`c_flow_run new` 起根时为 `null`）。 */
  readonly parentId: string | null;
  /** 本次新建的节点（先序）。 */
  readonly nodes: readonly FlowNode[];
}

/** `cFlow.status` 的入参。 */
export interface FlowStatusInput {
  /** 根节点 id（可选; 缺省取当前会话的当前树）。 */
  readonly rootId?: string | undefined;
  /** 会话 id。 */
  readonly sessionId?: string | undefined;
}

/** `cFlow.select` 的入参。 */
export interface FlowSelectInput {
  /** 任务描述（不给时只回候选清单）。 */
  readonly task?: string | undefined;
  /** 流程类型（限定候选; 按模式名过滤）。 */
  readonly type?: string | undefined;
  /** 会话 id（选择结果不影响树, 仅在回执里说明定位范围）。 */
  readonly sessionId?: string | undefined;
}

/** `cFlow.select` 的返回: 选定一个模式或回候选清单。 */
export interface FlowSelectResult {
  /** 结论类型: 已选定 / 需显式指定（回候选清单）。 */
  readonly kind: "selected" | "candidates";
  /** 选定的模式（`kind` 为 `selected` 时给）。 */
  readonly mode?: FlowModeView | undefined;
  /** 候选清单（`kind` 为 `selected` 时是单元素清单）。 */
  readonly candidates: readonly FlowModeView[];
  /** 理由（`kind` 为 `candidates` 时写明需显式指定）。 */
  readonly reason: string;
}

/** 服务面; 语义见 5.0.1 c-flow 段与 `c-flow/PLAN.md` 第 1.1 节。 */
export interface CFlow {
  /** 注册固定模式, 返回注销函数。 */
  register(mode: FlowModeInput): () => void;
  /** 分解当前任务（在其下挂子任务或按模式阶段表建骨架）。 */
  decompose(input: FlowDecomposeInput): Promise<FlowDecomposeResult>;
  /** 查任务树与推进状态（只读）。 */
  status(input?: FlowStatusInput): Promise<FlowStatus>;
  /** 选择流程（无任务描述时回候选清单）。 */
  select(input?: FlowSelectInput): Promise<FlowSelectResult>;
}

/** 插件配置（profile 的 cordis.patch.yml 在本条目下 config 键）。 */
export interface FlowConfig {
  /** 打回上限, 缺省 8（PLAN 第 7.14 节）。 */
  readonly maxRetries?: number | undefined;
  /** 语义验收与 subagent 后端用的宿主 provider 名, 缺省 `spawn`。 */
  readonly subagentProvider?: string | undefined;
  /** 验收命令与 command 后端的超时（毫秒）, 缺省 60000, 上限 600000。 */
  readonly commandTimeoutMs?: number | undefined;
  /** 一次性提示规则的匹配文本, 缺省与 c-push 的固定推进消息同文。 */
  readonly pushMessage?: string | undefined;
  /**
   * 只读阶段放行的只读命令名白名单（按命令首个词精确匹配）。
   * 缺省空数组 = 只读阶段整体拦 bash / c_run（原口径不变）。
   */
  readonly readonlyShellAllow?: readonly string[] | undefined;
  /** 阶段记录保留条数（0 / 缺省 = 不清理，超出部分归档到 P 级）。 */
  readonly stagesKeep?: number | undefined;
  /** 变更日志保留条数（0 / 缺省 = 不清理，超出部分归档到 P 级）。 */
  readonly logsKeep?: number | undefined;
}

/** 归一后的配置（非法值回退缺省, 不抛错）。 */
export interface ResolvedFlowConfig {
  /** 打回上限。 */
  readonly maxRetries: number;
  /** 语义验收与 subagent 后端用的宿主 provider 名。 */
  readonly subagentProvider: string;
  /** 验收命令超时（毫秒）。 */
  readonly commandTimeoutMs: number;
  /** 一次性提示匹配文本。 */
  readonly pushMessage: string;
  /** 只读阶段放行的只读命令名白名单（空 = 整体拦）。 */
  readonly readonlyShellAllow: readonly string[];
  /** 阶段记录保留条数（0 = 不清理）。 */
  readonly stagesKeep: number;
  /** 变更日志保留条数（0 = 不清理）。 */
  readonly logsKeep: number;
}
