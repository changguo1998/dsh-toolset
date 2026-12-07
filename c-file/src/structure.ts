/**
 * c-file 结构查询：符号树 / 节树直接映射 c-parse, 大纲由本包在两者之上组合。
 *
 * 职责: `c_file_structure` 的实现 —— 按 `kind` 走三条路: `symbols` 与 `sections` 调
 *   `cParse.structure` 并给节点加位置表示法; `outline` 先按语言选基础种类（文档取节树,
 *   其余取符号树）, 再压成两层条目（根容器不进大纲, 第三层起折叠为省略标记）。
 * 边界: 不做语言判定（交给 c-parse 的 `detectLanguage`）、不做搜索与引用; 只读文件,
 *   不写盘、不改写原文。
 * 口径: `kind` 缺省按内容选（文档 → `sections`, 其余 → `symbols`）; 结构回执的
 *   `truncated` = c-parse 截断或大纲条目超上限; 节点数先序累计（折叠掉的节点另计）。
 */

import { statSync } from "node:fs";

import { renderLocation, toLocation } from "./positions.ts";
import type {
  CParseLike,
  ErrorReceipt,
  Location,
  OutlineEntry,
  ParseNode,
  ParseStructureResultLike,
  StructureKind,
  StructureNodeView,
  StructureReceipt,
  StructureViewKind,
} from "./types.ts";

/** 大纲条目上限（固定常量; 超出置 `truncated` 与原因 `outline-limit`）。 */
export const MAX_OUTLINE_ENTRIES = 200;

/** 视图与大纲的递归深度上限（防御病态输入）。 */
const MAX_VIEW_DEPTH = 64;

/** 文件级容器节点种类: 它们不进大纲, 子节点提到第一层。 */
const ROOT_KINDS = new Set([
  "document",
  "program",
  "module",
  "source_file",
  "root",
  "file",
]);

/** 结构查询依赖。 */
export interface StructureDeps {
  /** 解析面。 */
  readonly parse: CParseLike;
}

/** 结构查询入参。 */
export interface StructureRequest {
  /** 文件路径（必填）。 */
  readonly path: string;
  /** 视图种类; 缺省按内容选。 */
  readonly kind?: StructureViewKind | undefined;
}

/** 只按语言选基础种类（文档取节树, 其余取符号树）。 */
async function baseKindOf(
  parse: CParseLike,
  path: string,
): Promise<{ language: string; kind: StructureKind }> {
  let language = "unknown";
  try {
    const detected = await parse.detectLanguage({ path });
    if (typeof detected.language === "string") language = detected.language;
  } catch {
    // 识别失败不阻断: 按符号树试, 降级原因由 c-parse 的结构回执给出
    language = "unknown";
  }
  return {
    language,
    kind: language === "md" ? "sections" : "symbols",
  };
}

/** 单个节点转视图（递归; 深度到顶即停止展开）。 */
function toView(
  node: ParseNode,
  path: string,
  depth: number,
): StructureNodeView {
  const location = toLocation(path, node.range);
  const base: StructureNodeView = {
    kind: node.kind,
    location,
    text: renderLocation(location),
    ...(node.name === undefined ? {} : { name: node.name }),
    ...(node.level === undefined ? {} : { level: node.level }),
    ...(node.lang === undefined ? {} : { lang: node.lang }),
    ...(node.href === undefined ? {} : { href: node.href }),
    ...(node.value === undefined ? {} : { value: node.value }),
  };
  if (depth >= MAX_VIEW_DEPTH || node.children.length === 0) return base;
  return {
    ...base,
    children: node.children.map((child) => toView(child, path, depth + 1)),
  };
}

/** 先序累计节点数。 */
function countNodes(nodes: readonly ParseNode[]): number {
  let count = 0;
  const walk = (list: readonly ParseNode[], depth: number): void => {
    if (depth >= MAX_VIEW_DEPTH) return;
    for (const node of list) {
      count += 1;
      walk(node.children, depth + 1);
    }
  };
  walk(nodes, 0);
  return count;
}

/** 记一层缩进的大纲行。 */
function entryText(label: string, location: Location, level: number): string {
  return `${"  ".repeat(level - 1)}${label} ${renderLocation(location)}`;
}

/** 折叠标记（第三层起的节点按此收起）。 */
function omittedEntry(count: number): OutlineEntry {
  return {
    kind: "omitted",
    level: 3,
    count,
    text: `${"  ".repeat(2)}… 折叠 ${count} 个节点`,
  };
}

/** 去掉文件级容器节点, 把其子节点提到第一层。 */
function liftRoots(nodes: readonly ParseNode[]): readonly ParseNode[] {
  const out: ParseNode[] = [];
  for (const node of nodes) {
    if (ROOT_KINDS.has(node.kind)) out.push(...liftRoots(node.children));
    else out.push(node);
  }
  return out;
}

