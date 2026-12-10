/**
 * c-spawn 的启动命令拼装与参数校验（纯函数, 不建连接、不起进程）。
 *
 * 职责: 把 `spawn` 的入参收成「一条 tab 内启动命令」与「可选的首条指令」——值走受控字符集
 * 校验, 命令拼成 `<launchCommand> [--model <m>] [--permission <p>]`; 首条指令不进 argv,
 * 由通道的 `pane send-text` 另行投递。
 * 边界: 不执行命令、不判通道可用（归 `herdr.ts`）, 不记登记（归 `registry.ts`）;
 * 口径见 `PLAN.md` 第 2 节第 4 条。
 */

import type { ResolvedCSpawnConfig } from "./config.ts";

/** 启动参数值的受控字符集与长度（model / permission; 防命令拼装注入）。 */
export const LAUNCH_VALUE_RE = /^[A-Za-z0-9._:/-]{1,64}$/;

/** 首条指令长度上限（`send-text` 单次投递; 超长拒收, 不做分段）。 */
export const MAX_PROMPT_LENGTH = 4000;

/** 可拼进启动命令的参数值类别。 */
export type LaunchValueKind = "model" | "permission";

/** 校验结果: 通过或说明原因的拒收。 */
export type LaunchCheck = { ok: true } | { ok: false; reason: string };

/** `spawn` 入参（与 `SpawnOptions` 同形, 此模块不 import 插件入口）。 */
export interface LaunchInput {
  cwd?: string | undefined;
  model?: string | undefined;
  permission?: string | undefined;
  prompt?: string | undefined;
}

/** 拼装结果: tab 内启动命令与可选的首条指令。 */
export interface LaunchPlan {
  /** 提交给 `pane run` 的命令串。 */
  command: string;
  /** 工作目录（绝对路径）。 */
  cwd: string;
  /** 首条指令（给了才投递）。 */
  prompt?: string;
}

/** 校验结果: 通过时带计划, 拒收时带原因。 */
export type LaunchResult =
  { ok: true; plan: LaunchPlan } | { ok: false; reason: string };

/** 校验启动参数值: 未给即通过; 给了就落在受控字符集内。 */
export function checkLaunchValue(
  kind: LaunchValueKind,
  value: string | undefined,
): LaunchCheck {
  if (value === undefined) return { ok: true };
  if (!LAUNCH_VALUE_RE.test(value)) {
    return {
      ok: false,
      reason: `${kind} 只允许字母 / 数字与 . _ : / -，且 1 至 64 字符（收到 ${JSON.stringify(value)}）`,
    };
  }
  return { ok: true };
}

/** 校验工作目录: 必须是绝对路径（是否存在由 herdr 侧判, 不回落到宿主进程目录猜测）。 */
export function checkCwd(cwd: string | undefined): LaunchCheck {
  if (cwd === undefined) return { ok: true };
  if (!cwd.startsWith("/")) {
    return {
      ok: false,
      reason: `cwd 必须是绝对路径（收到 ${JSON.stringify(cwd)}）`,
    };
  }
  return { ok: true };
}

/** 校验首条指令: 非空、不超长、不含 NUL。 */
export function checkPrompt(prompt: string | undefined): LaunchCheck {
  if (prompt === undefined) return { ok: true };
  if (prompt.includes("\u0000")) {
    return { ok: false, reason: "prompt 不能含 NUL 字符" };
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return {
      ok: false,
      reason: `prompt 最长 ${String(MAX_PROMPT_LENGTH)} 字符（收到 ${String(prompt.length)} 字符）`,
    };
  }
  return { ok: true };
}

/** 需要透传给子会话的父进程环境变量（白名单: 只 DSH_HOME）。 */
export const FORWARDED_ENV_KEYS = ["DSH_HOME"] as const;

/** 值能否安全拼进命令串: 不含空白与 shell 元字符。 */
export function isShellSafeValue(value: string): boolean {
  return value.length > 0 && /^[A-Za-z0-9._:/-]+$/.test(value);
}

/**
 * 拼环境变量前缀: `env KEY=VALUE … `。
 *
 * 为什么要透传: herdr pane 继承的是 **herdr 服务进程**的 env，不是发起 spawn 的进程 env；
 * 不显式带 `DSH_HOME` 时子会话会去 `~/.dsh` 找 profile 并报 "profile … does not exist"
 * （真机 2026-12-10 复现）。值含空白/元字符则不拼并告警（不猜转义）。
 */
export function buildEnvPrefix(
  env: Readonly<Record<string, string | undefined>>,
  warn?: (message: string) => void,
): string {
  const parts: string[] = [];
  for (const key of FORWARDED_ENV_KEYS) {
    const value = env[key];
    if (value === undefined || value === "") continue;
    if (!isShellSafeValue(value)) {
      warn?.(
        `[c-spawn] warn: 环境变量 ${key} 含空白或 shell 元字符, 未透传给子会话（收到 ${JSON.stringify(value)}）`,
      );
      continue;
    }
    parts.push(`${key}=${value}`);
  }
  return parts.length === 0 ? "" : `env ${parts.join(" ")} `;
}

/**
 * 拼启动命令: `<env 前缀><launchCommand> [--model <m>] [--permission <p>]`。
 *
 * 值已由 `checkLaunchValue` 校验（无空格 / 引号 / shell 元字符）, 直接拼接即可;
 * `launchCommand` 来自配置（可信, 允许自带参数如 `dsh --profile fff`）。
 */
export function buildLaunchCommand(input: {
  launchCommand: string;
  model?: string | undefined;
  permission?: string | undefined;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  warn?: ((message: string) => void) | undefined;
}): string {
  const prefix =
    input.env === undefined ? "" : buildEnvPrefix(input.env, input.warn);
  const parts = [input.launchCommand];
  if (input.model !== undefined) parts.push("--model", input.model);
  if (input.permission !== undefined)
    parts.push("--permission", input.permission);
  return `${prefix}${parts.join(" ")}`;
}

/** 归一空串 / 纯空白为未给。 */
function optional(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/**
 * 从 `spawn` 入参算出启动计划: 逐项校验（cwd / model / permission / prompt）, 全通过才回计划。
 *
 * 拒收时只给原因, 不抛错（由调用方转 `c-spawn:` 起头的失败）。
 */
export function planLaunch(
  input: LaunchInput,
  config: Pick<ResolvedCSpawnConfig, "launchCommand">,
  deps: {
    env?: Readonly<Record<string, string | undefined>> | undefined;
    warn?: ((message: string) => void) | undefined;
  } = {},
): LaunchResult {
  const cwd = optional(input.cwd);
  const model = optional(input.model);
  const permission = optional(input.permission);
  const prompt = input.prompt === undefined ? undefined : input.prompt;

  const checks: readonly [string, LaunchCheck][] = [
    ["cwd", checkCwd(cwd)],
    ["model", checkLaunchValue("model", model)],
    ["permission", checkLaunchValue("permission", permission)],
    ["prompt", checkPrompt(prompt)],
  ];
  for (const [field, check] of checks) {
    if (!check.ok) return { ok: false, reason: `${field}: ${check.reason}` };
  }

  const command = buildLaunchCommand({
    launchCommand: config.launchCommand,
    model,
    permission,
    ...(deps.env === undefined ? {} : { env: deps.env }),
    ...(deps.warn === undefined ? {} : { warn: deps.warn }),
  });
  return {
    ok: true,
    plan: {
      command,
      cwd: cwd ?? process.cwd(),
      ...(prompt === undefined || prompt.trim() === "" ? {} : { prompt }),
    },
  };
}
