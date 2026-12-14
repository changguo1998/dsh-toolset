/**
 * c-push 的 slash 命令声明（`push` 开关）。
 *
 * 职责: 声明 `push` 与 `on` / `off` 两个子命令, 分别等价 `advance` / `pause`, 回执写明作用于根会话。
 * 边界: 自持结构类型, 不 import c-command（不产生构建边）; cCommand 缺面只告警一次并由调用方在 `ready` 后重试。
 */

import { asDisposer, readService } from "./ctx.ts";
import type { Warn } from "./log.ts";

/** 命令名（5.0.3 命令树第 4 条）。 */
export const PUSH_COMMAND = "push";

/** 命令回执（与宿主命令回执同形）。 */
export type PushCommandResult =
  | { readonly kind: "success"; readonly text?: string }
  | { readonly kind: "error"; readonly text: string };

/** 命令声明里本包用到的字段（与 c-command 的 `CommandSpec` 兼容的自持类型）。 */
export interface PushCommandSpec {
  readonly name: string;
  readonly description: string;
  readonly subcommands: readonly {
    readonly name: string;
    readonly description: string;
    readonly execute: () => PushCommandResult;
  }[];
}

/** 命令登记面（`ctx.get("cCommand")` 的 duck type）。 */
export interface CommandRegistrar {
  register(
    spec: PushCommandSpec,
    options?: { readonly ctx?: unknown },
  ): unknown;
}

/** 命令两条子命令要调的服务动作。 */
export interface PushCommandDeps {
  /** 等价 `cPush.advance`。 */
  readonly advance: () => void;
  /** 等价 `cPush.pause`。 */
  readonly pause: () => void;
}

/** 回执文案（作用范围写明根会话, 见 `c-push/PLAN.md` 第 7 节 7.4）。 */
export const PUSH_ON_TEXT = "自动推进已开启（作用于根会话）";
export const PUSH_OFF_TEXT = "自动推进已暂停（作用于根会话）";

/** 建命令声明：两个子命令各调一次服务面, 结构自持。 */
export function buildPushCommand(deps: PushCommandDeps): PushCommandSpec {
  return {
    name: PUSH_COMMAND,
    description: "自主推进开关：on 开启 / off 暂停（作用于根会话）",
    subcommands: [
      {
        name: "on",
        description: "开启自动推进（等价 cPush.advance）",
        execute: (): PushCommandResult => {
          deps.advance();
          return { kind: "success", text: PUSH_ON_TEXT };
        },
      },
      {
        name: "off",
        description: "暂停自动推进（等价 cPush.pause）",
        execute: (): PushCommandResult => {
          deps.pause();
          return { kind: "success", text: PUSH_OFF_TEXT };
        },
      },
    ],
  };
}

/** 登记结果：拿到注销句柄或未登记原因。 */
export type RegisterOutcome =
  | { readonly registered: true; readonly dispose: () => void }
  | { readonly registered: false; readonly reason: "missing" | "failed" };

/**
 * 向 `cCommand` 登记 `push`。
 *
 * 返回 `missing` 时调用方可等命令面就绪后重试; `failed` 表示登记调用本身抛错（已告警）。
 */
export function registerPushCommand(
  ctx: unknown,
  deps: PushCommandDeps,
  warn: Warn,
): RegisterOutcome {
  const registrar = readService<CommandRegistrar>(ctx, "cCommand");
  if (registrar === undefined || typeof registrar.register !== "function") {
    warn("cCommand 未就绪，push 命令暂未登记（等命令面就绪后重试一次）");
    return { registered: false, reason: "missing" };
  }
  try {
    const dispose = registrar.register(buildPushCommand(deps), { ctx });
    return { registered: true, dispose: asDisposer(dispose) };
  } catch (error) {
    warn(`push 命令登记失败：${String(error)}`);
    return { registered: false, reason: "failed" };
  }
}
