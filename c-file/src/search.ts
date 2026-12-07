/**
 * c-file 搜索：文本逐行匹配与结构节点比对两路, 共用文件遍历器与命中上限。
 *
 * 职责: `c_file_search` 的实现 —— 文本类模式（普通字符串或正则）逐行匹配; 结构类模式
 *   （`symbols:` / `sections:` 前缀或 `kind` 明确指定）调 `cParse.structure` 后按节点名
 *   比对。两路都按上限截断并置 `truncated`, 不抛错。
 * 边界: 不判定语言（只在给了 `language` 时用 `detectLanguage` 过滤文件, 别名归一化也交给
 *   c-parse）; 不建索引、不写盘; 二进制与超大文件跳过并计入 `skipped`。
 * 口径: 模式解析 —— `re:` 前缀或 `/.../` 包裹按正则, 其余按字面量; 命中位置的行列取命中
 *   起点（1 基）; 结构模式比对节点 `name`, 无名节点比对 `kind`。
 */

import { readFileSync, statSync } from "node:fs";

import { renderLocation, toLocation } from "./positions.ts";
import type {
  CParseLike,
  ErrorReceipt,
  ParseNode,
  ParseStructureResultLike,
  ResolvedConfig,
  SearchHit,
  SearchMode,
  SearchReceipt,
} from "./types.ts";
import { collectFiles } from "./walk.ts";

/** 文本模式读文件的大小上限（超出跳过并计入 `skipped`）。 */
export const MAX_SEARCH_FILE_BYTES = 1_000_000;

/** 二进制嗅探的头部字符数。 */
const BINARY_SNIFF_CHARS = 8192;

/** 结构扫描的节点深度上限。 */
const MAX_NODE_DEPTH = 64;

/** 命中预览的最大字符数。 */
const MAX_PREVIEW_CHARS = 200;

/** 搜索依赖。 */
export interface SearchDeps {
  /** 解析面。 */
  readonly parse: CParseLike;
  /** 归一后的配置（忽略目录、文件与命中上限）。 */
  readonly config: ResolvedConfig;
}

/** 搜索入参（`pattern` 已去掉模式前缀, `mode` 已定）。 */
export interface SearchRequest {
  /** 搜索根（文件或目录路径）。 */
  readonly root: string;
  /** 匹配模式（字面量或正则写法）。 */
  readonly pattern: string;
  /** 匹配方式。 */
  readonly mode: SearchMode;
  /** 限定语言（可选, 交给 c-parse 归一与判定）。 */
  readonly language?: string | undefined;
  /** 命中上限（可选, 缺省取 `config.maxHits`）。 */
  readonly limit?: number | undefined;
}

/** 一行内的匹配结果（起点下标 0 基 + 匹配长度）。 */
interface LineMatch {
  readonly index: number;
  readonly length: number;
}

/** 一行匹配器。 */
interface Matcher {
  /** 在行内找第一处命中; 不命中回 `undefined`。 */
  match(line: string): LineMatch | undefined;
}

/** 正则字面量写法: `/body/flags`。 */
const REGEX_LITERAL = /^\/([\s\S]*)\/([a-z]*)$/;

/** 把模式串解析成匹配器; 正则写法非法时回错误说明。 */
function matcherOf(pattern: string): { matcher: Matcher } | { error: string } {
  const trimmed = pattern.trim();
  if (trimmed.length === 0) return { error: "pattern 不能为空" };
  const afterPrefix = trimmed.startsWith("re:") ? trimmed.slice(3) : undefined;
  const slashed =
    afterPrefix === undefined ? REGEX_LITERAL.exec(trimmed) : null;
  const source = afterPrefix ?? slashed?.[1];
  if (source !== undefined) {
    const flags = (slashed?.[2] ?? "").replaceAll("g", "");
    let re: RegExp;
    try {
      re = new RegExp(source, flags);
    } catch (error) {
      return { error: `正则写法非法: ${String(error)}` };
    }
    return {
      matcher: {
        match: (line: string): LineMatch | undefined => {
          const found = re.exec(line);
          if (found === null) return undefined;
          return { index: found.index, length: Math.max(found[0].length, 1) };
        },
      },
    };
  }
  return {
    matcher: {
      match: (line: string): LineMatch | undefined => {
        const index = line.indexOf(trimmed);
        if (index < 0) return undefined;
        return { index, length: trimmed.length };
      },
    },
  };
}

