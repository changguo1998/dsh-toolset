/**
 * 命令行词法适配层。
 *
 * 职责：取 `cParse.structure({ text, kind: "commandline" })` 的词段与命令位，校验结构是否
 * 合约定后归一为 `CommandLine`；解析器经构造参数注入（缺省从 ctx 取），便于桩期单测。
 * 边界：词法单一归属 c-parse（5.6「本包不写词法」）—— **不回退简单分词**：解析抛错或结构
 * 不合约定时抛 `ParseUnavailableError`，由调用方转 `kind: "error"` 回执并告警一次（PLAN 第 4 节第 3 条）。
 */

import type { CommandResult } from "./spec.ts";

/** 词段：去外层引号后的词面加引号标记。 */
export interface WordSegment {
  readonly value: string;
  readonly quoted: boolean;
}

/** 命令位：`word` 为词段下标，`depth` 为管道 / 切段深度，`source` 为来源。 */
export interface CommandPosition {
  readonly word: number;
  readonly depth: number;
  readonly source: string;
}

/** 归一后的命令行。 */
export interface CommandLine {
  readonly segments: readonly WordSegment[];
  readonly commands: readonly CommandPosition[];
  /** c-parse 命中递归深度或词段上限时为真，路由按已得词段继续。 */
  readonly truncated: boolean;
}

/** 解析器最小面（duck type，避免与本包构建顺序耦合）。 */
export interface CommandLineParser {
  structure(input: { text: string; kind: "commandline" }): Promise<unknown>;
}

/** 告警出口：同一事由只告警一次，实现见 host.ts。 */
export interface Diagnostics {
  warnOnce(reason: string, message: string): void;
}

/** 解析不可用：c-parse 缺失、抛错或结构不合约定。 */
export class ParseUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ParseUnavailableError";
  }
}

function fail(detail: string): never {
  throw new ParseUnavailableError(`命令解析不可用：${detail}`);
}

/** 校验并归一词段数组。 */
function normalizeSegments(raw: unknown): readonly WordSegment[] {
  if (!Array.isArray(raw)) fail("nodes 不是词段数组");
  const segments: WordSegment[] = [];
  for (const [index, node] of raw.entries()) {
    if (node === null || typeof node !== "object")
      fail(`第 ${index} 个词段不是对象`);
    const record = node as Record<string, unknown>;
    const value = record["value"];
    const quoted = record["quoted"];
    if (typeof value !== "string") fail(`第 ${index} 个词段缺 value`);
    if (typeof quoted !== "boolean") fail(`第 ${index} 个词段缺 quoted`);
    segments.push(Object.freeze({ value, quoted }));
  }
  return Object.freeze(segments);
}

/** 校验并归一命令位数组；除空输入外必须有命令位。 */
function normalizeCommands(
  raw: unknown,
  segmentCount: number,
): readonly CommandPosition[] {
  if (raw === undefined) fail("结构缺命令位（commands）");
  if (!Array.isArray(raw)) fail("commands 不是数组");
  const commands: CommandPosition[] = [];
  let previous = -1;
  for (const [index, node] of raw.entries()) {
    if (node === null || typeof node !== "object")
      fail(`第 ${index} 个命令位不是对象`);
    const record = node as Record<string, unknown>;
    const word = record["word"];
    const depth = record["depth"];
    const source = record["source"];
    if (typeof word !== "number" || !Number.isInteger(word) || word < 0)
      fail(`第 ${index} 个命令位的 word 不是非负整数`);
    if (word >= segmentCount) fail(`第 ${index} 个命令位的 word 越界`);
    if (word <= previous) fail("命令位的 word 未按词段顺序递增");
    previous = word;
    if (typeof depth !== "number" || !Number.isInteger(depth) || depth < 0)
      fail(`第 ${index} 个命令位的 depth 不是非负整数`);
    if (source !== undefined && typeof source !== "string")
      fail(`第 ${index} 个命令位的 source 不是字符串`);
    commands.push(
      Object.freeze({
        word,
        depth,
        source: typeof source === "string" ? source : "top",
      }),
    );
  }
  if (segmentCount > 0) {
    if (commands.length === 0) fail("结构缺命令位（commands 为空）");
    if (commands[0]?.word !== 0) fail("命令位未落在首个词段");
  }
  return Object.freeze(commands);
}

/** 取词段与命令位；解析器缺失、抛错或结构不合约定时抛 `ParseUnavailableError`。 */
export async function parseCommandLine(
  parser: CommandLineParser | undefined,
  text: string,
): Promise<CommandLine> {
  if (parser === undefined) fail('c-parse 服务缺失（ctx.get("cParse") 为空）');
  let raw: unknown;
  try {
    raw = await parser.structure({ text, kind: "commandline" });
  } catch (error) {
    fail(String(error instanceof Error ? error.message : error));
  }
  if (raw === null || typeof raw !== "object") fail("structure 回执不是对象");
  const record = raw as Record<string, unknown>;
  if (record["kind"] !== "commandline")
    fail(`structure 回执的 kind 不是 commandline：${String(record["kind"])}`);
  const segments = normalizeSegments(record["nodes"]);
  const commands = normalizeCommands(record["commands"], segments.length);
  const truncated = record["truncated"];
  if (truncated !== undefined && typeof truncated !== "boolean")
    fail("structure 回执的 truncated 不是布尔值");
  return Object.freeze({ segments, commands, truncated: truncated === true });
}

/**
 * 从 ctx 取解析器：宿主 ctx 只走 `ctx.get("cParse")`（每次现取不缓存句柄）。
 *
 * cordis 严格模式下读未 inject 的属性会抛, 故只在没有 `get` 的极简 ctx 上才读属性。
 */
export function resolveParser(ctx: unknown): CommandLineParser | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const record = ctx as Record<string, unknown>;
  const get = record["get"];
  if (typeof get !== "function") {
    const direct = record["cParse"];
    return isParser(direct) ? direct : undefined;
  }
  try {
    const service = (get as (key: string) => unknown).call(ctx, "cParse");
    if (isParser(service)) return service;
  } catch {
    /* 取不到即缺失, 不回退读裸属性 */
  }
  return undefined;
}

function isParser(value: unknown): value is CommandLineParser {
  if (value === null || typeof value !== "object") return false;
  return typeof (value as Record<string, unknown>)["structure"] === "function";
}

/** 把解析失败转成错误回执，并按事由告警一次（同一事由不重复刷 stderr）。 */
export function parseFailureReceipt(
  error: unknown,
  diagnostics: Diagnostics,
): CommandResult {
  const message = error instanceof Error ? error.message : String(error);
  diagnostics.warnOnce("parse-unavailable", message);
  return { kind: "error", text: message };
}

/**
 * 取首段命令的词文本：命中的命令位取 `depth === 0` 的段首位置。
 *
 * 带管道时只路由首段，其余段由调用方在回执里提示未执行（PLAN 第 5 节第 2 条）。
 */
export function firstCommandWords(line: CommandLine): {
  words: readonly string[];
  restSegments: number;
} {
  const segments = line.segments;
  const commands = line.commands;
  const head = commands[0];
  if (head === undefined) return { words: [], restSegments: 0 };
  const nextStart = commands[1]?.word ?? segments.length;
  const words: string[] = [];
  for (let index = head.word; index < nextStart; index += 1) {
    const segment = segments[index];
    if (segment !== undefined) words.push(segment.value);
  }
  return { words, restSegments: Math.max(commands.length - 1, 0) };
}
