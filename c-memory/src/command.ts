/**
 * c-memory 的 slash 命令 `memory`：`search` / `show` / `delete` 三个子命令。
 *
 * 职责：自持命令声明的结构类型（不 import c-command），把子命令参数转成服务面调用，
 * 回执按行呈现命中条目、分类内容与删除数量；命令树与工具面同源。
 * 边界：只调服务面，不碰库与注入；`memory` 的 S 级调用按唯一活跃会话兜底
 * （命令面拿不到会话 id，见 `c-memory/DESIGN.md`）。
 * 失败语义：缺 `cCommand` 面只告警一次（PLAN 第 4 节第 5 条）。
 */

import {
  createWarnOnce,
  describeError,
  readService,
  type WarnOnce,
} from "./faces.ts";
import { assertLevel } from "./store.ts";
import type {
  CMemory,
  MemoryEntry,
  MemoryLevel,
  MemorySearchOptions,
  SearchHit,
} from "./types.ts";

/** 参数声明的消费侧结构类型（c-command `ParamSpec` 的形状子集）。 */
export interface ParamSpecLike {
  readonly name: string;
  readonly type: "string" | "number" | "boolean";
  readonly required?: boolean;
  readonly enum?: readonly string[];
  readonly hint?: string;
  readonly flag?: boolean;
}

/** 回执的消费侧结构类型（c-command `CommandResult` 的形状子集）。 */
export type CommandResultLike =
  | { readonly kind: "success"; readonly text?: string }
  | { readonly kind: "error"; readonly text: string };

/** 回调入参（c-command `RouteInput` 的形状子集）。 */
export interface RouteInputLike {
  readonly path: readonly string[];
  readonly params: Readonly<Record<string, string | number | boolean>>;
  readonly rawInput: string;
  readonly attachments: readonly unknown[];
}

/** 回调返回值（c-command `ExecuteResult` 的形状子集）。 */
export type ExecuteResultLike =
  | CommandResultLike
  | undefined
  | void
  | Promise<CommandResultLike | undefined | void>;

/** 命令声明的消费侧结构类型（c-command `CommandSpec` 的形状子集）。 */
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

/** 单行呈现的正文预览长度。 */
const PREVIEW_CHARS = 100;

/** 取必填字符串参数（c-command 已按声明校验，这里只做类型收窄）。 */
function requireParam(params: RouteInputLike["params"], name: string): string {
  const value = params[name];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`c-memory: 子命令缺少参数 ${name}`);
  }
  return value;
}

/** 取可选字符串参数。 */
function optionalParam(
  params: RouteInputLike["params"],
  name: string,
): string | undefined {
  const value = params[name];
  return typeof value === "string" && value.trim().length > 0
    ? value
    : undefined;
}

