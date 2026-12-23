// TUI/src/app/adapter/c-log-tool.ts — 模型面工具 `c_log`（读日志原文：shell / notice / tui / runtime）
//
// 职责: 工具声明（名称、说明、参数 schema）、参数归一化、把调用分派到 `c-log.ts` 的数据面,
//   并在装配期经 `cTool.register` 登记（与 c-file 等包同一入口, 带 catalog 与揭示）。
// 边界: 薄壳 —— 不做文件读取、事件解析与缓冲实现; 缺 `cTool` 只告警一次且不登记工具; 缺
//   `sessionQuery` 时 notice 来源、缺 `localNotices` 时 tui / runtime 来源回明确失败。
// 口径: 参数只有来源 / 条数 / 起始时间三项（IMPLEMENTATION.md 5.21）; 非法参数与执行失败
//   都不抛错, 统一回 `{ ok: false, source, error, text }`。会话 id 取执行上下文的会话,
//   缺省回落装配时拿到的会话（`context.sessionId` 优先）。
//
// 取代关系（2026-12-12 用户裁定）: 旧代两个工具 `tui_local_log`（读 `tui-local.jsonl`）与
// `notice_history`（读 notice 原文）合并为本工具的两个来源；2026-12-23 新增 tui / runtime
// 两个进程内缓冲来源。

import {
  CLOG_DEFAULT_LIMIT,
  CLOG_MAX_LIMIT,
  CLOG_SOURCES,
  normalizeLimit,
  parseNoticeEvents,
  parseSince,
  readSessionEventLog,
  readShellLog,
  renderLocalNoticeLog,
  renderNoticeLog,
  renderShellLog,
  takeRecent,
  type CLogSource,
} from "./c-log.ts";
import type { LocalNoticeReader } from "./local-notices.ts";
import { readService } from "../runtime/context.ts";
import type { SessionQueryLike, SessionStoreLike } from "./types.ts";

/** 工具名（与 IMPLEMENTATION.md 第 6 节一致）。 */
export const CLOG_TOOL_NAME = "c_log";

/** 模型面短说明。 */
export const CLOG_SHORT_DESCRIPTION =
  "读日志原文：shell（$ 命令与输出）/ notice（宿主 notice 历史）/ tui（TUI 本地提示）/ runtime（stderr 外部日志）";

/** 完整说明（收进 catalog）。 */
export const CLOG_DESCRIPTION = [
  "读日志原文。source=shell 取本会话 $ 模式执行过的命令与输出（会话目录 shell.log，含轮转副本）；",
  "source=notice 取宿主 notice 历史原文，即已被压缩折叠出上下文、会话日志里仍在的一次性事件交代",
  "（subagent 收尾 / 后台任务 / 模型切换等）；",
  "source=tui 取 TUI 本地提示（操作回执、/help、配置告警等）；source=runtime 取运行期 stderr 桥接的外部日志行；",
  "tui 与 runtime 只保留在当前进程（不落盘、不写 shell.log），重启即清空，空结果注明“仅当前进程”。",
  "limit 为返回最近 N 条（缺省 20，上限 200）；since 只取该时刻之后的记录（ISO 8601 或 epoch 毫秒）。",
  "只读，不写任何库；四个来源互不重叠。",
].join("");

/** 参数 schema（完整版，收进 catalog 供派发前严格校验）。 */
export const CLOG_PARAMETERS: Record<string, unknown> = Object.freeze({
  type: "object",
  properties: {
    source: {
      type: "string",
      enum: [...CLOG_SOURCES],
      description:
        "日志来源：shell = $ 模式命令与输出（会话目录 shell.log）；notice = 宿主 notice 历史原文；tui = TUI 本地提示（内存缓冲，仅当前进程）；runtime = stderr 外部日志行（内存缓冲，仅当前进程）",
    },
    limit: {
      type: "number",
      description: `返回最近 N 条（缺省 ${CLOG_DEFAULT_LIMIT}，上限 ${CLOG_MAX_LIMIT}）`,
    },
    since: {
      type: ["string", "number"],
      description:
        "只取该时刻之后的记录（ISO 8601 字符串或 epoch 毫秒）；缺省不过滤",
    },
  },
  required: ["source"],
  additionalProperties: false,
});

