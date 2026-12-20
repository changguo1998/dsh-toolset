/**
 * c-spawn 插件入口（DSH bundle 接入面）。
 *
 * 职责: 接线 `name` / `provide` / `inject` / `apply` 与公共类型 —— 归配置、建 herdr 通道、
 * 装服务面（`spawn` / `kill`）、登记模型面 `coagent`, 并把撤销动作挂到 `ctx.effect`;
 * 异常只告警, 不掀翻宿主启动。
 * 边界: 实现分文件 —— 配置 `config.ts`、通道 `herdr.ts`、启动命令 `launch.ts`、登记
 * `registry.ts`、就绪 `ready.ts`、装配 `service.ts`、工具 `tool.ts`; 契约见 `PLAN.md`
 * 与 `docs/new-generation/IMPLEMENTATION.md` 5.0.1（c-spawn 段）、5.7。
 */

import type { CSync } from "@dsh-toolset/c-sync";

import { resolveConfig, type CSpawnConfig } from "./config.ts";
import { createHerdrChannel } from "./herdr.ts";
import { CSpawnService } from "./service.ts";
import { readService, registerCoagent } from "./tool.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "c-spawn";

/** 服务面挂载声明：其他包经 `ctx.get("cSpawn")` 取用。 */
export const provide = ["cSpawn"];

/**
 * 依赖声明（cordis `inject` = 服务名数组, 全部就绪才激活）: `cSync` 必需（就绪判定与别名
 * 撤销）, `cTool` 必需（`coagent` 模型面登记）; 两者都在本层或更下层, 不会成环。
 */
export const inject = ["cSync", "cTool"];

/** herdr 握手期注入的 workspace 变量（配置面没有该字段, 见 `PLAN.md` 偏差记录）。 */
export const ENV_HERDR_WORKSPACE_ID = "HERDR_WORKSPACE_ID";

/** 拉起常驻会话的入参。 */
export interface SpawnOptions {
  /** 工作目录（绝对路径; 缺省为宿主进程当前目录）。 */
  cwd?: string;
  /** 指定模型。 */
  model?: string;
  /** 权限。 */
  permission?: string;
  /** 拉起后随附的首条指令（经终端输入投递, 不进 argv）。 */
  prompt?: string;
}

/** 拉起回执：立即返回，就绪经 `cSync.report` 上报。 */
export interface SpawnReceipt {
  tabId: string;
  pid?: number;
}

/** 退出目标：三者至少一个。 */
export interface KillTarget {
  sessionId?: string;
  alias?: string;
  tabId?: string;
}

/** 服务面；语义见 5.0.1 与 `PLAN.md`。 */
export interface CSpawn {
  spawn(options?: SpawnOptions): Promise<SpawnReceipt>;
  kill(target?: KillTarget): Promise<void>;
}

export type { CSpawnConfig, ResolvedCSpawnConfig } from "./config.ts";
export { resolveConfig } from "./config.ts";
export { ChannelError } from "./herdr.ts";
export type { HerdrChannel, HerdrRunner, SocketConnector } from "./herdr.ts";
export { CSpawnService, createCSpawnService, errorText } from "./service.ts";
export { SpawnRegistry } from "./registry.ts";
export type { SpawnRecord, RecordState } from "./registry.ts";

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

/** 把撤销动作挂到 `ctx.effect` 上（无 effect 时由调用方保留 disposer）。 */
function attachEffect(ctx: unknown, dispose: () => void): boolean {
  if (ctx === null || typeof ctx !== "object") return false;
  const effect = (ctx as Record<string, unknown>)["effect"];
  if (typeof effect !== "function") return false;
  try {
    // cordis 的 effect 会**立即执行**回调并用其返回值当注销函数：直接把 dispose 传进去
    // 等于当场注销（真机 2026-12-10 复现：coagent 登记后被立刻摘除），故必须包一层。
    (effect as (execute: () => () => void) => unknown).call(ctx, () => dispose);
    return true;
  } catch {
    return false;
  }
}

/** 从环境变量取 workspace id（取不到即省略 `--workspace`, 由 herdr 用默认 workspace）。 */
export function workspaceIdFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
  const value = env[ENV_HERDR_WORKSPACE_ID];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/**
 * 挂载: 归配置、建通道、装服务面、登记 `coagent`，撤销动作挂 `ctx.effect`。
 *
 * 极简 ctx 无 `provide` 时退回直接属性挂载；无 `effect` 时把撤销函数暴露为
 * `ctx.cSpawnDispose`, 供宿主手工撤销。
 */
export function apply(ctx: unknown, config?: CSpawnConfig): void {
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write(
      "[c-spawn] warn: ctx 无 provide, 服务面 cSpawn 未注册\n",
    );
    return;
  }
  const c = ctx as Record<string, unknown>;
  const warn = pickWarn(c);

  let resolved;
  try {
    resolved = resolveConfig(config ?? {}, { warn });
  } catch (error) {
    warn(`[c-spawn] warn: 配置归一失败, 插件未挂载: ${String(error)}`);
    return;
  }

  const channel = createHerdrChannel({
    binPath: resolved.herdrBinPath,
    socketPath: resolved.herdrSocketPath,
    workspaceId: workspaceIdFromEnv(),
    createTimeoutMs: resolved.createTimeoutMs,
    closeTimeoutMs: resolved.closeTimeoutMs,
    socketTimeoutMs: resolved.socketTimeoutMs,
  });
  const service = new CSpawnService({
    config: resolved,
    channel,
    warn,
    getSync: () => readService<CSync>(ctx, "cSync"),
  });

  const disposable: Array<() => void> = [];
  const attach = (dispose: () => void): void => {
    if (attachEffect(ctx, dispose)) disposable.push(dispose);
  };

  const provideFn = c["provide"];
  if (typeof provideFn === "function") {
    try {
      (provideFn as (key: string, value: unknown) => void).call(
        ctx,
        "cSpawn",
        service,
      );
    } catch (error) {
      warn(`[c-spawn] warn: 服务面注册失败: ${String(error)}`);
    }
  } else {
    try {
      c["cSpawn"] = service;
    } catch (error) {
      warn(`[c-spawn] warn: 服务面注册失败: ${String(error)}`);
    }
  }

  const outcome = registerCoagent(ctx, service, warn);
  if (outcome.registered) attach(outcome.dispose);
  else if (outcome.reason === "missing") {
    // 工具面可能晚于本包就位: 宿主就绪信号来了再试一次。
    const on = c["on"];
    if (typeof on === "function") {
      try {
        (on as (event: string, handler: () => void) => void).call(
          ctx,
          "ready",
          () => {
            const retry = registerCoagent(ctx, service, warn);
            if (retry.registered) attach(retry.dispose);
          },
        );
      } catch {
        // 无就绪钩子: 上面的告警就是全部降级路径。
      }
    }
  }

  attach(() => service.dispose());
  if (disposable.length === 0) {
    try {
      c["cSpawnDispose"] = () => service.dispose();
    } catch {
      // 只读 ctx: 忽略。
    }
  }
}
