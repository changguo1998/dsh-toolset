/**
 * c-flow 的宿主可选取用面: `ctx.subagents` 与 `ctx.workflowEngine`。
 *
 * 职责: 结构面读取两个宿主面（不 import 宿主类型）、从会话实参取 `parent` 与会话 id、判子代理与
 *   side 会话, 以及「拉起并等结束」的统一等待（含 workflow 运行体的 `result` 与 `dispose`）。
 * 边界: 只读结构、只等结束, 不做预算与模型参数（`c-flow/PLAN.md` 第 7.7 节）; 缺面与取不到
 *   `parent` 由调用方按 fail-closed 标 `blocked`（第 7.8 节）。
 * 漂移面: `startActivation` 的选项字段与 `workflowEngine.start` 的 `parent` / `result` / `dispose`
 *   读法都集中在本文件（PLAN 第 5 节第 6 条）。
 */

import { readService } from "./ctx.ts";

/** 子代理拉起面的入参（宿主 `SubagentActivationSpec` 的字段子集）。 */
export interface SubagentStartInput {
  /** 已注册的 provider 名（宿主按名字解析, 缺省 `spawn`）。 */
  readonly provider: string;
  /** 子代理的短任务标签（宿主写进子级目录）。 */
  readonly label: string;
  /** 子代理的任务正文（宿主 ContentBlock 形态）。 */
  readonly prompt: ReadonlyArray<{
    readonly type: "text";
    readonly text: string;
  }>;
  /** 父 agent（宿主要求, 取不到即按缺面处理）。 */
  readonly parent: unknown;
  /** 取消信号（本包不设超时, 只在装配销毁时用一次性控制器）。 */
  readonly signal: AbortSignal;
  /** 结果交付方式: 本包自己等回执, 故取 `caller`。 */
  readonly delivery: "parent" | "caller";
}

/**
 * 组装 `startActivation` 的完整入参: 宿主新契约要求 provider / label / ContentBlock 正文 /
 * signal / delivery 全给, 缺任一项会在 provider 解析处抛 `NO_PROVIDER` 或形状错。
 */
export function subagentSpec(input: {
  readonly provider: string;
  readonly label: string;
  readonly prompt: string;
  readonly parent: unknown;
}): SubagentStartInput {
  return {
    provider: input.provider,
    label: input.label,
    prompt: [{ type: "text", text: input.prompt }],
    parent: input.parent,
    signal: new AbortController().signal,
    delivery: "caller",
  };
}

/** `ctx.subagents` 的结构面（只取 `startActivation`）。 */
export interface SubagentsFace {
  /** 拉起一次性子代理; 返回值形态按 `awaitActivation` 归一。 */
  startActivation(input: SubagentStartInput): unknown;
}

/** `ctx.workflowEngine.start` 的入参（`parent` 必填）。 */
export interface WorkflowStartInput {
  /** 编排脚本正文。 */
  readonly script: string;
  /** workflow 身份（meta）。 */
  readonly meta: Record<string, unknown>;
  /** 父 agent（宿主要求, 取不到即按缺面处理）。 */
  readonly parent: unknown;
}

/** `ctx.workflowEngine` 的结构面（只取 `start`）。 */
export interface WorkflowFace {
  /** 起一次 workflow 运行。 */
  start(input: WorkflowStartInput): unknown;
}

/** 两个宿主可选面的读取结果（缺面为 `undefined`）。 */
export interface HostFaces {
  /** 子代理面。 */
  readonly subagents: SubagentsFace | undefined;
  /** workflow 面。 */
  readonly workflowEngine: WorkflowFace | undefined;
}

/** 读两个宿主可选面。 */
export function readHostFaces(ctx: unknown): HostFaces {
  const subagents = readService<Record<string, unknown>>(ctx, "subagents");
  const workflow = readService<Record<string, unknown>>(ctx, "workflowEngine");
  return {
    subagents:
      subagents !== undefined &&
      typeof subagents["startActivation"] === "function"
        ? (subagents as unknown as SubagentsFace)
        : undefined,
    workflowEngine:
      workflow !== undefined && typeof workflow["start"] === "function"
        ? (workflow as unknown as WorkflowFace)
        : undefined,
  };
}

/** `ctx.agents` 的最小面（只取按会话 id 取活 agent 的 `get`）。 */
export interface AgentsRegistryFace {
  /** 按会话 id 取活 agent; 没有该会话时回 `undefined`。 */
  get(id: string): unknown;
}

