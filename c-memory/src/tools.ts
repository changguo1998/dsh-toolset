/**
 * c-memory 的两个模型工具：`c_memory`（记忆读写）与 `c_memory_retain`（上下文保持）。
 *
 * 职责：自持工具登记的结构类型（不 import c-tool），把工具参数分派到服务面 ——
 * `c_memory` 的 query / note / delete 分别调 `search` / `write` / `delete`；
 * `c_memory_retain` 的 hold / release 调 `memorize`（release 即写空）。
 *
 * 边界：薄壳 —— 不自行落盘、不做检索逻辑；参数校验只到「必填字段与等级取值」。
 * 失败语义：缺 `cTool` 面或登记抛错只告警一次并记未登记，服务面与 C 级保持照常
 * （PLAN 第 4 节第 5 条）。
 */

import {
  createWarnOnce,
  describeError,
  readService,
  type WarnOnce,
} from "./faces.ts";
import { assertLevel } from "./store.ts";
import type { CMemory, MemoryLevel, MemorySearchOptions } from "./types.ts";

/** 工具登记声明的消费侧结构类型（`ctx.get("cTool")` 的 `register`）。 */
export interface ToolRegistrationLike {
  /** 模型面名称。 */
  readonly name: string;
  /** 完整说明。 */
  readonly description: string;
  /** 完整参数 schema。 */
  readonly parameters: unknown;
  /** 执行回调：收工具参数与 callId / agent / 会话 id。 */
  readonly execute: (input: unknown) => Promise<unknown>;
  /** 模型面首屏的短说明。 */
  readonly shortDescription?: string;
  /** 是否初始工具。 */
  readonly initial?: boolean;
}

/** 工具句柄（`cTool.register` 的返回）。 */
export interface ToolHandleLike {
  readonly name: string;
  dispose(): void;
}

/** `cTool` 服务面的消费侧结构类型。 */
export interface ToolFaceLike {
  register(registration: ToolRegistrationLike): ToolHandleLike;
}

/** `callId` / `agent` 由 c-tool 透传，本包按需取会话 id。 */
interface ToolExecuteInputLike {
  readonly arguments?: unknown;
  readonly params?: unknown;
  readonly input?: unknown;
  readonly sessionId?: unknown;
}

/** 从工具入参里取参数对象（兼容 `arguments` / `params` / `input` / 直接给参数表）。 */
function toolParams(input: unknown): Record<string, unknown> {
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

/** 取会话 id（c-tool 透传；缺省时服务面按唯一活跃会话兜底）。 */
function toolSessionId(input: unknown): string | undefined {
  if (input === null || typeof input !== "object") return undefined;
  const value = (input as ToolExecuteInputLike).sessionId;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** 必填字符串参数。 */
function requireString(
  params: Record<string, unknown>,
  name: string,
  where: string,
): string {
  const value = params[name];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`c-memory: ${where} 需要非空参数 ${name}`);
  }
  return value;
}

/** 可选字符串参数（空串视为未给）。 */
function optionalString(
  params: Record<string, unknown>,
  name: string,
): string | undefined {
  const value = params[name];
  return typeof value === "string" && value.trim().length > 0
    ? value
    : undefined;
}

/** 可选数字参数（非有限数视为未给）。 */
function optionalNumber(
  params: Record<string, unknown>,
  name: string,
): number | undefined {
  const value = params[name];
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/** 解析 query 的等级（数组或单个字符串；未给返回 `undefined`）。 */
function parseLevels(value: unknown): readonly MemoryLevel[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return [assertLevel(value as MemoryLevel)];
  if (!Array.isArray(value)) {
    throw new Error("c-memory: query 的 levels 必须是等级数组或单个等级");
  }
  if (value.length === 0) {
    throw new Error("c-memory: query 的 levels 不能是空数组");
  }
  return value.map((item) => assertLevel(item as MemoryLevel));
}

/** 保持位状态：`{ owner, held, updatedAt }`。 */
interface RetainState {
  readonly owner: string;
  readonly held: boolean;
  readonly updatedAt: number;
}

/** 从 `recall` 快照取某个所有者的状态。 */
async function retainState(
  memory: CMemory,
  owner: string,
): Promise<RetainState> {
  const items = await memory.recall();
  const found = items.find((item) => item.owner === owner);
  return found === undefined
    ? { owner, held: false, updatedAt: 0 }
    : { owner, held: true, updatedAt: found.updatedAt };
}

/** `c_memory` 的参数 schema（模型面）。 */
const MEMORY_PARAMETERS = Object.freeze({
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: ["query", "note", "delete"],
      description: "query 检索 / note 写入 / delete 删除",
    },
    keyword: { type: "string", description: "query 的检索词" },
    levels: {
      type: "array",
      items: { type: "string", enum: ["G", "P", "S"] },
      description: "query 限定的等级；缺省 G / P / S 全查",
    },
    level: {
      type: "string",
      enum: ["G", "P", "S"],
      description: "note 与 delete 的等级",
    },
    category: { type: "string", description: "条目分类" },
    key: { type: "string", description: "条目键；delete 缺省删整个分类" },
    text: { type: "string", description: "条目正文（note 必填）" },
    limit: { type: "number", description: "query 的返回条数上限" },
  },
  required: ["action"],
  additionalProperties: false,
});

/** `c_memory_retain` 的参数 schema（模型面）。 */
const RETAIN_PARAMETERS = Object.freeze({
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: ["hold", "release"],
      description: "hold 登记 / release 撤销",
    },
    owner: { type: "string", description: "保持位归属，每个包一个位置" },
    text: { type: "string", description: "注入正文；写空等同撤销" },
  },
  required: ["action", "owner"],
  additionalProperties: false,
});

