/**
 * commandline-tree.ts — 用 tree-sitter bash 语法树产出命令行结构（词段 + 命令位）。
 *
 * 职责: 从语法树取「命令」节点的边界与嵌套关系（列表 / 管道 / 命令替换），
 *   每个命令节点取其源码片段交 `tokenizeSegment` 分词，得到与词法版同一份回执形状；
 *   递归深度上限、词数上限与 `commandline.ts` 一致。
 * 边界: 不做判定、不改写、不抛错（拿不到节点就回空回执，由调用方决定回落）。
 * 口径: 命令位下标指向 `words` 中该命令的首个词；深度 = 同层列表/管道里的次序 + 外层深度
 *   （与词法版 `walk` 的 `depth + index` 同口径），嵌套来源按 shell `-c` / `eval` / 命令替换。
 */

import type { CommandPosition, CommandSource, CommandWord } from "./index.ts";
import {
  DEFAULT_MAX_DEPTH,
  MAX_WORDS,
  type CommandlineParse,
  type CommandToken,
  parseCommandline as lexerParse,
  tokenizeSegment,
} from "./commandline.ts";

/** tree-sitter 节点的最小结构面（只取本模块用到的字段）。 */
export interface SyntaxNodeLike {
  readonly type: string;
  readonly text: string;
  readonly namedChildren: readonly SyntaxNodeLike[];
}

/** tree-sitter 树的表面（`parser.parse(text)` 的回执）。 */
export interface SyntaxTreeLike {
  readonly rootNode: SyntaxNodeLike;
}

/** shell 族命令名：它们的 `-c` 参数是一段要再解析的命令。 */
const SHELL_NAMES: readonly string[] = ["bash", "sh", "zsh", "dash", "ksh"];

/** 递归上下文。 */
interface WalkContext {
  maxDepth: number;
  words: CommandWord[];
  commands: CommandPosition[];
  truncated: boolean;
}

/** 是否是变量赋值（`VAR=值`），赋值不属于命令位。 */
function isAssignment(token: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*=/.test(token);
}

/** 路径末段（无分隔符时原样返回）。 */
function basenameOf(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] ?? path;
}

