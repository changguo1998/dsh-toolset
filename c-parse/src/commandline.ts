/**
 * commandline.ts — 命令行切段、分词与命令位（纯函数，无宿主依赖）。
 *
 * 职责：把一段命令行文本切成段、切成词，给出规范化词段与命令位；识别引号拼接（`'a;b'`）、
 * 管道与 `$(...)` / 反引号命令替换、shell 族 `-c` 与 `eval` 的嵌套脚本，递归深度上限 3。
 *
 * 边界：只做词法级处理，不解释 shell 语义（别名、变量展开、通配符、重定向、`&&` 短路都不管）；
 * 引号不配对时照常给结果（由消费方自行判断是否可信），不抛错、不猜。
 */

import type { CommandPosition, CommandSource, CommandWord } from "./index.ts";

/** 命令行解析结果：`words` 按出现顺序铺平（含嵌套脚本里的词），`commands` 的下标指向其中。 */
export interface CommandlineParse {
  words: readonly CommandWord[];
  commands: readonly CommandPosition[];
  truncated?: boolean;
}

/** 切段结果：引号不配对时 `balanced` 为 false。 */
export interface SegmentedCommand {
  segments: readonly string[];
  balanced: boolean;
}

/** 一个词：`value` 已去掉外层引号，`quoted` 表示含引号片段。 */
export interface CommandToken {
  value: string;
  quoted: boolean;
}

/** 缺省递归深度上限（到顶就停，不猜更深层）。 */
export const DEFAULT_MAX_DEPTH = 3;

/** 单次返回的词段上限（超出置 `truncated`）。 */
export const MAX_WORDS = 5000;

/** shell 族命令名：它们的 `-c` 参数是一段要再解析的命令。 */
const SHELL_NAMES: readonly string[] = ["bash", "sh", "zsh", "dash", "ksh"];

/** 切段：按 `;` `|` `&` 与换行切分，引号内的分隔符不切；连续分隔符按单个处理。 */
export function splitCommandSegments(command: string): SegmentedCommand {
  const segments: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (const ch of command) {
    if (quote !== null) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ";" || ch === "|" || ch === "\n" || ch === "&") {
      if (current.trim().length > 0) segments.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim().length > 0) segments.push(current.trim());
  return { segments, balanced: quote === null };
}

/**
 * 分词：空白分隔；引号串整体算一个词，引号紧贴前文时先断开（`-m"b"` → `-m` + `b`）；
 * 转义符 `\` 吞掉自身、保留后一个字符；双引号内的 `\"` 是字面量。
 */
export function tokenizeSegment(segment: string): CommandToken[] {
  const tokens: CommandToken[] = [];
  let current = "";
  let quoted = false;
  let quote: string | null = null;
  // 落词：空串只有在带引号（`''`）时才算一个词
  const flush = (): void => {
    if (current.length > 0 || quoted) tokens.push({ value: current, quoted });
    current = "";
    quoted = false;
  };
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i] ?? "";
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
        quoted = true;
        continue;
      }
      if (ch === "\\" && quote === '"') {
        const next = segment[i + 1];
        if (next !== undefined) {
          current += next;
          i += 1;
          continue;
        }
      }
      current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      if (current.length > 0) flush();
      quote = ch;
      quoted = true;
      continue;
    }
    if (ch === "\\") {
      const next = segment[i + 1];
      if (next !== undefined) {
        current += next;
        i += 1;
        continue;
      }
      current += ch;
      continue;
    }
    if (/\s/.test(ch)) {
      flush();
      continue;
    }
    current += ch;
  }
  flush();
  return tokens;
}

/** 路径的最后一段（无分隔符时原样返回）。 */
function basenameOf(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] ?? path;
}

/**
 * 词 → 命令名：去掉前导结构符（`(` `[` `{` `!`）、残留括号与分号、成对引号，再取 basename。
 * 只看词形，不判断它是否真是可执行文件。
 */
