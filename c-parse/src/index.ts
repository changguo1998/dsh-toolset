/**
 * c-parse 插件入口（DSH bundle 接入面）：公共类型导出、服务面接线与挂载。
 *
 * 边界：本包只做解析（语言识别、规范化结构、调用点与引用点），不判定、不改写、
 * 不自行调模型；公共类型只在本文件导出，消费方（如 c-command）按 `import type` 取用。
 * 契约见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 与 5.9；计划见 `PLAN.md`。
 */

import { readFileSync } from "node:fs";

import { commandlineWithFallback } from "./commandline-tree.ts";
import { ParseCache, fileStamp } from "./cache.ts";
import { detectLanguageFromInput, normalizeLanguage } from "./detect.ts";
import { createParser, type ParseLanguage } from "./loader.ts";
import { dataStructure } from "./normalize/data.ts";
import { sectionsStructure } from "./normalize/sections.ts";
import { symbolsStructure } from "./normalize/symbols.ts";
import { extractTargetsFromTree } from "./targets.ts";

/**
 * 词法纯函数导出（`auto-approve` 学习层用）：切段 / 分词不依赖解析树，消费方可直接从包入口取用。
 * 口径见 `commandline.ts`（引号内分隔符不切、`-m"b"` 粘连先断开、引号不配对时 `balanced: false`）。
 */
export {
  splitCommandSegments,
  tokenizeSegment,
  type CommandToken,
  type SegmentedCommand,
} from "./commandline.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "c-parse";

/** 服务面挂载声明：其他包经 `ctx.get("cParse")` 取用。 */
export const provide = ["cParse"];

/** 支持的方言标识；其余语言一律 `unknown`。 */
export type Language =
  "ts" | "js" | "py" | "md" | "json" | "yaml" | "shell" | "unknown";

/** 1 基行列范围（`endCol` 指向末行末字符的下一个位置，与语法树口径一致）。 */
export interface Range {
  startLine: number;
  startCol: number;
  endLine: number;
  endCol: number;
}

/** 解析输入：路径与文本二选一，两者都缺时报错；两者都给时以文本为准。 */
export interface ParseInput {
  /** 绝对或相对路径；指定时按文件内容解析。 */
  path?: string;
  /** 直接给的文本。 */
  text?: string;
  /** 指定方言，可写别名（typescript / python / bash …）；缺省自动识别。 */
  language?: string;
}

/** 结构种类：符号树 / 节树 / 命令行。 */
export type StructureKind = "symbols" | "sections" | "commandline";

/**
 * 规范化结构节点。
 *
 * 只暴露规范化后的种类名（`kind`），不暴露语法节点名；附加字段按种类出现：
 * 节树给 `level`（标题层级）/ `href`（链接目标）/ `lang`（代码块语言），
 * 数据树给 `path`（键路径）与 `value`（标量值），命令行词段见 `CommandWord`。
 */
export interface StructureNode {
  /** 规范化种类：function / class / method / section / code / link / object / array / scalar … */
  kind: string;
  /** 名字（符号名、标题、键名、数组下标）；无名节点不出现。 */
  name?: string;
  range: Range;
  children: StructureNode[];
  /** 节树标题层级（1 至 6）。 */
  level?: number;
  /** 节树链接目标。 */
  href?: string;
  /** 节树代码块语言标记。 */
  lang?: string;
  /** 数据树键路径（`server.port` / `list[0]`）。 */
  path?: string;
  /** 数据树标量值（已去掉 JSON 引号，其余保留原文）。 */
  value?: string;
}

/** 命令行词段：`value` 为去外层引号后的词面，`quoted` 表示含引号片段。 */
export interface CommandWord {
  value: string;
  quoted: boolean;
}

/** 命令位来源：顶层段 / shell `-c` / `eval` / 命令替换。 */
export type CommandSource = "top" | "shell" | "eval" | "substitution";

/** 一个命令位：`word` 是指向 `nodes` 的下标（该命令段首词）。 */
export interface CommandPosition {
  word: number;
  depth: number;
  source: CommandSource;
}

/** 符号树 / 节树结果。 */
export interface TreeStructureResult {
  language: Language;
  kind: "symbols" | "sections";
  nodes: readonly StructureNode[];
  truncated?: boolean;
  /** 失败或降级原因：`grammar-unavailable` / `parse-error` / `unknown-language` / `empty-input` / `read-error`。 */
  reason?: string;
}

