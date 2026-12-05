/**
 * normalize/syntax.ts — 语法节点最小面与共用取数（内部件，不对外导出）。
 *
 * 职责：声明本包读取的语法树节点字段（类型名、起止行列、具名子节点、字段），
 * 并提供范围换算与遍历小工具，供符号树 / 节树 / 数据树 / 目标提取共用。
 *
 * 边界：只认命名与范围，不做语法查询、不缓存、不暴露语法节点名给服务面。
 */

import type { Range } from "../index.ts";

/** 语法节点的最小结构面（只声明本包读取的字段，避免耦合原生包类型演进）。 */
export interface SyntaxNode {
  type: string;
  text: string;
  startPosition: { row: number; column: number };
  endPosition: { row: number; column: number };
  namedChildCount: number;
  namedChild(index: number): SyntaxNode | null;
  childForFieldName?(name: string): SyntaxNode | null;
}

/** 把外部传入的树节点收窄为 `SyntaxNode`（形状不合回 undefined）。 */
export function asSyntaxNode(value: unknown): SyntaxNode | undefined {
  const node = value as Partial<SyntaxNode> | undefined;
  return typeof node?.type === "string" && typeof node.namedChild === "function"
    ? (node as SyntaxNode)
    : undefined;
}

/** 取语法树根节点。 */
export function syntaxRoot(tree: unknown): SyntaxNode | undefined {
  const root = (tree as { rootNode?: unknown } | undefined)?.rootNode;
  return asSyntaxNode(root);
}

/** 语法节点 → 1 基行列范围。 */
export function rangeOf(node: SyntaxNode): Range {
  return {
    startLine: node.startPosition.row + 1,
    startCol: node.startPosition.column + 1,
    endLine: node.endPosition.row + 1,
    endCol: node.endPosition.column + 1,
  };
}

/** 列出具名子节点。 */
export function namedChildren(node: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  for (let i = 0; i < node.namedChildCount; i += 1) {
    const child = node.namedChild(i);
    if (child !== null) out.push(child);
  }
  return out;
}

/** 取字段子节点（字段为空回 undefined）。 */
export function fieldOf(
  node: SyntaxNode,
  field: string,
): SyntaxNode | undefined {
  const child = node.childForFieldName?.(field);
  return child === null || child === undefined ? undefined : child;
}
