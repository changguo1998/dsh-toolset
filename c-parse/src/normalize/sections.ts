/**
 * normalize/sections.ts — 节树（Markdown）。
 *
 * 职责：从 Markdown 语法树取标题层级与代码块，再按 PLAN 第 5 节第 6 条的口径自写最小
 * 行内扫描补齐链接，组装成节树：节节点带标题与层级，代码块带语言标记，链接带目标。
 *
 * 边界：只装块级语法包（`@tree-sitter-grammars/tree-sitter-markdown`），行内强调 / 行内代码
 * 不做语法树级还原；只给结构，不渲染、不改写。
 */

import type { StructureNode } from "../index.ts";
import {
  namedChildren,
  rangeOf,
  syntaxRoot,
  type SyntaxNode,
} from "./syntax.ts";

/** 标题信息。 */
interface Heading {
  level: number;
  title: string;
  startLine: number;
}

/** 代码块信息。 */
interface CodeBlock {
  lang?: string;
  node: SyntaxNode;
}

/** 节树节点上限（超出截断，由服务面置 `truncated`）。 */
const MAX_NODES = 5000;

/** 标题节点类型 → 层级（atx 与 setext 两层写法）。 */
const ATX_LEVEL = /^atx_h([1-6])_marker$/;

/** 取标题文本：atx 用 inline 子节点，setext 用 paragraph 里的 inline。 */
function headingTitle(node: SyntaxNode): string {
  let text = "";
  for (const child of namedChildren(node)) {
    if (child.type === "inline") {
      text = child.text;
      break;
    }
    if (child.type === "paragraph") {
      const inline = namedChildren(child).find(
        (item) => item.type === "inline",
      );
      if (inline !== undefined) {
        text = inline.text;
        break;
      }
    }
  }
  return text.trim();
}

/** 取标题层级：先看 marker 子节点类型，再看 setext 下划线。 */
function headingLevel(node: SyntaxNode): number | undefined {
  for (const child of namedChildren(node)) {
    const matched = ATX_LEVEL.exec(child.type);
    if (matched !== null) return Number(matched[1]);
    if (child.type === "setext_h1_underline") return 1;
    if (child.type === "setext_h2_underline") return 2;
  }
  return undefined;
}

/** 收集标题与代码块（文档顺序；不深入行内节点，避免把行内内容误当块）。 */
function collect(
  node: SyntaxNode,
  headings: Heading[],
  codes: CodeBlock[],
): void {
  if (node.type === "atx_heading" || node.type === "setext_heading") {
    const level = headingLevel(node);
    if (level !== undefined)
      headings.push({
        level,
        title: headingTitle(node),
        startLine: node.startPosition.row + 1,
      });
    return;
  }
  if (
    node.type === "fenced_code_block" ||
    node.type === "indented_code_block"
  ) {
    const info = namedChildren(node).find(
      (child) => child.type === "info_string",
    );
    const lang =
      info === undefined ? undefined : info.text.trim().split(/\s+/)[0];
    codes.push(lang === undefined || lang === "" ? { node } : { lang, node });
    return;
  }
  // 行内节点里不会有块级标题或代码块，跳过以免误收
  if (node.type === "inline" || node.type === "code_fence_content") return;
  for (const child of namedChildren(node)) collect(child, headings, codes);
}

/** 代码块范围：块节点含尾随换行，末位置落在下一行行首时回退到上一行行末。 */
function codeRange(
  node: SyntaxNode,
  lines: readonly string[],
): StructureNode["range"] {
  const range = rangeOf(node);
  if (range.endCol === 1 && range.endLine > range.startLine) {
    const lastLine = range.endLine - 1;
    return {
      ...range,
      endLine: lastLine,
      endCol: (lines[lastLine - 1] ?? "").length + 1,
    };
  }
  return range;
}

/** 正文末行（1 基；去掉尾部空行；空文档回 0）。 */
function lastContentLine(lines: readonly string[]): number {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if ((lines[i] ?? "").trim() !== "") return i + 1;
  }
  return 0;
}

