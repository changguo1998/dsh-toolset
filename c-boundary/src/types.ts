/**
 * c-boundary 公共类型面（服务面入参与返回、三时机上下文）。
 *
 * 职责: 定义 `cBoundary.register` / `cBoundary.list` 的结构, 以及判别链在各时机交给
 *   注册者的上下文; 由 `c-boundary/src/index.ts` 转发导出, 消费方只 `import type`。
 * 边界: 不含规则与名单（规则归注册方, 静态名单归 c-constrain）, 不含宿主类型
 *   （宿主面按结构访问, 不 import 宿主实现）。
 *
 * 可选字段一律写成 `?: T | undefined` 形式: 本仓开了 `exactOptionalPropertyTypes`,
 * 这样"字段存在但值为 undefined"与"字段缺省"两种写法都合法, 构造上下文时不必铺开条件展开。
 */

/** 用途: 判别（参与判定）或观察（只收上下文）。 */
export type BoundaryUse = "judge" | "observe";

/** 时机: 工具执行前 / 审批时 / 工具执行后。 */
export type BoundaryStage = "pre-execute" | "approval" | "post-execute";

/** 判别返回词: 放 / 拦 / 送审。 */
export type BoundaryVerdict = "allow" | "deny" | "review";

/** 判别者回执: 判定词 + 可选原因（原因在同一时机多处命中时取先注册者）。 */
export interface JudgeResult {
  verdict: BoundaryVerdict;
  reason?: string | undefined;
}

/** 审批时的审批请求投影（宿主 `ApprovalRequest` 的结构子集, 原样带出, 不改写）。 */
export interface BoundaryApproval {
  /** 审批请求 id（宿主分配; 取不到则缺省）。 */
  id?: string | undefined;
  /** 请求理由（宿主原样透传）。 */
  reason?: string | undefined;
  /** 请求方声明的工具名（与上下文里的工具名不一致时以此为准做回查提示）。 */
  toolName?: string | undefined;
  /** 请求携带的 `callId`（缺省时才走唯一匹配回退）。 */
  callId?: string | undefined;
}

/** 执行后的工具结果投影（`value` 为工具返回值, `error` 为失败信息）。 */
export interface BoundaryExecutionResult {
  /** 工具返回值（结构面透传, 不做摘要）。 */
  value?: unknown;
  /** 工具失败信息（结构面透传）。 */
  error?: unknown;
}

/** 交给注册者的上下文: 一份调用记录加会话历史上下文的引用（不复制整段历史）。 */
export interface BoundaryContext {
  /** 本份上下文对应的时机。 */
  stage: BoundaryStage;
  /** 宿主调用 id（`tool/call` 与钩子里取到就带, 走回退时缺省）。 */
  callId?: string | undefined;
  /** 工具名（模型面名称）。 */
  toolName: string;
  /** 模型原始参数（原样透传, 不做归一）。 */
  arguments?: unknown;
  /** 摘要: `工具名` 加原始参数首行, 最多 120 字符。 */
  summary: string;
  /** 收到 `tool/call` 事件的时刻（Unix 毫秒）; 未见 `tool/call` 时取首次观测时刻。 */
  time: number;
  /** agent 标识（按 `agent.session` 的会话 id 或对象身份归一）。 */
  agent?: string | undefined;
  /** 会话 id（宿主 `session.id`）。 */
  sessionId?: string | undefined;
  /** 所在回合。 */
  turn?: number | undefined;
  /** 所在步。 */
  step?: number | undefined;
  /** 会话句柄引用（交给回调自查历史, 不复制整段会话历史）。 */
  session?: unknown;
  /** 审批时附带的审批请求投影。 */
  approval?: BoundaryApproval | undefined;
  /** 执行后附带的执行结果。 */
  result?: BoundaryExecutionResult | undefined;
}

/** 注册回调: 判别者返回判定或弃权（`undefined`）; 观察者返回值被忽略。 */
export type BoundaryCallback = (
  context: BoundaryContext,
) => JudgeResult | undefined | void | Promise<JudgeResult | undefined | void>;

/** 注册入参: 判别 id（必填）、用途（缺省判别）、时机与回调。 */
export interface BoundaryRegistration {
  /** 判别 id（约定 `<包名>:<用途>`, 注册者取 `:` 之前部分）。 */
  id: string;
  /** 用途（缺省 `judge`）。 */
  use?: BoundaryUse | undefined;
  /** 时机。 */
  stage: BoundaryStage;
  /** 回调。 */
  callback: BoundaryCallback;
}

/** `list()` 的注册项: 判别 id / 注册者 / 用途 / 时机 / 顺序（观察者顺序为空）。 */
export interface BoundaryEntry {
  /** 列表项类别（区分注册项与缺面报告项）。 */
  kind: "registration";
  /** 判别 id。 */
  id: string;
  /** 注册者（id 中 `:` 之前部分; 无冒号时与 id 同值）。 */
  owner: string;
  /** 用途。 */
  use: BoundaryUse;
  /** 时机。 */
  stage: BoundaryStage;
  /** 顺序（该时机判别链上的 1 基位次; 观察者为 `null`）。 */
  order: number | null;
}

/** 宿主观测面: 上下文面（`tool/call` 会话事件）与三个工具链钩子。 */
export type BoundaryFace =
  "context" | "pre-execute" | "approval" | "post-execute";

/** `list()` 的缺面报告项: 订阅失败时显式报告该面不可用, 供消费方自查。 */
export interface BoundaryFaceStatus {
  /** 列表项类别。 */
  kind: "face-unavailable";
  /** 不可用的面。 */
  face: BoundaryFace;
  /** 该面对应的时机（上下文面无时机）。 */
  stage?: BoundaryStage | undefined;
  /** 失败原因（订阅抛错原文）。 */
  reason: string;
}

/** `list()` 的返回项（单列表, 注册项与缺面报告项混排）。 */
export type BoundaryListItem = BoundaryEntry | BoundaryFaceStatus;

/** 服务面; 语义见 `docs/new-generation/IMPLEMENTATION.md` 5.3 与 `c-boundary/PLAN.md`。 */
export interface CBoundary {
  /** 注册判别者或观察者, 返回注销函数。 */
  register(registration: BoundaryRegistration): () => void;
  /** 列已登记判别与观察者（第二项起为缺面报告项, 无缺面时只有注册项）。 */
  list(): Promise<readonly BoundaryListItem[]>;
}
