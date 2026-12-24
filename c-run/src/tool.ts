/**
 * `c_run` 模型工具: 声明与执行体(5.0.2 第 13 条)。
 *
 * 职责: 经 `ctx.get("cTool")` 登记 `c_run`, 参数面即 `RunExecInput` 六项; 执行体把参数归一并
 *   转调服务面 `exec`, 抛出转成结构化回执(`{ ok: false, error }`), 不把异常抛给模型。
 * 边界: 不做语法检查、不选解释器(全部归服务面); `language` 必填, 归一后交服务面, 不做自动识别。
 */

import type { ApprovalMode } from "./config.ts";
import { asNonEmptyString, asRecord, readService } from "./faces.ts";
import { normalizeLanguage } from "./languages.ts";
import type { RunExecInput, RunExecResult } from "./index.ts";

/**
 * c-tool 登记面的结构类型(不 import 对方实现, 也不为其单列构建依赖; 字段与
 * `ToolRegistration` / `ToolHandle` / `ToolExecutionContext` 对齐)。
 */
export interface ToolHandleLike {
  readonly name: string;
  dispose(): void;
}

/** 工具执行上下文的结构面。 */
export interface ToolExecutionContextLike {
  readonly callId?: string | undefined;
  readonly agent?: unknown;
  readonly sessionId?: string | undefined;
}

/** 工具登记入参的结构面。 */
export interface ToolRegistrationLike {
  readonly name: string;
  readonly description: string;
  readonly parameters: unknown;
  readonly execute: (
    input: unknown,
    context?: ToolExecutionContextLike,
  ) => Promise<unknown>;
  readonly shortDescription?: string | undefined;
  readonly source?: string | undefined;
  /** 是否初始工具（保留完整定义、不走短说明与揭示）；缺省非初始。 */
  readonly initial?: boolean | undefined;
}

/** cTool 服务面的结构面。 */
export interface ToolFaceLike {
  register(registration: ToolRegistrationLike): ToolHandleLike;
}

/** 工具名。 */
export const TOOL_NAME = "c_run";

/** 模型面首屏短说明。 */
export const TOOL_SHORT_DESCRIPTION =
  "执行命令或脚本(必须指定 language: bash / python / node), 执行前做语法检查并回 stdout / stderr / 退出码";

/** 完整说明。 */
export const TOOL_DESCRIPTION =
  "用 bash 或 bash 之外的解释器执行一段命令或脚本。必须显式指定 language(bash / python / node), " +
  "不按脚本内容自动识别; python / node 按工作目录解析解释器(项目 .venv / uv / 版本管理器)。" +
  "执行前做语法检查, 语法错直接回错、不执行; 单次执行不保状态。返回 stdout / stderr / 退出码, " +
  "输出超过上限时只留尾部并落盘, 超时可辨(timedOut)。";

/** 参数说明(JSON Schema 子集)。 */
export const TOOL_PARAMETERS = {
  type: "object",
  properties: {
    language: {
      type: "string",
      enum: ["bash", "python", "node"],
      description: "执行语言(必填); 取 bash / python / node",
    },
    script: {
      type: "string",
      description: "要执行的命令或脚本正文(经 stdin 投递, 不落临时脚本)",
    },
    cwd: {
      type: "string",
      description: "执行目录; 省略时用宿主进程当前目录",
    },
    approval: {
      type: "string",
      enum: ["never", "ask"],
      description: "审批方式; 省略时取本包配置(缺省 never)",
    },
    env: {
      type: "object",
      description: "追加到执行环境的环境变量(键限 [A-Za-z_][A-Za-z0-9_]*)",
      additionalProperties: { type: "string" },
    },
    timeoutMs: {
      type: "number",
      description: "执行上限(毫秒); 缺省 1 分钟, 上限 10 分钟",
    },
  },
  required: ["language", "script"],
  additionalProperties: false,
} as const;

/** 工具执行体依赖。 */
export interface RunToolDeps {
  readonly exec: (input: RunExecInput) => Promise<RunExecResult>;
  /** 记下本次调用的会话 id(溢写目录取会话目录用)。 */
  readonly noteSession?: ((sessionId: string | undefined) => void) | undefined;
}

/** 工具成功回执。 */
export interface RunToolSuccess extends RunExecResult {
  readonly ok: true;
}

/** 工具失败回执(不抛异常给模型)。 */
export interface RunToolFailure {
  readonly ok: false;
  readonly error: string;
}

/** 工具回执。 */
export type RunToolReceipt = RunToolSuccess | RunToolFailure;

/** 参数归一结果。 */
type ParsedInput =
  | { readonly ok: true; readonly input: RunExecInput }
  | { readonly ok: false; readonly error: string };

