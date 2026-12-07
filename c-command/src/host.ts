/**
 * 宿主命令表接入与回退。
 *
 * 职责：把归一后的声明投影成宿主 `CommandDefinition`（`definitionId` / `name` / `description`
 * / `input.hint` / `recordInput` / `handler`）并登记进 `ctx.commands`；接入集中在本文件，
 * 宿主契约漂移只改一处。缺 `ctx.commands` 或登记抛错时告警一次、只留本包目录，服务面仍可用。
 * 边界：不做声明校验（spec.ts）、不做词法与路由（parse.ts / route.ts）；handler 由装配期注入。
 */

import type { Diagnostics } from "./parse.ts";
import type { CommandResult, NormalizedCommand } from "./spec.ts";

/** 宿主命令调用（只取本包用到的字段；duck type，不 import 宿主实现）。 */
export interface HostCommandInvocation {
  /** 命令名之后的原文，含分隔空白。 */
  readonly rawInput: string;
  /** 宿主透传的附件块。 */
  readonly attachments?: readonly unknown[];
  /** 调用方持有的取消信号。 */
  readonly signal?: AbortSignal;
  /** 目标 agent（宿主 `Agent`；只用来取会话 id）。 */
  readonly agent?: unknown;
}

/** 从宿主 agent 上取会话 id（`agent.session.id`）；取不到即 `undefined`。 */
export function sessionIdOf(agent: unknown): string | undefined {
  if (agent === null || typeof agent !== "object") return undefined;
  const session = (agent as Record<string, unknown>)["session"];
  if (session === null || typeof session !== "object") return undefined;
  const id = (session as Record<string, unknown>)["id"];
  return typeof id === "string" && id.length > 0 ? id : undefined;
}

/** 宿主命令定义（与宿主 `CommandDefinition` 同形，只写本包用到的字段）。 */
export interface HostCommandDefinition {
  readonly definitionId: string;
  readonly name: string;
  readonly description: string;
  readonly input: { readonly hint: string; readonly attachments?: boolean };
  readonly recordInput?: boolean;
  readonly handler: (
    invocation: HostCommandInvocation,
  ) => Promise<CommandResult>;
}

/** 宿主命令服务面（`ctx.commands` 的最小面）。 */
export interface HostCommands {
  register(definition: HostCommandDefinition): () => void;
}

/** 告警出口实现：同一事由只写一行 stderr。 */
export function createDiagnostics(
  prefix = "c-command",
  write: (line: string) => void = (line) => process.stderr.write(line),
): Diagnostics {
  const seen = new Set<string>();
  return {
    warnOnce(reason: string, message: string): void {
      if (seen.has(reason)) return;
      seen.add(reason);
      write(`[${prefix}] warn: ${reason}: ${message}\n`);
    },
  };
}

/** 参数在 `input.hint` 里的取值占位；声明方可用 `ParamSpec.hint` 覆盖。 */
function valuePlaceholder(param: NormalizedCommand["params"][number]): string {
  if (param.enum !== undefined && param.enum.length > 0)
    return `${param.name} ${param.enum.join("|")}`;
  return param.hint ?? param.name;
}

/**
 * 由参数表与子命令树投影一行 `input.hint`（形如 `search <keyword> [--level G|P|S]`）。
 *
 * 顺序按声明：子命令占位在前，参数按声明顺序；必填不加方括号；`flag` 参数写成 `--name`，
 * 布尔旗标不带取值，枚举直接列取值。
 */
export function buildHint(spec: NormalizedCommand): string {
  const parts: string[] = [spec.name];
  if (spec.subcommands.length > 0) {
    parts.push(`<${spec.subcommands.map((child) => child.name).join("|")}>`);
  }
  for (const param of spec.params) {
    let piece: string;
    if (param.flag === true) {
      const placeholder = param.hint ?? param.name;
      if (param.type === "boolean") piece = `--${param.name}`;
      else if (param.enum !== undefined)
        piece = `--${param.name} ${param.enum.join("|")}`;
      else piece = `--${param.name} <${placeholder}>`;
    } else {
      piece =
        param.enum === undefined
          ? (param.hint ?? param.name)
          : valuePlaceholder(param);
    }
    if (param.flag !== true) piece = `<${piece}>`;
    parts.push(param.required === true ? piece : `[${piece}]`);
  }
  return parts.join(" ");
}

