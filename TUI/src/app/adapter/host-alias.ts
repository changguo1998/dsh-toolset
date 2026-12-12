// TUI/src/app/adapter/host-alias.ts — 会话别名上报面（`cSync.report`）
//
// 为什么要有这一环: `docs/new-generation/IMPLEMENTATION.md:534` 与 `PACKAGES.md:65` 的口径是
//   「会话启动后经 `cSync.report` 上报自身 id，由 c-sync 分配别名并写 Redis」——分配归 c-sync，
//   上报归**会话侧**。新代实现漏了上报这一环，导致别名表里没有会话条目，状态行的 `@别名` 段
//   永远不出现（真机 2026-12-12 复现）。
// 边界: 只调一次 `report` 并归一成败; 缺面、方法缺失、抛错一律回 `false`（增强项，不抛给调用方）。

/** `cSync` 的上报面（只取 `report`）。 */
export interface AliasReportFace {
  report?(
    sessionId: string,
    options?: { prefix?: string | undefined },
  ): Promise<unknown> | unknown;
}

/** 用户会话的别名前缀（与 `c-sync/src/alias-words.ts` 的 `ALIAS_PREFIX_TUI` 一致）。 */
export const ALIAS_PREFIX_TUI = "tui-";

/** 子代理会话的别名前缀。 */
export const ALIAS_PREFIX_SUB = "sub-";

/**
 * 按宿主 agent 的会话头取别名前缀：`header.origin === "subagent"` 或
 * `header.delegationDepth > 0` → `sub-`，其余 → `tui-`（旧代 `aliasPrefixFor` 同口径）。
 */
export function aliasPrefixOfAgent(agent: unknown): string {
  const header = (
    agent as
      | {
          session?: {
            header?: { origin?: unknown; delegationDepth?: unknown };
          };
        }
      | null
      | undefined
  )?.session?.header;
  if (header !== null && header !== undefined) {
    if (header.origin === "subagent") return ALIAS_PREFIX_SUB;
    const depth = header.delegationDepth;
    if (typeof depth === "number" && depth > 0) return ALIAS_PREFIX_SUB;
  }
  return ALIAS_PREFIX_TUI;
}

/** 形状守卫：`cSync` 缺失 / 无 `report` → undefined。 */
export function asAliasReportFace(value: unknown): AliasReportFace | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const face = value as Record<string, unknown>;
  return typeof face["report"] === "function"
    ? (value as AliasReportFace)
    : undefined;
}

/**
 * 上报一次会话 id 以取得别名（幂等，重复调用由 c-sync 侧按会话 id 命中已有别名）。
 *
 * @returns 是否成功调用了 `report`（缺面 / 抛错回 `false`）
 */
export async function reportSessionAlias(
  face: AliasReportFace | undefined,
  sessionId: string,
  prefix?: string,
): Promise<boolean> {
  if (face?.report === undefined || sessionId === "") return false;
  try {
    await Promise.resolve(
      prefix === undefined
        ? face.report(sessionId)
        : face.report(sessionId, { prefix }),
    );
    return true;
  } catch {
    return false;
  }
}
