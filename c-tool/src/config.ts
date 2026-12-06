/**
 * c-tool 配置归一化（纯函数, 无宿主依赖）。
 *
 * 职责: 把宿主透传的 `config` 收敛成全字段版本 —— `scope` / `initialTools` /
 *   `allowedWhenTools` / `plainWhenTools` / `enabled`; 非法值回退缺省并把原因记进
 *   `notices`（接线层据此告警一次）。`initialTools` 是 fnmatch 风格通配名单,
 *   由 `expandInitialTools` 对当前工具名展开, 未命中的模式单独返回。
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
 * 缺省初始集为空: 新代的初始工具以登记声明 `initial: true` 为准, 配置里的通配名单
 * 只作补充（PLAN 第 4 节第 5 条）。缺省为空时模型首屏只见短说明, 经 `c_tool_query`
 * 揭示后调用, 这正是本包的接管口径。
 */
export const DEFAULT_INITIAL_TOOLS: readonly string[] = [];

/** 缺省条件工具白名单为空（白名单外的条件工具一次性静态移出）。 */
export const DEFAULT_ALLOWED_WHEN_TOOLS: readonly string[] = [];

/** 缺省条件豁免名单为空。 */
export const DEFAULT_PLAIN_WHEN_TOOLS: readonly string[] = [];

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
