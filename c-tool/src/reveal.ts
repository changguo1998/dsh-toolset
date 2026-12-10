/**
 * c-tool 的揭示: 会话授权集与全文投递。
 *
 * 职责: 会话 id → 工具名集合的授权集（会话内只增不减）; 揭示正文为一行提示加
 *   `description` 与 `input_schema` 的 JSON; 正文经 `cMemory.memorize(owner, text)`
 *   投递到 C 级保持位, owner 形如 `c-tool:revealed:<会话 id>:<工具名>`;
 *   撤销时写空。
 * 边界: 不碰宿主工具表（揭示只投递全文, 不增删工具）; cMemory 缺席只告警一次且
 *   不阻断授权（IMPLEMENTATION 5.4 第 2 条, PLAN 第 5 节第 2 条）。
 */

import type { Catalog } from "./catalog.ts";
import type { CatalogEntry } from "./types.ts";

/** cMemory 服务面的消费侧结构类型（不 import 对方包）。 */
export interface MemoryFaceLike {
  /** 写 C 级保持位; 正文写空表示撤销。 */
  memorize(owner: string, text: string): unknown;
}

/** 揭示结果。 */
export type RevealOutcome =
  | {
      /** 命中 catalog 并写授权。 */
      readonly ok: true;
      /** 工具名。 */
      readonly name: string;
      /** `revealed` 首次揭示 / `already-revealed` 重复查询。 */
      readonly state: "revealed" | "already-revealed";
      /** 全文是否已投递到保持位（cMemory 缺席时为 false）。 */
      readonly delivered: boolean;
      /** 揭示正文（重复查询时为已投递过的正文）。 */
      readonly text: string;
    }
  | {
      /** 未命中 catalog。 */
      readonly ok: false;
      /** 工具名。 */
      readonly name: string;
      /** 失败原因。 */
      readonly reason: string;
    };

/** 会话授权集: 会话 id → 工具名集合。 */
export class RevealGrants {
  readonly #grants = new Map<string, Set<string>>();

  /** 写授权; 返回是否为新写入（`false` 表示早已揭示）。 */
  grant(sessionId: string, toolName: string): boolean {
    const existing = this.#grants.get(sessionId);
    if (existing === undefined) {
      this.#grants.set(sessionId, new Set([toolName]));
      return true;
    }
    if (existing.has(toolName)) return false;
    existing.add(toolName);
    return true;
  }

  /** 是否已揭示。 */
  has(sessionId: string | undefined, toolName: string): boolean {
    if (sessionId === undefined) return false;
    return this.#grants.get(sessionId)?.has(toolName) === true;
  }

