/**
 * c-file 的三个模型工具：`c_file_structure` / `c_file_search` / `c_file_refs`。
 *
 * 职责: 工具声明（名称、说明、参数 schema）、参数校验、缺省搜索根的解析, 以及把调用分派到
 *   结构 / 搜索 / 引用三处实现; 另含服务面防御式读取与「同一原因只告警一次」的告警器。
 * 边界: 薄壳 —— 不做遍历、解析与判定; 缺 `cTool` 只告警一次且不登记工具, 缺 `cParse` 时
 *   工具照常登记、执行回明确错误回执（写明本包依赖 c-parse）。
 * 口径: 参数非法与执行失败都不抛错, 统一回 `{ ok: false, reason, error }`; 搜索与引用的
 *   缺省根取 `cPath.projectCwd(sessionId)`, 路径面缺失 / 会话 id 缺失 / 取目录抛错时回退
 *   `process.cwd()` 并各告警一次。
 */

import { runRefs } from "./refs.ts";
import { resolveSearchPattern, runSearch, type SearchDeps } from "./search.ts";
import { runStructure } from "./structure.ts";
import type {
  CParseLike,
  CPathLike,
  ErrorReceipt,
  RefsReceipt,
  RefsTarget,
  ResolvedConfig,
  SearchReceipt,
  StructureReceipt,
  StructureViewKind,
  ToolExecutionContextLike,
  ToolFaceLike,
  ToolHandleLike,
  ToolRegistrationLike,
} from "./types.ts";

/** 告警器: 同一 `key` 只写一次。 */
export type WarnOnce = (key: string, message: string) => void;

/** 造一个告警器: 写 stderr, 前缀 `[c-file] warn:`。 */
export function createWarnOnce(): WarnOnce {
  const warned = new Set<string>();
  return (key, message) => {
    if (warned.has(key)) return;
    warned.add(key);
    process.stderr.write(`[c-file] warn: ${message}\n`);
  };
}

/** 异常文本: Error 取 message, 其余 String 化。 */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 可选读取服务面: 先试 `ctx.get(name)`, 失败或空值再试直接属性读。
 * 两者都可能抛（代理宿主上未 inject 的属性读会抛）, 一律按缺失处理。
 */
export function readService<T>(
  ctx: unknown,
  serviceName: string,
): T | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const record = ctx as Record<string, unknown>;
  let getter: ((key: string) => unknown) | undefined;
  try {
    const raw = record["get"];
    if (typeof raw === "function") getter = raw as (key: string) => unknown;
  } catch {
    getter = undefined;
  }
  if (getter !== undefined) {
    try {
      const service = getter.call(ctx, serviceName);
      if (service !== undefined && service !== null) return service as T;
    } catch {
      /* 严格模式读取异常 → 视为缺失 */
    }
    // 有 get 的 ctx 一律只走 get: cordis 严格模式下读未 inject 的属性会抛。
    return undefined;
  }
  try {
    const direct = record[serviceName];
    if (direct !== undefined && direct !== null) return direct as T;
  } catch {
    /* 不可读即视为缺失 */
  }
  return undefined;
}

/** 工具入参里取参数对象（兼容 `arguments` / `params` / `input` / 直接给参数表）。 */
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

