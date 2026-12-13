// TUI/src/app/adapter/host-subagents.ts — 宿主 subagents 目录与 cSync 别名的只读面
// （状态列 Agents 块的数据面）
//
// 数据源两处（与 7b-4 的 `/agents` 列表同一面）：
//   - 宿主 `ctx.subagents.listDescendants(rootSessionId)`：子代理目录富条目（depth=1 即直接子代）；
//   - 本仓 `ctx.cSync.aliasList()`：会话别名（显示名 = 别名 ?? label）。
// 只按结构读，不 import 宿主包与 `@dsh-toolset/*`；形状不符 → undefined / 空数组（调用方降级）。
//
// 状态列口径（旧代 `dsh-panels.refreshAgents` 同款）：只留**存活且无诊断**的直接子代——
// 已结束子代与全部诊断条目不上状态列（详情仍在 `/agents` 面板）。

import type {
  AgentRowInfo,
  SubagentEntryLike,
  SubagentsLike,
} from "./types.ts";

/** `cSync` 的别名面（只取 `aliasList`）。 */
export interface AliasFace {
  aliasList?(): Promise<unknown> | unknown;
}

/** 形状守卫：宿主 subagents 服务缺失 / 无 `listDescendants` → undefined。 */
export function asSubagentsFace(value: unknown): SubagentsLike | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const face = value as Record<string, unknown>;
  return typeof face["listDescendants"] === "function"
    ? (value as SubagentsLike)
    : undefined;
}

/** 形状守卫：`cSync` 缺失 / 无 `aliasList` → undefined。 */
export function asAliasFace(value: unknown): AliasFace | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const face = value as Record<string, unknown>;
  return typeof face["aliasList"] === "function"
    ? (value as AliasFace)
    : undefined;
}

/** `cSync.aliasList()` 回执 → `sessionId → 别名`（形状不符的条目跳过）。 */
export function aliasMapOf(reply: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (!Array.isArray(reply)) return out;
  for (const raw of reply) {
    if (raw === null || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const sessionId = item["sessionId"];
    const alias = item["alias"];
    if (typeof sessionId !== "string" || sessionId === "") continue;
    if (typeof alias !== "string" || alias === "") continue;
    out.set(sessionId, alias);
  }
  return out;
}

/** 会话级活动样本（adapter 按事件记录，供 Agents 行填 `work` / `tps`）。 */
export interface AgentActivityLike {
  /** 会话 id → 最近一次工具调用摘要 */
  lastTool?: ReadonlyMap<string, string>;
  /** 会话 id → 输出速率（tokens/s，adapter 侧估计） */
  rate?: ReadonlyMap<string, number>;
}

/**
 * 目录条目 → 状态列 Agents 块的行（纯函数）：只留 `activity === "running"` 且非诊断条目。
 * 状态语义取 `activity`（投影目录形态无该字段时退用 `mode`）；`label` 缺失给占位。
 * `activity` 给了才填 `work` / `tps`（无样本时省略，渲染侧走缺省分支）。
 */
export function agentRowsOf(
  entries: unknown,
  aliasById: ReadonlyMap<string, string>,
  activity?: AgentActivityLike,
): AgentRowInfo[] {
  if (!Array.isArray(entries)) return [];
  const out: AgentRowInfo[] = [];
  for (const raw of entries) {
    if (raw === null || typeof raw !== "object") continue;
    const entry = raw as SubagentEntryLike;
    if ((entry.depth ?? 1) !== 1) continue;
    if (entry.kind === "diagnostic") continue;
    if (entry.activity !== "running") continue;
    const id = entry.id ?? "-";
    const alias = aliasById.get(id);
    const work = activity?.lastTool?.get(id);
    const tps = activity?.rate?.get(id);
    out.push({
      id,
      label: entry.label ?? "(未命名)",
      status: entry.activity ?? entry.mode ?? "",
      ...(alias === undefined ? {} : { alias }),
      ...(work === undefined ? {} : { work }),
      ...(tps === undefined ? {} : { tps }),
    });
  }
  return out;
}
