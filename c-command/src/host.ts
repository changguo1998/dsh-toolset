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
  /** 读已登记清单（宿主 `list(agent)`; 省略 scope 为全局视图）。 */
  list?(scope?: unknown): readonly { readonly name?: unknown }[] | undefined;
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

/**
 * 从 ctx 取宿主命令服务面: 宿主 ctx 一律只走 `ctx.get("commands")`。
 *
 * cordis 严格模式下读未 inject 的属性会抛 `cannot get property ... without inject`,
 * 故只在 ctx 根本没有 `get` 的极简 ctx（用例 / 非 cordis 宿主）上才读属性。
 */
export function resolveHostCommands(ctx: unknown): HostCommands | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const record = ctx as Record<string, unknown>;
  const get = record["get"];
  if (typeof get !== "function") {
    const direct = record["commands"];
    return isHostCommands(direct) ? direct : undefined;
  }
  try {
    const service = (get as (name: string) => unknown).call(ctx, "commands");
    if (isHostCommands(service)) return service;
  } catch {
    /* 取不到即缺失, 不回退读裸属性（严格模式读裸属性会抛） */
  }
  return undefined;
}

function isHostCommands(value: unknown): value is HostCommands {
  if (value === null || typeof value !== "object") return false;
  return typeof (value as Record<string, unknown>)["register"] === "function";
}

/** 读宿主已登记命令名（清单读不到时回 `undefined`，表示无从查重）。 */
function hostCommandNames(
  commands: HostCommands,
): ReadonlySet<string> | undefined {
  const list = commands.list;
  if (typeof list !== "function") return undefined;
  try {
    // 宿主 `list(agent)` 省略 agent 即全局视图; 本包的登记都落在全局层。
    const listed = list.call(commands, undefined);
    if (!Array.isArray(listed)) return undefined;
    const names = new Set<string>();
    for (const item of listed) {
      const name = (item as { name?: unknown } | null)?.name;
      if (typeof name === "string" && name.length > 0) names.add(name);
    }
    return names;
  } catch {
    return undefined;
  }
}

/**
 * 一条排队等宿主命令表就绪后再登记的命令。
 *
 * 为什么排队: 宿主的命令插件（`command-goal` / `permission-presets` 等）与本包的消费方
 * 同时等 `commands` 就绪, 谁先登记谁占名; 宿主插件撞名会整条不激活（fiber 报错）。
 * 故本包的登记排到下一轮宏任务, 让宿主的命令插件先登记完, 同名时按「保留宿主命令」让位。
 */
interface PendingRegistration {
  readonly commands: HostCommands;
  readonly spec: NormalizedCommand;
  readonly handler: (
    invocation: HostCommandInvocation,
  ) => Promise<CommandResult>;
  readonly diagnostics: Diagnostics;
  /** 已排到下一轮宏任务（丢弃时不登记）。 */
  cancelled: boolean;
  /** 登记成功后的宿主注销句柄。 */
  dispose: (() => void) | undefined;
  /** 宿主清单已占用该名（无需注销）。 */
  conflicted: boolean;
}

/** 每个宿主命令服务面一条排队（按 `commands` 对象分桶, 不同 ctx 互不干扰）。 */
interface RegistrationQueue {
  readonly pending: PendingRegistration[];
  /** 是否已排下一轮宏任务。 */
  scheduled: boolean;
}

/** 排队表: 宿主命令服务面 → 它的待登记项。 */
const queues = new WeakMap<object, RegistrationQueue>();

/** 宿主命令服务面的排队（首次登记时建）。 */
function queueOf(commands: HostCommands): RegistrationQueue {
  const existing = queues.get(commands);
  if (existing !== undefined) return existing;
  const created: RegistrationQueue = { pending: [], scheduled: false };
  queues.set(commands, created);
  return created;
}

/** 跑一轮排队登记：先查宿主清单, 同名让位; 其余登记进宿主命令表。 */
function flush(queue: RegistrationQueue): void {
  queue.scheduled = false;
  for (const item of queue.pending.splice(0)) {
    if (item.cancelled) continue;
    const name = item.spec.name;
    const conflict = (): void => {
      item.conflicted = true;
      item.diagnostics.warnOnce(
        `host-name-conflict:${name}`,
        `命令 ${name} 已由宿主登记, 保留宿主命令（本包同名声明只留在目录里, 不覆盖也不抛错）`,
      );
    };
    if (hostCommandNames(item.commands)?.has(name) === true) {
      conflict();
      continue;
    }
    try {
      const returned = item.commands.register(
        buildDefinition(item.spec, item.handler),
      );
      if (typeof returned === "function") item.dispose = returned;
      else
        item.diagnostics.warnOnce(
          "host-register-invalid",
          `ctx.commands.register 未返回注销函数：${name}`,
        );
    } catch (error) {
      const message = String(error instanceof Error ? error.message : error);
      // 清单查不到（宿主没给 list）时只能按报错识别冲突, 口径与查重一致: 保留宿主命令。
      if (/already registered/.test(message)) conflict();
      else
        item.diagnostics.warnOnce(
          "host-register-failed",
          `登记 ${name} 失败，只留本包目录：${message}`,
        );
    }
  }
}

/** 把一项排到下一轮宏任务。 */
function enqueue(queue: RegistrationQueue, item: PendingRegistration): void {
  queue.pending.push(item);
  if (queue.scheduled) return;
  queue.scheduled = true;
  setImmediate(() => {
    flush(queue);
  });
}

/** 登记一条命令：排到宿主命令插件之后, 同名时保留宿主命令; 返回幂等注销函数。 */
export function attachCommand(options: {
  readonly spec: NormalizedCommand;
  readonly commands: HostCommands;
  readonly diagnostics: Diagnostics;
  readonly handler: (
    invocation: HostCommandInvocation,
  ) => Promise<CommandResult>;
}): () => void {
  const item: PendingRegistration = {
    commands: options.commands,
    spec: options.spec,
    handler: options.handler,
    diagnostics: options.diagnostics,
    cancelled: false,
    dispose: undefined,
    conflicted: false,
  };
  enqueue(queueOf(options.commands), item);

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    item.cancelled = true;
    if (item.dispose === undefined) return;
    try {
      item.dispose();
    } catch (error) {
      options.diagnostics.warnOnce(
        "host-dispose-failed",
        `注销 ${options.spec.name} 失败：${String(error instanceof Error ? error.message : error)}`,
      );
    }
  };
}

/** 等本包的宿主登记跑完（用例与需要确定时序的调用方用）。 */
export function flushHostRegistrations(commands: HostCommands): Promise<void> {
  const queue = queues.get(commands);
  if (queue === undefined || !queue.scheduled) return Promise.resolve();
  return new Promise<void>((resolve) => {
    setImmediate(() => {
      resolve();
    });
  });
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