/** 词 → 命令名（口径同 `commandline.ts` 的同名函数）。 */
function commandName(word: string): string {
  const trimmed = word.replace(/^[([{!]+/, "").replace(/[)\]};]+$/, "");
  return basenameOf(trimmed).replace(/^["']+|["']+$/g, "");
}

/** 追加一批词，返回首个词的下标（超上限置 `truncated`）。 */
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

/** shell 族 `-c` / `--command` 之后的脚本 token 下标。 */
function shellScriptIndex(rest: readonly string[]): number {
  return rest.findIndex(
    (token) => /^-[A-Za-z]*c[A-Za-z]*$/.test(token) || token === "--command",
  );
}

/** 嵌套来源递归：shell `-c` 的脚本、`eval` 的参数。 */
function walkNestedScript(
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
    if (script !== undefined && script.trim().length > 0) {
      walkText(script, next, "shell", context);
    }
    return;
  }
  if (name === "eval") {
    const script = rest.join(" ");
    if (script.trim().length > 0) walkText(script, next, "eval", context);
  }
}

/** 一个命令节点：分词、落命令位、递归嵌套来源。 */
function walkCommand(
  node: SyntaxNodeLike,
  base: number,
  depth: number,
  source: CommandSource,
  context: WalkContext,
): void {
  const tokens = tokenizeSegment(node.text.trim());
  const firstIndex = appendWords(context, tokens);
  if (tokens.length > 0) {
    let at = 0;
    while (tokens[at] !== undefined && isAssignment(tokens[at]?.value ?? ""))
      at += 1;
    const token = tokens[at];
    if (token !== undefined) {
      const word = commandName(token.value);
      if (word.length > 0) {
        context.commands.push({ word: firstIndex + at, depth, source });
        walkNestedScript(
          word,
          tokens.slice(at + 1).map((item) => item.value),
          base,
          context,
        );
      }
    }
  }
}

/** 子节点按「已落命令数」递进深度（与词法版按段次序给 0、1、2… 同口径）。 */
function walkChildren(
  node: SyntaxNodeLike,
  base: number,
  source: CommandSource,
  context: WalkContext,
): void {
  let emitted = 0;
  for (const child of node.namedChildren) {
    const before = context.commands.length;
    walkNode(child, base, base + emitted, source, context);
    emitted += context.commands.length - before;
  }
}

/** 收集节点下所有 `command_substitution` 后代（命令内的 `1000 65534 65534 65534 65534 65534 65534 65534 1000…)` 与反引号）。 */
function substitutionDescendants(node: SyntaxNodeLike): SyntaxNodeLike[] {
  const out: SyntaxNodeLike[] = [];
  for (const child of node.namedChildren) {
    if (child.type === "command_substitution") out.push(child);
    else out.push(...substitutionDescendants(child));
  }
  return out;
}

/**
 * 遍历一个节点：命令节点直接落词段，其余复合节点下钻。
 *
 * `base` 是该层的起始深度（嵌套来源按它 +1），`depth` 是本节点实际命令位深度
 * （同层按已落命令数递进，与词法版的段次序同口径）。
 */
function walkNode(
  node: SyntaxNodeLike,
  base: number,
  depth: number,
  source: CommandSource,
  context: WalkContext,
): void {
  if (node.type === "command") {
    walkCommand(node, base, depth, source, context);
    // 命令里的 `1000 65534 65534 65534 65534 65534 65534 65534 1000…)`：与命令位平行，单独递归（口径同词法版）
    if (base + 1 <= context.maxDepth) {
      for (const substitution of substitutionDescendants(node)) {
        walkChildren(substitution, base + 1, "substitution", context);
      }
    }
    return;
  }
  if (node.type === "command_substitution") {
    if (base + 1 > context.maxDepth) return;
    walkChildren(node, base + 1, "substitution", context);
    return;
  }
  // program / pipeline / list / subshell / 复合语句等容器：按序下钻
  walkChildren(node, base, source, context);
}

/** 词法回溯：语法树拿不到命令时用 `commandline.ts` 的实现，保证行为不退化。 */
function walkText(
  text: string,
  depth: number,
  source: CommandSource,
  context: WalkContext,
): void {
  // 与词法版一致：按段切分后逐段分词（此处复用同一实现，避免两套口径）
  for (const segment of text.split(/\n/u)) {
    const trimmed = segment.trim();
    if (trimmed === "") continue;
    const tokens = tokenizeSegment(trimmed);
    const firstIndex = appendWords(context, tokens);
    const token = tokens[0];
    if (token === undefined) continue;
    const word = commandName(token.value);
    if (word.length === 0) {
      context.words.splice(firstIndex, tokens.length);
      continue;
    }
    context.commands.push({ word: firstIndex, depth, source });
    walkNestedScript(
      word,
      tokens.slice(1).map((item) => item.value),
      depth,
      context,
    );
  }
}

/**
 * 从语法树产出命令行结构。
 *
 * 顶层按 `program` 的子节点走；拿不到任何命令位时回空回执（调用方据空回落词法版）。
 */
export function parseCommandlineTree(
  tree: SyntaxTreeLike,
  options: { readonly maxDepth?: number | undefined } = {},
): CommandlineParse {
  const context: WalkContext = {
    maxDepth: options.maxDepth ?? DEFAULT_MAX_DEPTH,
    words: [],
    commands: [],
    truncated: false,
  };
  walkNode(tree.rootNode, 0, 0, "top", context);
  return {
    words: context.words,
    commands: context.commands,
    ...(context.truncated ? { truncated: true } : {}),
  };
}

/** 结构后端选择结果：`tree` = tree-sitter 语法树，`lexer` = 回落词法版。 */
export interface CommandlineBackendParse {
  readonly result: CommandlineParse;
  readonly backend: "tree" | "lexer";
  /** 回落原因（tree 后端不带）。 */
  readonly reason?: string | undefined;
}

/**
 * 按「语法树优先、词法兜底」解析一段命令行。
 *
 * 语法不可用、解析抛错、或树里落不出任何命令位时，回落到 `commandline.ts` 的实现并带原因，
 * 使消费方既拿到结构、也知道当前用的是哪条后端。
 */
export function commandlineWithFallback(
  text: string,
  load: () => { ok: true; parser: unknown } | { ok: false; reason: string },
): CommandlineBackendParse {
  const loaded = load();
  if (!loaded.ok) {
    return {
      result: lexerParse(text),
      backend: "lexer",
      reason: `grammar-unavailable: ${loaded.reason}`,
    };
  }
  try {
    const parser = loaded.parser as { parse(input: string): unknown };
    const tree = parser.parse(text) as SyntaxTreeLike | undefined;
    if (tree !== undefined && tree.rootNode !== undefined) {
      const parsed = parseCommandlineTree(tree);
      if (parsed.commands.length > 0) {
        return { result: parsed, backend: "tree" };
      }
      if (text.trim() !== "") {
        return {
          result: lexerParse(text),
          backend: "lexer",
          reason: "empty-structure: 语法树里没有命令位",
        };
      }
      return { result: parsed, backend: "tree" };
    }
  } catch (error) {
    return {
      result: lexerParse(text),
      backend: "lexer",
      reason: `parse-error: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  return {
    result: lexerParse(text),
    backend: "lexer",
    reason: "parse-error: 语法树为空",
  };
}
