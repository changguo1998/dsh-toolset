/**
 * c-file 引用查询：符号引用逐文件现算（可传递闭包）, 文档 / 锚点引用分派给 doc-refs。
 *
 * 职责: `c_file_refs` 的公共入口 —— `target=symbol` 时按 `path`（文件或目录）逐个文件调
 *   `cParse.extractTargets({ path, symbol })`, 不建索引; `transitive` 时以命中文件里声明的
 *   符号继续展开一层（层数上限固定常量）, 按位置去重后分组返回; `target=doc` / `anchor`
 *   时校验参数后分派 `runDocRefs`（只扫 Markdown 文件, 见 `c-file/src/doc-refs.ts`）。
 * 边界: 符号分支只做同名匹配（词形, 不做作用域与类型推断, 那是 c-parse 的边界）; 不写盘、
 *   不缓存跨调用的结果; `transitive` 只对 `symbol` 有效, 对 doc / anchor 回 `invalid-arguments`。
 * 口径: 直接命中记 `depth: 1`; 展开层的命中另记 `via`（由哪个符号展开而来）; 分组顺序按
 *   首次命中出现的文件顺序, 组内按行号升序。
 */

import { runDocRefs } from "./doc-refs.ts";
import { renderLocation, toLocation } from "./positions.ts";
import type {
  CParseLike,
  ErrorReceipt,
  ParseNode,
  ParseTargetsResultLike,
  RefGroup,
  RefHit,
  RefsReceipt,
  RefsTarget,
  ResolvedConfig,
} from "./types.ts";
import { collectFiles } from "./walk.ts";

/** 传递闭包的层数上限（固定常量; 初始层 + 一层展开）。 */
export const MAX_REF_DEPTH = 2;

/** 单次展开最多取的符号数（防止展开面失控）。 */
export const MAX_REF_SYMBOLS = 20;

/** 结构树取符号名的深度上限。 */
const MAX_SYMBOL_DEPTH = 32;

/** 引用查询依赖。 */
export interface RefsDeps {
  /** 解析面。 */
  readonly parse: CParseLike;
  /** 归一后的配置（忽略目录、文件与命中上限）。 */
  readonly config: ResolvedConfig;
}

/** 引用查询入参。 */
export interface RefsRequest {
  /** 限定文件或目录（可选, 缺省根由接线层给）。 */
  readonly root: string;
  /** 目标符号名（`target` 为 `symbol` 时必填）。 */
  readonly symbol?: string | undefined;
  /** 目标种类。 */
  readonly target: RefsTarget;
  /** 目标文档路径（`target` 为 `doc` / `anchor` 时必填）。 */
  readonly doc?: string | undefined;
  /** 锚点文本（`target` 为 `anchor` 时必填）。 */
  readonly anchor?: string | undefined;
  /** 是否取传递闭包。 */
  readonly transitive: boolean;
  /** 项目根（`doc` 与根相对路径的解析基准）；缺省取 `root`。 */
  readonly projectRoot?: string | undefined;
}

/** 命中收集器: 去重、封上限、按文件分组。 */
interface Collector {
  readonly hits: RefHit[];
  readonly keyed: Set<string>;
  readonly limit: number;
  truncated: boolean;
}

/** 追加一条命中; 重复位置跳过, 到上限置截断。 */
function pushHit(collector: Collector, hit: RefHit): void {
  const key = `${hit.location.path}:${hit.location.start.line}:${hit.location.start.column}`;
  if (collector.keyed.has(key)) return;
  if (collector.hits.length >= collector.limit) {
    collector.truncated = true;
    return;
  }
  collector.keyed.add(key);
  collector.hits.push(hit);
}

/** 按文件分组（组序 = 首次出现顺序, 组内按行号升序）。 */
function groupHits(hits: readonly RefHit[]): RefGroup[] {
  const groups = new Map<string, RefHit[]>();
  for (const hit of hits) {
    const list = groups.get(hit.location.path);
    if (list === undefined) groups.set(hit.location.path, [hit]);
    else list.push(hit);
  }
  const out: RefGroup[] = [];
  for (const [path, list] of groups) {
    list.sort(
      (left, right) =>
        left.location.start.line - right.location.start.line ||
        left.location.start.column - right.location.start.column,
    );
    out.push({ path, text: path, count: list.length, hits: list });
  }
  return out;
}

/** 取一次目标提取结果（异常按空结果处理, 不中断整次查询）。 */
async function targetsOf(
  parse: CParseLike,
  path: string,
  symbol: string,
): Promise<ParseTargetsResultLike> {
  try {
    return await parse.extractTargets({ path, symbol });
  } catch {
    return { targets: [] };
  }
}

