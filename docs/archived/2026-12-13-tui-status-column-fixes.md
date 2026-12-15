# TUI 状态列五块接线修复（2026-12-13）

> 接取条目：`docs/BACKLOG.md` §1「TUI：状态列显示的信息需要更新（五块接线审计：6 处确定缺陷、7 项待验证）」
> 状态：关闭（对应条目已于 2026-12-14 由审计缺口条目关闭；2026-12-15 归档整理）
> 层：项目级（`TUI`）

> 归档说明（2026-12-15）：对应条目 53 已由 `docs/archived/2026-12-14-audit-gap-fixes.md` 关闭并登记完成索引第 72 行；本文件遗留 1 的六项待验证口径已在当轮逐项定稿（三项修掉、三项保留现状）。

## 1. 目标与判据

修掉五块接线审计里仍未修的 5 处确定缺陷（①③④⑤⑥），并对 7 项待验证逐条定口径、补守成用例。

判据：

1. ①：无树会话不再显示上一会话的 Task / Todo 内容；会话切换即清空 `statusExtras`。
2. `subagent/start` 与 `subagent/end` 有订阅，子代理状态变化即刷新 Agents 块与 `/agents` 面板，不再只靠 1 秒节拍。
3. Agents 行在宿主面有数据时填 `work` / `tps` / `diagnostic`，`components/StatusColumn.ts` 三个分支可达。
4. 会话切换/恢复时按 seq 全量回放 `goal/change` 并透传 `roundsStarted`，历史 goal 与 `n/999` 进度不丢。
5. Jobs 面板把宿主枚举 `killed` 认作已取消（灰、不加删除线），与 `cancelled/canceled` 同口径。
6. `pnpm -C TUI run check` / `pnpm run test:tui` / `pnpm run check` / `pnpm run build` / `pnpm run test` / `pnpm run check:docs` 全绿。

## 2. 调研（只读，2026-12-13）

| 编号 | 缺陷                                        | 现状与证据                                                                                                                                                                                                                                                                              |
| ---- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ①    | Task 跨会话残留                             | `TUI/src/app/runtime/status-column.ts:243-245` 读失败（无树按抛错表达）直接 `return`，注释写明「保持既有快照」；`statusExtras` 仅在读到成功时写入（`state/reducer-view.ts:93`），`controller/restore.ts` 无清空逻辑                                                                     |
| ②    | 标题栏 flow-track 残留绿                    | ✓ 已修：同一抛错分支先 `options.applyTaskTarget?.("none")`（`status-column.ts:244`），提交 `8f666189`                                                                                                                                                                                   |
| ③    | Agents 即时刷新是死码                       | 归一化分支在 `adapter/host-events.ts:589-592`，但 `main.ts:320-360` 只订阅 `session/event`、`agent/assistant-stream`、`agent/status`、`goal/activation-changed`、`approval/request`、`question/request` 等，无 `subagent/start` 与 `subagent/end`                                       |
| ④    | Agents 行不填 `work` / `tps` / `diagnostic` | `adapter/host-subagents.ts:75-81` 只写 `id` / `label` / `status` / `alias`；旧代在 `1.0.0:TUI/src/app/adapter/dsh-panels.ts` 用 `lastToolBySession` 与 `rateBySession` 填 `work` / `tps`，诊断条目单独填 `diagnostic`；新代无这两个 map（只有当前会话的 `state.usage` / `usageTotals`） |
| ⑤    | Goal 切换只回填末条、缺 `roundsStarted`     | `adapter/host-history.ts:235` 按事件逐条处理但 `restore.ts:209-232` 的 `restoreGoal` 只取快照 `replace`；全仓无 `roundsStarted` 引用；旧代 `1.0.0:TUI/src/app/adapter/dsh-session.ts:327-355` 按 seq 回放**全部** `goal/change` 并透传 `roundsStarted`                                  |
| ⑥    | Jobs 的 `killed` 未识别                     | `components/JobsPanel.ts:92` 仍只判 `"cancelled" \|\| "canceled"`；宿主枚举 `dsh-jobs/lib/types/view.d.ts:15` 是 `killed`                                                                                                                                                               |

## 3. 决策项（待用户确认）

### 3.1 五处缺陷的修法（在下建议，可直接采纳）

