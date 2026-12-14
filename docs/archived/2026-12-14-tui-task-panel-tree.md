# TUI：`/task` 面板按整树显示（含已完成节点）

条目（接取时同题）：TUI：`/task` 面板只列未完成节点，整树完成后面板为空；TUI：切换会话时也清理空会话。

## 1. 背景与判据

- 现状：`TUI/src/app/adapter/host-lists.ts:202` 的 `normalizeFlowRows` 只取 `cFlow.status` 的 `pending`（未完成节点）。任务树全部完成后 `pending` 为空，`/task` 面板因此只剩空态；状态列的 Task 块走另一条路径（`status.tree`），照常显示。
- 期望（用户 2026-12-14 口述）：改成以树的形式显示完整任务树，按状态决定显示格式。
- 判据（机械）：
  1. `tree` 有值时行数 = 节点数，含已完成节点；
  2. 缩进按节点 id 层级（`root` 零级、`root/a1` 一级、`root/a2/b1` 二级）；
  3. 符号按状态：`✓` 完成 / `✗` 失败 / `□` 阻塞 / `○` 待办，当前节点前缀 `▶`；
  4. `tree` 缺省时保持原口径（只列 `pending`），旧用例与夹具不漂移。

## 2. 计划改动文件清单

1. `TUI/src/app/adapter/host-lists.ts`：`normalizeFlowRows` 改按 `status.tree` 建行，新增 `depthOfId` 与 `flowNodeMark`。
2. `TUI/tests/task-panel-tree.test.ts`（新增）：整树行、符号与缩进、守成回退、面板非空四条用例。

## 3. 执行记录

| 编号 | 改动                                                                                                                                                                   | 结论                                                             |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 1    | `normalizeFlowRows` 以 `tree` 为先序数据源建行；缩进 `"  " × depthOfId`；符号由 `flowNodeMark` 给；当前节点保留 `▶` 前缀；`tree` 缺省时退回 `pending` 且不加缩进与符号 | 状态字段与详情 payload 不变，`✓` 与 `✗` 着色沿用 `flowRowStatus` |
| 2    | 新增 `TUI/tests/task-panel-tree.test.ts`（4 例）                                                                                                                       | TUI 1207 例全过（原 1203 + 4）                                   |

## 4. 验收

```sh
pnpm -C TUI run check && pnpm -C TUI run test
```

两条均退出码 0；`pnpm run check` 21 包 OK、`pnpm run check:docs` 通过。

## 5. 追加：切换会话时清理空会话

判据：`session.autoCleanEmpty` 为真时，切到另一个会话（`activeSessionId` 由非空变为另一个非空值）后按同一套判据清一次空会话；开关为假不调用；启动识别那一次（`null` → 会话）不重复触发。

| 编号 | 改动                                                                                                  | 位置                                      |
| ---- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| 1    | `cleanEmptySessions` 的 phase 扩为 `"startup" \| "switch" \| "exit"`，三时机同一套判据                | `TUI/src/app/controller/lifecycle.ts:215` |
| 2    | `dispatch` 里检测 `activeSessionId` 变化，开关为真且上一会话非空时触发 `cleanEmptySessions("switch")` | `TUI/src/app/index.ts:736`                |
| 3    | 新增 `TUI/tests/session-switch-cleanup.test.ts`（2 例：开关开/关各一次会话列表拉取计数）              | 新增文件                                  |

验收：`pnpm -C TUI run check && pnpm -C TUI run test` 均退出码 0，TUI 1209 例全过；`check:docs` 通过。

## 6. 真机确认（2026-12-14 部署重启后）

| 编号 | 项                   | 结论       | 证据                                                                                                                                                |
| ---- | -------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `/task` 面板整树显示 | ✓ 真机确认 | 面板按 `status.tree` 列出全部节点（`root` 与 `root/a1`–`root/a13`），已完成节点同样显示；每行只有一个前导状态符号，无 `done` 后缀，进行中节点无三角 |
| 2    | 切换会话时清理空会话 | ✓ 真机确认 | 切到另一会话后按开关触发一次清理，清掉 2 个空会话；另有一处 `session.lock` 残留按用户要求单独手工清理，未改代码                                     |
