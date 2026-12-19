/**
 * c-tool 配置归一化（纯函数, 无宿主依赖）。
 *
 * 职责: 把宿主透传的 `config` 收敛成全字段版本 —— `scope` / `initialTools` /
 *   `conditionalTools` / `allowedWhenTools` / `plainWhenTools` / `enabled`; 非法值回退缺省
 *   并把原因记进 `notices`（接线层据此告警一次）。`initialTools` 与 `conditionalTools`
 *   支持 fnmatch 风格通配, 未命中的模式在读取工具面时按口径处理。
 * 边界: 不认识宿主工具面, 不做 catalog 与冻结判定; 永不抛错。
 */

import type { CToolConfig } from "./types.ts";

/** 管理范围: 只到根代理（缺省）或含全部代理。 */
export type Scope = "root" | "all";

/** 归一化后的配置（字段必有值）。 */
export interface ResolvedConfig {
  /** 管理范围。 */
  readonly scope: Scope;
  /** 初始工具通配名单。 */
  readonly initialTools: readonly string[];
  /** 条件工具显式名单（rc.4 无 `when`；精确名与通配）。 */
  readonly conditionalTools: readonly string[];
  /** 条件工具白名单。 */
  readonly allowedWhenTools: readonly string[];
  /** 条件豁免名单。 */
  readonly plainWhenTools: readonly string[];
  /** 总开关。 */
  readonly enabled: boolean;
  /** 回退过缺省的配置项说明（每项一条, 供告警）。 */
  readonly notices: readonly string[];
}

/**
 * 缺省初始集：14 个宿主工具全名（2026-12-15 用户裁定：旧代 12 个去 `bash`，保留
 * `ask_user_question` 并加入 `web_search` / `web_fetch`；2026-12-19 D4 裁定：`apply_patch`
 * 默认开启并加入初始集），保留完整定义。
 *
 * 经 `cTool.register` 登记的仓内工具不走本名单：初始身份由各自登记声明 `initial: true`
 * 决定（当前 `c_tool_query` / `c_run` / `c_flow_*` / `c_file_*`）；精确名暂未可见也保留
 * 初始身份，通配模式未命中任何工具时告警一次。
 */
export const DEFAULT_INITIAL_TOOLS: readonly string[] = [
  "read",
  "glob",
  "grep",
  "ask_user_question",
  "skill",
  "write",
  "edit",
  "apply_patch",
  "read_image",
  "job_output",
  "job_list",
  "job_kill",
  "web_search",
  "web_fetch",
];

/** 缺省条件工具白名单为空（白名单外的条件工具一次性静态移出）。 */
export const DEFAULT_ALLOWED_WHEN_TOOLS: readonly string[] = [];

/**
 * 缺省条件工具显式名单（rc.4 无 `when` 标记，使用显式名单，D2 选 c）。
 *
 * 列出 rc.4 已知的全部条件工具：`tool-web`、`tool-agent-team`、`plan-mode`、
 * `tool-document`。其中 `web_*` 与 `team_task_*` 在 `plainWhenTools` 中按普通工具
 * 处理；`exit_plan_mode` 与 `document_*` 默认被静态移出。plan-mode 在本仓 profile
 * 中停挂，即使挂载也不会使用其工具。
 */
export const DEFAULT_CONDITIONAL_TOOLS: readonly string[] = [
  "web_search",
  "web_fetch",
  "team_task_create",
  "team_task_list",
  "team_task_get",
  "team_task_update",
  "exit_plan_mode",
  "document_render",
  "document_convert",
  "document_recalculate",
];

/**
 * 缺省条件豁免名单：命中显式条件名单也按普通工具对待。
 *
 * `web_search` / `web_fetch` 已由 `initialTools` 列为初始，留在本名单只为不被当作
 * 白名单外条件工具静态移出（初始保留完整定义，非初始走短说明 + 揭示）；`team_task_*`
 * 非初始，走短说明 + 揭示。宿主条件可见性仍由 rc.4 `AgentToolRegistry` 决定。
 */
export const DEFAULT_PLAIN_WHEN_TOOLS: readonly string[] = [
  "web_search",
  "web_fetch",
  "team_task_create",
  "team_task_list",
  "team_task_get",
  "team_task_update",
];