1. ①：读失败时「保留旧快照」只对**同一会话**成立；会话切换时显式派发一次空 extras（`{ todo: undefined }` 或等价清空 action），与 `setSystemStatus` 的显式写口径一致。
2. ③：在 `main.ts` 增订 `subagent/start` 与 `subagent/end`，转成既有的 `{ type: "subagent-activity" }`（归一化分支已在，不必改 `host-events.ts`）。
3. ④：数据面取舍见 3.2 第 1 条。
4. ⑤：`restoreGoal` 改为按 seq 回放全部 `goal/change`（`clear` 走 clear 分支），并透传 `roundsStarted`；末条 `todo/write` 仍 latest-wins。
5. ⑥：`JobsPanel` 的判定补 `killed`，与 `cancelled/canceled` 同处理。

### 3.2 两项需要用户裁定的口径

1. Agents 行 `work` / `tps` / `diagnostic` 的数据来源，二选一：
   - 甲：接宿主工具与用量事件，在 TUI 内建 `lastToolBySession` / `rateBySession`（旧代口径，改动多：`main.ts` 订阅 + `state/types.ts` 两个 map + 切换清理 + 用例）。
   - 乙：不建这两张表，删掉 `StatusColumn.ts:643-665` 里不可达的工作摘要与 tps 闪烁分支，只保留状态符号（改动小，但丢掉旧代的两条显示）。
2. Agents 块「会话驻留」语义：宿主 `activity:"running"` 表示会话驻留而非正在干活，空闲驻留子代理会长期黄闪。三选一：
   - 甲：按 `activity` 上色但「驻留且无活动」降为灰 ○、不闪。
   - 乙：仍按现状闪，接受误读。
   - 丙：只在有 `tps` 样本时闪（依赖 3.2 第 1 条选甲）。

### 3.3 其余六项待验证的口径（在下建议）

1. Agents 块头：显示「运行中数/直接子代总数」，非 `n/n` 恒等。
2. Agents 非数组回执：视同读失败，保留旧快照，不误清空。
3. Jobs `total`：取当次回执条数，不累加。
4. extras 与 agents 两条探测链拆开，各自单飞，互不拖累。
5. 状态列隐藏时不探测（整拍跳过）。
6. `statusColumnScroll` 切会话复位为 0。

## 4. 计划改动文件清单

| 编号 | 文件                                                  | 改动                                                              |
| ---- | ----------------------------------------------------- | ----------------------------------------------------------------- |
| 1    | `TUI/src/app/runtime/status-column.ts`                | ① 会话切换清 extras、待验证 4/5/6（拆探测链、隐藏跳过、滚动复位） |
| 2    | `TUI/src/app/controller/restore.ts`                   | ① 切换清 extras；⑤ 全量 goal 回放 + `roundsStarted`               |
| 3    | `TUI/src/app/adapter/host-history.ts`                 | ⑤ `goal/change` 字段透传                                          |
| 4    | `TUI/src/main.ts`                                     | ③ 订 `subagent/start` 与 `subagent/end`                           |
| 5    | `TUI/src/app/adapter/host-subagents.ts`               | ④ 依 3.2 第 1 条落地                                              |
| 6    | `TUI/src/app/components/JobsPanel.ts`                 | ⑥ `killed` 映射                                                   |
| 7    | `TUI/src/app/state/types.ts`、`state/reducer-view.ts` | ① extras 清空 action；④ 选甲时加两张 map                          |
| 8    | `TUI/tests/*`                                         | 每处缺陷与每项口径的守成用例                                      |
| 9    | `docs/BACKLOG.md`                                     | 条目标「进行中」，关闭时移除                                      |

## 4.1 用户裁定（2026-12-13）

1. 3.2 第 1 条取**甲**：接宿主工具与用量事件，在 TUI 内建会话级样本（`lastTool` / `rate`），修 `work` / `tps` 的不可达分支。
2. 3.2 第 2 条取**乙**：Agents 行维持现状按 `activity` 上色并闪烁（接受「会话驻留被读成在跑」的误读）。
3. 3.3 六项待验证口径未裁定，本轮先不实现，留在条目里。

## 5. 实现记录