/** 工具回执（结构化 + 供模型直接读的预渲染文本）。 */
export interface CLogReceipt {
  /** 是否成功。 */
  readonly ok: boolean;
  /** 来源原样回显（失败时尽力给出）。 */
  readonly source: string;
  /** 实际读取的会话 id。 */
  readonly sessionId?: string;
  /** 实际返回条数。 */
  readonly count: number;
  /** 预渲染文本（模型直接读这段）。 */
  readonly text: string;
  /** 失败原因。 */
  readonly error?: string;
}

/** 工具执行上下文（c-tool 透传的会话信息；这里只取会话 id）。 */
export interface CLogContext {
  readonly sessionId?: string | undefined;
}

/** 登记用的服务面结构（cTool）。 */
interface ToolHandleLike {
  dispose(): void;
}

interface ToolFaceLike {
  register(registration: unknown): ToolHandleLike;
}

/** 告警器（同一 key 只告警一次）。 */
export type CLogWarn = (key: string, message: string) => void;

/** 自建告警器：写 stderr，前缀 `[tui] warn:`。 */
function defaultWarn(): CLogWarn {
  const seen = new Set<string>();
  return (key: string, message: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    process.stderr.write(`[tui] warn: ${message}\n`);
  };
}

/** 失败回执。 */
function failure(input: {
  source: string;
  sessionId?: string | undefined;
  error: string;
}): CLogReceipt {
  return {
    ok: false,
    source: input.source,
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    count: 0,
    text: `c_log 读取失败：${input.error}`,
    error: input.error,
  };
}

/** 参数取对象（模型给非对象时按空参处理，由来源校验回失败）。 */
function paramsOf(input: unknown): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return {};
  }
  const record = input as Record<string, unknown>;
  for (const key of ["arguments", "params", "input"]) {
    const inner = record[key];
    if (inner !== null && typeof inner === "object" && !Array.isArray(inner)) {
      return inner as Record<string, unknown>;
    }
  }
  return record;
}

/** 登记依赖（装配期注入；测试可换替身）。 */
export interface CLogDeps {
  /** 插件 ctx（执行期惰读 sessionQuery / sessions）。 */
  readonly ctx?: unknown | undefined;
  /** 执行期读取服务的替身（测试注入；缺省用 `readService`）。 */
  readonly service?: (<T>(name: string) => T | undefined) | undefined;
  /** 装配时的会话 id（执行上下文没给会话时回落）。 */
  readonly sessionId?: string | undefined;
  /** 会话根（测试注入；缺省走 `session-paths.ts` 的 `sessionRoots()`）。 */
  readonly sessionRoots?: (() => readonly string[]) | undefined;
  /** 本地提示缓冲读面（`tui` / `runtime` 来源；由 main.ts 传入共享实例）。 */
  readonly localNotices?: LocalNoticeReader | undefined;
}

/** 读服务：优先测试替身，否则经 ctx.get。 */
function readDep<T>(deps: CLogDeps, name: string): T | undefined {
  if (deps.service !== undefined) {
    try {
      return deps.service<T>(name);
    } catch {
      return undefined;
    }
  }
  return readService<T>(deps.ctx, name);
}

/**
 * `c_log` 的执行体（纯分派；不抛错）。
 *
 * 来源非法 / 起始时间非法 / 会话不可定位 / 读面缺失都回 `{ ok: false }` + 明确原因。
 */
