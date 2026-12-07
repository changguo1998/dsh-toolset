/**
 * c-flow 树操作: 建节点、展开、先序 / 后序、未完成列表、后继集合与当前节点前移。
 *
 * 职责: 纯函数式的树维护 —— 节点声明归一、同父顺序、先序遍历、后序位置、未完成列表、
 *   回滚用的后继集合、「沿后序取下一个可验收节点」的当前节点前移, 以及元数据游标推进。
 * 边界: 不读不写存续键（在 `c-flow/src/store.ts`）、不跑验收（在 `c-flow/src/accept.ts`）;
 *   输入输出都是值, 不改实参。
 * 口径: 后序验收与容器节点见 `c-flow/PLAN.md` 第 8 节第 12 至 13 条 —— 容器节点
 *   （`container: true`）要等子节点全部 `done` 之后才可验收; 验收与推进顺序取后序,
 *   即子节点先于父节点。
 */

import { ROOT_NODE_ID, childIdFor } from "./ids.ts";
import type {
  FlowAcceptKind,
  FlowBackend,
  FlowMeta,
  FlowNode,
  FlowNodeSpec,
  FlowNodeStage,
  FlowNodeStatus,
  FlowStageDecl,
} from "./types.ts";

/** 阶段声明的节点归属（只读属性缺省为假）。 */
export function toNodeStage(decl: FlowStageDecl): FlowNodeStage {
  return {
    name: decl.name,
    order: decl.order,
    readonly: decl.readonly === true,
  };
}

/** 验收方式归一: 显式声明优先, 缺省按「有命令即 mechanical, 无命令即 skipped」。 */
export function resolveAcceptKind(spec: FlowNodeSpec): FlowAcceptKind {
  if (
    spec.acceptKind === "mechanical" ||
    spec.acceptKind === "semantic" ||
    spec.acceptKind === "skipped"
  ) {
    return spec.acceptKind;
  }
  const command = spec.acceptCommand?.trim() ?? "";
  return command.length > 0 ? "mechanical" : "skipped";
}

/** 执行后端归一: 缺省 `{ kind: "command" }`（无事可做, 直接进验收）。 */
export function resolveBackend(spec: FlowNodeSpec): FlowBackend {
  const backend = spec.backend;
  if (backend === undefined) return { kind: "command" };
  const kind =
    backend.kind === "subagent" || backend.kind === "workflow"
      ? backend.kind
      : "command";
  const script = backend.script?.trim() ?? "";
  const prompt = backend.prompt?.trim() ?? "";
  return {
    kind,
    ...(script.length === 0 ? {} : { script }),
    ...(prompt.length === 0 ? {} : { prompt }),
  };
}

/** 校验节点声明的必填字段; 不合规即抛明示例外。 */
export function assertNodeSpec(spec: unknown, index: number): FlowNodeSpec {
  if (spec === null || typeof spec !== "object") {
    throw new TypeError(`c-flow: 节点列表第 ${index + 1} 项不是对象`);
  }
  const record = spec as Record<string, unknown>;
  const goal = record["goal"];
  if (typeof goal !== "string" || goal.trim().length === 0) {
    throw new TypeError(`c-flow: 节点列表第 ${index + 1} 项缺少非空 goal`);
  }
  const plan = record["plan"];
  if (plan !== undefined && !Array.isArray(plan)) {
    throw new TypeError(`c-flow: 节点 ${goal} 的 plan 必须是字符串数组`);
  }
  if (
    Array.isArray(plan) &&
    plan.some((item) => typeof item !== "string" || item.trim().length === 0)
  ) {
    throw new TypeError(`c-flow: 节点 ${goal} 的 plan 条目必须是非空字符串`);
  }
  for (const key of ["acceptCommand", "acceptCriteria"]) {
    const value = record[key];
    if (value !== undefined && typeof value !== "string") {
      throw new TypeError(`c-flow: 节点 ${goal} 的 ${key} 必须是字符串`);
    }
  }
  const acceptKind = record["acceptKind"];
  if (
    acceptKind !== undefined &&
    acceptKind !== "mechanical" &&
    acceptKind !== "semantic" &&
    acceptKind !== "skipped"
  ) {
    throw new TypeError(
      `c-flow: 节点 ${goal} 的 acceptKind 不合法（收到 ${String(acceptKind)}）`,
    );
  }
  const container = record["container"];
  if (container !== undefined && typeof container !== "boolean") {
    throw new TypeError(`c-flow: 节点 ${goal} 的 container 必须是布尔值`);
  }
  const backend = record["backend"];
  if (backend !== undefined) {
    if (backend === null || typeof backend !== "object") {
      throw new TypeError(`c-flow: 节点 ${goal} 的 backend 必须是对象`);
    }
    const kind = (backend as Record<string, unknown>)["kind"];
    if (kind !== "command" && kind !== "subagent" && kind !== "workflow") {
      throw new TypeError(
        `c-flow: 节点 ${goal} 的 backend.kind 不合法（收到 ${String(kind)}）`,
      );
    }
  }
  return spec as FlowNodeSpec;
}

