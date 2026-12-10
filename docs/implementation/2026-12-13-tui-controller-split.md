# TUI 控制器拆分（2026-12-13）

> 接取条目：**TUI: 控制器 `src/app/index.ts` 体积与旧适配层清理**（旧适配层那一半已于 `bac4883b` 完成；本次做控制器拆分）
> 状态：第一步（面板层）完成；第二、三步待做
> 层：模块级（`TUI`）

## 1. 目标与判据

控制器 `src/app/index.ts` 原 2602 行，把「面板宿主出口 + 列表数据装载」整块搬出。判据：TUI 全部用例通过、`src` 内不再有被搬走逻辑的重复实现、真机 TUI 启动与面板命令行为不变。

## 2. 分步计划与文件清单

| 编号 | 步骤       | 搬出内容                                                                                                                                                                                                                                                                        | 新文件                            | 状态   |
| ---- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------ |
| 1    | 面板层     | `#localCommandHost` / `#questionPanelHost` / `#modelPanelHost` / `#statusPanelHost` / `#panelPageRows` / `#pageStatus` / `#listPanelHost` / `#enterListRow` / `#listServiceAvailable` / `#loadPanelRows` / `#historyPanelHost` / `#readHistoryRecords` / `#readHistoryMessages` | `src/app/controller/panels.ts`    | ✓ 完成 |
| 2    | 启动与退出 | `#start` / `#stop` / `#virtTick` / `#cleanEmptySessions` / `#syncCommandCatalog` / `#answerApproval` / `#closeApproval` / `#requestExit` / `#requestExitConfirm` / `#answerExitConfirm` / `#finishExit` / `#quitRestart`                                                        | `src/app/controller/lifecycle.ts` | 待做   |
| 3    | 会话恢复   | `#restoreSessionState` / `#restoreSessionModel` / `#restoreGoal` / `#applySessionModel` / `#replayResumedSession` / `#mergeModelSelection` / `#applyModelDisplay` / `#resetSessionDisplayFacts` / `#resolveUsageWindow`                                                         | `src/app/controller/restore.ts`   | 待做   |

搬出机制：控制器构造一个 `PanelDeps` 结构面（服务惰读 + 状态读取 + dispatch / notice / 动作回调），新模块的工厂函数只经该结构面工作，不 import App。

## 3. 第一步实现记录

1. 新增 `src/app/controller/panels.ts`（564 行）：`PanelServices`（17 个服务惰读）+ `PanelDeps`（控制器回调面）+ 10 个导出函数（各面板宿主出口、整页行数与状态列整页滚动、列表可用性判定与行装载、历史列表与消息读取）。
2. 控制器侧新增 `#panelDeps()` 一处，把 13 个方法改为一行委托；五个不再被引用的私有方法（`#panelPageRows` / `#enterListRow` / `#listServiceAvailable` / `#loadPanelRows` / `#readHistoryRecords`）随逻辑搬走后删除。
3. 控制器保留 `#runHostCommand`（它依赖 `#commands` 与在途请求集合，属装配面，不在面板层）。
4. 清掉随之无用的导入（`host-lists` 整块、`host-panels` 只剩 `asJobs`、`maxDescScrollFor`、`openListPicker` 等）与 `MEMORY_LEVELS` 常量。

行数：`index.ts` 2602 → 2263（−339），新增 `panels.ts` 564（含结构面定义）。

## 4. 测试与证据

| 编号 | 命令                    | 结果                                                                                                                                                       |
| ---- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `pnpm -C TUI run check` | ✓ 一次通过（无残留引用）                                                                                                                                   |
| 2    | `pnpm -C TUI run test`  | ✓ 1116 例全过                                                                                                                                              |
| 3    | `pnpm run build`        | ✓ 21 包                                                                                                                                                    |
| 4    | `pnpm run test`         | ✓ 各包全绿（TUI 1116）                                                                                                                                     |
| 5    | `pnpm run check:docs`   | ✓ 97 篇 / 638 个 .ts，0 错 0 警                                                                                                                            |
| 6    | 真机                    | ✓ 重启 TUI 首帧正常；`/jobs` 面板打开（提示行 `[↑/↓]选择 · [PgUp/PgDn]翻页 · [Enter]详情 · [Esc]关闭`）；提交一句后回合起、`⇆1`、`ctx 16.7k(2%)`、回复正常 |

## 5. 遗留

1. 第二、三步待做（启动与退出 333 行、会话恢复 280 行）；这两块要暴露可写状态（renderer / frameLoop / ticker / 各探针 / 句柄 / 在途集合），结构面比面板层大，需单独一步验证。
2. `#runHostCommand` 与 `#panelDeps` 留在控制器，属装配面。