export async function executeCLog(
  input: unknown,
  context: CLogContext | undefined,
  deps: CLogDeps = {},
): Promise<CLogReceipt> {
  const params = paramsOf(input);
  const rawSource = params["source"];
  const sourceText =
    typeof rawSource === "string" ? rawSource : String(rawSource);
  const source: CLogSource | undefined =
    typeof rawSource === "string" &&
    (CLOG_SOURCES as readonly string[]).includes(rawSource)
      ? (rawSource as CLogSource)
      : undefined;
  if (source === undefined) {
    return failure({
      source: sourceText,
      error: `来源必填，且只能是 ${CLOG_SOURCES.join(" / ")}`,
    });
  }
  const since = parseSince(params["since"]);
  if (!since.ok) return failure({ source, error: since.error });
  const limit = normalizeLimit(params["limit"]);
  const sessionId =
    typeof context?.sessionId === "string" && context.sessionId !== ""
      ? context.sessionId
      : deps.sessionId;
  if (sessionId === undefined || sessionId === "") {
    return failure({
      source,
      error: "会话不可定位（调用方未给会话 id，装配时也未拿到会话）",
    });
  }

  if (source === "shell") {
    const read = readShellLog({
      sessionId,
      ...(deps.sessionRoots === undefined
        ? {}
        : { roots: deps.sessionRoots() }),
    });
    if (!read.ok) {
      return failure({
        source,
        sessionId,
        error: read.note ?? "读 shell.log 失败",
      });
    }
    const blocks = takeRecent(
      read.blocks,
      limit,
      (block) => block.startedAt,
      since.value,
    );
    const text = renderShellLog(sessionId, blocks, read.path);
    const note =
      blocks.length === 0 && read.note !== undefined ? `（${read.note}）` : "";
    return {
      ok: true,
      source,
      sessionId,
      count: blocks.length,
      text: `${text}${note}`,
    };
  }

  if (source === "notice") {
    const log = await readSessionEventLog({
      sessionId,
      sessionQuery: readDep<SessionQueryLike>(deps, "sessionQuery"),
      sessionStore: readDep<SessionStoreLike>(deps, "sessions"),
    });
    if (!log.ok) return failure({ source, sessionId, error: log.error });
    const entries = takeRecent(
      parseNoticeEvents(log.events),
      limit,
      (entry) => entry.ts,
      since.value,
    );
    return {
      ok: true,
      source,
      sessionId,
      count: entries.length,
      text: renderNoticeLog(sessionId, entries),
    };
  }

  // tui / runtime：只读进程内缓冲（仅当前进程；重启清空）
  const reader = deps.localNotices;
  if (reader === undefined) {
    return failure({
      source,
      sessionId,
      error: `本地提示缓冲不可用，无法读取 ${source} 来源`,
    });
  }
  const matched = takeRecent(
    reader.read().filter((record) => record.source === source),
    limit,
    (record) => record.ts,
    since.value,
  );
  return {
    ok: true,
    source,
    sessionId,
    count: matched.length,
    text: renderLocalNoticeLog(sessionId, source, matched),
  };
}

/** 构造登记声明（`cTool.register` 的入参）。 */
export function buildCLogRegistration(deps: CLogDeps = {}): unknown {
  return {
    name: CLOG_TOOL_NAME,
    shortDescription: CLOG_SHORT_DESCRIPTION,
    description: CLOG_DESCRIPTION,
    parameters: CLOG_PARAMETERS,
    source: "TUI",
    execute: (input: unknown, context?: CLogContext): Promise<CLogReceipt> =>
      executeCLog(input, context, deps),
  };
}

/**
 * 装配期登记 `c_log`；返回幂等的摘要函数。
 *
 * 缺 `cTool` 面时只告警一次且不登记（TUI 其余功能不受影响）；登记抛错同样只告警一次。
 */
export function registerCLogTool(options: {
  ctx: unknown;
  sessionId?: string | undefined;
  warn?: CLogWarn | undefined;
  /** 执行期服务读取替身（测试注入）。 */
  service?: (<T>(name: string) => T | undefined) | undefined;
  /** 会话根替身（测试注入）。 */
  sessionRoots?: (() => readonly string[]) | undefined;
  /** 本地提示缓冲读面（与 App 共用 main.ts 创建的实例；测试可注入替身）。 */
  localNotices?: LocalNoticeReader | undefined;
}): () => void {
  const warn = options.warn ?? defaultWarn();
  const face = readService<ToolFaceLike>(options.ctx, "cTool");
  if (face === undefined || typeof face.register !== "function") {
    warn("no-c-tool", "cTool 服务面不可用，c_log 未登记（本包无服务面）");
    return (): void => {};
  }
  const deps: CLogDeps = {
    ctx: options.ctx,
    ...(options.sessionId === undefined
      ? {}
      : { sessionId: options.sessionId }),
    ...(options.service === undefined ? {} : { service: options.service }),
    ...(options.sessionRoots === undefined
      ? {}
      : { sessionRoots: options.sessionRoots }),
    ...(options.localNotices === undefined
      ? {}
      : { localNotices: options.localNotices }),
  };
  let handle: ToolHandleLike;
  try {
    handle = face.register(buildCLogRegistration(deps));
  } catch (error) {
    warn("register-failed", `c_log 登记失败（${String(error)}）`);
    return (): void => {};
  }
  let disposed = false;
  return (): void => {
    if (disposed) return;
    disposed = true;
    try {
      handle.dispose();
    } catch {
      /* 宿主已摘除或 fiber 失效 */
    }
  };
}