/** 读 `ctx.agents` 面（结构守卫：`get` 可调用才算）。 */
export function readAgentsRegistry(
  ctx: unknown,
): AgentsRegistryFace | undefined {
  const agents = readService<Record<string, unknown>>(ctx, "agents");
  if (agents === undefined || typeof agents["get"] !== "function") {
    return undefined;
  }
  return agents as unknown as AgentsRegistryFace;
}

/** 只在对象形态下取字段值。 */
function fieldOf(value: unknown, key: string): unknown {
  if (value === null || typeof value !== "object") return undefined;
  return (value as Record<string, unknown>)[key];
}

/** 是否为子代理会话（`origin: "subagent"` 或 `delegationDepth > 0`）。 */
export function isSubagentSession(session: unknown): boolean {
  const header = fieldOf(session, "header");
  if (header === null || typeof header !== "object") return false;
  const record = header as Record<string, unknown>;
  if (record["origin"] === "subagent") return true;
  const depth = record["delegationDepth"];
  return typeof depth === "number" && depth > 0;
}

/** 是否为 side 会话（`header.origin === "side"`; `rewind` 仍是普通会话, 不在此列）。 */
export function isSideSession(session: unknown): boolean {
  const header = fieldOf(session, "header");
  if (header === null || typeof header !== "object") return false;
  return (header as Record<string, unknown>)["origin"] === "side";
}

/** 从 `session/created` 实参或 `turn/end` 实参取会话 id（`session.id` → `session.sessionId` → `event.sessionId`）。 */
export function sessionIdOf(args: readonly unknown[]): string | undefined {
  const session = args[0];
  const event = args[1];
  for (const candidate of [
    fieldOf(session, "id"),
    fieldOf(session, "sessionId"),
    fieldOf(event, "sessionId"),
  ]) {
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return undefined;
}

/**
 * 取 `parent: Agent`（`turn/end` 实参上的 `session.agent`）。
 *
 * 取不到即回 `undefined`, 由调用方按缺面标 `blocked`, 不编造一个父级
 * （`c-flow/DESIGN.md` 第 5.3 节第 4 条）。
 */
export function readParent(session: unknown): unknown {
  const agent = fieldOf(session, "agent");
  return agent === null || agent === undefined ? undefined : agent;
}

/**
 * 解析 `parent: Agent`: 先取 `turn/end` 实参上的 `session.agent`（旧宿主形态）,
 * 取不到再按会话 id 问 `ctx.agents.get`（rc.5 起该实参不再带 `agent`）。
 *
 * 两处都取不到即回 `undefined`, 由调用方按缺面标 `blocked`, 不编造父级
 * （`c-flow/DESIGN.md` 第 5.3 节第 4 条）。
 */
export function resolveParent(
  session: unknown,
  sessionId: string,
  agents: AgentsRegistryFace | undefined,
): unknown {
  const fromSession = readParent(session);
  if (fromSession !== undefined) return fromSession;
  if (agents === undefined) return undefined;
  try {
    const agent = agents.get(sessionId);
    return agent === null || agent === undefined ? undefined : agent;
  } catch {
    return undefined;
  }
}

/** 等待结束的结果。 */
export interface ActivationOutcome {
  /** 回执文本（子代理或 workflow 的结论原文; 取不到时为空串）。 */
  readonly text: string;
  /** 宿主的终止原因（`SubagentResult.stopReason` / `WorkflowResult.stopReason`; 缺省视为正常完成）。 */
  readonly stopReason?: string | undefined;
  /** 宿主给的失败说明（`SubagentResult.diagnostic`; 只在非正常结束时出现）。 */
  readonly diagnostic?: string | undefined;
  /** 宿主给的失败说明（`WorkflowResult.error`; 只在非正常结束时出现）。 */
  readonly error?: string | undefined;
  /** workflow 脚本的返回值（`WorkflowResult.value`; 只在结果对象自有该字段时带出, `null` 保留）。 */
  readonly value?: unknown;
  /** 回执正文块数（`output.length`; 0 表示子代理没产出正文，用于定位空回执）。 */
  readonly outputLength?: number | undefined;
}

/** 从结果对象取字段（非对象或字段缺失回 `undefined`）。 */
function fieldOfResult(value: unknown, key: string): unknown {
  if (value === null || typeof value !== "object") return undefined;
  if (Array.isArray(value)) return undefined;
  return (value as Record<string, unknown>)[key];
}

/** 结果对象是否自有该字段（区分「字段缺省」与「字段值为 null / undefined」）。 */
function hasOwnField(value: unknown, key: string): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  return Object.prototype.hasOwnProperty.call(value, key);
}

