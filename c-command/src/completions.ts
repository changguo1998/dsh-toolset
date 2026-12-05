/**
 * 补全投影。
 *
 * 职责：把命令目录里的声明投影成补全树（名称、说明、参数与子命令），并按前缀过滤：
 * 前缀按空白切段，第一段过滤命令名、后续段过滤子命令名；末段以 `-` 开头时按 `--name`
 * 前缀过滤该级参数。补全不依赖词法解析，桩期照常可用。
 * 边界：不做校验（spec.ts）、不做路由（route.ts）、不碰宿主（host.ts）。
 */

import type { CompletionNode, NormalizedCommand, ParamSpec } from "./spec.ts";

/** 声明节点投影为补全节点（递归、只读）。 */
export function projectCompletions(spec: NormalizedCommand): CompletionNode {
  return Object.freeze({
    name: spec.name,
    description: spec.description,
    params: spec.params,
    subcommands: Object.freeze(spec.subcommands.map(projectCompletions)),
  });
}

/** 按 `--name` 前缀过滤参数表；末段以 `-` 开头时用。 */
function filterFlags(
  params: readonly ParamSpec[],
  prefix: string,
): readonly ParamSpec[] {
  return Object.freeze(
    params.filter((param) => `--${param.name}`.startsWith(prefix)),
  );
}

/**
 * 前缀过滤：返回匹配子树的副本，未匹配节点不出现。
 *
 * 无前缀（或全空白）回全树；末段以 `-` 开头时返回该级节点并只留匹配的 `--` 参数。
 */
export function filterCompletions(
  roots: readonly CompletionNode[],
  prefix?: string,
): readonly CompletionNode[] {
  const text = (prefix ?? "").trim();
  if (text.length === 0) return roots;
  const words = text.split(/\s+/);
  const first = words[0] ?? "";
  let current = roots.filter((node) => node.name.startsWith(first));
  for (const word of words.slice(1)) {
    if (word.startsWith("-")) {
      return Object.freeze(
        current.map((node) =>
          Object.freeze({ ...node, params: filterFlags(node.params, word) }),
        ),
      );
    }
    current = current.flatMap((node) =>
      node.subcommands.filter((child) => child.name.startsWith(word)),
    );
  }
  return Object.freeze(current);
}
