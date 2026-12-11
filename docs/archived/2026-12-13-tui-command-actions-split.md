# TUI 控制器命令动作组搬出（2026-12-13）

> 接取条目：`docs/BACKLOG.md`「TUI: 控制器命令动作组搬出」
> 状态：已关闭（2026-12-13，真机确认通过）
> 层：模块级（`TUI`）

## 1. 目标与判据

把控制器 `TUI/src/app/index.ts` 里「命令动作组」的实现搬进 `TUI/src/app/controller/` 新模块，控制器只留装配与起停。判据：`index.ts` 降到约 1700 行以下；TUI 全部用例通过；`pnpm run build` / `check` 21 包通过；真机 `/init`、`/copy`、`/model`、`/rename`、`/permission`、`/policy`、`/theme`、`/clear`、`/detect-char-width`、Tab 补全与 ↑↓ 候选移动行为不变。

## 2. 调研

1. 现状：`index.ts` 1913 行；`controller/` 已有四模块 `panels.ts`（582）/ `lifecycle.ts`（342）/ `restore.ts`（311）/ `session-switch.ts`（93），统一口径是「导出函数 + `XxxDeps` 结构面，控制器里留一行委托」（见 `docs/implementation/2026-12-13-tui-controller-split.md` §2）。
2. 待搬方法及行范围（含注释与空行）：`#copyLastReply` 1555-1567、`#sendInitPrompt` 1568-1583、`#reprobeCharWidth` 1584-1611、`#selectModelSpec` 1612-1645、`#stopPanelKeepalive` 1646-1655、`#renameSession` 1656-1672、`#openPermissionPanel` 1673-1690、`#applyPolicy` 1691-1711、`#forwardHostCommand` 1712-1736、`#applyTheme` 1737-1746、`#clearTranscript` 1747-1754、`#acceptCompletion` 1755-1761、`#moveCompletion` 1762-1767，合计 213 行。
3. 这些方法只依赖四类东西：控制器私有状态（`#state` / `#sections` / `#panelKeepalive` / `#inflight`）、动作出口（`dispatch` / `#notice` / `#warnOnce` / `refresh` / `submit` / `#renderer`）、服务惰读（`#agent` / `#llm` / `#agentDefaultModel` / `#sessionTitle` / `#permissionPresets` / `#approvalService` / `#commands`）、以及 `#runHostCommand`（`#forwardHostCommand` 1713 与提交面 875 两处调用）。
4. 被 `PanelDeps`（`controller/panels.ts:118-145`）与按键面（`index.ts:1065-1066`）当回调使用；`#stopPanelKeepalive` 另在 1444 与 1834 两处调用。搬出后这些回调可直接指向新模块的动作对象，不必再经控制器同名方法。
5. `#localCommandHost`（1465-1467）只有三行，包装 `localCommandHost(this.#panelDeps())`，属面板层出口，不属本条目。

## 3. 决策项（待用户确认）

决策项 1：新模块的文件与粒度

- (a) 单文件 `TUI/src/app/controller/command-actions.ts`，全部 13 个动作 + `CommandDeps` 结构面收在一起
- 选定 **(a)**（推荐）。理由：与既有四模块同形，一次搬完不产生跨模块互调；动作之间共享同一批依赖（`#agent` / `#state` / `#notice`）。

决策项 2：`#runHostCommand` 是否一起搬

- (a) 一起搬（`#forwardHostCommand` 与提交面 `runHost` 都经新模块调用）
- 选定 **(a)**（推荐）。理由：`#runHostCommand`（1471-1501，31 行）与 `#forwardHostCommand` 是同一件事的两半，`#inflight` 与 `#commands` 也能随 `CommandDeps` 一次交代；前一步「留在控制器」的理由是它依赖 `#commands` 与在途集合，搬出后该理由消失，且行数目标需要它。

决策项 3：控制器是否保留同名一行委托

- (a) 不保留：控制器只新增一个 `#actions` 字段与 `#commandDeps()` 构造器，调用点改为 `this.#actions.xxx()`
- (b) 保留一行委托：与前三步风格一致，但行数只能降到约 1750
- 选定 **(a)**（推荐）。理由：条目判据是 `index.ts` 约 1700 行以下；委托层会吃掉约 50 行，且该层没有其他调用者需要稳定名字。

## 4. 计划改动文件清单