/** 模式前缀 → 匹配方式; 前缀随模式一起剥掉。 */
const MODE_PREFIXES: readonly { prefix: string; mode: SearchMode }[] = [
  { prefix: "symbols:", mode: "symbols" },
  { prefix: "sections:", mode: "sections" },
  { prefix: "text:", mode: "text" },
];

/**
 * 定匹配方式与真正的模式串。
 *
 * 显式 `kind` 优先（并把同名前缀剥掉）; 没给 `kind` 时按前缀认, 无前缀按文本模式。
 */
export function resolveSearchPattern(
  pattern: string,
  kind?: string | undefined,
): { mode: SearchMode; pattern: string } | { error: string } {
  const wanted = kind?.trim();
  if (wanted !== undefined && wanted.length > 0) {
    if (wanted !== "text" && wanted !== "symbols" && wanted !== "sections")
      return { error: `kind 只能是 text / symbols / sections, 收到 ${wanted}` };
    const hit = MODE_PREFIXES.find((item) => item.mode === wanted);
    const raw =
      hit !== undefined && pattern.startsWith(hit.prefix)
        ? pattern.slice(hit.prefix.length)
        : pattern;
    return { mode: wanted, pattern: raw };
  }
  for (const item of MODE_PREFIXES) {
    if (pattern.startsWith(item.prefix))
      return { mode: item.mode, pattern: pattern.slice(item.prefix.length) };
  }
  return { mode: "text", pattern };
}

/** 用 c-parse 把语言别名归一成方言标识; 归不了回 `undefined`（不做过滤）。 */
async function normalizeLanguage(
  parse: CParseLike,
  language: string,
): Promise<string | undefined> {
  try {
    const normalized = await parse.detectLanguage({ text: "", language });
    return typeof normalized.language === "string"
      ? normalized.language
      : undefined;
  } catch {
    return undefined;
  }
}

/** 文件是否是二进制（头部含 NUL 即判二进制）。 */
function looksBinary(text: string): boolean {
  return text.slice(0, BINARY_SNIFF_CHARS).includes("\u0000");
}

/** 读文本文件; 读不到、超大或二进制回 `undefined`（调用方计入 `skipped`）。 */
function readTextFile(path: string): string | undefined {
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > MAX_SEARCH_FILE_BYTES) return undefined;
    const text = readFileSync(path, "utf8");
    return looksBinary(text) ? undefined : text;
  } catch {
    return undefined;
  }
}

/** 裁到预览上限。 */
function previewOf(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > MAX_PREVIEW_CHARS
    ? `${trimmed.slice(0, MAX_PREVIEW_CHARS)}…`
    : trimmed;
}

/** 文本模式: 逐行匹配一个文件, 命中追加到 `hits`; 回 `true` 表示已到上限。 */
function searchTextFile(
  file: string,
  text: string,
  matcher: Matcher,
  hits: SearchHit[],
  limit: number,
): boolean {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    if (hits.length >= limit) return true;
    const line = lines[i] ?? "";
    const found = matcher.match(line);
    if (found === undefined) continue;
    const lineNo = i + 1;
    const location = toLocation(file, {
      startLine: lineNo,
      startCol: found.index + 1,
      endLine: lineNo,
      endCol: found.index + found.length + 1,
    });
    hits.push({
      path: file,
      location,
      text: renderLocation(location),
      preview: previewOf(line),
    });
  }
  return hits.length >= limit;
}