/** 归一 `env`: 只收对象形态与字符串值。 */
function parseEnv(value: unknown): Record<string, string> | undefined {
  const record = asRecord(value);
  if (record === undefined) return undefined;
  const env: Record<string, string> = {};
  for (const [key, item] of Object.entries(record)) {
    if (typeof item === "string") env[key] = item;
  }
  return env;
}

/**
 * 拆掉工具入参的包装：`cTool.register` 派发时给的是 `{ arguments, callId, agent, … }`
 * 执行上下文，模型参数在 `arguments` 里；宿主直调则可能是 `params` / `input` 或裸参数表。
 * 四种形态都认（与 c-memory / c-flow 同口径），否则真机上参数会被整体读成空。
 */
function unwrapArguments(input: unknown): unknown {
  const record = asRecord(input);
  if (record === undefined) return input;
  for (const key of ["arguments", "params", "input"] as const) {
    const wrapped = record[key];
    if (wrapped !== null && typeof wrapped === "object") return wrapped;
  }
  return record;
}

/** 归一工具入参; language / script 必填, 语言写法不认识时回错, 其余非法值按未给处理。 */
export function parseToolInput(input: unknown): ParsedInput {
  const record = asRecord(unwrapArguments(input));
  if (record === undefined) {
    return { ok: false, error: "c-run: 参数必须是对象" };
  }
  const script = record["script"];
  if (typeof script !== "string" || script.trim().length === 0) {
    return { ok: false, error: "c-run: 参数 script 必须是非空字符串" };
  }
  const rawLanguage = record["language"];
  if (
    rawLanguage === undefined ||
    (typeof rawLanguage === "string" && rawLanguage.trim() === "")
  ) {
    return {
      ok: false,
      error: "c-run: 参数 language 必须指定(bash / python / node)",
    };
  }
  const language = normalizeLanguage(rawLanguage);
  if (language === undefined) {
    return {
      ok: false,
      error: `c-run: 不支持的语言「${String(rawLanguage)}」(取 bash / python / node)`,
    };
  }
  const approval: ApprovalMode | undefined =
    record["approval"] === "never" || record["approval"] === "ask"
      ? record["approval"]
      : undefined;
  const cwd = asNonEmptyString(record["cwd"]);
  const env = parseEnv(record["env"]);
  const timeoutMs =
    typeof record["timeoutMs"] === "number" &&
    Number.isFinite(record["timeoutMs"])
      ? record["timeoutMs"]
      : undefined;

  return {
    ok: true,
    input: {
      script,
      language,
      ...(cwd === undefined ? {} : { cwd }),
      ...(approval === undefined ? {} : { approval }),
      ...(env === undefined ? {} : { env }),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    },
  };
}

/** 工具声明(不含执行体)。 */
export function runToolDeclaration(deps: RunToolDeps): ToolRegistrationLike {
  return {
    name: TOOL_NAME,
    description: TOOL_DESCRIPTION,
    shortDescription: TOOL_SHORT_DESCRIPTION,
    parameters: TOOL_PARAMETERS,
    source: "c-run",
    initial: true,
    execute: async (
      input: unknown,
      context?: ToolExecutionContextLike,
    ): Promise<RunToolReceipt> => {
      deps.noteSession?.(context?.sessionId);
      const parsed = parseToolInput(input);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      try {
        // agent / callId 透传给 exec: 审批面按 req.agent.session 判会话, callId 供自动审批对齐调用
        const result = await deps.exec({
          ...parsed.input,
          ...(context?.agent === undefined ? {} : { agent: context.agent }),
          ...(typeof context?.callId === "string"
            ? { callId: context.callId }
            : {}),
        });
        return { ok: true, ...result };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };
}

/** 读取 cTool 服务面(缺面 / 形状不符回 `undefined`)。 */
export function readToolFace(ctx: unknown): ToolFaceLike | undefined {
  const face = readService<ToolFaceLike>(ctx, "cTool");
  if (face === undefined) return undefined;
  if (asRecord(face) === undefined) return undefined;
  if (typeof face.register !== "function") return undefined;
  return face;
}

/** 登记 `c_run`; 缺面回 `registered: false`(装配层告警)。 */
export function registerRunTool(options: {
  readonly face: ToolFaceLike | undefined;
  readonly deps: RunToolDeps;
  readonly warn: (message: string) => void;
}): { readonly registered: boolean; readonly dispose: () => void } {
  const noop = (): void => {};
  const face = options.face;
  if (face === undefined) {
    options.warn("[c-run] warn: cTool 不可用, 模型工具 c_run 未登记");
    return { registered: false, dispose: noop };
  }
  let handle: ToolHandleLike;
  try {
    handle = face.register(runToolDeclaration(options.deps));
  } catch (error) {
    options.warn(`[c-run] warn: 工具登记失败: ${String(error)}`);
    return { registered: false, dispose: noop };
  }
  let disposed = false;
  return {
    registered: true,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      try {
        handle.dispose();
      } catch {
        // cTool 已卸载: 忽略。
      }
    },
  };
}
