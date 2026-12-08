// TUI/src/app/adapter/host-command.ts — 宿主命令表（`ctx.get("commands")`）的结构面与执行
//
// 形状按宿主 `@deepseek-ai/dsh-commands` 的 `CommandRuntime.execute` 逐项核对后手写（不 import 宿主包）：
//   execute(agent, line, submittedAttachments, signal) → Promise<CommandExecution | undefined>
//   CommandExecution = { commandId, result }；CommandResult = { kind: "success"; text? } | { kind: "error"; text }
// 返回 `undefined` 表示「语法或命令名在宿主侧未解析」——slash 路由据此 fail-close。
// 命令目录本身由 `c-command` 在 `apply` 里经 `attachToHost` 登记进这张表，故这里是 slash 行的派发出口。

/** 宿主命令回执（只取本包渲染用到的两项）。 */
export interface HostCommandResult {
  readonly kind: "success" | "error";
  readonly text?: string | undefined;
}

/** 宿主命令执行结果（`commandId` 是 command/run 与 command/done 的配对号，本包不消费）。 */
export interface HostCommandExecution {
  readonly commandId?: string | undefined;
  readonly result: HostCommandResult;
}

/** `ctx.commands` 的最小面（只取 execute；list 由 `cCommand.completions` 取代）。 */
export interface HostCommandsFace {
  execute?(
    agent: unknown,
    line: string,
    attachments: readonly unknown[],
    signal: AbortSignal,
  ): unknown;
}

/** 形状守卫：有可调用的 `execute` 才当作宿主命令表。 */
export function asHostCommands(value: unknown): HostCommandsFace | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const face = value as Record<string, unknown>;
  if (typeof face["execute"] !== "function") return undefined;
  return value as HostCommandsFace;
}

/** 回执形状归一：不合约定（非对象 / kind 不在两支）一律按未命中处理。 */
function asExecution(value: unknown): HostCommandExecution | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const execution = value as Record<string, unknown>;
  const result = execution["result"];
  if (result === null || typeof result !== "object") return undefined;
  const record = result as Record<string, unknown>;
  const kind = record["kind"];
  if (kind !== "success" && kind !== "error") return undefined;
  const text = record["text"];
  return {
    result: {
      kind,
      ...(typeof text === "string" ? { text } : {}),
    },
  };
}

/**
 * 执行一条 slash 行。
 *
 * 服务或 agent 缺失、宿主侧未解析、形状不符、调用抛错都回 `undefined`：调用方据此 fail-close
 * （提示未知命令，绝不把该行当用户消息发给模型）。
 */
export async function executeHostCommand(options: {
  /** `ctx.get("commands")`（惰读结果；缺失 = 宿主命令服务不可用） */
  service: unknown;
  /** 目标 agent（宿主 `Agent`；缺失时无法解析作用域层，按未命中处理） */
  agent: unknown;
  line: string;
  signal: AbortSignal;
}): Promise<HostCommandResult | undefined> {
  const commands = asHostCommands(options.service);
  if (commands?.execute === undefined) return undefined;
  if (options.agent === null || options.agent === undefined) return undefined;
  let raw: unknown;
  try {
    raw = commands.execute(options.agent, options.line, [], options.signal);
  } catch {
    return undefined;
  }
  try {
    const execution = asExecution(await Promise.resolve(raw));
    return execution?.result;
  } catch {
    // 取消 / 回调抛错：宿主侧已按 error 回执落日志，界面侧按未命中提示
    return undefined;
  }
}