/** 建一个节点（同父顺序由调用方给, id 由父 id 与顺序推出）。 */
export function buildNode(
  spec: FlowNodeSpec,
  parentId: string | null,
  order: number,
  createdAt: number,
): FlowNode {
  const goal = spec.goal.trim();
  const plan = (spec.plan ?? []).map((item) => item.trim());
  const acceptCommand = spec.acceptCommand?.trim();
  const acceptCriteria = spec.acceptCriteria?.trim();
  return {
    id: parentId === null ? ROOT_NODE_ID : childIdFor(parentId, order),
    parentId,
    order,
    goal,
    plan,
    ...(acceptCommand === undefined || acceptCommand.length === 0
      ? {}
      : { acceptCommand }),
    ...(acceptCriteria === undefined || acceptCriteria.length === 0
      ? {}
      : { acceptCriteria }),
    acceptKind: resolveAcceptKind(spec),
    ...(spec.container === true ? { container: true } : {}),
    backend: resolveBackend(spec),
    ...(spec.stage === undefined ? {} : { stage: spec.stage }),
    status: "pending",
    retries: 0,
    createdAt,
  };
}

/** 按 id 找节点。 */
export function findNode(
  nodes: readonly FlowNode[],
  id: string,
): FlowNode | undefined {
  return nodes.find((node) => node.id === id);
}

/** 根节点（父 id 为 `null` 的第一个节点）。 */
export function rootNode(nodes: readonly FlowNode[]): FlowNode | undefined {
  return nodes.find((node) => node.parentId === null);
}

/** 同父的子节点（按同父顺序升序）。 */
export function childrenOf(
  nodes: readonly FlowNode[],
  parentId: string,
): readonly FlowNode[] {
  return nodes
    .filter((node) => node.parentId === parentId)
    .sort((left, right) => left.order - right.order);
}

/** 同父的最大顺序（无子节点回 0）。 */
export function maxChildOrder(
  nodes: readonly FlowNode[],
  parentId: string | null,
): number {
  let max = 0;
  for (const node of nodes) {
    if (node.parentId === parentId && node.order > max) max = node.order;
  }
  return max;
}

/** 先序遍历（根在前, 子节点按同父顺序递归）。 */
export function preorder(
  nodes: readonly FlowNode[],
  rootId: string,
): readonly FlowNode[] {
  const ordered: FlowNode[] = [];
  const walk = (id: string): void => {
    const node = findNode(nodes, id);
    if (node === undefined) return;
    ordered.push(node);
    for (const child of childrenOf(nodes, id)) walk(child.id);
  };
  walk(rootId);
  return ordered;
}

/**
 * 未完成节点列表（沿先序取状态非 `done` 的节点）。
 *
 * `failed` 与 `blocked` 也在列表里: 它们是需要人介入的停点, 从清单里消失会让模型以为已完成。
 * 未完成 = 状态非 `done`, 与 `container` 无关（容器节点自身状态同样按验收结果改）。
 */
export function unfinished(
  nodes: readonly FlowNode[],
  rootId: string,
): readonly FlowNode[] {
  return preorder(nodes, rootId).filter((node) => node.status !== "done");
}

