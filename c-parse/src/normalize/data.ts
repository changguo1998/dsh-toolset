/**
 * normalize/data.ts — 数据树（json / yaml）。
 *
 * 职责：从 json / yaml 语法树取键路径与数组项，组装成规范化树：对象给 `object` 节点
 * （子节点带键名与键路径），数组给 `array` 节点（子节点带下标），标量给 `scalar` 节点与值。
 *
 * 边界：只做结构与键路径归一，不做 schema 校验、不解析锚点 / 别名语义、不展开合并键。
 */

import type { StructureNode } from "../index.ts";
import {
  fieldOf,
  namedChildren,
  rangeOf,
  syntaxRoot,
  type SyntaxNode,
} from "./syntax.ts";

/** 递归深度上限（防御病态输入）。 */
const MAX_DEPTH = 200;

/** 数据树节点上限（超出截断，由服务面置 `truncated`）。 */
const MAX_NODES = 5000;

/** 单值包裹节点：语义由内层决定，直接下探。 */
const WRAPPERS = new Set([
  "document",
  "stream",
  "block_node",
  "flow_node",
  "flow_pair",
  "plain_scalar",
]);

/** 取标量文本：JSON 字符串去掉外层引号，其余原样。 */
function scalarText(node: SyntaxNode): string {
  const text = node.text.trim();
  const quoted = /^"(.*)"$/s.exec(text);
  return quoted === null ? text : (quoted[1] ?? "");
}

/** 键名文本：JSON 键带引号，去掉外层引号。 */
function keyText(node: SyntaxNode): string {
  return scalarText(node);
}

/** 剥掉单值包裹节点，取语义节点。 */
function unwrap(node: SyntaxNode): SyntaxNode {
  let current = node;
  while (WRAPPERS.has(current.type)) {
    const inner = namedChildren(current)[0];
    if (inner === undefined) return current;
    current = inner;
  }
  return current;
}

/** 取映射节点的键值对（json 的 pair / yaml 的 block_mapping_pair）。 */
function pairsOf(
  node: SyntaxNode,
): Array<{ key: string; value: SyntaxNode; range: SyntaxNode }> {
  const out: Array<{ key: string; value: SyntaxNode; range: SyntaxNode }> = [];
  for (const child of namedChildren(node)) {
    if (child.type !== "pair" && child.type !== "block_mapping_pair") continue;
    const keyNode = fieldOf(child, "key");
    const valueNode = fieldOf(child, "value");
    if (keyNode === undefined) continue;
    out.push({
      key: keyText(keyNode),
      value: valueNode ?? child,
      range: child,
    });
  }
  return out;
}

/** 取序列节点的项（json 的 array 子节点 / yaml 的 block_sequence_item）。 */
function itemsOf(node: SyntaxNode): SyntaxNode[] {
  if (node.type === "block_sequence") {
    return namedChildren(node)
      .filter((child) => child.type === "block_sequence_item")
      .map(
        (child) => fieldOf(child, "value") ?? namedChildren(child)[0] ?? child,
      );
  }
  return namedChildren(node);
}

/** 组装节点：对象 / 数组 / 标量三分支，键路径按 `.` 与 `[下标]` 拼接。 */
function buildNode(
  node: SyntaxNode,
  name: string | undefined,
  path: string,
  depth: number,
): StructureNode {
  const target = unwrap(node);
  const range = rangeOf(node);
  if (depth >= MAX_DEPTH) {
    return {
      kind: "scalar",
      ...(name === undefined ? {} : { name }),
      value: target.text.trim(),
      range,
      children: [],
    };
  }
  if (
    target.type === "object" ||
    target.type === "block_mapping" ||
    target.type === "flow_mapping"
  ) {
    const children = pairsOf(target).map((pair) =>
      buildNode(
        pair.value,
        pair.key,
        path === "" ? pair.key : `${path}.${pair.key}`,
        depth + 1,
      ),
    );
    return {
      kind: "object",
      ...(name === undefined ? {} : { name }),
      ...(path === "" ? {} : { path }),
      range,
      children,
    };
  }
  if (
    target.type === "array" ||
    target.type === "block_sequence" ||
    target.type === "flow_sequence"
  ) {
    const children = itemsOf(target).map((item, index) =>
      buildNode(item, String(index), `${path}[${index}]`, depth + 1),
    );
    return {
      kind: "array",
      ...(name === undefined ? {} : { name }),
      ...(path === "" ? {} : { path }),
      range,
      children,
    };
  }
  return {
    kind: "scalar",
    ...(name === undefined ? {} : { name }),
    ...(path === "" ? {} : { path }),
    value: scalarText(target),
    range,
    children: [],
  };
}

/**
 * 从语法树取数据树（json / yaml）。
 *
 * 根节点是文档包裹，取其内层语义节点；对象子节点以键名为 `name`、键路径为 `path`，
 * 数组子节点以下标为 `name`、路径写作 `path[下标]`。
 */
export function dataStructure(tree: unknown): readonly StructureNode[] {
  const root = syntaxRoot(tree);
  if (root === undefined) return [];
  const [value] = namedChildren(root);
  if (value === undefined) return [];
  const built = buildNode(value, undefined, "", 0);
  return truncate([built], MAX_NODES);
}

/** 截断到上限（保留先出现者）。 */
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