/** 命令行结果（`nodes` 为词段，`commands` 为命令位）。 */
export interface CommandlineStructureResult {
  language: Language;
  kind: "commandline";
  nodes: readonly CommandWord[];
  commands: readonly CommandPosition[];
  truncated?: boolean;
  reason?: string;
  /** 失败或降级时的下一步提示（解析不出时给「可用模型解析」）。 */
  hint?: string;
}

/** `structure` 的返回：按 `kind` 判别。 */
export type StructureResult = TreeStructureResult | CommandlineStructureResult;

/** 目标角色：调用点 / 引用点（声明不出现）。 */
export type TargetRole = "call" | "reference";

/** 一个目标位置。 */
export interface Target {
  range: Range;
  role: TargetRole;
  /** 输入来自文件时附上该路径。 */
  path?: string;
}

/** `extractTargets` 的返回。 */
export interface TargetsResult {
  language: Language;
  targets: readonly Target[];
  truncated?: boolean;
  reason?: string;
}

/** 服务面；语义见 5.9 与 `PLAN.md`。 */
export interface CParse {
  detectLanguage(
    input: ParseInput,
  ): Promise<{ language: Language; confidence: number }>;
  structure(
    input: ParseInput & { kind?: StructureKind },
  ): Promise<StructureResult>;
  extractTargets(
    input: ParseInput & { symbol: string },
  ): Promise<TargetsResult>;
}

/** 插件配置（profile 的 cordis.patch.yml 在本条目下 config 键）。 */
export interface CParseConfig {
  /** 解析树缓存上限（按文件条数），缺省 200，按最近最少用淘汰。 */
  cacheLimit?: number;
}

/** 单次结构返回的节点上限（超出置 `truncated`，不抛错）。 */
const MAX_STRUCTURE_NODES = 2000;

/** 单次目标查询的命中上限（超出置 `truncated`，不抛错）。 */
const MAX_TARGETS = 2000;

/** 缺省缓存上限。 */
const DEFAULT_CACHE_LIMIT = 200;

/** 语言嗅探读取的头部字节数（大文件不做全量读）。 */
const HEAD_BYTES = 4096;

/** 输入归一结果。 */
interface ResolvedSource {
  path?: string;
  text: string;
  /** 显式指定的方言（已归一）；未指定时不出现。 */
  language?: Language;
  /** 读文件失败时的降级原因；出现即表示本条输入取不到文本。 */
  reason?: string;
}

/** 解析上下文：一条输入解析出来的语言、文本与（可选）解析树。 */
interface SourceContext {
  language: Language;
  text: string;
  tree?: unknown;
  path?: string;
  reason?: string;
}

/** 进程内服务状态：解析树缓存（`apply` 时按配置重建）。 */
const serviceState: { cache: ParseCache<unknown> } = {
  cache: new ParseCache<unknown>(DEFAULT_CACHE_LIMIT),
};

/** 方言 → 缺省结构种类。 */
function defaultKind(language: Language): StructureKind {
  switch (language) {
    case "md":
      return "sections";
    case "shell":
      return "commandline";
    default:
      return "symbols";
  }
}

/** 只读文件头部若干字符，供语言嗅探。 */
function readHeadText(path: string, bytes = HEAD_BYTES): string {
  const text = readFileSync(path, "utf8");
  return text.length > bytes ? text.slice(0, bytes) : text;
}

/** 输入归一：「路径与文本二选一」的校验与文本读取（两者都给时以文本为准）。 */
function resolveSource(input: ParseInput): ResolvedSource {
  const language =
    input.language === undefined
      ? undefined
      : normalizeLanguage(input.language);
  if (input.text !== undefined) {
    return {
      text: input.text,
      ...(language === undefined ? {} : { language }),
    };
  }
  if (input.path === undefined) throw new Error("c-parse: 需要 path 或 text");
  try {
    return {
      path: input.path,
      text: readFileSync(input.path, "utf8"),
      ...(language === undefined ? {} : { language }),
    };
  } catch {
    // 路径读不到按降级处理：回空结构并附 `read-error`，不向调用方抛异常
    return {
      path: input.path,
      text: "",
      reason: "read-error",
      ...(language === undefined ? {} : { language }),
    };
  }
}

/** 取方言：显式指定优先，否则按路径加内容嗅探。 */
function languageOf(resolved: ResolvedSource): Language {
  if (resolved.language !== undefined) return resolved.language;
  const head =
    resolved.text.length > HEAD_BYTES
      ? resolved.text.slice(0, HEAD_BYTES)
      : resolved.text;
  return detectLanguageFromInput({
    ...(resolved.path === undefined ? {} : { path: resolved.path }),
    text: head,
  }).language;
}

