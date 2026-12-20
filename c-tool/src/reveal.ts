/**
 * c-tool 的揭示: 会话授权集与全文投递。
 *
 * 职责: 会话 id → 工具名集合的授权集（会话内只增不减）; 揭示正文为一行提示加
 *   `description` 与 `input_schema` 的 JSON; 正文经 `cMemory.memorize(owner, text)`
 *   投递到 C 级保持位, owner 形如 `c-tool:revealed:<会话 id>:<工具名>`;
 *   撤销时写空; 重启读回授权后按当前 catalog 补投全文（`redeliverGrants`）,
 *   当前未提供的已授权工具告警并从授权清单移除。
 * 边界: 不碰宿主工具表（揭示只投递全文, 不增删工具）; cMemory 缺席只告警一次且
 *   不阻断授权（IMPLEMENTATION 5.4 第 2 条, PLAN 第 5 节第 2 条）。
 */

import type { Catalog } from "./catalog.ts";
import type { CatalogEntry } from "./types.ts";

/** cMemory 服务面的消费侧结构类型（不 import 对方包）。 */
export interface MemoryFaceLike {
  /** 写 C 级保持位; 正文写空表示撤销。 */
  memorize(owner: string, text: string): unknown;
  /** S 级写（可选面：旧版 cMemory 无写口时，授权只留在进程内并告警一次）。 */
  write?(input: {
    readonly level: string;
    readonly category: string;
    readonly key: string;
    readonly text: string;
    readonly sessionId?: string | undefined;
  }): unknown;
  /** S 级读（可选面；形状与 `cMemory.read` 一致）。 */
  read?(
    levels: readonly string[],
    category?: string,
    sessionId?: string,
  ): unknown;
}

/** 授权在 S 级的落点：分类 `c-tool`、键 `revealed-tools`（正文是工具名 JSON 数组）。 */
export const GRANT_CATEGORY = "c-tool";
export const GRANT_KEY = "revealed-tools";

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

  /** 移除一个授权; 返回是否存在过（移空后会话不再出现在 `sessions()` 里）。 */
  remove(sessionId: string, toolName: string): boolean {
    const existing = this.#grants.get(sessionId);
    if (existing === undefined) return false;
    const removed = existing.delete(toolName);
    if (existing.size === 0) this.#grants.delete(sessionId);
    return removed;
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
  // 首次揭示即落 S 级：宿主被强杀或异常退出时不发 `session/disposed`，
  // 只靠退出时机写会把授权丢掉（2026-12-14 真机复现）。
  persistGrants(deps, sessionId);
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

/**
 * 把某会话的已揭示工具名写进 cMemory 的 S 级（首次揭示、会话释放与卸载时调）。
 *
 * 首次揭示就写一次，异常退出（不发 `session/disposed`）也不丢授权；退出时机再写一次，
 * 覆盖撤销后的清单变化。至少写一次空数组也写：撤销后重启读回不会被旧清单复活。
 * 缺 `write` 面（旧版 cMemory）时只告警一次，授权仍只活在进程内；写入同步抛错或
 * 异步拒绝（如会话释放后已无法解析目录）也只告警一次，不向上抛。
 */
export function persistGrants(deps: RevealDeps, sessionId: string): void {
  const memory = deps.memory();
  if (memory === undefined || typeof memory.write !== "function") {
    deps.warnOnce(
      "no-c-memory-write",
      "cMemory 无 S 级写口：揭示授权只存进程内，重启后需重新揭示",
    );
    return;
  }
  const names = [...deps.grants.names(sessionId)];
  const warnFailed = (error: unknown): void => {
    deps.warnOnce(
      "persist-failed",
      `揭示授权写 S 级失败（${String(error)}）：本次写入未生效；首次揭示时失败则重启后需重新揭示`,
    );
  };
  try {
    const returned = memory.write({
      level: "S",
      category: GRANT_CATEGORY,
      key: GRANT_KEY,
      text: JSON.stringify(names),
      sessionId,
    });
    // cMemory.write 为异步面（经 cPath 解析会话目录）：会话释放后解析失败会返回拒绝的
    // Promise，不挂拒绝处理会逃逸为 unhandledRejection（TUI 据此退出）；与 `deliver` 同口径。
    if (
      returned !== null &&
      typeof returned === "object" &&
      typeof (returned as { then?: unknown }).then === "function"
    ) {
      (returned as Promise<unknown>).then(undefined, warnFailed);
    }
  } catch (error) {
    warnFailed(error);
  }
}

/** 解析 S 级条目正文里的工具名清单（形状不符回空数组）。 */
export function grantNamesOf(entries: unknown): string[] {
  if (!Array.isArray(entries)) return [];
  const out: string[] = [];
  for (const raw of entries) {
    if (raw === null || typeof raw !== "object") continue;
    const text = (raw as { text?: unknown }).text;
    if (typeof text !== "string" || text.trim() === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    if (!Array.isArray(parsed)) continue;
    for (const name of parsed) {
      if (typeof name === "string" && name !== "" && !out.includes(name)) {
        out.push(name);
      }
    }
  }
  return out;
}

/**
 * 从 S 级读回某会话的授权并写进进程内集合（装配后首条消息前调）。
 *
 * 返回读回的条数；缺 `read` 面或抛错时只告警一次、按空处理（进程内授权照常工作）。
 * 只恢复授权；揭示全文补投与未提供工具的清理由调用方随后调 `redeliverGrants` 完成。
 */
export async function loadGrants(
  deps: RevealDeps,
  sessionId: string,
): Promise<number> {
  const memory = deps.memory();
  if (memory === undefined || typeof memory.read !== "function") return 0;
  let entries: unknown;
  try {
    entries = await Promise.resolve(
      memory.read(["S"], GRANT_CATEGORY, sessionId),
    );
  } catch (error) {
    deps.warnOnce(
      "load-grants-failed",
      `揭示授权读回失败（${String(error)}）：按无授权处理`,
    );
    return 0;
  }
  const names = grantNamesOf(entries);
  for (const name of names) deps.grants.grant(sessionId, name);
  return names.length;
}

/**
 * 重启读回授权后的全文补投：按当前 catalog 重新生成揭示正文并写入保持位。
 *
 * 只在 catalog 就绪后调用：当前已是初始工具的跳过（初始工具保留完整定义, 无需揭示全文）;
 * catalog 里没有的工具视为本次未提供，按会话聚合告警一次并从进程内授权集移除，有移除时
 * 重写 S 级清单。投递失败只由 `deliver` 告警：不移除授权、不重试。
 */
export function redeliverGrants(deps: RevealDeps, sessionId: string): void {
  const missing: string[] = [];
  for (const name of deps.grants.names(sessionId)) {
    if (deps.isInitial?.(name) === true) continue;
    const entry = deps.catalog.get(name);
    if (entry === undefined) {
      missing.push(name);
      continue;
    }
    deliver(deps, revealOwner(sessionId, name), revealText(name, entry));
  }
  if (missing.length === 0) return;
  deps.warnOnce(
    `redeliver-missing:${sessionId}`,
    `重启补投：已揭示工具 ${missing.join("、")} 当前未提供, 已从授权清单移除`,
  );
  for (const name of missing) deps.grants.remove(sessionId, name);
  persistGrants(deps, sessionId);
}