/** 造 `c_memory` 的执行回调（三个 action 分派到服务面）。 */
function memoryExecute(memory: CMemory): (input: unknown) => Promise<unknown> {
  return async (input: unknown): Promise<unknown> => {
    const params = toolParams(input);
    const sessionId = toolSessionId(input);
    const action = requireString(params, "action", "c_memory");
    if (action === "query") {
      const keyword = requireString(params, "keyword", "action=query");
      const levels = parseLevels(params.levels);
      const category = optionalString(params, "category");
      const limit = optionalNumber(params, "limit");
      const options: MemorySearchOptions = {
        ...(levels === undefined ? {} : { levels }),
        ...(category === undefined ? {} : { category }),
        ...(limit === undefined ? {} : { limit }),
        ...(sessionId === undefined ? {} : { sessionId }),
      };
      return {
        ok: true,
        action,
        keyword,
        hits: await memory.search(keyword, options),
      };
    }
    if (action === "note") {
      const level = assertLevel(
        requireString(params, "level", "action=note") as MemoryLevel,
      );
      const category = requireString(params, "category", "action=note");
      const key = requireString(params, "key", "action=note");
      const text = requireString(params, "text", "action=note");
      const entry = await memory.write({
        level,
        category,
        key,
        text,
        ...(sessionId === undefined ? {} : { sessionId }),
      });
      return { ok: true, action, entry };
    }
    if (action === "delete") {
      const level = assertLevel(
        requireString(params, "level", "action=delete") as MemoryLevel,
      );
      const category = requireString(params, "category", "action=delete");
      const key = optionalString(params, "key");
      const deleted = await memory.delete({
        level,
        category,
        ...(key === undefined ? {} : { key }),
        ...(sessionId === undefined ? {} : { sessionId }),
      });
      return { ok: true, action, deleted };
    }
    throw new Error(
      `c-memory: c_memory 的 action 只接受 query / note / delete，收到 ${action}`,
    );
  };
}

/** 造 `c_memory_retain` 的执行回调（hold / release 分派到 `memorize`）。 */
function retainExecute(memory: CMemory): (input: unknown) => Promise<unknown> {
  return async (input: unknown): Promise<unknown> => {
    const params = toolParams(input);
    const action = requireString(params, "action", "c_memory_retain");
    const owner = requireString(params, "owner", "c_memory_retain");
    if (action === "hold") {
      const text = typeof params.text === "string" ? params.text : "";
      await memory.memorize(owner, text);
      return { ok: true, action, state: await retainState(memory, owner) };
    }
    if (action === "release") {
      await memory.memorize(owner, "");
      return { ok: true, action, state: await retainState(memory, owner) };
    }
    throw new Error(
      `c-memory: c_memory_retain 的 action 只接受 hold / release，收到 ${action}`,
    );
  };
}

/** 两个工具的登记声明（顺序固定：`c_memory` 在前）。 */
export function buildMemoryTools(memory: CMemory): ToolRegistrationLike[] {
  return [
    {
      name: "c_memory",
      shortDescription: "记忆读写：检索、写入、删除 G / P / S 三级条目",
      description:
        "记忆读写。action=query 按关键词检索 G（全局）/ P（项目）/ S（会话）三级条目，返回命中条目与得分；action=note 写入或覆盖（等级, 分类, 键）处的条目；action=delete 按键删除单条，缺省键时删整个分类。",
      parameters: MEMORY_PARAMETERS,
      execute: memoryExecute(memory),
    },
    {
      name: "c_memory_retain",
      shortDescription: "上下文保持：登记或撤销 C 级保持项",
      description:
        "上下文保持。action=hold 把一段正文登记到 C 级保持位（按归属覆盖，跨轮与跨压缩一直在场）；action=release 撤销该归属的保持项（等同写空）。返回保持位状态 { owner, held, updatedAt }。",
      parameters: RETAIN_PARAMETERS,
      execute: retainExecute(memory),
    },
  ];
}

/** 登记入参。 */
export interface RegisterToolsInput {
  /** 插件 ctx。 */
  readonly ctx: unknown;
  /** 服务面实现。 */
  readonly memory: CMemory;
  /** 告警器（同一原因只告警一次）；缺省自建。 */
  readonly warn?: WarnOnce;
}

/**
 * 登记两个工具；返回摘除函数（幂等）。
 * 缺 `cTool` 面或登记抛错只告警一次，不抛错打断装配。
 */
export function registerMemoryTools(input: RegisterToolsInput): () => void {
  const warn = input.warn ?? createWarnOnce();
  const face = readService<ToolFaceLike>(input.ctx, "cTool");
  if (face === undefined || typeof face.register !== "function") {
    warn(
      "no-c-tool",
      "cTool 服务面不可用，c_memory / c_memory_retain 未登记（服务面与保持位照常）",
    );
    return () => {};
  }
  const disposers: Array<() => void> = [];
  for (const registration of buildMemoryTools(input.memory)) {
    try {
      const handle = face.register(registration);
      disposers.push(() => {
        try {
          handle?.dispose();
        } catch {
          /* 宿主已摘除或 fiber 失效 */
        }
      });
    } catch (error) {
      warn(
        "tool-register",
        `工具 ${registration.name} 登记失败，记未登记：${describeError(error)}`,
      );
    }
  }
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    for (const dispose of disposers) dispose();
  };
}