/** 取可选数字参数。 */
function optionalNumberParam(
  params: RouteInputLike["params"],
  name: string,
): number | undefined {
  const value = params[name];
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/** 正文预览：首行、去首尾空白、超长截断。 */
function preview(text: string): string {
  const line = text.split("\n")[0] ?? "";
  const trimmed = line.trim();
  return trimmed.length > PREVIEW_CHARS
    ? `${trimmed.slice(0, PREVIEW_CHARS)}…`
    : trimmed;
}

/** 条目一行：`[等级] 分类/键` 加正文预览。 */
function entryLine(entry: MemoryEntry, index: number, score?: number): string {
  const head = `${index + 1}. [${entry.level}] ${entry.category}/${entry.key}`;
  const scoreText = score === undefined ? "" : ` 得分 ${score}`;
  const body = preview(entry.text);
  return body.length === 0
    ? `${head}${scoreText}`
    : `${head}${scoreText}\n   ${body}`;
}

/** 检索回执。 */
function searchReceipt(keyword: string, hits: readonly SearchHit[]): string {
  if (hits.length === 0) return `没有命中「${keyword}」的条目`;
  const lines = [`找到 ${hits.length} 条（按得分降序）：`];
  hits.forEach((hit, index) => {
    lines.push(entryLine(hit, index, hit.score));
  });
  return lines.join("\n");
}

/** 列举回执。 */
function showReceipt(
  level: MemoryLevel,
  category: string | undefined,
  entries: readonly MemoryEntry[],
): string {
  const scope =
    category === undefined
      ? `${level} 级全部条目`
      : `${level} 级分类「${category}」`;
  if (entries.length === 0) return `${scope}：0 条`;
  const lines = [`${scope}：${entries.length} 条`];
  entries.forEach((entry, index) => {
    lines.push(entryLine(entry, index));
  });
  return lines.join("\n");
}

/** 造 `memory` 命令声明（三子命令与工具面同源）。 */
export function buildMemoryCommand(memory: CMemory): CommandSpecLike {
  return {
    name: "memory",
    description: "记忆管理：检索 / 查看 / 删除 G / P / S 三级条目",
    definitionId: "c-memory:memory",
    subcommands: [
      {
        name: "search",
        description: "按关键词检索记忆条目",
        params: [
          {
            name: "keyword",
            type: "string",
            required: true,
            hint: "检索词",
          },
          {
            name: "level",
            type: "string",
            flag: true,
            enum: ["G", "P", "S"],
            hint: "限定等级",
          },
          { name: "category", type: "string", flag: true, hint: "限定分类" },
          {
            name: "limit",
            type: "number",
            flag: true,
            hint: "返回条数上限",
          },
        ],
        execute: async (input) => {
          const keyword = requireParam(input.params, "keyword");
          const level = optionalParam(input.params, "level");
          const category = optionalParam(input.params, "category");
          const limit = optionalNumberParam(input.params, "limit");
          const options: MemorySearchOptions = {
            ...(level === undefined
              ? {}
              : { levels: [assertLevel(level as MemoryLevel)] }),
            ...(category === undefined ? {} : { category }),
            ...(limit === undefined ? {} : { limit }),
          };
          const hits = await memory.search(keyword, options);
          return { kind: "success", text: searchReceipt(keyword, hits) };
        },
      },
      {
        name: "show",
        description: "查看某个等级的条目",
        params: [
          {
            name: "level",
            type: "string",
            required: true,
            enum: ["G", "P", "S"],
            hint: "等级",
          },
          { name: "category", type: "string", flag: true, hint: "限定分类" },
        ],
        execute: async (input) => {
          const level = assertLevel(
            requireParam(input.params, "level") as MemoryLevel,
          );
          const category = optionalParam(input.params, "category");
          const entries = await memory.read(
            [level],
            ...(category === undefined ? [] : [category]),
          );
          return {
            kind: "success",
            text: showReceipt(level, category, entries),
          };
        },
      },
      {
        name: "delete",
        description: "删除某个等级下的条目或整个分类",
        params: [
          {
            name: "level",
            type: "string",
            required: true,
            enum: ["G", "P", "S"],
            hint: "等级",
          },
          {
            name: "category",
            type: "string",
            required: true,
            hint: "分类",
          },
          { name: "key", type: "string", flag: true, hint: "只删该键" },
        ],
        execute: async (input) => {
          const level = assertLevel(
            requireParam(input.params, "level") as MemoryLevel,
          );
          const category = requireParam(input.params, "category");
          const key = optionalParam(input.params, "key");
          const deleted = await memory.delete({
            level,
            category,
            ...(key === undefined ? {} : { key }),
          });
          const scope = key === undefined ? "整个分类" : `键 ${key}`;
          return {
            kind: "success",
            text: `已删除 ${deleted} 条（${level} 级，分类「${category}」，${scope}）`,
          };
        },
      },
    ],
  };
}

/** 登记入参。 */
export interface RegisterCommandInput {
  /** 插件 ctx。 */
  readonly ctx: unknown;
  /** 服务面实现。 */
  readonly memory: CMemory;
  /** 告警器（同一原因只告警一次）；缺省自建。 */
  readonly warn?: WarnOnce;
}

/**
 * 登记 `memory` 命令；返回摘除函数（幂等）。
 * 缺 `cCommand` 面或登记抛错只告警一次，不打断装配。
 */
export function registerMemoryCommand(input: RegisterCommandInput): () => void {
  const warn = input.warn ?? createWarnOnce();
  const face = readService<CommandFaceLike>(input.ctx, "cCommand");
  if (face === undefined || typeof face.register !== "function") {
    warn(
      "no-c-command",
      "cCommand 服务面不可用，memory 命令未登记（服务面照常）",
    );
    return () => {};
  }
  let dispose: (() => void) | undefined;
  try {
    dispose = face.register(buildMemoryCommand(input.memory), {
      ctx: input.ctx,
    });
  } catch (error) {
    warn(
      "command-register",
      `memory 命令登记失败，记未登记：${describeError(error)}`,
    );
    return () => {};
  }
  return () => {
    try {
      dispose?.();
    } catch {
      /* 宿主已摘除或 fiber 失效 */
    }
  };
}
