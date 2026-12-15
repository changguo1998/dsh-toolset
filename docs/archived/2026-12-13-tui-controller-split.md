# TUI 控制器拆分（2026-12-13）

> 接取条目：**TUI: 控制器 `src/app/index.ts` 体积与旧适配层清理**（旧适配层那一半已于 `bac4883b` 完成；本次做控制器拆分）
> 状态：关闭（四步完成：面板层 / 启动与退出 / 会话恢复 / 会话切换与新建；2026-12-15 归档整理）
> 层：模块级（`TUI`）

> 归档说明（2026-12-15）：条目已在 2026-12-13 关闭（`af153e55` 同步回写 `TUI/docs/DESIGN.md`）；后续「命令动作组搬出」另立条目并已完成（`docs/archived/2026-12-13-tui-command-actions-split.md`，完成索引第 45 行）。

## 1. 目标与判据

控制器 `src/app/index.ts` 原 2602 行，把「面板宿主出口 + 列表数据装载」整块搬出。判据：TUI 全部用例通过、`src` 内不再有被搬走逻辑的重复实现、真机 TUI 启动与面板命令行为不变。

## 2. 分步计划与文件清单

| 编号 | 步骤       | 搬出内容                                                                                                                                                                                                                                                                        | 新文件                            | 状态                                                                                           |
| ---- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------- |
| 1    | 面板层     | `#localCommandHost` / `#questionPanelHost` / `#modelPanelHost` / `#statusPanelHost` / `#panelPageRows` / `#pageStatus` / `#listPanelHost` / `#enterListRow` / `#listServiceAvailable` / `#loadPanelRows` / `#historyPanelHost` / `#readHistoryRecords` / `#readHistoryMessages` | `src/app/controller/panels.ts`    | ✓ 完成                                                                                         |
| 2    | 启动与退出 | `#virtTick` / `#syncCommandCatalog` / `#cleanEmptySessions` / `#answerApproval` / `#closeApproval` / `#requestExit` / `#requestExitConfirm` / `#answerExitConfirm` / `#finishExit` / `#quitRestart`                                                                             | `src/app/controller/lifecycle.ts` | ✓ 完成（`#start` / `#stop` 留在控制器：直接接 renderer / frameLoop / 探针 / 定时器，属装配面） |
| 3    | 会话恢复   | `#restoreSessionState` / `#restoreSessionModel` / `#restoreGoal` / `#applySessionModel` / `#replayResumedSession` / `#mergeModelSelection` / `#applyModelDisplay` / `#resetSessionDisplayFacts` / `#resolveUsageWindow` / `restoreSessionTitle`                                 | `src/app/controller/restore.ts`   | ✓ 完成                                                                                         |

搬出机制：控制器构造一个 `PanelDeps` 结构面（服务惰读 + 状态读取 + dispatch / notice / 动作回调），新模块的工厂函数只经该结构面工作，不 import App。

| 4 | 会话切换与新建 | `#adoptHandle` / `#resumeHostSession` / `#createHostSession` | `src/app/controller/session-switch.ts` | ✓ 完成（真机 `/new` 建出新会话） |

## 3. 第一步实现记录

1. 新增 `src/app/controller/panels.ts`（564 行）：`PanelServices`（17 个服务惰读）+ `PanelDeps`（控制器回调面）+ 10 个导出函数（各面板宿主出口、整页行数与状态列整页滚动、列表可用性判定与行装载、历史列表与消息读取）。
2. 控制器侧新增 `#panelDeps()` 一处，把 13 个方法改为一行委托；五个不再被引用的私有方法（`#panelPageRows` / `#enterListRow` / `#listServiceAvailable` / `#loadPanelRows` / `#readHistoryRecords`）随逻辑搬走后删除。
3. 控制器保留 `#runHostCommand`（它依赖 `#commands` 与在途请求集合，属装配面，不在面板层）。
4. 清掉随之无用的导入（`host-lists` 整块、`host-panels` 只剩 `asJobs`、`maxDescScrollFor`、`openListPicker` 等）与 `MEMORY_LEVELS` 常量。

行数：`index.ts` 2602 → 2263（−339），新增 `panels.ts` 564（含结构面定义）。

## 3.1 第二步实现记录