  /** 某会话已揭示的工具名（稳定顺序: 写入顺序）。 */
  names(sessionId: string | undefined): readonly string[] {
    if (sessionId === undefined) return [];
    return [...(this.#grants.get(sessionId) ?? [])];
  }

  /** 全部会话 id。 */
  sessions(): readonly string[] {
    return [...this.#grants.keys()];
  }

  /** 清掉一个会话（会话释放时用）。 */
  clearSession(sessionId: string): void {
    this.#grants.delete(sessionId);
  }

  /** 清空（卸载用）。 */
  clear(): void {
    this.#grants.clear();
  }
}

/** 保持位 owner: `c-tool:revealed:<会话 id>:<工具名>`。 */
export function revealOwner(sessionId: string, toolName: string): string {
  return `c-tool:revealed:${sessionId}:${toolName}`;
}

/** 揭示正文: 一行提示 + `description` 与 `input_schema` 的 JSON。 */
export function revealText(toolName: string, entry: CatalogEntry): string {
  return [
    `[c-tool] 已揭示工具 ${toolName}（本会话内可调用）`,
    JSON.stringify({
      description: entry.description,
      input_schema: entry.parameters,
    }),
  ].join("\n");
}

/** 揭示所需的依赖。 */
export interface RevealDeps {
  /** 会话授权集。 */
  readonly grants: RevealGrants;
  /** 工具全文注册表。 */
  readonly catalog: Catalog;
  /** 取 cMemory 面（调用期懒取, 缺面时告警一次）。 */
  readonly memory: () => MemoryFaceLike | undefined;
  /** 同一原因只告警一次。 */
  readonly warnOnce: (key: string, message: string) => void;
  /**
   * 是否为初始工具：初始工具保留完整定义、不进 catalog，查询时应回「无需揭示」而非
   * 「catalog 里没有」。缺省按非初始处理（只影响失败提示的措辞）。
   */
  readonly isInitial?: ((toolName: string) => boolean) | undefined;
}

/** 投递一支正文到保持位; 返回是否投递成功。 */
function deliver(deps: RevealDeps, owner: string, text: string): boolean {
  const memory = deps.memory();
  if (memory === undefined) {
    deps.warnOnce(
      "no-c-memory",
      "cMemory 服务面不可用：揭示仍写会话授权, 但完整说明与参数 schema 不会投递",
    );
    return false;
  }
  try {
    const returned = memory.memorize(owner, text);
    if (
      returned !== null &&
      typeof returned === "object" &&
      typeof (returned as { then?: unknown }).then === "function"
    ) {
      (returned as Promise<unknown>).then(undefined, (error: unknown) => {
        deps.warnOnce(
          `no-c-memory:${owner}`,
          `cMemory 投递失败（${String(error)}）：授权已写, 全文未进保持位`,
        );
      });
    }
    return true;
  } catch (error) {
    deps.warnOnce(
      `no-c-memory:${owner}`,
      `cMemory 投递失败（${String(error)}）：授权已写, 全文未进保持位`,
    );
    return false;
  }
}

/**
 * 揭示一个工具: 写会话授权并按需投递全文。
 *
 * 重复查询不重复投递, 只回「已揭示」（PLAN 第 6 节第 3 条）。
 */
export function revealTool(
  deps: RevealDeps,
  sessionId: string,
  toolName: string,
): RevealOutcome {
  const entry = deps.catalog.get(toolName);
  if (entry === undefined) {
    if (deps.isInitial?.(toolName) === true) {
      return {
        ok: false,
        name: toolName,
        reason: `c-tool: ${toolName} 是初始工具（保留完整定义, 无需揭示即可调用）`,
      };
    }
    return {
      ok: false,
      name: toolName,
      reason: `c-tool: catalog 里没有工具 ${toolName}（未登记, 或已被条件工具静态移出）`,
    };
  }
  const text = revealText(toolName, entry);
  const first = deps.grants.grant(sessionId, toolName);
  if (!first) {
    return {
      ok: true,
      name: toolName,
      state: "already-revealed",
      delivered: false,
      text,
    };
  }
  const delivered = deliver(deps, revealOwner(sessionId, toolName), text);
  return { ok: true, name: toolName, state: "revealed", delivered, text };
}

/** 撤销一个已揭示工具的保持位（写空）。 */
export function revokeRevealed(
  deps: RevealDeps,
  sessionId: string,
  toolName: string,
): void {
  const memory = deps.memory();
  if (memory === undefined) {
    deps.warnOnce(
      "no-c-memory",
      "cMemory 服务面不可用：揭示仍写会话授权, 但完整说明与参数 schema 不会投递",
    );
    return;
  }
  try {
    memory.memorize(revealOwner(sessionId, toolName), "");
  } catch (error) {
    deps.warnOnce(
      "revoke-failed",
      `撤销揭示保持位失败（${String(error)}）：授权仍随会话释放`,
    );
  }
}

/** 撤销全部已揭示保持位（卸载用）。 */
export function revokeAllRevealed(deps: RevealDeps): void {
  for (const sessionId of deps.grants.sessions()) {
    for (const toolName of deps.grants.names(sessionId))
      revokeRevealed(deps, sessionId, toolName);
  }
}