/** 递归收集结构树里的符号名（无名节点跳过）。 */
function collectSymbols(
  nodes: readonly ParseNode[],
  out: Set<string>,
  depth: number,
): void {
  if (depth >= MAX_SYMBOL_DEPTH) return;
  for (const node of nodes) {
    if (typeof node.name === "string" && node.name.trim().length > 0)
      out.add(node.name);
    collectSymbols(node.children, out, depth + 1);
  }
}

/** 取某文件声明的符号名集合（解析失败回空集）。 */
async function symbolsOfFile(
  parse: CParseLike,
  path: string,
): Promise<readonly string[]> {
  try {
    const structure = await parse.structure({ path, kind: "symbols" });
    if (!Array.isArray(structure.nodes)) return [];
    const names = new Set<string>();
    collectSymbols(structure.nodes, names, 0);
    return [...names];
  } catch {
    return [];
  }
}

/** 按符号把命中写进收集器（第一层与展开层共用）。 */
async function expandSymbol(
  collector: Collector,
  parse: CParseLike,
  files: readonly string[],
  symbol: string,
  depth: number,
  via: string | undefined,
): Promise<Set<string>> {
  const hitFiles = new Set<string>();
  for (const file of files) {
    if (collector.hits.length >= collector.limit) {
      collector.truncated = true;
      break;
    }
    const result = await targetsOf(parse, file, symbol);
    for (const target of result.targets ?? []) {
      const location = toLocation(file, target.range);
      pushHit(collector, {
        location,
        text: renderLocation(location),
        role: target.role === "call" ? "call" : "reference",
        depth,
        ...(via === undefined ? {} : { via }),
      });
      hitFiles.add(file);
    }
  }
  return hitFiles;
}

/**
 * 执行一次引用查询。
 *
 * `target=doc` / `anchor` 分派 `runDocRefs`（不支持 `transitive`）; `target=symbol` 时
 * 第一层按 `symbol` 逐文件取目标, `transitive` 为真时对命中文件声明的符号再展开一层
 * （`MAX_REF_DEPTH`）, 层数用尽仍有未展开文件时置 `truncated` 与 `reason`。
 */
export async function runRefs(
  request: RefsRequest,
  deps: RefsDeps,
): Promise<RefsReceipt | ErrorReceipt> {
  if (request.target !== "symbol") {
    if (request.transitive)
      return {
        ok: false,
        reason: "invalid-arguments",
        error: `c_file_refs 的 target=${request.target} 不支持 transitive（只有 target=symbol 支持传递闭包）`,
      };
    return runDocRefs(
      {
        root: request.root,
        projectRoot: request.projectRoot ?? request.root,
        target: request.target,
        doc: request.doc ?? "",
        ...(request.anchor === undefined ? {} : { anchor: request.anchor }),
      },
      deps.config,
    );
  }
  const symbol = (request.symbol ?? "").trim();
  if (symbol.length === 0)
    return {
      ok: false,
      reason: "invalid-arguments",
      error: "target=symbol 时 symbol 必填且不能为空",
    };

  const walked = collectFiles(request.root, {
    ignoreDirs: deps.config.ignoreDirs,
    maxFiles: deps.config.maxFiles,
  });
  if (walked.error !== undefined)
    return { ok: false, reason: "path-missing", error: walked.error };

  const collector: Collector = {
    hits: [],
    keyed: new Set<string>(),
    limit: deps.config.maxHits,
    truncated: walked.truncated,
  };
  let reason = walked.reason;
  let frontier = await expandSymbol(
    collector,
    deps.parse,
    walked.files,
    symbol,
    1,
    undefined,
  );

  let depth = 1;
  while (request.transitive && depth < MAX_REF_DEPTH && frontier.size > 0) {
    depth += 1;
    const names = new Set<string>();
    for (const file of frontier) {
      for (const name of await symbolsOfFile(deps.parse, file)) {
        if (name !== symbol) names.add(name);
        if (names.size >= MAX_REF_SYMBOLS) break;
      }
      if (names.size >= MAX_REF_SYMBOLS) break;
    }
    if (names.size === 0) break;
    const next = new Set<string>();
    for (const name of names) {
      if (collector.hits.length >= collector.limit) {
        collector.truncated = true;
        break;
      }
      const expanded = await expandSymbol(
        collector,
        deps.parse,
        walked.files,
        name,
        depth,
        name,
      );
      for (const file of expanded) next.add(file);
    }
    frontier = next;
  }

  if (collector.truncated) reason ??= "hit-limit";
  // 层数用尽但还有文件没展开: 传递闭包不完整, 明确置截断
  if (request.transitive && frontier.size > 0 && reason === undefined) {
    collector.truncated = true;
    reason = "depth-limit";
  }
  const groups = groupHits(collector.hits);
  return {
    ok: true,
    target: request.target,
    symbol,
    transitive: request.transitive,
    groups,
    count: collector.hits.length,
    filesScanned: walked.scanned,
    truncated: collector.truncated,
    ...(reason === undefined ? {} : { reason }),
  };
}