export function commandName(word: string): string {
  const trimmed = word.replace(/^[([{!]+/, "").replace(/[)\]};]+$/, "");
  return basenameOf(trimmed).replace(/^["']+|["']+$/g, "");
}

/** 是否是变量赋值（`VAR=值` / `VAR="值"`），赋值不属于命令位。 */
function isAssignment(token: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*=/.test(token);
}

/**
 * 命令替换与反引号里的正文（`$(...)` 里的 `...`、`` `...` `` 里的 `...`）。
 *
 * `$(` 按括号配平找闭合；`$((` 视为算术表达式跳过；反引号按下一处反引号配对，不处理嵌套。
 */
export function substitutionBodies(text: string): string[] {
  const bodies: string[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? "";
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "$" && text[i + 1] === "(") {
      if (text[i + 2] === "(") continue;
      let depth = 1;
      let j = i + 2;
      for (; j < text.length; j += 1) {
        const inner = text[j] ?? "";
        if (inner === "(") depth += 1;
        else if (inner === ")") {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      if (depth === 0) {
        bodies.push(text.slice(i + 2, j));
        i = j;
      }
      continue;
    }
    if (ch === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        bodies.push(text.slice(i + 1, end));
        i = end;
      }
    }
  }
  return bodies;
}

/** 递归上下文（避免在递归里传多个参数）。 */
interface WalkContext {
  maxDepth: number;
  words: CommandWord[];
  commands: CommandPosition[];
  truncated: boolean;
}

/** shell 族 `-c` / `--command` 之后的脚本 token 下标。 */
function shellScriptIndex(rest: readonly string[]): number {
  return rest.findIndex(
    (token) => /^-[A-Za-z]*c[A-Za-z]*$/.test(token) || token === "--command",
  );
}

/** 追加一批词，返回首个词的下标（超上限时置 truncated 并停止追加）。 */
function appendWords(
  context: WalkContext,
  tokens: readonly CommandToken[],
): number {
  const start = context.words.length;
  for (const token of tokens) {
    if (context.words.length >= MAX_WORDS) {
      context.truncated = true;
      return start;
    }
    context.words.push({ value: token.value, quoted: token.quoted });
  }
  return start;
}

/** 嵌套来源递归：shell `-c` 的脚本、`eval` 的参数。 */
function walkNested(
  name: string,
  rest: readonly string[],
  depth: number,
  context: WalkContext,
): void {
  const next = depth + 1;
  if (next > context.maxDepth) return;
  if (SHELL_NAMES.includes(name)) {
    const at = shellScriptIndex(rest);
    const script = at >= 0 ? rest[at + 1] : undefined;
    if (script !== undefined && script.trim().length > 0)
      walk(script, next, "shell", context);
    return;
  }
  if (name === "eval") {
    const script = rest.join(" ");
    if (script.trim().length > 0) walk(script, next, "eval", context);
  }
}

/**
 * 递归主体：切段 → 分词 → 落命令位 → 递归嵌套来源（shell `-c` / `eval` / 命令替换）。
 *
 * 深度口径：顶层段按切段次序记 0、1、2…，跨一层嵌套来源再加一（`a | b` 得 0 与 1）。
 */
function walk(
  text: string,
  depth: number,
  source: CommandSource,
  context: WalkContext,
): void {
  const { segments } = splitCommandSegments(text);
  for (const [index, segment] of segments.entries()) {
    const tokens = tokenizeSegment(segment);
    const firstIndex = appendWords(context, tokens);
    if (tokens.length > 0) {
      // 段首的变量赋值不属于命令位（`FOO=1 python x`）
      let at = 0;
      while (tokens[at] !== undefined && isAssignment(tokens[at]?.value ?? ""))
        at += 1;
      const token = tokens[at];
      if (token !== undefined) {
        const word = commandName(token.value);
        if (word.length > 0) {
          context.commands.push({
            word: firstIndex + at,
            depth: depth + index,
            source,
          });
          walkNested(
            word,
            tokens.slice(at + 1).map((item) => item.value),
            depth,
            context,
          );
        }
      }
    }
    // 段内命令替换 / 反引号：与命令位平行，单独递归
    if (depth + 1 <= context.maxDepth) {
      for (const body of substitutionBodies(segment)) {
        walk(body, depth + 1, "substitution", context);
      }
    }
  }
}

/**
 * 解析命令行文本为词段与命令位。
 *
 * 空文本回空数组且不抛错；引号不配对照常解析（调用方可用 `splitCommandSegments().balanced` 判断）。
 */
export function parseCommandline(text: string): CommandlineParse {
  const context: WalkContext = {
    maxDepth: DEFAULT_MAX_DEPTH,
    words: [],
    commands: [],
    truncated: false,
  };
  walk(text, 0, "top", context);
  return {
    words: context.words,
    commands: context.commands,
    ...(context.truncated ? { truncated: true } : {}),
  };
}

/** 服务面 `structure({ kind: "commandline" })` 的取数口。 */
export function commandlineStructure(text: string): CommandlineParse {
  return parseCommandline(text);
}
