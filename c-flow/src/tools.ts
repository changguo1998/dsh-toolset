/**
 * c-flow 三个模型工具: `c_flow_run` / `c_flow_decompose` / `c_flow_status`。
 *
 * 职责: 声明三个工具的参数 schema 与回执（回执直接返回数据对象, 不套 `{ ok }` 信封, 错误抛异常）,
 *   经 `cTool.register` 登记; 缺面告警一次并给出「可等 `ready` 重试」的结论由调用方处理。
 * 边界: 薄壳 —— 参数校验只到本工具自己的必填与取值; 树操作、验收与推进都在服务实现里
 *   （`c-flow/src/index.ts` 装配）。
 * 口径: `c-flow/PLAN.md` 第 1.2 节（三个工具）与第 7.12 节（登记面与信封）。
 */

import { asDisposer } from "./ctx.ts";
import type { Warn } from "./log.ts";

/** 运行流程的工具名。 */
export const RUN_TOOL = "c_flow_run";
/** 展开任务节点的工具名。 */
export const DECOMPOSE_TOOL = "c_flow_decompose";
/** 查任务树与推进状态的工具名。 */
export const STATUS_TOOL = "c_flow_status";

/** 三个工具名（清单与用例核对用）。 */
export const FLOW_TOOL_NAMES: readonly string[] = Object.freeze([
  RUN_TOOL,
  DECOMPOSE_TOOL,
  STATUS_TOOL,
]);

/** `c_flow_run` 的动作取值。 */
export type FlowRunAction = "new" | "continue" | "pause";

/** 动作取值表。 */
export const FLOW_RUN_ACTIONS: readonly FlowRunAction[] = Object.freeze([
  "new",
  "continue",
  "pause",
]);

/** `cTool` 的结构面（只取 `register`; 与 `CTool` 结构兼容）。 */
export interface ToolFace {
  /** 登记一个模型工具。 */
  register(spec: {
    readonly name: string;
    readonly description: string;
    readonly parameters: unknown;
    readonly execute: (
      input: unknown,
      context?: { readonly sessionId?: string | undefined },
    ) => Promise<unknown>;
    readonly shortDescription?: string;
    readonly source?: string;
    readonly initial?: boolean;
  }): unknown;
}

/** 三个工具背后的服务动作（由入口装配实现, 便于用例替换）。 */
export interface FlowToolApi {
  /** 运行流程（new / continue / pause）。 */
  run(
    action: FlowRunAction,
    input: Record<string, unknown>,
    sessionId: string | undefined,
  ): Promise<unknown>;
  /** 展开任务节点。 */
  decompose(
    input: Record<string, unknown>,
    sessionId: string | undefined,
  ): Promise<unknown>;
  /** 查任务树与推进状态。 */
  status(
    input: Record<string, unknown>,
    sessionId: string | undefined,
  ): Promise<unknown>;
}

/** 三个工具的参数 schema（JSON Schema 子集）。 */
export const RUN_PARAMETERS: Record<string, unknown> = Object.freeze({
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: [...FLOW_RUN_ACTIONS],
      description:
        "new 建根（唯一建根入口, 建完即暂停推进）/ continue 开启自动推进（当前任务已停住时先置回 pending 重跑）/ pause 暂停自动推进",
    },
    goal: {
      type: "string",
      description: "new 时的根节点目标（可选）",
    },
  },
  required: ["action"],
  additionalProperties: false,
});

/** `c_flow_decompose` 的参数 schema。 */
export const DECOMPOSE_PARAMETERS: Record<string, unknown> = Object.freeze({
  type: "object",
  properties: {
    parentId: {
      type: "string",
      description: "父节点 id（可选）; 缺省即当前任务, 给别的节点会被拒绝",
    },
    mode: {
      type: "string",
      description:
        "固定模式名; 给了即在当前任务下按阶段表建阶段骨架，不与 nodes 同给",
    },
    nodes: {
      type: "array",
      description:
        "子任务列表; 每项必填 goal 与 acceptKind（mechanical 带 acceptCommand, semantic 带 acceptCriteria，可另带 acceptCommand 先跑作证据），可选 plan / backend；语义验收标准只写子代理可在仓库内核对的事实",
      items: { type: "object" },
    },
  },
  additionalProperties: false,
});

/** `c_flow_status` 的参数 schema。 */
export const STATUS_PARAMETERS: Record<string, unknown> = Object.freeze({
  type: "object",
  properties: {
    rootId: {
      type: "string",
      description: "根节点 id（可选; 缺省取当前会话的当前树）",
    },
  },
  additionalProperties: false,
});

/** 取工具入参对象（兼容 `arguments` / `params` / `input` 三种包装）。 */
export function toolParams(input: unknown): Record<string, unknown> {
  if (input === null || typeof input !== "object") return {};
  const record = input as Record<string, unknown>;
  for (const key of ["arguments", "params", "input"]) {
    const inner = record[key];
    if (inner !== null && typeof inner === "object" && !Array.isArray(inner)) {
      return inner as Record<string, unknown>;
    }
  }
  return record;
}

