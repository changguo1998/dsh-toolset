/**
 * c-command 插件入口（DSH bundle 接入面）。
 *
 * 职责：导出命令声明与回执类型（声明方只按结构化类型赋值，不 import 实现细节），装配
 * 进程内命令目录、服务面 `cCommand` 与宿主命令表 handler，并在 `apply` 里串联各段：
 * 登记（spec.ts / catalog.ts）→ 词法（parse.ts）→ 路由与派发（route.ts）→ 宿主（host.ts）
 * → 补全投影（completions.ts）。
 * 边界：词法单一归属 c-parse，本包不回退简单分词；本包无模型工具、无自有 slash 命令。
 * 契约见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 / 5.0.3 / 5.0.5 / 5.6。
 */

import { Catalog } from "./catalog.ts";
import { filterCompletions, projectCompletions } from "./completions.ts";
import { attachToHost, createDiagnostics, sessionIdOf } from "./host.ts";
import type { HostCommandInvocation } from "./host.ts";
import {
  firstCommandWords,
  parseCommandLine,
  parseFailureReceipt,
  resolveParser,
} from "./parse.ts";
import type { Diagnostics } from "./parse.ts";
import { dispatchCommand, matchRoute } from "./route.ts";
import { normalizeCommandSpec, SpecError } from "./spec.ts";
import type {
  CCommand,
  CommandResult,
  CommandSpec,
  CompletionNode,
  NormalizedCommand,
  RegisterOptions,
} from "./spec.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "c-command";

/** 服务面挂载声明：其他包经 `ctx.get("cCommand")` 取用。 */
export const provide = ["cCommand"];

/**
 * 依赖声明（cordis `inject` = 服务名数组, 全部就绪才激活）: 本包是宿主命令表的桥,
 * `commands` 未就绪时下游登记只能降级; 词法单一归属 `cParse`, 缺它则每次派发都回解析错误,
 * 故两者都声明式等待。
 */
export const inject = ["commands", "cParse"];

export type {
  CCommand,
  CommandResult,
  CommandSpec,
  CompletionNode,
  ExecuteResult,
  NormalizedCommand,
  ParamSpec,
  ParamType,
  RouteInput,
  ValidateResult,
} from "./spec.ts";
export type { CommandLine, CommandPosition, WordSegment } from "./parse.ts";
export type {
  HostCommandDefinition,
  HostCommandInvocation,
  HostCommands,
  sessionIdOf,
} from "./host.ts";
export { SpecError } from "./spec.ts";

/** 把截断与管道提示附到回执文案上；不改回执形状。 */
function withNotes(
  receipt: CommandResult,
  restSegments: number,
  truncated: boolean,
): CommandResult {
  const notes: string[] = [];
  if (restSegments > 0) notes.push(`管道其后 ${restSegments} 段未执行`);
  if (truncated) notes.push("词段过多已截断，按已得词段路由");
  if (notes.length === 0) return receipt;
  const note = `（提示：${notes.join("；")}）`;
  if (receipt.kind === "success") {
    return receipt.text === undefined
      ? { kind: "success", text: note }
      : { kind: "success", text: `${receipt.text}${note}` };
  }
  return { kind: "error", text: `${receipt.text}${note}` };
}

/** 造宿主 handler：词法经 c-parse、两路匹配、派发回调，异常一律转回执不冒泡。 */
function createHandler(
  resolveCommandLineParser: () => ReturnType<typeof resolveParser>,
  spec: NormalizedCommand,
  diagnostics: Diagnostics,
): (invocation: HostCommandInvocation) => Promise<CommandResult> {
  return async (invocation) => {
    let line;
    try {
      line = await parseCommandLine(
        resolveCommandLineParser(),
        invocation.rawInput,
      );
    } catch (error) {
      return parseFailureReceipt(error, diagnostics);
    }
    const { words, restSegments } = firstCommandWords(line);
    const outcome = matchRoute(spec, words);
    if (!outcome.ok)
      return withNotes(outcome.receipt, restSegments, line.truncated);
    const sessionId = sessionIdOf(invocation.agent);
    const receipt = await dispatchCommand(outcome.node, {
      path: outcome.path,
      params: outcome.params,
      rawInput: invocation.rawInput,
      attachments: invocation.attachments ?? [],
      ...(sessionId === undefined ? {} : { sessionId }),
    });
    return withNotes(receipt, restSegments, line.truncated);
  };
}

