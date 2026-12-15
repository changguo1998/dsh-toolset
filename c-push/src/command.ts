/**
 * c-push 的 slash 命令声明（`push` 开关与 `heartbeat` 心跳开关）。
 *
 * 职责: 声明 `push` 的 on / off 子命令（等价 `advance` / `pause`）与 `heartbeat` 的 on / off
 *   子命令（设置/清除心跳间隔并排期/撤定时；不改推进模式）, 回执写明作用于根会话与当前状态。
 * 边界: 自持结构类型, 不 import c-command（不产生构建边）; cCommand 缺面只告警一次并由调用方在
 *   `ready` 后重试; 心跳开关的排期注销句柄由入口持有（经 `PushCommandDeps` 传入）, 本文件不碰状态。
 */

import { asDisposer, readService } from "./ctx.ts";
import type { Warn } from "./log.ts";
import type { PushStatus } from "./types.ts";

/** 推进开关命令名（5.0.3 命令树第 4 条）。 */
export const PUSH_COMMAND = "push";

/** 心跳开关命令名（2026-12-15 用户裁定新增）。 */
export const HEARTBEAT_COMMAND = "heartbeat";

/** 心跳间隔参数名（`heartbeat on <seconds>`）。 */
export const HEARTBEAT_PARAM = "seconds";

/** 心跳间隔下限（秒）：换算后不足 1 毫秒按非法处理。 */
export const HEARTBEAT_MIN_SECONDS = 0.001;

/** 回执（与宿主命令回执同形）。 */
export type PushCommandResult =
  | { readonly kind: "success"; readonly text?: string }
  | { readonly kind: "error"; readonly text: string };

/** 归约后的具名参数（与 c-command 的 `RouteInput.params` 同形）。 */
export type PushCommandParams = Readonly<
  Record<string, string | number | boolean>
>;

/** 命令执行入参（`c-command` 的 `RouteInput` 投影的宽松形态, 便于用例直调）。 */
export interface PushCommandInput {
  /** 命中的子命令路径。 */
  readonly path?: readonly string[];
  /** 归约后的具名参数。 */
  readonly params: PushCommandParams;
  /** 宿主命令原文（c-command 透传, 本包不用）。 */
  readonly rawInput?: string;
  /** 宿主附件块（c-command 透传, 本包不用）。 */
  readonly attachments?: readonly unknown[];
  /** 目标会话 id（c-command 透传, 本包不用; 心跳与推进都作用于根会话）。 */
  readonly sessionId?: string | undefined;
}

/** 参数声明（与 c-command 的 `ParamSpec` 兼容的自持类型）。 */
export interface PushParamSpec {
  readonly name: string;
  readonly type: "string" | "number" | "boolean";
  readonly required?: boolean;
  readonly hint?: string;
  readonly flag?: boolean;
}

/** 命令声明里本包用到的字段（与 c-command 的 `CommandSpec` 兼容的自持类型）。 */
export interface PushCommandSpec {
  readonly name: string;
  readonly description: string;
  readonly params?: readonly PushParamSpec[];
  readonly subcommands?: readonly PushCommandSpec[];
  readonly execute?: (input: PushCommandInput) => PushCommandResult;
}

/** 命令登记面（`ctx.get("cCommand")` 的 duck type）。 */
export interface CommandRegistrar {
  register(
    spec: PushCommandSpec,
    options?: { readonly ctx?: unknown },
  ): unknown;
}

/** 命令动作背后的服务面动作（由入口装配实现, 便于用例替换）。 */
export interface PushCommandDeps {
  /** 等价 `cPush.advance`。 */
  readonly advance: () => void;
  /** 等价 `cPush.pause`。 */
  readonly pause: () => void;
  /** 设置心跳间隔（毫秒）并排期; 返回安排后的只读快照。 */
  readonly setHeartbeat: (intervalMs: number) => PushStatus;
  /** 清除心跳间隔并撤销定时; 返回清理后的只读快照。 */
  readonly clearHeartbeat: () => PushStatus;
}

/** 回执文案（作用范围写明根会话, 见 `c-push/PLAN.md` 第 7 节 7.4）。 */
export const PUSH_ON_TEXT = "自动推进已开启（作用于根会话）";
export const PUSH_OFF_TEXT = "自动推进已暂停（作用于根会话）";

/** 非法秒数的统一错误回执（含可直接照抄的示例）。 */
export const HEARTBEAT_INVALID_TEXT =
  "heartbeat on 需要正数秒数（例如 /heartbeat on 30）";

/** 建 `push` 命令声明：on / off 各调一次服务面, 结构自持。 */
export function buildPushCommand(deps: PushCommandDeps): PushCommandSpec {
  return {
    name: PUSH_COMMAND,
    description: "自主推进开关：on 开启 / off 暂停（作用于根会话）",
    subcommands: [
      {
        name: "on",
        description:
          "开启自动推进（等价 cPush.advance；已有心跳间隔时按它恢复排期）",
        execute: (): PushCommandResult => {
          deps.advance();
          return { kind: "success", text: PUSH_ON_TEXT };
        },
      },
      {
        name: "off",
        description:
          "暂停自动推进（等价 cPush.pause；撤销定时但保留已设心跳间隔）",
        execute: (): PushCommandResult => {
          deps.pause();
          return { kind: "success", text: PUSH_OFF_TEXT };
        },
      },
    ],
  };
}