| 编号 | 文件                                                | 改动                                                                                                  |
| ---- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1    | `TUI/src/app/controller/command-actions.ts`（新增） | `CommandServices` + `CommandDeps` 结构面，导出 `createCommandActions()`，实现 13 个动作与宿主命令派发 |
| 2    | `TUI/src/app/index.ts`                              | 删去上述方法的实现，新增 `#actions` 字段与 `#commandDeps()`；`#panelDeps` 与按键面回调改指 `#actions` |
| 3    | `TUI/tests/`（视需要）                              | 现有用例应继续通过；若某用例直接构造控制器私有面，则补一层公开面用例                                  |
| 4    | `docs/BACKLOG.md`、本文件                           | 条目标〔进行中〕（已完成）、实现记录与验证证据                                                        |

明确不做：不动面板层、生命周期层、恢复层、会话切换层的既有实现与调用口径；不改任何命令行为与文案；不拆 `#localCommandHost`、`#questionPanelHost` 等面板出口（属 `panels.ts` 已定边界）。

## 5. 实现记录

1. 新增 `TUI/src/app/controller/command-actions.ts`（386 行）：`CommandServices`（7 项服务惰读）+ `CommandDeps`（状态读写、`dispatch` / `notice` / `warnOnce` / `refresh` / `submit` / `size` / `setTheme` / 宽度探针 / `inflight`）+ `CommandActions`（15 个动作）与工厂 `createCommandActions()`。动作实现逐字沿用搬出前正文，只把 `this.#x` 换成结构面调用。
2. 保鲜定时句柄随动作组搬入新模块（模块内 `keepalive` 变量），对外补 `trackPanelKeepalive()`；控制器 `#panelKeepalive` 字段删除，`#stop` 与面板层改为经 `#actions` 调用。
3. `TUI/src/app/index.ts`：新增 `readonly #actions` 字段与 `#commandDeps()` 构造器（构造函数里建一次）；删除 13 个动作方法与 `#runHostCommand` 正文；四个调用点（slash 派发 `runHost`、按键面补全两项、面板层十个回调、`#stop`）改指 `#actions`，不保留同名委托。
4. 清掉搬走后无用的导入：`node:fs` / `node:path`、`host-command` 整块、`host-title`、`host-policy`、`host-model` 的 `readModelCatalog` / `selectAgentModel`、`commands.ts` 三项、`modelLabel`、`joinedLastTextBySource`、markdown 的 `resetWidthProbeTries` / `widthOverrideCodePoints`、`runtime/completion.ts` 的 `acceptCompletion` / `moveCompletionFocus`、`status-panel` 的 `permissionStatusPanel`。
5. 行数：`index.ts` 1913 → 1679（−234，达成「约 1700 行以下」判据）；新模块 386 行；`controller/` 五模块合计 1694 行。

## 6. 测试与证据

| 编号 | 命令                    | 结果                                            |
| ---- | ----------------------- | ----------------------------------------------- |
| 1    | `pnpm -C TUI run check` | ✓ 退出码 0（`tsc --noEmit` 无输出）             |
| 2    | `pnpm -C TUI run test`  | ✓ `pass 1160 fail 0`（改前 1160，行为等价重构） |
| 3    | `pnpm run check`        | ✓ 21 包全 OK                                    |
| 4    | `pnpm run build`        | ✓ 21 包全 OK（TUI 2242 ms）                     |
| 5    | `pnpm run check:docs`   | ✓ 97 篇 / 654 个 .ts，0 错 0 警                 |

行为判据：动作正文逐字未改，仅调用面由 `this.#x` 换成 `CommandDeps`；`pass 1160 fail 0` 说明命令面与补全面用例无退化。

## 7. 遗留

1. 真机确认（2026-12-13）：重装 `fff` profile 后逐条过命令——`/copy` 先确认通过，其余（`/theme`、`/clear`、`/model <spec>`、`/rename`、`/policy`、`/permission`、`/detect-char-width`、`/init`、Tab 补全与 ↑↓ 候选移动、`/jobs` 面板按 `r` 重拉）用户回复全部通过。
2. 控制器余下的装配面：构造函数与字段、`#start` / `#stop`、`#panelDeps()` 等构造器、按键与提交入口、会话切换与新建，约 1680 行；条目判据已达成，是否继续拆分另议。
3. 关闭记录：`docs/BACKLOG.md` §1 第 32 行，§2 条目移除，本文件移入 `docs/archived/`。