/** 结果对象可能是 Promise, 也可能带 `result` / `promise` / `done` 的等待位。 */
async function awaitResultOf(holder: unknown): Promise<unknown> {
  if (holder === null || holder === undefined) return holder;
  if (typeof holder === "object" && "then" in holder) {
    // await 之后必须继续递归: 宿主 `startActivation` 是 async, 解出的仍是带 `result` 的
    // 激活对象（Promise → SubagentActivation → result → SubagentResult 三层）
    return awaitResultOf((await (holder as Promise<unknown>)) as unknown);
  }
  if (typeof holder === "object") {
    const result = (holder as Record<string, unknown>)["result"];
    if (result !== undefined) return awaitResultOf(result);
    const promise = (holder as Record<string, unknown>)["promise"];
    if (promise !== undefined) return awaitResultOf(promise);
    const done = (holder as Record<string, unknown>)["done"];
    if (done !== undefined) return awaitResultOf(done);
  }
  return holder;
}

/** 是否为推理块：`ContentBlock` 的 `type === "reasoning"`，不参与回执正文。 */
function isReasoningBlock(value: unknown): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  return (value as Record<string, unknown>)["type"] === "reasoning";
}

/**
 * 从回执对象里取结论文本（字符串 / `text` / `message` / `content` / `output` / `summary` /
 * 文本块数组）。
 *
 * 宿主 `SubagentActivation.result` 解出的是 `SubagentResult`，其正文在 `output: ContentBlock[]`
 * （数组）或 `lastAssistantMessage`（数组）里——数组与嵌套对象都要递归展开，否则只认字符串会
 * 读到空串（真机表现为「回执里既无「通过」也无「不通过」」）。块数组里的 `reasoning` 块（推理
 * 文本）跳过：判词只看正文, 避免推理里提到「不通过」被先判否定词误命中（2026-12-17 真机）。
 */
export function readResultText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || typeof value !== "object") return "";
  if (isReasoningBlock(value)) return "";
  if (Array.isArray(value)) {
    return value
      .filter((item) => !isReasoningBlock(item))
      .map(readResultText)
      .join("\n");
  }
  const record = value as Record<string, unknown>;
  for (const key of [
    "text",
    "message",
    "content",
    "output",
    "summary",
    "lastAssistantMessage",
    "blocks",
  ]) {
    const field = record[key];
    if (field === undefined) continue;
    if (typeof field === "string" && field.length > 0) return field;
    if (typeof field === "object" && field !== null) {
      const text = readResultText(field);
      if (text !== "") return text;
    }
  }
  return "";
}

/**
 * 等一次拉起结束并取回执文本; 抛错原样上抛（由调用方按运行失败处理）。
 *
 * 除正文外一并带出 `stopReason` / `diagnostic` / `output` 长度与 workflow 的 `error` / `value`：
 * 正文为空时调用方要靠这几项区分「子代理没产出」「跑挂了」「provider 没回正文」三种情况;
 * 执行后端靠 `stopReason` 归失败, 成功时用 `value` 作 workflow 摘要。`value` 只在结果对象
 * 自有该字段时带出（`null` 保留）, 免得把「缺字段」与「无返回值」混为一谈。
 */
export async function awaitActivation(
  activation: unknown,
): Promise<ActivationOutcome> {
  const value = await awaitResultOf(activation);
  const stopReason = fieldOfResult(value, "stopReason");
  const diagnostic = fieldOfResult(value, "diagnostic");
  const error = fieldOfResult(value, "error");
  const output = fieldOfResult(value, "output");
  return {
    text: readResultText(value),
    ...(typeof stopReason === "string" && stopReason !== ""
      ? { stopReason }
      : {}),
    ...(typeof diagnostic === "string" && diagnostic !== ""
      ? { diagnostic }
      : {}),
    ...(typeof error === "string" && error !== "" ? { error } : {}),
    ...(hasOwnField(value, "value")
      ? { value: fieldOfResult(value, "value") }
      : {}),
    ...(Array.isArray(output) ? { outputLength: output.length } : {}),
  };
}