/** 取会话 id（执行上下文优先, 入参兜底）。 */
function toolSessionId(
  input: unknown,
  context: ToolExecutionContextLike | undefined,
): string | undefined {
  if (typeof context?.sessionId === "string" && context.sessionId.length > 0)
    return context.sessionId;
  if (input === null || typeof input !== "object") return undefined;
  const value = (input as { sessionId?: unknown }).sessionId;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** 必填非空字符串参数。 */
function requireString(
  params: Record<string, unknown>,
  name: string,
  where: string,
): string {
  const value = params[name];
  if (typeof value !== "string" || value.trim().length === 0)
    throw new Error(`${where} 需要非空参数 ${name}`);
  return value;
}

/** 必填锚点参数: 去首尾空白与前导 `#` 后不得为空（`#a` 与 `a` 等价）。 */
function requireAnchor(params: Record<string, unknown>, where: string): string {
  const raw = requireString(params, "anchor", where).trim();
  const value = raw.replace(/^#+/, "").trim();
  if (value.length === 0)
    throw new Error(`${where} 的参数 anchor 去掉前导 # 后不能为空`);
  return value;
}

/** 可选非空字符串参数（空串视为未给）。 */
function optionalString(
  params: Record<string, unknown>,
  name: string,
): string | undefined {
  const value = params[name];
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}

/** 可选正整数参数（非法值抛错, 由调用方转错误回执）。 */
function optionalPositiveInt(
  params: Record<string, unknown>,
  name: string,
  where: string,
): number | undefined {
  const value = params[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1)
    throw new Error(`${where} 的参数 ${name} 必须是正整数`);
  return value;
}

/** 可选布尔参数（非布尔值抛错）。 */
function optionalBoolean(
  params: Record<string, unknown>,
  name: string,
  where: string,
): boolean | undefined {
  const value = params[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean")
    throw new Error(`${where} 的参数 ${name} 必须是布尔值`);
  return value;
}

/** 工具运行时: ctx、归一配置与告警器（三个执行回调共用）。 */
interface ToolRuntime {
  readonly ctx: unknown;
  readonly config: ResolvedConfig;
  readonly warn: WarnOnce;
}

/** 取解析面; 缺失时告警一次并回 `undefined`。 */
function parseOf(runtime: ToolRuntime): CParseLike | undefined {
  const face = readService<CParseLike>(runtime.ctx, "cParse");
  if (
    face === undefined ||
    typeof face.structure !== "function" ||
    typeof face.extractTargets !== "function"
  ) {
    runtime.warn(
      "no-c-parse",
      "cParse 服务面不可用：本包三个文件工具依赖 c-parse（结构 / 搜索 / 引用都取自解析面）, 执行时回错误回执",
    );
    return undefined;
  }
  return face;
}

/** 缺解析面的固定错误回执（写明本包依赖 c-parse）。 */
const PARSE_UNAVAILABLE: ErrorReceipt = Object.freeze({
  ok: false,
  reason: "c-parse-unavailable",
  error:
    'c-file 的三个工具依赖 c-parse 解析服务（ctx.get("cParse")）；当前解析面不可用, 请确认 @dsh-toolset/c-parse 已装配',
});

/** 缺省搜索根: `cPath.projectCwd(sessionId)`, 三级回退都告警一次后取 `process.cwd()`。 */
async function defaultRoot(
  runtime: ToolRuntime,
  sessionId: string | undefined,
): Promise<string> {
  const cPath = readService<CPathLike>(runtime.ctx, "cPath");
  if (cPath === undefined || typeof cPath.projectCwd !== "function") {
    runtime.warn(
      "no-c-path",
      "cPath 服务面不可用，搜索与引用的缺省根回退 process.cwd()",
    );
    return process.cwd();
  }
  if (sessionId === undefined) {
    runtime.warn(
      "no-session-id",
      "执行上下文没有会话 id，搜索与引用的缺省根回退 process.cwd()",
    );
    return process.cwd();
  }
  try {
    const cwd = await cPath.projectCwd(sessionId);
    if (typeof cwd === "string" && cwd.length > 0) return cwd;
    runtime.warn(
      "project-cwd-empty",
      `cPath.projectCwd 回空，搜索与引用的缺省根回退 process.cwd()`,
    );
    return process.cwd();
  } catch (error) {
    runtime.warn(
      "project-cwd-failed",
      `cPath.projectCwd 抛错（${describeError(error)}），搜索与引用的缺省根回退 process.cwd()`,
    );
    return process.cwd();
  }
}

/** 装配错误回执的公共壳。 */
function failure(reason: string, error: unknown): ErrorReceipt {
  return {
    ok: false,
    reason,
    error: describeError(error),
  };
}

/** `c_file_structure` 的执行体。 */
async function executeStructure(
  runtime: ToolRuntime,
  input: unknown,
): Promise<StructureReceipt | ErrorReceipt> {
  const parse = parseOf(runtime);
  if (parse === undefined) return PARSE_UNAVAILABLE;
  const params = toolParams(input);
  let path: string;
  let kind: StructureViewKind | undefined;
  try {
    path = requireString(params, "path", "c_file_structure");
    const wanted = optionalString(params, "kind");
    if (wanted !== undefined) {
      if (wanted !== "symbols" && wanted !== "sections" && wanted !== "outline")
        return {
          ok: false,
          reason: "invalid-arguments",
          error: `c_file_structure 的 kind 只能是 symbols / sections / outline, 收到 ${wanted}`,
        };
      kind = wanted;
    }
  } catch (error) {
    return failure("invalid-arguments", error);
  }
  try {
    return await runStructure(
      { path, ...(kind === undefined ? {} : { kind }) },
      { parse },
    );
  } catch (error) {
    return failure("structure-failed", error);
  }
}

/** `c_file_search` 的执行体。 */
async function executeSearch(
  runtime: ToolRuntime,
  input: unknown,
  context: ToolExecutionContextLike | undefined,
): Promise<SearchReceipt | ErrorReceipt> {
  const parse = parseOf(runtime);
  if (parse === undefined) return PARSE_UNAVAILABLE;
  const params = toolParams(input);
  let pattern: string;
  let mode: "text" | "symbols" | "sections";
  let root: string;
  let language: string | undefined;
  let limit: number | undefined;
  try {
    pattern = requireString(params, "pattern", "c_file_search");
    const resolved = resolveSearchPattern(
      pattern,
      optionalString(params, "kind"),
    );
    if ("error" in resolved)
      return { ok: false, reason: "invalid-arguments", error: resolved.error };
    mode = resolved.mode;
    pattern = resolved.pattern;
    language = optionalString(params, "language");
    limit = optionalPositiveInt(params, "limit", "c_file_search");
    const given = optionalString(params, "path");
    root = given ?? (await defaultRoot(runtime, toolSessionId(input, context)));
  } catch (error) {
    return failure("invalid-arguments", error);
  }
  const deps: SearchDeps = { parse, config: runtime.config };
  try {
    return await runSearch(
      {
        root,
        pattern,
        mode,
        ...(language === undefined ? {} : { language }),
        ...(limit === undefined ? {} : { limit }),
      },
      deps,
    );
  } catch (error) {
    return failure("search-failed", error);
  }
}

/** `c_file_refs` 的执行体。 */
async function executeRefs(
  runtime: ToolRuntime,
  input: unknown,
  context: ToolExecutionContextLike | undefined,
): Promise<RefsReceipt | ErrorReceipt> {
  const parse = parseOf(runtime);
  if (parse === undefined) return PARSE_UNAVAILABLE;
  const params = toolParams(input);
  let target: RefsTarget;
  let symbol: string | undefined;
  let doc: string | undefined;
  let anchor: string | undefined;
  let root: string;
  let projectRoot: string | undefined;
  let transitive = false;
  try {
    const wanted = optionalString(params, "target") ?? "symbol";
    if (wanted !== "symbol" && wanted !== "doc" && wanted !== "anchor")
      return {
        ok: false,
        reason: "invalid-arguments",
        error: `c_file_refs 的 target 只能是 symbol / doc / anchor, 收到 ${wanted}`,
      };
    target = wanted;
    const given = optionalString(params, "path");
    if (target === "symbol") {
      symbol = requireString(params, "symbol", "target=symbol 的 c_file_refs");
      transitive =
        optionalBoolean(params, "transitive", "c_file_refs") ?? false;
      root =
        given ?? (await defaultRoot(runtime, toolSessionId(input, context)));
    } else {
      doc = requireString(
        params,
        "doc",
        `target=${target} 的 c_file_refs`,
      ).trim();
      if (target === "anchor")
        anchor = requireAnchor(params, "target=anchor 的 c_file_refs");
      const flag = optionalBoolean(params, "transitive", "c_file_refs");
      if (flag === true)
        return {
          ok: false,
          reason: "invalid-arguments",
          error: `c_file_refs 的 target=${target} 不支持 transitive（只有 target=symbol 支持传递闭包）`,
        };
      projectRoot = await defaultRoot(runtime, toolSessionId(input, context));
      root = given ?? projectRoot;
    }
  } catch (error) {
    return failure("invalid-arguments", error);
  }
  try {
    return await runRefs(
      {
        root,
        target,
        transitive,
        ...(symbol === undefined ? {} : { symbol }),
        ...(doc === undefined ? {} : { doc }),
        ...(anchor === undefined ? {} : { anchor }),
        ...(projectRoot === undefined ? {} : { projectRoot }),
      },
      { parse, config: runtime.config },
    );
  } catch (error) {
    return failure("refs-failed", error);
  }
}

/** `c_file_structure` 的参数 schema（模型面）。 */
const STRUCTURE_PARAMETERS = Object.freeze({
  type: "object",
  properties: {
    path: { type: "string", description: "要理解结构的文件路径（必填）" },
    kind: {
      type: "string",
      enum: ["symbols", "sections", "outline"],
      description:
        "符号树 symbols / 节树 sections / 两层大纲 outline；缺省按内容选择（文档取节树, 其余取符号树）",
    },
  },
  required: ["path"],
  additionalProperties: false,
});

/** `c_file_search` 的参数 schema（模型面）。 */
const SEARCH_PARAMETERS = Object.freeze({
  type: "object",
  properties: {
    path: {
      type: "string",
      description: "搜索根（文件或目录）；缺省取当前项目工作目录",
    },
    pattern: {
      type: "string",
      description:
        "匹配模式：字面量（默认）、`re:` 前缀或 `/.../` 包裹的正则；结构类模式可加 `symbols:` / `sections:` 前缀",
    },
    language: {
      type: "string",
      description: "限定语言（如 ts / py / md）；缺省按文件内容自动识别",
    },
    limit: { type: "number", description: "命中条数上限；缺省取配置 maxHits" },
    kind: {
      type: "string",
      enum: ["text", "symbols", "sections"],
      description:
        "匹配方式：text 逐行匹配 / symbols 与 sections 按 c-parse 结构节点比对；缺省按 pattern 前缀判定",
    },
  },
  required: ["pattern"],
  additionalProperties: false,
});

/** `c_file_refs` 的参数 schema（模型面）。 */
const REFS_PARAMETERS = Object.freeze({
  type: "object",
  properties: {
    target: {
      type: "string",
      enum: ["symbol", "doc", "anchor"],
      description:
        "目标种类；缺省 symbol。symbol 查符号调用点与引用点；doc 查指向目标文档的 Markdown 引用（忽略锚点）；anchor 查指向目标文档指定锚点的引用",
    },
    symbol: {
      type: "string",
      description: "目标符号名（target=symbol 时必填）",
    },
    doc: {
      type: "string",
      description:
        "目标文档路径（target=doc / anchor 时必填；相对路径按项目根解析，也可传绝对路径）",
    },
    anchor: {
      type: "string",
      description:
        "锚点文本（target=anchor 时必填；`#` 后的文本，可带前导 `#`）",
    },
    path: {
      type: "string",
      description: "搜索根（文件或目录，限定扫描面）；缺省取当前项目工作目录",
    },
    transitive: {
      type: "boolean",
      description:
        "是否取传递闭包（仅 target=symbol 支持；对 doc / anchor 传 true 回 invalid-arguments）",
    },
  },
  required: [],
  additionalProperties: false,
});

/** 三个工具的登记声明（顺序固定：结构 / 搜索 / 引用）。 */
export function buildFileTools(runtime: ToolRuntime): ToolRegistrationLike[] {
  return [
    {
      name: "c_file_structure",
      shortDescription: "理解代码或文档结构：符号树 / 节树 / 两层大纲",
      initial: true,
      description:
        "理解代码或文档结构。kind=symbols 给符号树（函数、类、方法、变量等）, kind=sections 给文档节树（标题层级、代码块、链接）, kind=outline 把符号树或节树压成带行号的两层大纲（第三层起折叠为省略标记）。节点带结构化位置 { path, start, end } 与紧凑文本 path:起行-止行。",
      parameters: STRUCTURE_PARAMETERS,
      execute: (input: unknown): Promise<unknown> =>
        executeStructure(runtime, input),
    },
    {
      name: "c_file_search",
      shortDescription: "搜索代码或文档位置：文本逐行匹配或结构节点比对",
      initial: true,
      description:
        "搜索代码或文档位置。pattern 为字面量时逐行子串匹配, 为 `re:` 前缀或 `/.../` 包裹时按正则逐行匹配；加 `symbols:` / `sections:` 前缀或用 kind 指定时按 c-parse 的结构节点比对。命中按 limit（缺省取配置 maxHits）截断并置 truncated, 每条命中带结构化位置与紧凑文本。",
      parameters: SEARCH_PARAMETERS,
      execute: (
        input: unknown,
        context?: ToolExecutionContextLike,
      ): Promise<unknown> => executeSearch(runtime, input, context),
    },
    {
      name: "c_file_refs",
      shortDescription: "查询引用位置：符号引用、文档互链与锚点引用",
      initial: true,
      description:
        "查询引用位置。target=symbol 时按 path（文件或目录）逐文件现算该符号的调用点与引用点（不做索引）；transitive 为真时对命中文件声明的符号再展开一层并按位置去重。target=doc / anchor 时只扫 Markdown 文件（.md / .markdown），识别标准链接 [x](目标)、wiki 链接 [[目标#锚点]] 与行内代码 `目标` / `目标#锚点`，路径按当前文件相对与项目根相对解析；target=doc 忽略锚点，target=anchor 要求锚点匹配，均不支持 transitive。结果按文件分组，带结构化位置、层数与可选 via，超上限置 truncated。",
      parameters: REFS_PARAMETERS,
      execute: (
        input: unknown,
        context?: ToolExecutionContextLike,
      ): Promise<unknown> => executeRefs(runtime, input, context),
    },
  ];
}

/** 登记入参。 */
export interface RegisterToolsInput {
  /** 插件 ctx。 */
  readonly ctx: unknown;
  /** 归一后的配置。 */
  readonly config: ResolvedConfig;
  /** 告警器（同一原因只告警一次）；缺省自建。 */
  readonly warn?: WarnOnce;
}

/**
 * 登记三个工具; 返回幂等的摘除函数。
 *
 * 缺 `cTool` 面时只告警一次且不登记任何工具, 仍返回可用的卸载函数; 单条登记抛错只告警
 * 一次并记未登记, 不打断装配。
 */
export function registerFileTools(input: RegisterToolsInput): () => void {
  const warn = input.warn ?? createWarnOnce();
  const face = readService<ToolFaceLike>(input.ctx, "cTool");
  if (face === undefined || typeof face.register !== "function") {
    warn(
      "no-c-tool",
      "cTool 服务面不可用，c_file_structure / c_file_search / c_file_refs 未登记（本包无服务面）",
    );
    return (): void => {};
  }
  const runtime: ToolRuntime = { ctx: input.ctx, config: input.config, warn };
  const disposers: Array<() => void> = [];
  for (const registration of buildFileTools(runtime)) {
    try {
      const handle: ToolHandleLike = face.register(registration);
      disposers.push(() => {
        try {
          handle.dispose();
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
  return (): void => {
    if (disposed) return;
    disposed = true;
    for (const dispose of disposers) dispose();
  };
}