/** 自写行内扫描：取围栏外每行的 `[文本](目标)` 链接。 */
function scanLinks(
  text: string,
  codeRanges: readonly { startLine: number; endLine: number }[],
): StructureNode[] {
  const lines = text.split("\n");
  const links: StructureNode[] = [];
  const inCode = (line: number): boolean =>
    codeRanges.some(
      (range) => line >= range.startLine && line <= range.endLine,
    );
  const pattern = /!?\[([^\]\n]*)\]\(([^)\n]+)\)/g;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (inCode(i + 1)) continue;
    pattern.lastIndex = 0;
    let matched = pattern.exec(line);
    while (matched !== null) {
      const at = matched.index;
      links.push({
        kind: "link",
        name: matched[1] ?? "",
        href: (matched[2] ?? "").trim(),
        range: {
          startLine: i + 1,
          startCol: at + 1,
          endLine: i + 1,
          endCol: at + matched[0].length + 1,
        },
        children: [],
      });
      matched = pattern.exec(line);
    }
  }
  return links;
}

/**
 * 从语法树取 Markdown 节树。
 *
 * 节按标题层级嵌套（层级回退即闭节），代码块与链接挂到所在节下；首个标题之前的内容
 * 不单独成节（节树只表达标题层级）。
 */
export function sectionsStructure(
  tree: unknown,
  text: string,
): readonly StructureNode[] {
  const root = syntaxRoot(tree);
  if (root === undefined) return [];
  const headings: Heading[] = [];
  const codes: CodeBlock[] = [];
  collect(root, headings, codes);

  const lines = text.split("\n");
  const last = lastContentLine(lines);
  const codeRanges = codes.map((code) => {
    const range = rangeOf(code.node);
    return { startLine: range.startLine, endLine: range.endLine };
  });
  const links = scanLinks(text, codeRanges);

  // 节树：层级大于栈顶就入栈（子节），否则先闭到能容纳的层级
  interface Open {
    level: number;
    node: StructureNode;
  }
  const roots: StructureNode[] = [];
  const stack: Open[] = [];
  const flat: StructureNode[] = [];
  for (const heading of headings) {
    const node: StructureNode = {
      kind: "section",
      name: heading.title,
      level: heading.level,
      range: {
        startLine: heading.startLine,
        startCol: 1,
        endLine: heading.startLine,
        endCol: 1,
      },
      children: [],
    };
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top === undefined || top.level < heading.level) break;
      stack.pop();
    }
    const parent = stack[stack.length - 1]?.node;
    if (parent === undefined) roots.push(node);
    else parent.children.push(node);
    stack.push({ level: heading.level, node });
    flat.push(node);
  }

  // 节范围：标题行到下一个「层级不高于本节」的标题前一行，末节到正文末行
  for (const node of flat) {
    const level = node.level ?? 1;
    let end = last;
    for (const heading of headings) {
      if (heading.startLine > node.range.startLine && heading.level <= level) {
        end = heading.startLine - 1;
        break;
      }
    }
    while (end > node.range.startLine && (lines[end - 1] ?? "").trim() === "")
      end -= 1;
    for (const child of node.children) end = Math.max(end, child.range.endLine);
    node.range = {
      ...node.range,
      startCol: 1,
      endLine: Math.max(node.range.startLine, end),
      endCol: 1,
    };
  }

  /** 找最深包含该行的节。 */
  const sectionOf = (line: number): StructureNode | undefined => {
    let best: StructureNode | undefined;
    for (const node of flat) {
      if (node.range.startLine <= line && line <= node.range.endLine) {
        if (best === undefined || (node.level ?? 1) >= (best.level ?? 1))
          best = node;
      }
    }
    return best;
  };

  for (const code of codes) {
    const node: StructureNode = {
      kind: "code",
      ...(code.lang === undefined ? {} : { lang: code.lang }),
      range: codeRange(code.node, lines),
      children: [],
    };
    const section = sectionOf(node.range.startLine);
    if (section === undefined) roots.push(node);
    else section.children.push(node);
  }
  for (const link of links) {
    const section = sectionOf(link.range.startLine);
    if (section === undefined) roots.push(link);
    else section.children.push(link);
  }

  // 同层按出现行排序，节内子节点也按行排序
  const sortByLine = (list: StructureNode[]): void => {
    list.sort(
      (left, right) =>
        left.range.startLine - right.range.startLine ||
        left.range.startCol - right.range.startCol,
    );
    for (const node of list) sortByLine(node.children);
  };
  sortByLine(roots);
  return truncate(roots, MAX_NODES);
}

/** 截断到上限（保留先出现者）。 */
function truncate(nodes: StructureNode[], limit: number): StructureNode[] {
  let count = 0;
  const walk = (list: StructureNode[]): StructureNode[] => {
    const out: StructureNode[] = [];
    for (const node of list) {
      if (count >= limit) break;
      count += 1;
      out.push({ ...node, children: walk(node.children) });
    }
    return out;
  };
  return walk(nodes);
}