/** 非空字符串列表: 非法项剔掉并记一条 notice。 */
function nameList(
  value: unknown,
  fallback: readonly string[],
  key: string,
  notices: string[],
): readonly string[] {
  if (value === undefined) return [...fallback];
  if (!Array.isArray(value)) {
    notices.push(`${key} 不是数组, 已回退缺省`);
    return [...fallback];
  }
  const names: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim().length > 0)
      names.push(item.trim());
    else notices.push(`${key} 含非法项（需要非空字符串）, 已剔掉`);
  }
  return names;
}

/** 把宿主透传的配置归一化为全字段版本。 */
export function resolveConfig(raw?: CToolConfig | unknown): ResolvedConfig {
  const notices: string[] = [];
  const record =
    raw !== null && typeof raw === "object"
      ? (raw as Record<string, unknown>)
      : {};
  if (raw !== undefined && (raw === null || typeof raw !== "object"))
    notices.push("config 不是对象, 已整体回退缺省");

  const rawScope = record["scope"];
  let scope: Scope;
  if (rawScope === undefined) scope = "root";
  else if (rawScope === "root" || rawScope === "all") scope = rawScope;
  else {
    scope = "root";
    notices.push(
      `scope 只能是 root / all, 收到 ${JSON.stringify(rawScope)}, 已回退 root`,
    );
  }

  const enabled = record["enabled"];
  if (enabled !== undefined && typeof enabled !== "boolean")
    notices.push("enabled 不是布尔值, 已回退 true");

  return {
    scope,
    initialTools: nameList(
      record["initialTools"],
      DEFAULT_INITIAL_TOOLS,
      "initialTools",
      notices,
    ),
    conditionalTools: nameList(
      record["conditionalTools"],
      DEFAULT_CONDITIONAL_TOOLS,
      "conditionalTools",
      notices,
    ),
    allowedWhenTools: nameList(
      record["allowedWhenTools"],
      DEFAULT_ALLOWED_WHEN_TOOLS,
      "allowedWhenTools",
      notices,
    ),
    plainWhenTools: nameList(
      record["plainWhenTools"],
      DEFAULT_PLAIN_WHEN_TOOLS,
      "plainWhenTools",
      notices,
    ),
    enabled: enabled !== false,
    notices,
  };
}

/** fnmatch 风格匹配: `*` 任意长度、`?` 单字符, 其余按字面量转义。 */
export function matchGlob(pattern: string, name: string): boolean {
  let source = "^";
  for (const ch of pattern) {
    if (ch === "*") source += ".*";
    else if (ch === "?") source += ".";
    else source += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`${source}$`).test(name);
}

/** 通配展开结果。 */
export interface ExpandedTools {
  /** 命中的工具名（去重、排序）。 */
  readonly names: readonly string[];
  /** 没有命中任何工具的原始模式（供告警）。 */
  readonly unknown: readonly string[];
}

/**
 * 把 `initialTools` 模式串对当前工具名展开。
 *
 * @param patterns 配置的模式串。
 * @param known 当前已知的工具名。
 * @returns 命中的名字与未命中的模式。
 */
export function expandInitialTools(
  patterns: readonly string[],
  known: readonly string[],
): ExpandedTools {
  const names = new Set<string>();
  const unknown: string[] = [];
  for (const pattern of patterns) {
    let hit = false;
    for (const name of known) {
      if (!matchGlob(pattern, name)) continue;
      names.add(name);
      hit = true;
    }
    if (!hit) unknown.push(pattern);
  }
  return {
    names: [...names].sort((a, b) => a.localeCompare(b)),
    unknown,
  };
}

/** 会话头里判子代理用到的字段（结构面读取, 不 import 宿主）。 */
export interface SessionHeaderLike {
  /** 会话来源; `subagent` 表示子代理会话。 */
  readonly origin?: string | undefined;
  /** 委托深度; 大于 0 表示子代理。 */
  readonly delegationDepth?: number | undefined;
}

/** 是否子代理会话（`scope: "root"` 时跳过这类代理）。 */
export function isSubagentSession(
  header: SessionHeaderLike | undefined,
): boolean {
  if (header === undefined) return false;
  return (
    header.origin === "subagent" ||
    (typeof header.delegationDepth === "number" && header.delegationDepth > 0)
  );
}