/** 取方言的解析器；语法包不可用时给原因。 */
function grammarFor(language: Language): {
  parser?: { parse(text: string): unknown };
  reason?: string;
} {
  const loaded = createParser(language as ParseLanguage);
  if (!loaded.ok) return { reason: "grammar-unavailable" };
  return { parser: loaded.parser as { parse(text: string): unknown } };
}

/** 语法树是否带错误。 */
function hasTreeError(tree: unknown): boolean {
  const root = (tree as { rootNode?: { hasError?: boolean } } | undefined)
    ?.rootNode;
  return root?.hasError === true;
}

/**
 * 解析文本为语法树。
 *
 * 路径入参按「路径 + mtimeMs + size」命中缓存，失败（文件读不到等）时退回直解析；
 * 文本入参不入缓存。
 */
function parseSource(
  language: Language,
  text: string,
  path: string | undefined,
): { tree?: unknown; reason?: string } {
  if (path === undefined) {
    const loaded = grammarFor(language);
    if (loaded.parser === undefined)
      return { reason: loaded.reason ?? "grammar-unavailable" };
    return { tree: loaded.parser.parse(text) };
  }
  const stamp = (() => {
    try {
      return fileStamp(path);
    } catch {
      return undefined;
    }
  })();
  if (stamp !== undefined) {
    const cached = serviceState.cache.lookup(path, stamp);
    if (cached !== undefined) return { tree: cached };
  }
  const loaded = grammarFor(language);
  if (loaded.parser === undefined)
    return { reason: loaded.reason ?? "grammar-unavailable" };
  const tree = loaded.parser.parse(text);
  if (stamp !== undefined) serviceState.cache.store(path, stamp, tree);
  return { tree };
}

/** 组装解析上下文：语言、文本、语法树与降级原因。 */
function buildContext(
  resolved: ResolvedSource,
  language: Language,
): SourceContext {
  const base: SourceContext = {
    language,
    text: resolved.text,
    ...(resolved.path === undefined ? {} : { path: resolved.path }),
  };
  if (resolved.reason !== undefined)
    return { ...base, reason: resolved.reason };
  if (language === "unknown") return { ...base, reason: "unknown-language" };
  if (resolved.text.trim() === "") return { ...base, reason: "empty-input" };
  const parsed = parseSource(language, resolved.text, resolved.path);
  if (parsed.tree === undefined)
    return { ...base, reason: parsed.reason ?? "parse-error" };
  if (hasTreeError(parsed.tree))
    return { ...base, tree: parsed.tree, reason: "parse-error" };
  return { ...base, tree: parsed.tree };
}

/** 截断节点树到上限（先序计数，保留先出现的节点）。 */
function truncateNodes(
  nodes: readonly StructureNode[],
  limit: number,
): { nodes: StructureNode[]; truncated: boolean } {
  let count = 0;
  let truncated = false;
  const walk = (list: readonly StructureNode[]): StructureNode[] => {
    const out: StructureNode[] = [];
    for (const node of list) {
      if (count >= limit) {
        truncated = true;
        break;
      }
      count += 1;
      out.push({ ...node, children: walk(node.children) });
    }
    return out;
  };
  const kept = walk(nodes);
  return { nodes: kept, truncated };
}

/** 按方言与种类把语法树归一为结构节点树。 */
function normalizeTree(
  language: Language,
  kind: StructureKind,
  tree: unknown,
  text: string,
): readonly StructureNode[] {
  switch (kind) {
    case "sections":
      return sectionsStructure(tree, text);
    case "symbols":
      if (language === "json" || language === "yaml")
        return dataStructure(tree);
      return symbolsStructure(tree, language);
    default:
      return [];
  }
}

class CParseService implements CParse {
  readonly cacheLimit: number | undefined;

  constructor(cacheLimit?: number) {
    this.cacheLimit = cacheLimit;
  }

  async detectLanguage(
    input: ParseInput,
  ): Promise<{ language: Language; confidence: number }> {
    if (input.text === undefined && input.path === undefined) {
      throw new Error("c-parse: 需要 path 或 text");
    }
    if (input.language !== undefined) {
      return { language: normalizeLanguage(input.language), confidence: 1 };
    }
    if (input.text !== undefined)
      return detectLanguageFromInput({ text: input.text });
    if (input.path === undefined) throw new Error("c-parse: 需要 path 或 text");
    // 扩展名判据不需要读文件；读不到头部时退回按路径判
    let head: string | undefined;
    try {
      head = readHeadText(input.path);
    } catch {
      head = undefined;
    }
    return detectLanguageFromInput(
      head === undefined
        ? { path: input.path }
        : { path: input.path, text: head },
    );
  }

