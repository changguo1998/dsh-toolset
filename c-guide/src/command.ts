/**
 * c-guide 的 slash 命令 `guide`: 子命令 `list` 只读列出已登记的注入规则。
 *
 * 职责: 自持命令声明的结构类型(不 import c-command), 把 `cGuide.list` 的视图渲染成回执文案,
 * 规则内容与来源逐条列出; 命令树与 `docs/new-generation/IMPLEMENTATION.md` 5.0.3 第 3 条一致。
 * 边界: 只读, 不提供增删改; 不碰判定与投递。
 * 失败语义: 缺 `cCommand` 面只告警一次(PLAN.md 第 5 节第 1 条同法处理)。
 */

import { describeError, readService } from "./faces.ts";
import type { WarnOnce } from "./faces.ts";
import { DEFAULT_TIMES_PER_TURN } from "./types.ts";
import type { GuideRuleView } from "./types.ts";

/** 参数声明的消费侧结构类型(c-command `ParamSpec` 的形状子集)。 */
export interface ParamSpecLike {
  readonly name: string;
  readonly type: "string" | "number" | "boolean";
  readonly required?: boolean;
  readonly hint?: string;
}

/** 回调入参(c-command `RouteInput` 的形状子集)。 */
export interface RouteInputLike {
  readonly path: readonly string[];
  readonly params: Readonly<Record<string, string | number | boolean>>;
  readonly rawInput: string;
  readonly attachments: readonly unknown[];
}

/** 回执(c-command `CommandResult` 的形状子集)。 */
export type CommandResultLike =
  | { readonly kind: "success"; readonly text?: string }
  | { readonly kind: "error"; readonly text: string };

/** 回调返回值(c-command `ExecuteResult` 的形状子集)。 */
export type ExecuteResultLike = CommandResultLike | undefined | void;

/** 命令声明的消费侧结构类型(c-command `CommandSpec` 的形状子集)。 */
export interface CommandSpecLike {
  readonly name: string;
  readonly description: string;
  readonly params?: readonly ParamSpecLike[];
  readonly subcommands?: readonly CommandSpecLike[];
  readonly execute?: (input: RouteInputLike) => ExecuteResultLike;
  readonly definitionId?: string;
}

/** `cCommand` 服务面的消费侧结构类型。 */
export interface CommandFaceLike {
  register(
    spec: CommandSpecLike,
    options?: { readonly ctx?: unknown },
  ): () => void;
}

/** 正文预览长度。 */
const PREVIEW_CHARS = 60;

/** 正文预览: 首行、去首尾空白、超长截断。 */
function preview(text: string): string {
  const line = text.split("\n")[0] ?? "";
  const trimmed = line.trim();
  return trimmed.length > PREVIEW_CHARS
    ? `${trimmed.slice(0, PREVIEW_CHARS)}…`
    : trimmed;
}

/** 频控列文案: 未给时写明缺省上限。 */
function frequencyText(view: GuideRuleView): string {
  if (view.timesPerTurn !== undefined) {
    return `timesPerTurn=${view.timesPerTurn}`;
  }
  if (view.turnsPerTime !== undefined) {
    return `turnsPerTime=${view.turnsPerTime}`;
  }
  return `timesPerTurn=${DEFAULT_TIMES_PER_TURN}(缺省)`;
}

/** 渲染规则清单: 每条两行(字段行与匹配 / 正文行)。 */
export function renderRuleList(rules: readonly GuideRuleView[]): string {
  if (rules.length === 0) return "[c-guide] 尚未登记注入规则。";
  const lines = [`[c-guide] 已登记注入规则 ${rules.length} 条:`];
  rules.forEach((rule, index) => {
    lines.push(
      `${index + 1}. ${rule.id} | 来源 ${rule.source} | 投递 ${rule.delivery} | 节点 ${rule.nodes.join(", ")} | 频控 ${frequencyText(rule)}`,
    );
    lines.push(`   匹配: ${rule.match.map((item) => `「${item}」`).join(" ")}`);
    lines.push(`   正文: ${preview(rule.text)}`);
  });
  return lines.join("\n");
}

/** 登记依赖。 */
export interface RegisterCommandOptions {
  readonly ctx: unknown;
  readonly list: () => readonly GuideRuleView[];
  readonly warn: WarnOnce;
}

/** 登记 `guide` 命令; 返回幂等注销函数。 */
export function registerGuideCommand(
  options: RegisterCommandOptions,
): () => void {
  const { warn } = options;
  const command = readService<CommandFaceLike>(options.ctx, "cCommand");
  if (command === undefined || typeof command.register !== "function") {
    warn("command", 'ctx.get("cCommand") 不可用, guide 命令未登记');
    return () => {};
  }
  const spec: CommandSpecLike = {
    name: "guide",
    description: "查看注入引导规则",
    definitionId: "c-guide:guide",
    subcommands: [
      {
        name: "list",
        description: "只读列出已登记的注入规则",
        execute: () =>
          ({ kind: "success", text: renderRuleList(options.list()) }) as const,
      },
    ],
  };
  try {
    const stop = command.register(spec, { ctx: options.ctx });
    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      try {
        stop();
      } catch {
        /* 宿主已摘除: 不影响卸载收尾 */
      }
    };
  } catch (error) {
    warn(
      "command:register",
      `guide 命令登记失败, 命令面不可用: ${describeError(error)}`,
    );
    return () => {};
  }
}