/** 把归一后的声明投影成宿主命令定义。 */
export function buildDefinition(
  spec: NormalizedCommand,
  handler: (invocation: HostCommandInvocation) => Promise<CommandResult>,
): HostCommandDefinition {
  const input = spec.attachments
    ? { hint: buildHint(spec), attachments: true }
    : { hint: buildHint(spec) };
  return {
    definitionId: spec.definitionId,
    name: spec.name,
    description: spec.description,
    input,
    ...(spec.recordInput !== undefined
      ? { recordInput: spec.recordInput }
      : {}),
    handler,
  };
}

/** 从 ctx 取宿主命令服务面：优先 `ctx.get("commands")`，退回属性 `ctx.commands`。 */
export function resolveHostCommands(ctx: unknown): HostCommands | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const record = ctx as Record<string, unknown>;
  const get = record["get"];
  if (typeof get === "function") {
    try {
      const service = get.call(ctx, "commands");
      if (isHostCommands(service)) return service;
    } catch {
      // 取服务失败按缺失处理，回退到属性读取。
    }
  }
  const direct = record["commands"];
  return isHostCommands(direct) ? direct : undefined;
}

function isHostCommands(value: unknown): value is HostCommands {
  if (value === null || typeof value !== "object") return false;
  return typeof (value as Record<string, unknown>)["register"] === "function";
}

/** 登记一条命令；登记抛错或返回值不是函数时告警一次并回退（返回空注销函数）。 */
export function attachCommand(options: {
  readonly spec: NormalizedCommand;
  readonly commands: HostCommands;
  readonly diagnostics: Diagnostics;
  readonly handler: (
    invocation: HostCommandInvocation,
  ) => Promise<CommandResult>;
}): () => void {
  const { spec, commands, diagnostics, handler } = options;
  let dispose: (() => void) | undefined;
  try {
    const returned = commands.register(buildDefinition(spec, handler));
    if (typeof returned === "function") dispose = returned;
    else
      diagnostics.warnOnce(
        "host-register-invalid",
        `ctx.commands.register 未返回注销函数：${spec.name}`,
      );
  } catch (error) {
    diagnostics.warnOnce(
      "host-register-failed",
      `登记 ${spec.name} 失败，只留本包目录：${String(error instanceof Error ? error.message : error)}`,
    );
  }
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    if (dispose === undefined) return;
    try {
      dispose();
    } catch (error) {
      diagnostics.warnOnce(
        "host-dispose-failed",
        `注销 ${spec.name} 失败：${String(error instanceof Error ? error.message : error)}`,
      );
    }
  };
}

/**
 * 宿主接入总入口：取不到 `ctx.commands` 时告警一次并回退。
 *
 * 回退态下命令只留在本包目录（`completions` 可查），不改宿主命令表；返回可用的注销函数。
 */
export function attachToHost(options: {
  readonly ctx: unknown;
  readonly spec: NormalizedCommand;
  readonly diagnostics: Diagnostics;
  readonly handler: (
    invocation: HostCommandInvocation,
  ) => Promise<CommandResult>;
}): () => void {
  const commands = resolveHostCommands(options.ctx);
  if (commands === undefined) {
    options.diagnostics.warnOnce(
      "host-unavailable",
      "ctx.commands 缺失，命令只留本包目录（补全可查）：登记面不受影响",
    );
    return () => {};
  }
  return attachCommand({
    spec: options.spec,
    commands,
    diagnostics: options.diagnostics,
    handler: options.handler,
  });
}