  async structure(
    input: ParseInput & { kind?: StructureKind },
  ): Promise<StructureResult> {
    const resolved = resolveSource(input);
    const detected = languageOf(resolved);
    const kind = input.kind ?? defaultKind(detected);
    if (kind === "commandline") {
      if (resolved.reason !== undefined) {
        return {
          language: "shell",
          kind: "commandline",
          nodes: [],
          commands: [],
          reason: resolved.reason,
        };
      }
      // 结构后端优先走 tree-sitter 的 bash 语法树；拿不到语法或树里没有命令位时回落词法版
      const parsed = commandlineWithFallback(resolved.text, () => {
        const loaded = createParser("shell");
        return loaded.ok
          ? { ok: true as const, parser: loaded.parser }
          : { ok: false as const, reason: loaded.reason };
      });
      const limit = MAX_STRUCTURE_NODES;
      const truncated =
        parsed.result.truncated === true || parsed.result.words.length > limit;
      if (parsed.result.commands.length === 0 && resolved.text.trim() !== "") {
        return {
          language: detected === "unknown" ? "shell" : detected,
          kind: "commandline",
          nodes: [],
          commands: [],
          reason: "empty-structure",
          hint: "解析不出命令行结构，可用模型解析",
        };
      }
      return {
        // 词法只有一处归属（shell 方言），识别不出时按 shell 报，便于消费方判断能力
        language: detected === "unknown" ? "shell" : detected,
        kind: "commandline",
        nodes: truncated
          ? parsed.result.words.slice(0, limit)
          : parsed.result.words,
        commands: parsed.result.commands,
        ...(truncated ? { truncated: true } : {}),
        ...(parsed.backend === "lexer"
          ? {
              hint: "tree-sitter bash 语法不可用，已按词法版解析（结构可能不完整）",
            }
          : {}),
      };
    }
    const context = buildContext(resolved, detected);
    const fallbackKind = kind;
    if (context.reason !== undefined || context.tree === undefined) {
      return {
        language: context.language,
        kind: fallbackKind,
        nodes: [],
        ...(context.reason === undefined ? {} : { reason: context.reason }),
      };
    }
    const nodes = normalizeTree(
      context.language,
      fallbackKind,
      context.tree,
      context.text,
    );
    const cut = truncateNodes(nodes, MAX_STRUCTURE_NODES);
    return {
      language: context.language,
      kind: fallbackKind,
      nodes: cut.nodes,
      ...(cut.truncated ? { truncated: true } : {}),
    };
  }

  async extractTargets(
    input: ParseInput & { symbol: string },
  ): Promise<TargetsResult> {
    const resolved = resolveSource(input);
    const language = languageOf(resolved);
    const context = buildContext(resolved, language);
    if (context.reason !== undefined || context.tree === undefined) {
      return {
        language: context.language,
        targets: [],
        ...(context.reason === undefined ? {} : { reason: context.reason }),
      };
    }
    const found = extractTargetsFromTree(context.tree, input.symbol);
    const targets = found
      .slice(0, MAX_TARGETS)
      .map((target) =>
        resolved.path === undefined
          ? target
          : { ...target, path: resolved.path },
      );
    return {
      language: context.language,
      targets,
      ...(found.length > MAX_TARGETS ? { truncated: true } : {}),
    };
  }
}

/** 当前解析树缓存的快照（供用例与运维排查；不属于服务面）。 */
export function parseCacheStats(): { size: number; limit: number } {
  return { size: serviceState.cache.size, limit: serviceState.cache.limit };
}

/** 挂载：把服务面挂到 ctx（cordis `provide`）；极简 ctx 无 `provide` 时退回直接属性挂载。 */
export function apply(ctx: unknown, config?: CParseConfig): void {
  serviceState.cache = new ParseCache<unknown>(
    config?.cacheLimit ?? DEFAULT_CACHE_LIMIT,
  );
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write(
      "[c-parse] warn: ctx 无 provide，服务面 cParse 未注册\n",
    );
    return;
  }
  const service = new CParseService(config?.cacheLimit);
  const c = ctx as Record<string, unknown>;
  const provideFn = c["provide"];
  if (typeof provideFn === "function") {
    try {
      provideFn.call(ctx, "cParse", service);
    } catch (error) {
      process.stderr.write(
        `[c-parse] warn: 服务面注册失败：${String(error)}\n`,
      );
    }
    return;
  }
  try {
    c["cParse"] = service;
  } catch (error) {
    process.stderr.write(`[c-parse] warn: 服务面注册失败：${String(error)}\n`);
  }
}