/** 服务面实现：目录、补全投影与宿主接入。 */
export class CCommandService implements CCommand {
  readonly catalog: Catalog;
  private readonly ctx: unknown;
  private readonly diagnostics: Diagnostics;

  constructor(catalog: Catalog, ctx: unknown, diagnostics: Diagnostics) {
    this.catalog = catalog;
    this.ctx = ctx;
    this.diagnostics = diagnostics;
  }

  register(spec: CommandSpec, options?: RegisterOptions): () => void {
    const normalized = normalizeCommandSpec(spec);
    if (this.catalog.has(normalized.name)) {
      throw new SpecError(`命令已登记：${normalized.name}`);
    }
    const handler = createHandler(
      () => resolveParser(this.ctx),
      normalized,
      this.diagnostics,
    );
    // 先接宿主再落目录：宿主登记失败时回退成空注销函数，register 本身不抛错（PLAN 第 4 节第 8 条）。
    const disposeHost = attachToHost({
      ctx: this.ctx,
      spec: normalized,
      diagnostics: this.diagnostics,
      handler,
    });
    this.catalog.add({ name: normalized.name, spec: normalized, disposeHost });
    let disposed = false;
    const dispose = (): void => {
      if (disposed) return;
      disposed = true;
      this.catalog.remove(normalized.name);
      disposeHost();
    };
    // 可选：把注销挂到调用方 ctx（「注销挂调用方 ctx」；不给 ctx 时行为不变）
    bindToCallerCtx(options?.ctx, dispose, (message) =>
      this.diagnostics.warnOnce("effect:ctx", message),
    );
    return dispose;
  }

  completions(prefix?: string): readonly CompletionNode[] {
    const roots = this.catalog
      .entries()
      .map((entry) => projectCompletions(entry.spec));
    return filterCompletions(roots, prefix);
  }
}

/** 挂载：把服务面挂到 ctx（cordis `provide`）；极简 ctx 无 `provide` 时退回直接属性挂载。 */
export function apply(ctx: unknown): void {
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write(
      "[c-command] warn: ctx 无 provide，服务面 cCommand 未注册\n",
    );
    return;
  }
  const service = new CCommandService(new Catalog(), ctx, createDiagnostics());
  const c = ctx as Record<string, unknown>;
  const provideFn = c["provide"];
  if (typeof provideFn === "function") {
    try {
      provideFn.call(ctx, "cCommand", service);
    } catch (error) {
      process.stderr.write(
        `[c-command] warn: 服务面注册失败：${String(error)}\n`,
      );
    }
    return;
  }
  try {
    c["cCommand"] = service;
  } catch (error) {
    process.stderr.write(
      `[c-command] warn: 服务面注册失败：${String(error)}\n`,
    );
  }
}

/**
 * 把注销函数挂到调用方 ctx 上（`ctx.effect` 语义：`effect(() => disposer)`）。
 *
 * 调用方没给 ctx、或 ctx 没有 `effect` 时不做；`effect` 抛错只告警一次，
 * 注销函数仍照常返回给调用方（双路径幂等）。
 */
function bindToCallerCtx(
  caller: unknown,
  dispose: () => void,
  warnOnce: (message: string) => void,
): void {
  if (caller === null || caller === undefined) return;
  if (typeof caller !== "object" && typeof caller !== "function") return;
  const effect = (caller as { effect?: unknown }).effect;
  if (typeof effect !== "function") return;
  try {
    (effect as (execute: () => () => void) => unknown).call(
      caller,
      () => dispose,
    );
  } catch (error) {
    warnOnce(
      `调用方 ctx.effect 挂载失败（${String(error)}）：注销函数仍需调用方自行调用`,
    );
  }
}