1. 新增 `src/app/controller/lifecycle.ts`（298 行）：`LifecycleDeps` 结构面 + 10 个导出函数（运行中闪烁一拍、命令目录同步、启动/退出阶段空会话清理、审批答复与取消、Ctrl+C 双击 → 退出确认面板、退出确认答案、退出流程、重启交接）。
2. 控制器侧新增 `#lifecycleDeps()` 一处；10 个方法改一行委托；`#finishExit` 因只剩 `answerExitConfirm` 内部调用而随逻辑搬走。
3. `#start` / `#stop` 明确留在控制器：它们直接接 `renderer` / `frameLoop` / 各探针 / 定时器 / `#unsubscribe`，属装配面（与第一步 `#runHostCommand` 同口径）。
4. 清掉随之无用的导入（`exit-guards` 六个常量只剩 `canExitOnCtrlD` 与 `CTRL_C_DOUBLE_MS`、`deleteSessionDir`、`startupCleanableIds`、`SessionInfo`、`CommandCandidate`）。

行数：`index.ts` 2263 → 2103（再 −160），新增 `lifecycle.ts` 298。

## 3.2 第三步实现记录

1. 新增 `src/app/controller/restore.ts`（308 行）：`RestoreDeps` 结构面 + 11 个导出函数（快照回填、模型选择合并、模型段显示刷新、会话显示事实清理、启动状态回填、goal 快照回填、模型兜底、历史重放、标题补读、上下文窗口解析）。
2. 事件一律回灌控制器 `applyEvent`（保持单一入口，不绕过 bridge）；`mergeModelSelection` 做成纯函数（只读 `AppState`）。
3. 控制器加 `#restoreDeps()`；10 个方法改委托，`#restoreGoal` / `#applySessionModel` 只剩内部调用而随逻辑搬走。

行数：`index.ts` 2103 → 1918（第三步 −185；三步累计 2602 → 1918，−684），三个新模块共 1185 行（含结构面定义）。

## 4. 测试与证据

| 编号 | 命令                      | 结果                                                                                   |
| ---- | ------------------------- | -------------------------------------------------------------------------------------- |
| 1    | `pnpm -C TUI run check`   | ✓ 三步各一次通过（无残留引用）                                                         |
| 2    | `pnpm -C TUI run test`    | ✓ 1116 例全过（三步各自复跑）                                                          |
| 3    | `pnpm run build` / `test` | ✓ 21 包 / 各包全绿                                                                     |
| 4    | `pnpm run check:docs`     | ✓ 97 篇 / 640 个 .ts，0 错 0 警                                                        |
| 5    | 真机（第一步）            | ✓ 首帧正常、`/jobs` 面板打开、一轮对话正常                                             |
| 6    | 真机（第二步）            | ✓ 连按两次 Ctrl+C 出现「再按一次 Ctrl+C 退出」并弹出退出确认面板，`Esc` 取消后留在 TUI |
| 7    | 真机（第三步）            | ✓ `-c` 恢复：状态行模型段直接回填 `tg/ds41f:low`、标题回填、既有消息重放进回合区       |

## 5. 遗留

1. （关闭时更新）控制器剩下的装配面：构造函数与字段、`#start` / `#stop`、`#runHostCommand`、三个 deps 构造器、按键与提交入口等；原写的「后续可再拆命令动作与会话切换两块」已由后续条目与第 4 步覆盖（命令动作组 `docs/archived/2026-12-13-tui-command-actions-split.md`；会话切换与新建见第 4 步 `43c96e42`），`index.ts` 现 1786 行，不再拆。
2. 恢复重放会把注入过的 `system-reminder` 原文一并上屏（改动前同口径，本次未动）。

## 6. 收尾

1. 接取条目「TUI: 控制器 `src/app/index.ts` 体积与旧适配层清理」已完成并关闭（`af153e55`）；旧适配层删除见 `bac4883b`，控制器四步见本文件第 2、3、3.1、3.2 节与第 4 步记录。
2. 文档回写：`TUI/docs/DESIGN.md` 与 `docs/PACKAGES.md` 的控制器模块清单由后续条目同步（本次归档整理一并核对）。
3. 归档：本文件由 `docs/implementation/` 移入 `docs/archived/`（2026-12-15）；完成索引未单列本条（条目关闭记录见 `af153e55`）。
4. 遗留：第 5 节第 2 条保留记录，未改代码。