/** 心跳 `on` 的入参解析结果。 */
type HeartbeatParse =
  | { readonly ok: true; readonly seconds: number; readonly intervalMs: number }
  | { readonly ok: false; readonly text: string };

/** 解析 `heartbeat on <秒>`：正数且换算后至少 1 毫秒。 */
export function parseHeartbeatSeconds(raw: unknown): HeartbeatParse {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    return { ok: false, text: HEARTBEAT_INVALID_TEXT };
  }
  const intervalMs = Math.round(raw * 1000);
  if (intervalMs < 1) {
    return {
      ok: false,
      text: `heartbeat on 的间隔至少 ${HEARTBEAT_MIN_SECONDS} 秒（例如 /heartbeat on 30）`,
    };
  }
  return { ok: true, seconds: raw, intervalMs };
}

/** 秒数回显：整数不带小数点, 小数按原值。 */
function secondsText(seconds: number): string {
  return String(seconds);
}

/** 执行 `heartbeat on <秒>`：只设间隔并排期, 不改推进模式。 */
function runHeartbeatOn(
  deps: PushCommandDeps,
  input: PushCommandInput,
): PushCommandResult {
  const parsed = parseHeartbeatSeconds(input.params[HEARTBEAT_PARAM]);
  if (!parsed.ok) return { kind: "error", text: parsed.text };
  let status: PushStatus;
  try {
    status = deps.setHeartbeat(parsed.intervalMs);
  } catch (error) {
    return {
      kind: "error",
      text: `心跳设置失败（推进状态未变更）：${String(error)}`,
    };
  }
  const stateText = status.armed
    ? "已按间隔排期"
    : status.mode === "automatic"
      ? "当前推进为自动态，但定时未排期"
      : "当前推进为暂停态，/push on 后开始计时";
  return {
    kind: "success",
    text: `心跳已开启：每 ${secondsText(parsed.seconds)} 秒（作用于根会话，${stateText}）`,
  };
}

/** 执行 `heartbeat off`：清除间隔并撤定时, 不改推进模式。 */
function runHeartbeatOff(deps: PushCommandDeps): PushCommandResult {
  let status: PushStatus;
  try {
    status = deps.clearHeartbeat();
  } catch (error) {
    return {
      kind: "error",
      text: `心跳关闭失败（推进状态未变更）：${String(error)}`,
    };
  }
  const modeText = status.mode === "automatic" ? "自动推进" : "暂停";
  return {
    kind: "success",
    text: `心跳已关闭：已清除间隔并撤销定时（作用于根会话；推进模式保持${modeText}）`,
  };
}

/** 建 `heartbeat` 命令声明：on <秒> 设间隔并排期, off 清除间隔并撤定时。 */
export function buildHeartbeatCommand(deps: PushCommandDeps): PushCommandSpec {
  return {
    name: HEARTBEAT_COMMAND,
    description:
      "心跳开关：on <秒> 设置间隔并排期 / off 清除间隔并撤销定时（作用于根会话，不改推进模式）",
    subcommands: [
      {
        name: "on",
        description:
          "设置心跳间隔（秒，必填）并排期；暂停态下只记录，/push on 后开始计时",
        params: [
          {
            name: HEARTBEAT_PARAM,
            type: "number",
            required: true,
            hint: "间隔秒数（正数，例如 30）",
          },
        ],
        execute: (input): PushCommandResult => runHeartbeatOn(deps, input),
      },
      {
        name: "off",
        description: "清除心跳间隔并撤销定时（不改推进模式）",
        execute: (): PushCommandResult => runHeartbeatOff(deps),
      },
    ],
  };
}

/** 本包登记的全部命令声明（`push` 与 `heartbeat`）。 */
export function buildPushCommands(
  deps: PushCommandDeps,
): readonly PushCommandSpec[] {
  return [buildPushCommand(deps), buildHeartbeatCommand(deps)];
}

/** 登记结果：拿到注销句柄或未登记原因。 */
export type RegisterOutcome =
  | { readonly registered: true; readonly dispose: () => void }
  | { readonly registered: false; readonly reason: "missing" | "failed" };

/**
 * 向 `cCommand` 登记 `push` 与 `heartbeat`。
 *
 * 返回 `missing` 时调用方可等命令面就绪后重试; `failed` 表示登记调用本身抛错（已告警, 已登记项已回滚）。
 */
export function registerPushCommands(
  ctx: unknown,
  deps: PushCommandDeps,
  warn: Warn,
): RegisterOutcome {
  const registrar = readService<CommandRegistrar>(ctx, "cCommand");
  if (registrar === undefined || typeof registrar.register !== "function") {
    warn(
      "cCommand 未就绪，push / heartbeat 命令暂未登记（等命令面就绪后重试一次）",
    );
    return { registered: false, reason: "missing" };
  }
  const disposers: Array<() => void> = [];
  try {
    for (const spec of buildPushCommands(deps)) {
      disposers.push(asDisposer(registrar.register(spec, { ctx })));
    }
  } catch (error) {
    for (const dispose of disposers.splice(0).reverse()) dispose();
    warn(`push / heartbeat 命令登记失败：${String(error)}`);
    return { registered: false, reason: "failed" };
  }
  let disposed = false;
  return {
    registered: true,
    dispose: (): void => {
      if (disposed) return;
      disposed = true;
      for (const dispose of disposers.splice(0).reverse()) dispose();
    },
  };
}
