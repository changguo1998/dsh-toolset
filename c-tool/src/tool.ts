/**
 * c-tool 的模型工具 `c_tool_query`: 查询并揭示一个工具的全文。
 *
 * 职责: 参数为工具名（必填）; 按名查 catalog, 命中即写会话授权并经 cMemory 投递全文;
 *   重复查询只回「已揭示」; 未命中的名字回明确失败（PLAN 第 6 节第 2、3 条）。
 * 边界: 薄壳 —— 校验只到「工具名必填」, 严格参数校验由 `present.ts` 的派发前包装做;
 *   不增删工具、不改宿主工具表; 以 `initial: true` 经本包 `register` 登记（不可被门禁拦）。
 */

import type { ToolExecutionContext, ToolRegistration } from "./types.ts";
import { revealTool, type RevealDeps } from "./reveal.ts";

/** 模型工具名（与 `IMPLEMENTATION.md` 5.0.2 第 3 条一致）。 */
export const QUERY_TOOL_NAME = "c_tool_query";

/** 模型面短说明。 */
export const QUERY_SHORT_DESCRIPTION =
  "查询工具全文与完整参数 schema; 命中后本会话内可调用该工具";

/** 查询工具的参数 schema（模型面）。 */
export const QUERY_PARAMETERS: Record<string, unknown> = Object.freeze({
  type: "object",
  properties: {
    name: {
      type: "string",
      description: "要查询并揭示的工具名",
    },
  },
  required: ["name"],
  additionalProperties: false,
});

/** 完整说明（收进 catalog 的是空条目, 本工具为初始工具, 不进 catalog）。 */
export const QUERY_DESCRIPTION = [
  "查询并揭示一个工具的完整说明与完整参数 schema。模型面只呈现各工具的短说明与宽松占位参数,",
  "调用本工具并给出工具名后, 全文会注入本会话的保持位, 此后本会话可直接调用该工具。",
  "重复查询同一工具只回「已揭示」, 不重复投递; 未登记或已被静态移出的工具名回失败。",
].join("");

/** 查询回执（结构化, 模型可直接读）。 */
export interface QueryReceipt {
  /** 是否成功。 */
  readonly ok: boolean;
  /** 工具名（原样回显）。 */
  readonly name: string;
  /** 揭示状态: 首次揭示 / 已揭示 / 失败。 */
  readonly state: "revealed" | "already-revealed" | "failed";
  /** 全文是否已投递到保持位。 */
  readonly delivered?: boolean;
  /** 失败原因。 */
  readonly error?: string;
  /** 一行结论文案。 */
  readonly text: string;
}

/** 从登记派发来的执行入参里取参数对象（兼容 `arguments` / `params` / `input`）。 */
function toolParams(input: unknown): Record<string, unknown> {
  if (input === null || typeof input !== "object") return {};
  const record = input as Record<string, unknown>;
  for (const key of ["arguments", "params", "input"]) {
    const inner = record[key];
    if (inner !== null && typeof inner === "object" && !Array.isArray(inner))
      return inner as Record<string, unknown>;
  }
  return record;
}

/** 从登记派发来的执行入参或执行上下文里取会话 id。 */
function toolSessionId(
  input: unknown,
  context: ToolExecutionContext | undefined,
): string | undefined {
  if (typeof context?.sessionId === "string" && context.sessionId.length > 0)
    return context.sessionId;
  if (input !== null && typeof input === "object") {
    const value = (input as Record<string, unknown>)["sessionId"];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}

/**
 * 造 `c_tool_query` 的登记声明。
 *
 * @param deps 揭示依赖（授权集、catalog、cMemory 取面与告警）。
 * @returns 以初始工具身份可登记的声明。
 */
export function buildQueryTool(deps: RevealDeps): ToolRegistration {
  return {
    name: QUERY_TOOL_NAME,
    description: QUERY_DESCRIPTION,
    shortDescription: QUERY_SHORT_DESCRIPTION,
    parameters: QUERY_PARAMETERS,
    initial: true,
    source: "c-tool",
    async execute(
      input: unknown,
      context?: ToolExecutionContext,
    ): Promise<QueryReceipt> {
      const params = toolParams(input);
      const raw = params["name"] ?? params["tool"];
      const name = typeof raw === "string" ? raw.trim() : "";
      if (name.length === 0) {
        return {
          ok: false,
          name: "",
          state: "failed",
          error: "c_tool_query 需要非空参数 name（要查询的工具名）",
          text: "查询失败: 缺少工具名",
        };
      }
      const sessionId = toolSessionId(input, context);
      if (sessionId === undefined) {
        return {
          ok: false,
          name,
          state: "failed",
          error:
            "c_tool_query 无法确定会话 id, 不能写揭示授权（揭示按会话记录）",
          text: "查询失败: 缺少会话 id",
        };
      }
      const outcome = revealTool(deps, sessionId, name);
      if (!outcome.ok) {
        return {
          ok: false,
          name,
          state: "failed",
          error: outcome.reason,
          text: `查询失败: ${name} 未在 catalog 中`,
        };
      }
      if (outcome.state === "already-revealed") {
        return {
          ok: true,
          name,
          state: "already-revealed",
          delivered: false,
          text: `工具 ${name} 已在本会话揭示, 可直接调用（全文已投递, 不重复投递）`,
        };
      }
      return {
        ok: true,
        name,
        state: "revealed",
        delivered: outcome.delivered,
        text: outcome.delivered
          ? `已揭示工具 ${name}: 完整说明与参数 schema 已注入本会话, 可直接调用`
          : `已揭示工具 ${name}: 授权已写, 但完整说明未投递（cMemory 不可用）`,
      };
    },
  };
}