/** 结构模式: 递归比对节点名（无名节点比对种类名）; 回 `true` 表示已到上限。 */
function searchNodes(
  nodes: readonly ParseNode[],
  file: string,
  matcher: Matcher,
  hits: SearchHit[],
  limit: number,
  depth: number,
): boolean {
  if (depth >= MAX_NODE_DEPTH) return hits.length >= limit;
  for (const node of nodes) {
    if (hits.length >= limit) return true;
    const label = node.name ?? node.kind;
    if (matcher.match(label) !== undefined) {
      const location = toLocation(file, node.range);
      hits.push({
        path: file,
        location,
        text: renderLocation(location),
        preview:
          node.name === undefined ? node.kind : `${node.kind} ${node.name}`,
        kind: node.kind,
        ...(node.name === undefined ? {} : { name: node.name }),
      });
    }
    if (searchNodes(node.children, file, matcher, hits, limit, depth + 1))
      return true;
  }
  return false;
}

/** 读一次文件并按语言过滤; 回 `undefined` 表示跳过该文件。 */
async function textOfFile(
  parse: CParseLike,
  file: string,
  languageFilter: string | undefined,
): Promise<string | undefined> {
  const text = readTextFile(file);
  if (text === undefined || languageFilter === undefined) return text;
  let detected: string | undefined;
  try {
    detected = (await parse.detectLanguage({ path: file })).language;
  } catch {
    detected = undefined;
  }
  return detected === languageFilter ? text : undefined;
}

/**
 * 执行一次搜索。
 *
 * 入口路径不可用时回错误回执; 命中到达上限、文件数超限、深度超限、结构回执被截断
 * 都只置 `truncated` 与 `reason`, 结果照常返回。
 */
export async function runSearch(
  request: SearchRequest,
  deps: SearchDeps,
): Promise<SearchReceipt | ErrorReceipt> {
  const built = matcherOf(request.pattern);
  if ("error" in built)
    return { ok: false, reason: "invalid-arguments", error: built.error };
  const matcher = built.matcher;
  const limit = request.limit ?? deps.config.maxHits;

  const walked = collectFiles(request.root, {
    ignoreDirs: deps.config.ignoreDirs,
    maxFiles: deps.config.maxFiles,
  });
  if (walked.error !== undefined)
    return { ok: false, reason: "path-missing", error: walked.error };

  const languageFilter =
    request.language === undefined
      ? undefined
      : await normalizeLanguage(deps.parse, request.language);
  const hits: SearchHit[] = [];
  let truncated = walked.truncated;
  let reason = walked.reason;
  let skipped = 0;
  let structureTruncated = false;

  for (const file of walked.files) {
    if (hits.length >= limit) {
      truncated = true;
      reason = "hit-limit";
      break;
    }
    if (request.mode === "text") {
      const text = await textOfFile(deps.parse, file, languageFilter);
      if (text === undefined) {
        skipped += 1;
        continue;
      }
      if (searchTextFile(file, text, matcher, hits, limit)) {
        truncated = true;
        reason = "hit-limit";
      }
      continue;
    }
    let structure: ParseStructureResultLike;
    try {
      structure = await deps.parse.structure({
        path: file,
        kind: request.mode,
        ...(request.language === undefined
          ? {}
          : { language: request.language }),
      });
    } catch {
      skipped += 1;
      continue;
    }
    if (structure.truncated === true) structureTruncated = true;
    if (!Array.isArray(structure.nodes)) {
      skipped += 1;
      continue;
    }
    if (searchNodes(structure.nodes, file, matcher, hits, limit, 0)) {
      truncated = true;
      reason = "hit-limit";
    }
  }

  if (!truncated && structureTruncated) {
    truncated = true;
    reason = "structure-truncated";
  }
  return {
    ok: true,
    mode: request.mode,
    pattern: request.pattern,
    root: request.root,
    ...(request.language === undefined ? {} : { language: request.language }),
    hits,
    count: hits.length,
    filesScanned: walked.scanned,
    skipped,
    truncated,
    ...(reason === undefined ? {} : { reason }),
  };
}
