# TUI 旧适配层清理（2026-12-13）

> 接取条目：**TUI: 控制器 `src/app/index.ts` 体积与旧适配层清理**（本次只做「旧适配层」这一半；控制器拆分仍待办）
> 状态：实现完成，待提交
> 层：模块级（`TUI`）

## 1. 现状与判据

旧代适配层（`createRealDshAdapter` 及其五面拆分）在新代已被 `adapter/host-*.ts`（16 个文件）取代，生产路径不再引用；残留部分只通过 `adapter/dsh.ts` 的公共导出桶被按类型引用。

复核后与 BACKLOG 原记有两处出入：

1. 原记 11 件里含 `session-ui-state.ts`，实测是**活代码**（`src/app/runtime/session-state.ts:10` 引类型，`src/app/index.ts:79-82` 引 `readSessionUiState` / `writeSessionUiState`），保留。
2. 真正的旧件是 11 个：`dsh.ts` 本身（旧工厂 + 导出桶）+ 10 个分面文件。

判据：TUI 全部用例通过；`src` 内不再有 `adapter/{dsh,dsh-events,dsh-session,dsh-panels,dsh-approval,context,contracts,perf,search-aggregate,tool-bootstrap,approval-tool-calls}.ts` 的引用；真机 TUI 启动与一轮对话行为不变。

## 2. 计划改动文件清单

删除（11 个，5049 行）：

- `TUI/src/app/adapter/dsh.ts`（474）
- `TUI/src/app/adapter/dsh-events.ts`（1285）
- `TUI/src/app/adapter/dsh-session.ts`（795）
- `TUI/src/app/adapter/dsh-panels.ts`（995）
- `TUI/src/app/adapter/dsh-approval.ts`（178）
- `TUI/src/app/adapter/context.ts`（212）
- `TUI/src/app/adapter/contracts.ts`（179）
- `TUI/src/app/adapter/perf.ts`（45）
- `TUI/src/app/adapter/search-aggregate.ts`（133）
- `TUI/src/app/adapter/tool-bootstrap.ts`（593）
- `TUI/src/app/adapter/approval-tool-calls.ts`（60）

删除用例（4 份，263 例 / 8770 行）：`tests/adapter.dsh.test.ts`（221 例）、`tests/tool-bootstrap.test.ts`（34 例）、`tests/adapter-steer.test.ts`（5 例）、`tests/agent-preset.test.ts`（3 例）。替代覆盖在 `tests/host-{events,approval,session,stream,question}.test.ts`。

改类型导入（16 处）：`src` 12 个文件（`state/types.ts`、`state/updates.ts`、`state/actions.ts`、`state/panels.ts`、`layout/title-bar.ts`、`layout/run-virt.ts`、`layout/content-rules.ts`、`components/{StatusColumn,JobsPanel,HistoryPanel,ApprovalPrompt,CommandListPanel}.ts`、`commands.ts`）与 3 个用例（`status-column.test.ts`、`status-column-equivalence.test.ts`、`status-wrap-strategy.test.ts`）+ `tests/fixtures/status-column-old.ts`，统一改指 `adapter/types.ts`。

## 3. 实现记录

1. 先把 16 处 `../adapter/dsh.ts` 的类型导入改到 `../adapter/types.ts`（该桶已覆盖 `TodoItemLike` / `QuestionItem` / `NoticeTone` / `ModelSelection` / `ModelSelectionLike` / `ModelCatalog` / `JobInfo` / `SessionInfo` / `ApprovalItem` / `CommandPanelKind` 等全部所需类型）。
2. 再删 11 个旧件；删除后 `tsc --noEmit` 若报残留即说明还有活引用，就地回查。
3. 删 4 份只测旧工厂的用例。
4. 同步 `TUI/docs/DESIGN.md` 与 `docs/PACKAGES.md` 中提到旧适配层的段落（改为 `adapter/host-*.ts` 口径）。

## 4. 测试与证据

| 编号 | 命令                       | 结果                                                                                                                                       |
| ---- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | `pnpm -C TUI run check`    | ✓ 删除后 `tsc --noEmit` 一次通过（说明类型导入改指 `adapter/types.ts` 后无残留引用）                                                       |
| 2    | `pnpm -C TUI run test`     | ✓ 1116 例全过（原 1379 例，随 4 份旧用例删除 263 例）                                                                                      |
| 3    | `pnpm run check` / `build` | ✓ 21 包全过                                                                                                                                |
| 4    | `pnpm run test`            | ✓ 各包全绿（TUI 1116）                                                                                                                     |
| 5    | `pnpm run check:docs`      | ✓ 97 篇现行 Markdown / 637 个 .ts（原 652，删掉 15 个 .ts），0 错 0 警；过程中修了 `TUI/tests/step.test.ts:259` 一处指向已删用例的注释路径 |
| 6    | 真机                       | ✓ 重启 TUI（同一临时 profile + 模型覆盖层）首帧正常，提交一句后回合起、`⇆1`、状态行 `ctx 16.7k(2%)•cache 53%`，回复正常                    |

## 5. 遗留

1. 控制器 `src/app/index.ts`（2602 行）按职责拆分仍未做，BACKLOG 条目保留该半句。
2. `tests/fixtures/status-column-old.ts` 作为旧渲染器冻结对照仍保留，仅改类型导入来源。
3. `docs/host/*` 里的历史升级记录仍引用 `adapter/dsh.ts` 的行号（那是升级当时的对照记录，属历史，不随本次改动回写）。
