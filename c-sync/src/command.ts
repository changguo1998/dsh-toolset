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

/** 命令行输出：每行「别名 / 会话 id / 在线」。 */
export function renderLivedSessions(
  aliases: readonly SyncAlias[],
  sessions: readonly SyncResourceSnapshot[],
): string {
  const lines = ["alias\tsession\tstate"];
  for (const alias of aliases) {
    lines.push(
      `${alias.alias}\t${alias.sessionId}\t${alias.online ? "online" : "offline"}`,
    );
  }
  const known = new Set(aliases.map((alias) => alias.sessionId));
  for (const resource of sessions) {
    for (const holder of resource.holders) {
      if (known.has(resource.key)) continue;
      lines.push(`${holder.owner}\t${resource.key}\tonline`);
    }
  }
  return lines.join("\n");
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
