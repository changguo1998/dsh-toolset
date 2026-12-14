# c-flow / TUI：一个会话只留一个活跃树，`/task` 显示全部树并支持折叠

条目（接取时同题）：c-flow / TUI：一个会话只留一个活跃树，已完成树留在 S 级；`/task` 显示全部树并支持折叠。

## 1. 背景与判据

- 现状：一个会话只有一棵树（节点 id 以 `root` 为唯一根，`flow-meta` 单键）；`c_flow_run new` 在树存在时一律拒绝；`cFlow.status` 只回一棵 `tree`；`/task` 面板只显示这一棵。
- 用户裁定（2026-12-14）：S 级最多一个**活跃**树；已完成的树留在 S 级、数量不限、不搬 P 级；`/task` 显示全部树，含已完成的树。
- 交互口径（用户 2026-12-14）：面板支持节点折叠展开、空格切换，折叠后该节点所有子节点不再显示；活跃树默认展开，已完成的树与已完成节点默认折叠。
- 取值：1A 判据（根节点 `status === "done"` 视为已完成）、1A 根 id 递增、2B 显示形态（活跃树完整 + 已完成树树头 + 折叠）、3A 回执（新增 `trees`，`tree` 字段废弃）、面板关闭即重置折叠、空格仅对有子节点的行生效、提示行加说明。
- 判据（机械）：
  1. 活跃树根未完成时 `c_flow_run new` 报「已有活跃任务树（根 X，尚有 N 个未完成节点）」；
  2. 根已完成时起根成功，新根 id 为 `root2`、`root3`…；旧树的节点、阶段记录、日志原样保留；
  3. `cFlow.status` 回执 `trees` 活跃树在前、其余按建树时间倒序，每棵树带 `nodeCount` / `doneCount` / `nodes`；
  4. `/task` 面板：树头行 + 节点行；活跃树展开、已完成树与已完成节点默认折叠；空格切换折叠、折叠后子孙不再显示；提示行含「[空格]展开/折叠」。

## 2. 计划改动文件清单

1. `c-flow/src/ids.ts`：`isRootId` / `rootIdOf` / `nextRootId`，`depthOfId` 放宽到 `root` 家族。
2. `c-flow/src/store.ts`：`readTree` 按 `meta.rootId` 过滤节点；新增 `readTrees`（按根 id 分组的全部树）；删除 `clearTree`。
3. `c-flow/src/tree.ts`：`buildNode` 支持指定根 id；新增 `activeTreeOf`。
4. `c-flow/src/types.ts`：新增 `FlowTreeStatus`，`FlowStatus` 改 `trees`（去掉 `rootId` / `tree` / `allDone`）。
5. `c-flow/src/index.ts`：`startRoot` 走递增根 id 并保留旧树；`statusOf` 组装 `trees`；工具面回执改 `trees`。
6. `c-flow/src/commands.ts`：`task` / `goal` / `rollback` 视图改取活跃树，`task` 文本追加已完成树摘要。
7. `TUI/src/app/adapter/host-lists.ts`：`normalizeFlowRows` 消费 `trees`，出树头行与带折叠键的节点行；旧形状回执走兼容分支。
8. `TUI/src/app/adapter/types/agent.ts`、`state/types.ts`、`state/actions.ts`、`state/reducer-panel.ts`、`state/panel-fold.ts`（新增）：折叠键、默认折叠集合、可见行计算、`command-panel-fold`。
9. `TUI/src/app/components/CommandListPanel.ts`：只渲染可见行并画 `▽` / `▷`。
10. `TUI/src/app/runtime/list-panels.ts`、`layout/hints.ts`：空格键分派与提示行。
11. `TUI/src/app/runtime/status-column.ts`：Task / Todo 取活跃树（旧形状兼容）。
12. 用例：`c-flow/tests/active-tree.test.ts`（重写）、`TUI/tests/task-panel-fold.test.ts`（新增）与既有断言迁移。
13. 文档：`docs/BACKLOG.md`、本文件、`docs/new-generation/PACKAGES.md` 第 15 节、`IMPLEMENTATION.md` 5.15 第 11 条。

## 3. 执行记录

| 编号 | 改动                                                                                                                                    | 结论                                  |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| 1    | 根 id 家族与递增分配：`root` → `root2` → `root3`；`depthOfId` 接受 `root<N>` 前缀                                                       | 旧数据（`root`）不受影响              |
| 2    | `readTree` 只交活跃树节点；`readTrees` 按根 id 分组返回全部树                                                                           | 起根时旧树零改动                      |
| 3    | 起根：活跃树根未完成报错（含未完成数）；根已完成则递增根 id 建新树，阶段/日志序号接着旧树游标走                                         | 旧树节点、阶段、日志全部保留          |
| 4    | `FlowStatus` 改 `trees`：每棵给 `rootId` / `goal` / `status` / `active` / `createdAt` / `nodeCount` / `doneCount` / `nodes`；活跃树在前 | 顶层 `tree`、`rootId`、`allDone` 移除 |
| 5    | `/task` 面板：树头行（`▽` 展开 / `▷` 折叠 + `完成数/总数`）与节点行（折叠键 `node:<id>`，父键指父节点或树头）                           | 折叠后子孙不显示                      |
| 6    | 空白键：`handleListPanelKey` 增 `space` → `command-panel-fold`；无子行的行不响应；面板关闭即重置（`collapsed` 随面板状态清空）          | 提示行加「[空格]展开/折叠」           |
| 7    | 状态列 Task / Todo 改取 `trees` 的活跃树；旧形状（只有 `tree`）保留兼容分支                                                             | 1219 例 TUI 全过                      |

## 4. 验收

```sh
pnpm -C c-flow run test    # 186 例全过
pnpm -C TUI run test       # 1219 例全过
pnpm run check             # 21 包 OK
pnpm run build             # 21 包 OK
pnpm run check:docs        # 通过
```

真机确认（待用户执行）：安装重启后 `/task` 应列出两棵树（`root` 已完成、`root2` 活跃），已完成树默认折叠、活跃树展开；空格键可切换折叠；`c_flow_run new` 在活跃树未完成时被拒。

真机确认（2026-12-14，安装副本 16:02:58 与 16:09:05）：

| 编号 | 步骤             | 证据                                                                                                                                                                                         |
| ---- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 已完成树下起新树 | 树 `root` 全部 `done` 时 `c_flow_run new` 返回新根 `root2`、`loop.state = "paused"`；旧树未被删除（S 级 `flow-node` 2 条、`flow-log` 3 条、`flow-stage` 1 条）                               |
| 2    | 回执改 `trees`   | `c_flow_status` 依次回 `root2`（活跃、`pending`、1 节点）与 `root`（`done`、非活跃、1 节点），顶层无 `tree` / `rootId` / `allDone`；`stages` / `logs` 只回活跃树那部分                       |
| 3    | 活跃树判定       | 活跃树根未完成时再起根被拒，回「已有活跃任务树（根 root2，尚有 1 个未完成节点）」                                                                                                            |
| 4    | 面板折叠         | `/task` 打开可见两行树头（`▽` 活跃 / `▷` 已完成），已完成树的节点默认隐藏；空格键切换折叠（首版曾因 `key.name` 实为 `" "` 不生效，已在 `list-panels.ts` 同时匹配 `" "`，用户确认修复后正常） |
| 5    | 灰字             | 已完成的树头与节点显示灰色，活跃树保持默认色（用户确认「没有问题」）                                                                                                                         |
