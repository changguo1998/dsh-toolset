/**
 * c-sync 插件入口（DSH bundle 接入面）。
 *
 * 职责: 接线 `name` / `provide` / `apply` —— 建服务面、经 `provide` 挂 `cSync`、登记 `lived-sessions` 命令、
 * 并把卸载动作挂到 `ctx.effect`；异常只告警, 不掀翻宿主启动。
 * 实现分文件: 配置 `config.ts`、键空间 `keys.ts`、连接 `redis.ts`、存储 `store.ts`、
 * 资源 `resource.ts`、锁 `lock.ts`、别名 `alias.ts`、定时器 `timers.ts`、装配 `service.ts`、命令 `command.ts`。
 * 契约见 `docs/new-generation/IMPLEMENTATION.md` 5.1 与 `PLAN.md` / `DESIGN.md`。
 */

import {
  createCSyncService,
  type CSyncService,
  type CSyncServiceOptions,
} from "./service.ts";
import { registerLivedSessions } from "./command.ts";
import { installPresence } from "./presence.ts";
import { attachEffect } from "./timers.ts";
import { resolveConfig, type CSyncConfig } from "./config.ts";

export type {
  CSync,
  SyncAlias,
  SyncErrorCode,
  SyncHandle,
  SyncHolder,
  SyncLease,
  SyncRegistration,
  SyncResourceKind,
  SyncResourceSnapshot,
  SyncStatusSnapshot,
  SyncWaiter,
} from "./types.ts";
export { CSyncError } from "./types.ts";
export type { CSyncConfig, ResolvedConfig } from "./config.ts";
export type { CSyncServiceOptions } from "./service.ts";
export { createCSyncService, CSyncService } from "./service.ts";
export {
  LIVED_SESSIONS,
  buildLivedSessionsCommand,
  renderLivedSessions,
} from "./command.ts";
export { createKeys, formatAlias, queueScore, ttlMs } from "./keys.ts";
export {
  ALIAS_PREFIX_SUB,
  ALIAS_PREFIX_TUI,
  ALIAS_SUFFIX_TRIES,
  ALIAS_WORDS,
  aliasCandidate,
  aliasPrefixFor,
  aliasRandomSuffix,
  aliasSuffixedCandidate,
  aliasWordAt,
} from "./alias-words.ts";
export { normalAliasPrefix } from "./alias.ts";
export { ManualClock, createTimers } from "./timers.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "c-sync";

/** 服务面挂载声明：其他包经 `ctx.get("cSync")` 取用。 */
export const provide = ["cSync"];

/**
 * 依赖声明（cordis `inject` = 服务名数组, 全部就绪才激活）: `lived-sessions` 命令经
 * `cCommand` 登记; 缺它时只能降级成「只留目录」, 故声明式等它就绪。
 */
export const inject = ["cCommand"];

/** 告警出口：优先宿主 logger, 否则写 stderr。 */
function pickWarn(ctx: Record<string, unknown>): (message: string) => void {
  const ownPrefix = `[${name}] `;
  const writeStderr = (message: string): void => {
    const line = message.startsWith(ownPrefix)
      ? message
      : `${ownPrefix}warn: ${message}`;
    process.stderr.write(`${line}\n`);
  };
  const loggerFactory = ctx["logger"];
  if (typeof loggerFactory === "function") {
    try {
      const logger = (loggerFactory as (scope: string) => unknown).call(
        ctx,
        name,
      );
      const info =
        logger !== null && typeof logger === "object"
          ? (logger as Record<string, unknown>)["info"]
          : undefined;
      if (typeof info === "function") {
        return (message: string) => {
          // 宿主 logger 的 scope 已输出 `[scope] `, 剥离消息文案里重复的前缀
          const hostMessage = message.startsWith(ownPrefix)
            ? message.slice(ownPrefix.length)
            : message;
          (info as (text: string) => void).call(logger, hostMessage);
        };
      }
    } catch {
      // Fall through to stderr.
    }
  }
  return writeStderr;
}

/** 挂载：把服务面挂到 ctx（cordis `provide`）；极简 ctx 无 `provide` 时退回直接属性挂载。 */
export function apply(ctx: unknown, config?: CSyncConfig): void {
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write(
      "[c-sync] warn: ctx 无 provide, 服务面 cSync 未注册\n",
    );
    return;
  }
  const c = ctx as Record<string, unknown>;
  const warn = pickWarn(c);
  let service: CSyncService;
  try {
    const options: CSyncServiceOptions = { warn, ctx };
    service = createCSyncService(config, options);
  } catch (error) {
    warn(`[c-sync] warn: 服务面创建失败：${String(error)}`);
    return;
  }
  const disposable: Array<() => void> = [];
  const attach = (dispose: () => void): void => {
    if (attachEffect(ctx, dispose)) disposable.push(dispose);
  };

  const provideFn = c["provide"];
  if (typeof provideFn === "function") {
    try {
      (provideFn as (key: string, value: unknown) => void).call(
        ctx,
        "cSync",
        service,
      );
    } catch (error) {
      warn(`[c-sync] warn: 服务面注册失败：${String(error)}`);
    }
  } else {
    try {
      c["cSync"] = service;
    } catch (error) {
      warn(`[c-sync] warn: 服务面注册失败：${String(error)}`);
    }
  }

  const outcome = registerLivedSessions(ctx, service, warn);
  if (outcome.registered) attach(outcome.dispose);
  else if (outcome.reason === "missing") {
    // Command surface may be installed after us: retry once when the host signals readiness.
    const on = c["on"];
    if (typeof on === "function") {
      try {
        (on as (event: string, handler: () => void) => void).call(
          ctx,
          "ready",
          () => {
            const retry = registerLivedSessions(ctx, service, warn);
            if (retry.registered) attach(retry.dispose);
          },
        );
      } catch {
        // No readiness hook on this ctx; the warn above is the whole degradation path.
      }
    }
  }

  attach(
    installPresence({
      ctx,
      service,
      warn,
      ttlMs: resolveConfig(config).presenceTtlMs,
    }),
  );

  attach(() => {
    void service.dispose();
  });
  if (disposable.length === 0) {
    // Minimal ctx without effect: expose the disposer for hosts that undo manually.
    try {
      c["cSyncDispose"] = () => {
        void service.dispose();
      };
    } catch {
      // Ignore: read-only ctx.
    }
  }
}
