// TUI/tests/jobs-panel.test.ts — /jobs 面板状态符号与着色（statusMark / buildJobsPanelBox）
//
// 口径：宿主 dsh-jobs 的终态枚举是 `killed`（`dsh-jobs/lib/types/view.d.ts`），与旧代写法
// `cancelled` / `canceled` 同处理——灰 `○`、不加删除线；running/stopping 黄 `●`、
// failed/error 红 `✗`、其余默认前景 `✓`。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildJobsPanelBox,
  statusMark,
} from "../src/app/components/JobsPanel.ts";
import type { StyledText } from "../src/app/layout/box.ts";
import type { JobInfo } from "../src/app/adapter/types.ts";

const job = (status: string): JobInfo => ({
  id: "j1",
  kind: "bash",
  label: "后台任务",
  status,
});

/** 面板第 index 条子行（0 = 标题行） */
function childRow(row: number): StyledText {
  const box = buildJobsPanelBox([job("killed")], 0, 4, 40);
  const child = box.children[row];
  assert.ok(child !== undefined && child.kind === "styled", "子行应为 styled");
  return child;
}

test("statusMark：killed 与 cancelled/canceled 同口径（灰 ○）", () => {
  for (const status of ["killed", "cancelled", "canceled"]) {
    assert.deepEqual(
      statusMark(status),
      { symbol: "○", color: "gray" },
      `${status} 应判为已取消`,
    );
  }
});

test("statusMark：running/stopping 黄 ●、failed/error 红 ✗、其余默认 ✓", () => {
  for (const status of ["running", "stopping"]) {
    assert.deepEqual(statusMark(status), { symbol: "●", color: "yellow" });
  }
  for (const status of ["failed", "error"]) {
    assert.deepEqual(statusMark(status), { symbol: "✗", color: "red" });
  }
  assert.deepEqual(statusMark("completed"), { symbol: "✓", color: undefined });
});

test("buildJobsPanelBox：killed 行灰显、不加删除线，状态词照常显示", () => {
  const row = childRow(1);
  const segment = row.segments[0];
  assert.ok(segment !== undefined);
  assert.match(segment.text, /killed/);
  assert.equal(segment.style?.fg, "gray");
  assert.equal(segment.style?.strike, undefined, "已取消不加删除线");
});
