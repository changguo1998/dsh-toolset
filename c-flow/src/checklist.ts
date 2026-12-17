/**
 * c-flow 任务清单的机械生成与保持位刷新。
 *
 * 职责: 由任务树机械拼装三段清单（当前节点目标 + 执行规划条目 + 未完成节点列表）, 并覆盖写
 *   `cMemory.memorize("c-flow", 清单)`; 没有树时写空串撤销保持位。
 * 边界: 不调模型、不读会话历史、不写存续键; 清单写入失败只告警, 不阻断推进
 *   （清单是提示, 不是判据 —— `c-flow/DESIGN.md` 第 6 节第 11 条）。
 * 口径: `c-flow/DESIGN.md` 第 4.1 节（同一棵树必得同一份文本）与第 4.2 节（刷新时机）。
 */

import type { Warner } from "./log.ts";
import type { FlowStore, FlowTree } from "./store.ts";
import { currentTaskOf, preorder, unfinished } from "./tree.ts";
import type { FlowNode } from "./types.ts";

/** 清单标题里的模式口径: 无模式名时写 `free`（自由分解）。 */
function modeLabel(tree: FlowTree): string {
  const mode = tree.meta.mode?.trim();
  return mode === undefined || mode.length === 0 ? "free" : mode;
}

/** 未完成节点的记号: `○` 未验收 / `△` 打回中 / `✗` 失败 / `□` 阻塞。 */
export function statusMark(node: FlowNode): string {
  switch (node.status) {
    case "failed":
      return "✗";
    case "blocked":
      return "□";
    case "done":
      return "✓";
    case "pending":
      return node.retries > 0 ? "△" : "○";
    default:
      return "○";
  }
}

/**
 * 节点推进顺序约束：一次只实施当前节点，验收通过并前移后再做下一节点。
 *
 * 常驻清单（保持位）与进入节点的提示共用同一文案，避免两处口径漂移；针对「当前节点未
 * 验收通过时并行实现后续批次」的流程问题（`docs/BACKLOG.md`「流程：c-flow 节点未验收
 * 通过时仍并行实现后续批次」）。
 */
export const NODE_ORDER_LINE =
  "推进顺序：一次只实施当前节点；当前节点验收通过并推进到下一节点后，再实施下一节点；不得提前实施后续节点；发现已越过节点时先停下按序补验收或回退，不得直接提交。";

/**
 * 拼装清单：只保留「当前任务」的描述（当前节点目标与执行规划），末尾附节点顺序约束。
 *
 * 口径（用户 2026-12-07）：保持位只放当步要做的事, 不下发完整任务树; 整棵树的进度由
 * `cFlow.status` 提供。拼装只依赖树与当前节点, 不依赖时间与计数器。
 */
export function buildChecklist(tree: FlowTree): string {
  const { meta, nodes } = tree;
  const ordered = preorder(nodes, meta.rootId);
  // 当前任务按树现算; 整树完成时回落到游标（保留末节点, 不清空）
  const current =
    currentTaskOf(nodes, meta.rootId) ??
    ordered.find((node) => node.id === meta.currentNodeId) ??
    ordered[0];
  const lines: string[] = [];
  lines.push(`当前任务（根 ${meta.rootId}，模式 ${modeLabel(tree)}）`);
  if (current === undefined) {
    lines.push("当前节点: 无（树为空）");
  } else {
    // 阶段名不进清单（用户 2026-12-14 裁定：模型不必知道阶段, 只按提示词干活）
    lines.push(`当前节点 ${current.id}: ${current.goal}`);
    if (current.plan.length === 0) {
      lines.push("执行规划: 无");
    } else {
      lines.push("执行规划:");
      current.plan.forEach((item, index) => {
        lines.push(`  ${index + 1}. ${item}`);
      });
    }
  }
  lines.push(NODE_ORDER_LINE);
  return lines.join("\n");
}

/**
 * 没有活跃工作的会话在保持位里放的一句提示（用户 2026-12-14 裁定）。
 *
 * 两种情形写它：从未建树（`tree === undefined`），以及活跃树已整棵完成（未完成清单为空,
 * 树仍留在 S 级但不占推进名额）。有活跃工作时保持位写任务清单本身。
 */
export const NO_TREE_CHECKLIST = "开始任务时优先建任务树";

/**
 * 拼装保持位正文：有活跃树写当前任务清单；无活跃树写 {@link NO_TREE_CHECKLIST}；
 * `notice` 非空时一并写入（停住 / 完成提示，下一用户回合模型可见）。
 *
 * 顺序：有活跃树时提示附在清单末尾；无活跃树（整树完成）时提示在前、`NO_TREE_CHECKLIST` 在后。
 */
export function composeChecklist(
  tree: FlowTree | undefined,
  notice?: string,
): string {
  const active =
    tree !== undefined && unfinished(tree.nodes, tree.meta.rootId).length > 0;
  const base =
    tree === undefined || !active ? NO_TREE_CHECKLIST : buildChecklist(tree);
  const extra = notice?.trim() ?? "";
  if (extra.length === 0) return base;
  return active ? `${base}\n\n${extra}` : `${extra}\n\n${base}`;
}

/**
 * 刷新保持位。
 *
 * 无活跃树（`tree === undefined` 或整树没有未完成节点）时写 {@link NO_TREE_CHECKLIST}
 * （该会话没有活跃工作, 提示先建树）; 否则写当前任务清单。`notice` 为停住 / 完成提示,
 * 追加进保持位（不再经一次性提示随推送消息送达）; 写入失败只告警一次。
 */
export async function refreshChecklist(
  store: FlowStore | undefined,
  tree: FlowTree | undefined,
  warner: Warner,
  notice?: string,
): Promise<void> {
  if (store === undefined) return;
  const text = composeChecklist(tree, notice);
  try {
    await store.memorizeChecklist(text);
  } catch (error) {
    warner.warnOnce(
      "checklist-write",
      `清单写入保持位失败（已忽略, 不影响推进）: ${String(error)}`,
    );
  }
}

/** 现读树后刷新一次（起根、展开、回滚这些「手上没有树副本」的时机用它）。 */
export async function refreshChecklistFor(
  store: FlowStore | undefined,
  sessionId: string | undefined,
  warner: Warner,
): Promise<void> {
  if (store === undefined) return;
  let tree: FlowTree | undefined;
  try {
    tree = await store.readTree(sessionId);
  } catch (error) {
    warner.warnOnce(
      "checklist-read",
      `读树刷新清单失败（已忽略）: ${String(error)}`,
    );
    return;
  }
  await refreshChecklist(store, tree, warner);
}
