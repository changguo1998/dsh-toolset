/**
 * targets.ts — 调用点与引用点提取。
 *
 * 职责：在语法树上按符号名找调用点（`call`）与引用点（`reference`），给 1 基行列范围；
 * 声明位置不算目标（声明与调用分开，供 c-file 的引用查询消费）。
 *
 * 边界：只做同名匹配（只看词形，不看作用域），不做类型推断与跨文件索引；找不到回空数组，不抛错。
 */

import type { Target } from "./index.ts";
import {
  fieldOf,
  namedChildren,
  rangeOf,
  syntaxRoot,
  type SyntaxNode,
} from "./normalize/syntax.ts";

/** 递归深度上限（防御病态输入）。 */
const MAX_DEPTH = 200;

/** 把符号名当标识符词形用的节点类型（ts / js / py 三套语法的并集）。 */
const IDENTIFIER_TYPES = new Set([
  "identifier",
  "property_identifier",
  "shorthand_property_identifier",
  "shorthand_property_identifier_pattern",
  "type_identifier",
  "field_identifier",
  "attribute",
]);

/** 调用表达式节点类型。 */
const CALL_TYPES = new Set(["call_expression", "call", "function_call"]);

/** 声明节点类型：其 `name` 字段出现的位置是声明，不是引用。 */
const DECLARATION_TYPES = new Set([
  "function_declaration",
  "generator_function_declaration",
  "function_definition",
  "class_declaration",
  "class_definition",
  "method_definition",
  "variable_declarator",
  "interface_declaration",
  "type_alias_declaration",
  "enum_declaration",
]);

/** 两个语法节点是否同一位置。 */
function sameNode(left: SyntaxNode | undefined, right: SyntaxNode): boolean {
  if (left === undefined) return false;
  return (
    left.startPosition.row === right.startPosition.row &&
    left.startPosition.column === right.startPosition.column &&
    left.type === right.type
  );
}

/** 是否是某个声明的名字位置。 */
function isDeclarationName(
  node: SyntaxNode,
  parent: SyntaxNode | undefined,
): boolean {
  if (parent === undefined || !DECLARATION_TYPES.has(parent.type)) return false;
  return sameNode(fieldOf(parent, "name"), node);
}

/** 是否是调用表达式的被调函数位置（ts 的 `function` 字段 / py 的 `function` 字段）。 */
function isCallee(node: SyntaxNode, parent: SyntaxNode | undefined): boolean {
  if (parent === undefined || !CALL_TYPES.has(parent.type)) return false;
  return sameNode(fieldOf(parent, "function"), node);
}

/** 递归收集同名标识符，声明位置跳过。 */
function collect(
  node: SyntaxNode,
  parent: SyntaxNode | undefined,
  symbol: string,
  out: Target[],
  depth: number,
): void {
  if (depth >= MAX_DEPTH) return;
  if (
    IDENTIFIER_TYPES.has(node.type) &&
    node.text === symbol &&
    !isDeclarationName(node, parent)
  ) {
    out.push({
      range: rangeOf(node),
      role: isCallee(node, parent) ? "call" : "reference",
    });
  }
  for (const child of namedChildren(node))
    collect(child, node, symbol, out, depth + 1);
}

/**
 * 从语法树提取调用点与引用点。
 *
 * `symbol` 为空或没有同名标识符时回空数组；同一位置只出现一次。
 */
export function extractTargetsFromTree(
  tree: unknown,
  symbol: string,
): Target[] {
  const root = syntaxRoot(tree);
  const name = symbol.trim();
  if (root === undefined || name === "") return [];
  const out: Target[] = [];
  collect(root, undefined, name, out, 0);
  return out;
}