/** 把第一层节点的子节点压成第二层条目（第三层起折叠）。 */
function secondLevel(node: ParseNode, path: string): readonly OutlineEntry[] {
  return node.children.map((child) => {
    const location = toLocation(path, child.range);
    const label = child.name ?? child.kind;
    if (child.children.length === 0)
      return {
        kind: child.kind,
        level: 2,
        text: entryText(label, location, 2),
        location,
        ...(child.name === undefined ? {} : { name: child.name }),
      };
    return {
      kind: child.kind,
      level: 2,
      text: entryText(label, location, 2),
      location,
      ...(child.name === undefined ? {} : { name: child.name }),
      children: [omittedEntry(countNodes(child.children))],
    };
  });
}

/** 把结构树压成两层大纲（条目数按 `MAX_OUTLINE_ENTRIES` 截断）。 */
function buildOutline(
  nodes: readonly ParseNode[],
  path: string,
): { entries: readonly OutlineEntry[]; count: number; truncated: boolean } {
  const entries: OutlineEntry[] = [];
  let truncated = false;
  for (const node of liftRoots(nodes)) {
    if (entries.length >= MAX_OUTLINE_ENTRIES) {
      truncated = true;
      break;
    }
    const location = toLocation(path, node.range);
    const label = node.name ?? node.kind;
    const children = secondLevel(node, path);
    entries.push({
      kind: node.kind,
      level: 1,
      text: entryText(label, location, 1),
      location,
      ...(node.name === undefined ? {} : { name: node.name }),
      ...(children.length === 0 ? {} : { children }),
    });
    // 第二层也计入上限, 避免一条带大量子节点的节点撑爆大纲
    if (entries.length + children.length > MAX_OUTLINE_ENTRIES) {
      truncated = true;
      break;
    }
  }
  return { entries, count: entries.length, truncated };
}

/** 结构回执的公共装配（错误回执与正常回执共用同一收口）。 */
function receiptOf(
  request: StructureRequest,
  kind: StructureViewKind,
  language: string,
  result: ParseStructureResultLike,
): StructureReceipt | ErrorReceipt {
  const nodes = result.nodes;
  if (!Array.isArray(nodes))
    return {
      ok: false,
      reason: "c-parse-invalid",
      error: "c-parse 的结构回执缺 nodes 数组, 无法给出结构视图",
    };
  if (result.reason === "read-error")
    return {
      ok: false,
      reason: "path-unreadable",
      error: `文件读不到: ${request.path}（c-parse 报 read-error）`,
    };
  const cut = result.truncated === true;
  if (kind === "outline") {
    const outline = buildOutline(nodes, request.path);
    return {
      ok: true,
      path: request.path,
      kind,
      language,
      nodes: [],
      entries: outline.entries,
      count: outline.count,
      truncated: cut || outline.truncated,
      ...(outline.truncated
        ? { reason: "outline-limit" }
        : cut
          ? { reason: result.reason ?? "structure-truncated" }
          : {}),
    };
  }
  return {
    ok: true,
    path: request.path,
    kind,
    language,
    nodes: nodes.map((node) => toView(node, request.path, 0)),
    count: countNodes(nodes),
    truncated: cut,
    ...(cut ? { reason: result.reason ?? "structure-truncated" } : {}),
  };
}

/**
 * 执行一次结构查询。
 *
 * 路径先做存在性检查（不存在回 `path-missing` 错误回执）, 再按 `kind` 调 c-parse;
 * 解析面的降级原因（`parse-error` / `grammar-unavailable` 等）原样透传进回执的 `reason`。
 */
export async function runStructure(
  request: StructureRequest,
  deps: StructureDeps,
): Promise<StructureReceipt | ErrorReceipt> {
  try {
    const stat = statSync(request.path);
    if (!stat.isFile())
      return {
        ok: false,
        reason: "path-not-file",
        error: `结构查询需要文件路径（收到目录或其它类型）: ${request.path}`,
      };
  } catch {
    return {
      ok: false,
      reason: "path-missing",
      error: `文件不存在或不可读: ${request.path}`,
    };
  }

  const asked = request.kind;
  const base = await baseKindOf(deps.parse, request.path);
  const kind: StructureViewKind = asked ?? base.kind;
  const structureKind: StructureKind = kind === "outline" ? base.kind : kind;
  const result = await deps.parse.structure({
    path: request.path,
    kind: structureKind,
  });
  const language =
    typeof result.language === "string" ? result.language : base.language;
  return receiptOf(request, kind, language, result);
}