/** 后序遍历（子节点在前、父节点在后; 同父按顺序递归）。 */
export function postorder(
  nodes: readonly FlowNode[],
  rootId: string,
): readonly FlowNode[] {
  const ordered: FlowNode[] = [];
  const walk = (id: string): void => {
    for (const child of childrenOf(nodes, id)) walk(child.id);
    const node = findNode(nodes, id);
    if (node !== undefined) ordered.push(node);
  };
  walk(rootId);
  return ordered;
}

/**
 * 是否可验收: 自身 `pending`, 且不受「容器」约束。
 *
 * 不可验收只两种情形: 状态非 `pending`; 或 `container: true` 且仍有未完成子节点
 * （子节点状态非 `done`）。容器节点没有子节点时按「子节点已全部 `done`」处理, 即可验收。
 */
export function isAcceptable(
  node: FlowNode,
  nodes: readonly FlowNode[],
): boolean {
  if (node.status !== "pending") return false;
  if (node.container !== true) return true;
  return childrenOf(nodes, node.id).every((child) => child.status === "done");
}

/**
 * 沿后序取 `currentId` 之后的下一个可验收节点; 其后没有则回绕到最靠前的可验收节点。
 *
 * 回绕是后序验收的必要一环: 容器父节点在子节点全部 `done` 后变为可验收, 而它的后序位置
 * 在子节点之后、在前一个兄弟节点之前, 所以「当前节点之后」常取不到、需回到后序头部。
 * 取不到（树里没有可验收节点）即整树推进完成或停住。
 */
export function nextAcceptableAfter(
  nodes: readonly FlowNode[],
  rootId: string,
  currentId: string,
): FlowNode | undefined {
  const positions = new Map<string, number>();
  postorder(nodes, rootId).forEach((node, index) => {
    positions.set(node.id, index);
  });
  const candidates = preorder(nodes, rootId)
    .filter((node) => isAcceptable(node, nodes))
    .sort(
      (left, right) =>
        (positions.get(left.id) ?? 0) - (positions.get(right.id) ?? 0),
    );
  if (candidates.length === 0) return undefined;
  const current = positions.get(currentId);
  if (current !== undefined) {
    for (const node of candidates) {
      const position = positions.get(node.id) ?? -1;
      if (position > current) return node;
    }
  }
  return candidates[0];
}

/**
 * 后继集合（回滚用）: 先序在目标节点之后的全部节点。
 *
 * 覆盖「子孙」与「其后同级」以及后者的子孙; 目标节点本身不在集合里。
 */
export function successorsOf(
  nodes: readonly FlowNode[],
  rootId: string,
  targetId: string,
): readonly FlowNode[] {
  const ordered = preorder(nodes, rootId);
  const index = ordered.findIndex((node) => node.id === targetId);
  if (index < 0) return [];
  return ordered.slice(index + 1);
}

/** 改写一个节点的状态与重试计数（其余字段原样）。 */
export function withStatus(
  node: FlowNode,
  status: FlowNodeStatus,
  retries = node.retries,
): FlowNode {
  return { ...node, status, retries };
}

/** 改写一个节点的重试计数（状态不动）。 */
export function withRetries(node: FlowNode, retries: number): FlowNode {
  return { ...node, retries };
}

/**
 * 当前节点前移: 沿后序取下一个可验收节点; 取不到时保留最后一个节点（整树完成或停住）。
 *
 * 返回只改 `currentNodeId` 的元数据（节点状态由调用方先写）。
 */
export function advanceCurrent(
  meta: FlowMeta,
  nodes: readonly FlowNode[],
): FlowMeta {
  const next = nextAcceptableAfter(nodes, meta.rootId, meta.currentNodeId);
  return next === undefined ? meta : { ...meta, currentNodeId: next.id };
}

/** 目标节点回滚后的元数据: 当前节点置回目标, 三个游标不动。 */
export function rollbackMeta(meta: FlowMeta, targetId: string): FlowMeta {
  return { ...meta, currentNodeId: targetId };
}

/** 树的未完成节点是否为空（全部 `done`）。 */
export function isTreeComplete(
  nodes: readonly FlowNode[],
  rootId: string,
): boolean {
  return unfinished(nodes, rootId).length === 0;
}
