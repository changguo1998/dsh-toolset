/**
 * normalize/symbols.ts — 符号树（ts / js / py）。
 *
 * 职责：从语法树上取声明与容器节点（函数、类、方法、接口、类型、枚举、变量），
 * 组装成规范化树：只给规范化种类名、名字、1 基行列范围与子节点，不暴露语法节点名。
 *
 * 边界：只做结构与命名归一，不做引用解析（引用点见 `targets.ts`）；不判定语义、不改写源码。
 */

import type { Language, StructureNode } from "../index.ts";
import {
  fieldOf,
  namedChildren,
  rangeOf,
  syntaxRoot,
  type SyntaxNode,
} from "./syntax.ts";

/** 取 `name` 字段（声明名）。 */
function nameOf(node: SyntaxNode): string | undefined {
  const name = fieldOf(node, "name");
  return name === undefined || name.text === "" ? undefined : name.text;
}

/** 声明种类（规范化名）。 */
type DeclKind =
  | "function"
  | "method"
  | "class"
  | "interface"
  | "type"
  | "enum"
  | "variable"
  | "namespace";

/** 语法节点类型 → 声明种类（ts / js）。 */
const TS_DECLARATIONS: Readonly<Record<string, DeclKind>> = {
  function_declaration: "function",
  generator_function_declaration: "function",
  class_declaration: "class",
  class: "class",
  interface_declaration: "interface",
  type_alias_declaration: "type",
  enum_declaration: "enum",
  method_definition: "method",
  public_field_definition: "variable",
  property_signature: "variable",
  method_signature: "method",
  internal_module: "namespace",
};

/** 语法节点类型 → 声明种类（py）。 */
const PY_DECLARATIONS: Readonly<Record<string, DeclKind>> = {
  function_definition: "function",
  class_definition: "class",
  assignment: "variable",
};

/** 递归深度上限（防御病态输入，不影响常规文件）。 */
const MAX_DEPTH = 200;

/** 单方言的符号节点上限（超出截断，由服务面置 truncated）。 */
const MAX_SYMBOLS = 5000;

/** 取容器的子节点列表：把声明作为容器内容，其余节点按其子节点继续下探。 */
function childrenOf(
  node: SyntaxNode,
  depth: number,
  language: Language,
): StructureNode[] {
  if (depth >= MAX_DEPTH) return [];
  const out: StructureNode[] = [];
  for (const child of namedChildren(node)) {
    out.push(...collect(child, depth + 1, language, node.type));
  }
  return out;
}

/** 变量声明：取 declarator 里的名字（`const a = 1, b = 2` 各一个节点）。 */
function variableNodes(
  node: SyntaxNode,
  depth: number,
  language: Language,
): StructureNode[] {
  const out: StructureNode[] = [];
  const declarators =
    node.type === "variable_declarator" ? [node] : namedChildren(node);
  for (const declarator of declarators) {
    if (declarator.type !== "variable_declarator") continue;
    const name = nameOf(declarator);
    if (name === undefined) continue;
    out.push({
      kind: "variable",
      name,
      range: rangeOf(declarator),
      children: childrenOf(declarator, depth, language),
    });
  }
  return out;
}

/** python 赋值语句：只收 `名字 = …` 的简单左值。 */
function pyAssignmentNodes(
  node: SyntaxNode,
  depth: number,
  language: Language,
): StructureNode[] {
  const left = fieldOf(node, "left");
  if (left === undefined || left.type !== "identifier") return [];
  return [
    {
      kind: "variable",
      name: left.text,
      range: rangeOf(node),
      children: childrenOf(node, depth, language),
    },
  ];
}

/** 声明节点归一；非声明节点回 `undefined`（由调用方继续下探）。 */
function declarationOf(
  node: SyntaxNode,
  depth: number,
  language: Language,
  parentType: string,
): StructureNode[] | undefined {
  if (language === "py") {
    if (node.type === "assignment")
      return pyAssignmentNodes(node, depth, language);
    const kind = PY_DECLARATIONS[node.type];
    if (kind === undefined) return undefined;
    const name = nameOf(node);
    // 类体内的函数归「方法」
    const resolved: DeclKind =
      kind === "function" && parentType === "class_definition"
        ? "method"
        : kind;
    return [
      {
        kind: resolved,
        ...(name === undefined ? {} : { name }),
        range: rangeOf(node),
        children: childrenOf(node, depth, language),
      },
    ];
  }
  if (
    node.type === "variable_declarator" ||
    node.type === "lexical_declaration" ||
    node.type === "variable_declaration"
  ) {
    return variableNodes(node, depth, language);
  }
  const kind = TS_DECLARATIONS[node.type];
  if (kind === undefined) return undefined;
  const name = nameOf(node);
  return [
    {
      kind,
      ...(name === undefined ? {} : { name }),
      range: rangeOf(node),
      children: childrenOf(node, depth, language),
    },
  ];
}

/** 递归收集：声明落节点，容器与语句继续下探，到上限停。 */
function collect(
  node: SyntaxNode,
  depth: number,
  language: Language,
  parentType: string,
): StructureNode[] {
  if (depth >= MAX_DEPTH) return [];
  const declaration = declarationOf(node, depth, language, parentType);
  if (declaration !== undefined) return declaration;
  const out: StructureNode[] = [];
  for (const child of namedChildren(node)) {
    // 中间容器（`block` / `class_body`）沿用外层声明语境，便于判定「类体内的函数 = 方法」
    out.push(...collect(child, depth + 1, language, parentType));
  }
  return out;
}

/**
 * 从语法树取符号树（ts / js / py）。
 *
 * 根节点是 `program` / `module`，其具名子节点按出现顺序给出；类与接口的子成员挂在
 * 对应声明下（类体内的函数归 `method`），其余声明平铺在根或所在容器下。
 */
export function symbolsStructure(
  tree: unknown,
  language: Language,
): readonly StructureNode[] {
  const root = syntaxRoot(tree);
  if (root === undefined) return [];
  if (language !== "ts" && language !== "js" && language !== "py") return [];
  const flat = collect(root, 0, language, "");
  return truncate(flat, MAX_SYMBOLS);
}

/** 截断到上限（保留先出现者，含其子节点计数）。 */
function truncate(
  nodes: readonly StructureNode[],
  limit: number,
): StructureNode[] {
  let count = 0;
  const walk = (list: readonly StructureNode[]): StructureNode[] => {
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