/** 校验动作取值, 不合法即抛明示例外。 */
export function assertAction(value: unknown): FlowRunAction {
  if (value === "new" || value === "continue" || value === "pause") {
    return value;
  }
  throw new TypeError(
    `c-flow: c_flow_run 的 action 必须是 new / continue / pause（收到 ${String(value)}）`,
  );
}

/** 登记结果: 拿到注销句柄或未登记原因。 */
export type ToolRegisterOutcome =
  | { readonly registered: true; readonly dispose: () => void }
  | { readonly registered: false; readonly reason: "missing" | "failed" };

/** 读 `cTool` 面并登记三个工具（缺面回 `missing`, 由调用方在 `ready` 后重试一次）。 */
export function registerFlowTools(
  ctx: unknown,
  api: FlowToolApi,
  warn: Warn,
): ToolRegisterOutcome {
  const registrar = readToolFace(ctx);
  if (registrar === undefined) {
    warn("cTool 未就绪，三个 c_flow_* 工具暂未登记（等工具面就绪后重试一次）");
    return { registered: false, reason: "missing" };
  }
  const disposers: Array<() => void> = [];
  try {
    for (const spec of buildToolSpecs(api)) {
      disposers.push(asDisposer(registrar.register(spec)));
    }
  } catch (error) {
    for (const dispose of disposers.splice(0)) dispose();
    warn(`c_flow_* 工具登记失败: ${String(error)}`);
    return { registered: false, reason: "failed" };
  }
  let disposed = false;
  return {
    registered: true,
    dispose: (): void => {
      if (disposed) return;
      disposed = true;
      for (const dispose of disposers.splice(0).reverse()) dispose();
    },
  };
}

/** 从 ctx 读 `cTool` 面。 */
function readToolFace(ctx: unknown): ToolFace | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const get = (ctx as Record<string, unknown>)["get"];
  if (typeof get !== "function") return undefined;
  try {
    const value = (get as (key: string) => unknown).call(ctx, "cTool");
    if (value === null || value === undefined) return undefined;
    const face = value as Record<string, unknown>;
    return typeof face["register"] === "function"
      ? (value as unknown as ToolFace)
      : undefined;
  } catch {
    return undefined;
  }
}

/** 三个工具的声明（供登记与用例核对参数 schema）。 */
export function buildToolSpecs(api: FlowToolApi): readonly {
  readonly name: string;
  readonly description: string;
  readonly parameters: unknown;
  readonly shortDescription: string;
  readonly source: string;
  readonly initial: boolean;
  readonly execute: (
    input: unknown,
    context?: { readonly sessionId?: string | undefined },
  ) => Promise<unknown>;
}[] {
  return [
    {
      name: RUN_TOOL,
      description: [
        "运行流程：new 建自由根（唯一建根入口, 建完即暂停推进）、",
        "continue 开启自动推进（当前任务已停住时先置回待验收并重跑一次）、",
        "pause 暂停自动推进。回执给出根节点、当前节点与循环状态；",
        "固定模式分两步: 先 new 建根, 再用 c_flow_decompose 的 mode 参数在当前节点下建阶段骨架。",
      ].join(""),
      shortDescription: "运行流程（new / continue / pause）",
      parameters: RUN_PARAMETERS,
      source: "c-flow",
      initial: true,
      execute: async (input, context) => {
        const params = toolParams(input);
        const action = assertAction(params["action"]);
        return await api.run(action, params, context?.sessionId);
      },
    },
    {
      name: DECOMPOSE_TOOL,
      description: [
        "分解当前任务：把它变成父节点, 在其下挂子任务或按阶段表建骨架。",
        "parentId 可省（缺省即当前任务, 给别的节点即拒绝）;",
        "给 mode 按模式阶段表建骨架, 给 nodes 按子任务列表建子节点, 两者不可同给。",
        "每个子任务必须显式声明验收（mechanical 带 acceptCommand, 或 semantic 带 acceptCriteria; " +
          "semantic 可另带 acceptCommand, 验收前先跑作证据）, 否则整次拒绝; 子节点继承父节点的阶段。",
        "语义验收标准只写子代理可在仓库内核对的事实; 需要用户确认的节点改用机械验收（命令核对产物）或由用户用 flow set 人工置 done。",
        "回执给出新建节点与父节点 id。",
      ].join(""),
      shortDescription: "分解当前任务（挂子任务或建阶段骨架）",
      parameters: DECOMPOSE_PARAMETERS,
      source: "c-flow",
      initial: true,
      execute: async (input, context) =>
        await api.decompose(toolParams(input), context?.sessionId),
    },
    {
      name: STATUS_TOOL,
      description: [
        "查任务树与推进状态：返回任务树（先序）、循环状态、阶段记录与变更日志四段。",
        "当前任务以保持位清单（c-flow）为准, 这四段不含当前节点 id。只读，不改任何存续键。",
      ].join(""),
      shortDescription: "查任务树与推进状态（只读）",
      parameters: STATUS_PARAMETERS,
      source: "c-flow",
      initial: true,
      execute: async (input, context) =>
        await api.status(toolParams(input), context?.sessionId),
    },
  ];
}