| 编号 | 任务                                     | 落地位置                                                                                                                                                                                                                                   | 结论                                                      |
| ---- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| 1    | ① 会话切换清空 Task / Todo 快照          | `TUI/src/app/runtime/status-column.ts`：`readExtrasOnce` 开头按 `lastSessionId` 判会话变化，变了先 `applyExtras(undefined)`；同会话读失败仍保留旧快照                                                                                      | ✓ 用例 `TUI/tests/status-column-activity.test.ts` 第 1 条 |
| 2    | ③ 订阅 `subagent/start` / `subagent/end` | `TUI/src/main.ts` 增两条 `onHostEvent`，转 `App.onSubagentActivity()`（`TUI/src/app/index.ts` 新增公开方法，内部 `#columnProbe.tick()`）                                                                                                   | ✓ `pnpm -C TUI run check` 通过                            |
| 3    | ④ Agents 行填 `work` / `tps`（甲）       | `TUI/src/app/adapter/host-subagents.ts`：`agentRowsOf` 增可选 `activity` 参数；`status-column.ts` 内建 `lastTool` / `rate` 两张会话样本表并新增 `noteToolCall` / `noteUsage`；`index.ts` 的 `applyEvent` 在 `tool-call` / `usage` 时喂样本 | ✓ 用例第 2、3 条                                          |
| 4    | ⑤ Goal 全量回放 + `roundsStarted`        | 见下（委派 `goal-jobs-fix` 子代理并行实施）                                                                                                                                                                                                | 待汇总                                                    |
| 5    | ⑥ Jobs 的 `killed`                       | 同上                                                                                                                                                                                                                                       | 待汇总                                                    |

## 6. 验证

| 编号 | 范围     | 命令                    | 结果                                                                                             |
| ---- | -------- | ----------------------- | ------------------------------------------------------------------------------------------------ |
| 1    | TUI 类型 | `pnpm -C TUI run check` | ✓ 退出码 0                                                                                       |
| 2    | TUI 测试 | `pnpm -C TUI run test`  | ✓ `pass 1185` / `fail 0`（基线 1180，新增 5 条：状态列活动样本 3、jobs 面板 3，扣 1 条改写合并） |
| 3    | 项目检查 | `pnpm run check`        | ✓ 21 个包全部 OK                                                                                 |
| 4    | 项目构建 | `pnpm run build`        | ✓ 21 个包全部 OK                                                                                 |
| 5    | 项目测试 | `pnpm run test`         | ✓ 21 个包 `fail 0`（TUI 1185）                                                                   |
| 6    | 文档     | `pnpm run check:docs`   | ✓ 97 篇现行 Markdown / 664 个 `.ts`，0 错 0 警                                                   |

## 7. 遗留

1. （关闭时更新）3.3 的六项待验证口径已由 `docs/archived/2026-12-14-audit-gap-fixes.md` 逐项定稿（Agents 非数组回执、状态列隐藏跳过、`statusColumnScroll` 切会话复位三项修掉；其余三项保留现状），对应条目 53 已关闭（完成索引第 72 行）。
2. 实施中发现、不在本条范围：`adapter/host-history.ts:215` 的 `plan/mode` 折叠只认字符串，而事件契约是 `{ active: boolean }`，布尔的 plan 模式回填不到（现 `TUI/src/app/adapter/host-history.ts:290` 附近）；`adapter/host-events.ts:493-501` 的 `goal/change` clear 分支丢掉 `clearedAt`（现 `TUI/src/app/adapter/host-events.ts:663` 附近）。两处未改，需要时另立条目。
3. `StatusColumn.ts` 的 `diagnostic` 分支仍不可达：状态列既有的「只留存活且非诊断」口径未变，`work` / `tps` 两个分支已可达。

## 8. 验收命令

```sh
pnpm -C TUI run check
pnpm run test:tui
pnpm run check
pnpm run build
pnpm run test
pnpm run check:docs
```

## 9. 收尾

1. 对应条目「TUI：状态列显示的信息需要更新（五块接线审计：6 处确定缺陷、7 项待验证）」已由 `docs/archived/2026-12-14-audit-gap-fixes.md` 接续关闭（完成索引第 72 行）；本文件 §7 遗留 2、3 保留为未处理的记录项，本次未改代码。
2. 归档：本文件由 `docs/implementation/` 移入 `docs/archived/`（2026-12-15）。
3. 历史记录：本文件第 3 节「决策项（待用户确认）」与第 4.1 节裁定为当时过程记录，最终口径以 2026-12-14 追踪文档为准。
