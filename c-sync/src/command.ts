/**
 * c-sync 的 slash 命令声明（`lived-sessions` 在线会话）。
 *
 * 职责: 声明命令结构并按 `cCommand.register` 登记, 命令体只读 `cSync` 的别名与登记面。
 * 边界: 只声明自持结构类型, 不 `import` c-command（不产生构建边）；cCommand 缺面时只告警一次。
 */

import type { CSync, SyncAlias, SyncResourceSnapshot } from "./types.ts";

/** 命令声明结构（与 c-command 的 `CommandSpec` 兼容的自持类型, 不 import 对方包）。 */
export interface LivedSessionsCommand {
  name: string;
  description: string;
  execute(input: unknown): Promise<unknown>;
}

/** 命令名（5.0.3 命令树）。 */
export const LIVED_SESSIONS = "lived-sessions";

/** 命令登记面（`ctx.get("cCommand")` 的 duck type）。 */
export interface CommandRegistrar {
  register(
    spec: LivedSessionsCommand,
    options?: { readonly ctx?: unknown },
  ): () => void;
}

/** 受保护读取 `ctx.get` 的服务面（缺面 / 抛错都回 undefined）。 */
export function readService<T>(ctx: unknown, name: string): T | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const get = (ctx as Record<string, unknown>)["get"];
  if (typeof get !== "function") return undefined;
  try {
    const value = (get as (key: string) => unknown).call(ctx, name);
    return value === null || value === undefined ? undefined : (value as T);
  } catch {
    return undefined;
  }
}

/**
 * 命令行输出：每行「别名 / 会话 id / 在线」，按显示宽度补齐成对齐的三列。
 *
 * 不用制表符：TUI 把 `\t` 固定展开成 4 空格（`layout/markdown.ts` 的 `expandCodeTabs`），
 * 终端 tab stop 与列宽都不参与，长 id 一出现就错位。
 */
export function renderLivedSessions(
  aliases: readonly SyncAlias[],
  sessions: readonly SyncResourceSnapshot[],
): string {
  const rows: string[][] = [["alias", "session", "state"]];
  for (const alias of aliases) {
    rows.push([
      alias.alias,
      alias.sessionId,
      alias.online ? "online" : "offline",
    ]);
  }
  const known = new Set(aliases.map((alias) => alias.sessionId));
  for (const resource of sessions) {
    for (const holder of resource.holders) {
      if (known.has(resource.key)) continue;
      rows.push([holder.owner, resource.key, "online"]);
    }
  }
  return alignColumns(rows).join("\n");
}

/** 列间距（列与列之间留的空格数）。 */
const COLUMN_GAP = 2;

/** 按显示宽度左对齐补齐三列（末列不补空格）。 */
function alignColumns(rows: readonly (readonly string[])[]): string[] {
  const widths: number[] = [];
  for (const row of rows) {
    row.forEach((cell, index) => {
      const width = displayWidth(cell);
      widths[index] = Math.max(widths[index] ?? 0, width);
    });
  }
  return rows.map((row) =>
    row
      .map((cell, index) => {
        const target = widths[index] ?? displayWidth(cell);
        const pad = target - displayWidth(cell);
        return index === row.length - 1 ? cell : cell + " ".repeat(pad);
      })
      .join(" ".repeat(COLUMN_GAP))
      .trimEnd(),
  );
}

/**
 * 显示宽度：全角与 CJK 记 2，组合符号之外的其余记 1（与 TUI 的 `charWidth` 同口径，
 * 只覆盖别名里可能出现的宽字符区间）。
 */
function displayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || (code >= 0x7f && code < 0xa0)) continue;
    width += isWide(code) ? 2 : 1;
  }
  return width;
}

/** 宽字符判定（East Asian Wide / Fullwidth 的主要区间）。 */
function isWide(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6)
  );
}

/** 建命令声明：只读服务面, 结构自持。 */
export function buildLivedSessionsCommand(
  service: CSync,
): LivedSessionsCommand {
  return {
    name: LIVED_SESSIONS,
    description: "列出跨进程存活会话、别名与在线状态",
    async execute(): Promise<unknown> {
      const [aliases, status] = await Promise.all([
        service.aliasList(),
        service.status({ kind: "session" }),
      ]);
      // 回执形状按 cCommand 的 `{kind:"success"|"error"}` 约定（`c-command/src/route.ts`
      // 的归一函数只认这两态，其余一律当不合约定）；别名明细已在正文里，不再单列字段。
      return {
        kind: "success",
        text: renderLivedSessions(aliases, status.resources),
      };
    },
  };
}

/** 登记结果：拿到撤销句柄或未登记原因。 */
export type RegisterOutcome =
  | { readonly registered: true; readonly dispose: () => void }
  | { readonly registered: false; readonly reason: "missing" | "failed" };

/**
 * 向 `cCommand` 登记 `lived-sessions`。
 *
 * 返回 `missing` 时调用方可等命令面就绪后重试；`failed` 表示登记调用本身抛错（已告警）。
 */
export function registerLivedSessions(
  ctx: unknown,
  service: CSync,
  warn: (message: string) => void,
): RegisterOutcome {
  const registrar = readService<CommandRegistrar>(ctx, "cCommand");
  if (registrar === undefined || typeof registrar.register !== "function") {
    warn("[c-sync] warn: cCommand 未就绪, lived-sessions 命令暂未登记");
    return { registered: false, reason: "missing" };
  }
  try {
    const dispose = registrar.register(buildLivedSessionsCommand(service), {
      ctx,
    });
    return {
      registered: true,
      dispose: typeof dispose === "function" ? dispose : () => {},
    };
  } catch (error) {
    warn(`[c-sync] warn: lived-sessions 命令登记失败：${String(error)}`);
    return { registered: false, reason: "failed" };
  }
}
