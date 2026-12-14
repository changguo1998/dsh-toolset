// TUI/src/app/state/panel-fold.ts — 共享列表面板的折叠计算（纯函数）
//
// 多树面板（`/task`）的行带折叠键：树头行与节点行各有一个 `foldKey`，节点行用
// `foldParent` 指向父节点或树头行。任一祖先被折叠时该行不再显示；折叠状态存在
// `commandPanel.collapsed`（打开面板时按行的 `foldDefault` 生成，关闭即失效）。

import type { CommandPanelRow } from "../adapter/types.ts";

/** 一行是否因祖先折叠而隐藏（按行顺序扫描, 父行恒在子行之前）。 */
export function visiblePanelIndexes(
  rows: readonly CommandPanelRow[],
  collapsed: readonly string[] | undefined,
): number[] {
  if (collapsed === undefined || collapsed.length === 0) {
    return rows.map((_, index) => index);
  }
  const folded = new Set<string>();
  const hidden = new Set<string>();
  const visible: number[] = [];
  rows.forEach((row, index) => {
    const parent = row.foldParent;
    const parentHidden =
      parent !== undefined && (hidden.has(parent) || folded.has(parent));
    const key = row.foldKey;
    if (parentHidden && key !== undefined) hidden.add(key);
    if (parentHidden) return;
    visible.push(index);
    if (key !== undefined && collapsed.includes(key)) folded.add(key);
  });
  return visible;
}

/** 面板打开时的默认折叠集合（行上标了 `foldDefault` 且可折叠的）。 */
export function defaultCollapsedOf(rows: readonly CommandPanelRow[]): string[] {
  const out: string[] = [];
  for (const row of rows) {
    if (row.foldDefault !== true) continue;
    if (row.foldable !== true) continue;
    const key = row.foldKey;
    if (key !== undefined && !out.includes(key)) out.push(key);
  }
  return out;
}
