/**
 * c-flow 树操作: 建节点、展开、先序、未完成列表、后继集合与当前节点前移。
 *
 * 职责: 纯函数式的树维护 —— 节点声明归一、同父顺序、先序遍历、未完成列表、回滚用的后继集合、
 *   「沿先序取下一个 `pending`」的当前节点前移, 以及元数据游标推进。
 * 边界: 不读不写存续键（在 `c-flow/src/store.ts`）、不跑验收（在 `c-flow/src/accept.ts`）;
 *   输入输出都是值, 不改实参。
 * 口径: `c-flow/DESIGN.md` 第 2.1 节（单根树、叶子与中间节点都可验收）与第 4.1 节（先序）。
 */

import { nodeIdForSeq } from "./ids.ts";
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

/** 建节点的游标（时刻与下一个节点序号）。 */
export interface BuildCursor {
  /** 建节点时刻（Unix 毫秒）。 */
  readonly createdAt: number;
  /** 下一个节点序号（1 已给根占用）。 */
  readonly nextNodeSeq: number;
}

/** 建一个节点后的结果: 节点与推进后的游标。 */
export interface BuiltNode {
  /** 新节点。 */
  readonly node: FlowNode;
  /** 推进后的游标。 */
  readonly cursor: BuildCursor;
}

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

/** 建一个节点（不判断同父顺序, 由调用方给）。 */
export function buildNode(
  spec: FlowNodeSpec,
  parentId: string | null,
  order: number,
  cursor: BuildCursor,
): BuiltNode {
  const goal = spec.goal.trim();
  const plan = (spec.plan ?? []).map((item) => item.trim());
  const acceptCommand = spec.acceptCommand?.trim();
  const acceptCriteria = spec.acceptCriteria?.trim();
  const node: FlowNode = {
    id: nodeIdForSeq(cursor.nextNodeSeq),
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
    backend: resolveBackend(spec),
    ...(spec.stage === undefined ? {} : { stage: spec.stage }),
    status: "pending",
    retries: 0,
    createdAt: cursor.createdAt,
  };
  return { node, cursor: { ...cursor, nextNodeSeq: cursor.nextNodeSeq + 1 } };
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
 */
export function unfinished(
  nodes: readonly FlowNode[],
  rootId: string,
): readonly FlowNode[] {
  return preorder(nodes, rootId).filter((node) => node.status !== "done");
}

/** 沿先序取 `currentId` 之后的第一个 `pending` 节点; 取不到即整树推进完成。 */
export function nextPendingAfter(
  nodes: readonly FlowNode[],
  rootId: string,
  currentId: string,
): FlowNode | undefined {
  const ordered = preorder(nodes, rootId);
  const index = ordered.findIndex((node) => node.id === currentId);
  const start = index < 0 ? 0 : index + 1;
  for (let cursor = start; cursor < ordered.length; cursor += 1) {
    const node = ordered[cursor];
    if (node !== undefined && node.status === "pending") return node;
  }
  return undefined;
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
 * 当前节点前移: 沿先序取下一个 `pending`; 取不到时保留最后一个节点并把 `done` 标出来。
 *
 * 返回只改 `currentNodeId` 的元数据（节点状态由调用方先写）。
 */
export function advanceCurrent(
  meta: FlowMeta,
  nodes: readonly FlowNode[],
): FlowMeta {
  const next = nextPendingAfter(nodes, meta.rootId, meta.currentNodeId);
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
