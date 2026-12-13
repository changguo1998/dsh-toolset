# TUI 会话切换与新建加守门，并收紧句柄口径（2026-12-12）

> 接取条目：`docs/BACKLOG.md`「TUI：会话切换与新建加守门，并收紧句柄口径」
> 状态：关闭（2026-12-13 关闭；关闭结论见第 7 节）
> 层：项目级（`TUI`）

## 1. 目标与判据

用户 2026-12-12 要求：切到某个会话时关掉其他会话；某个会话正在进行任务时不允许切换。四条口径由用户同轮裁定：

| 编号 | 事项             | 裁定                                                                 |
| ---- | ---------------- | -------------------------------------------------------------------- |
| 1    | 忙的判据         | 1a：只取宿主运行态（`App.#busy()`），不掺 c-flow / c-push 的推进状态 |
| 2    | 「关掉其他会话」 | 2a：只在本 TUI 范围内保证至多一个活句柄，并释放残留；跨窗口不做      |
| 3    | 拒绝时的表现     | 3a：一行提示行，不进面板错误阶段                                     |
| 4    | 适用入口         | 4b：切换持久化会话与新建会话（`/new`）都受拦                         |

判据：

1. 会话在跑时，`resumeHostSession` 与 `createHostSession` 都抛 `SessionSwitchBusyError`，不调宿主 `resume` / `create`，不动句柄。
2. 切换/新建成功时「先取新句柄、采纳后再释放旧句柄」；失败时不释放旧句柄。
3. 面板切换被拒时出一行提示行并退回列表（不留 `resuming` 阶段）。
4. `pnpm -C TUI run check` / `pnpm run test:tui` 通过，既有用例不退化。

## 2. 调研

1. 切换原实现：先 `disposeHandle(旧句柄)` 再 `agents.resume`（`TUI/src/app/controller/session-switch.ts:56-73`），resume 失败会直接丢掉当前会话。
2. 新建原实现同形（`session-switch.ts:75-92`）。
3. 忙判据现成：`App.#busy()` = `agentStatus !== "idle"` 或 `inputStatus === "running"` 或压缩中（`TUI/src/app/index.ts:957-963`）。
4. 拒绝的用户可见出口：面板 `resumeToSession` 的 catch 走 `history-resume-error`（面板内错误阶段），非提示行；`/new` 的 catch 已是提示行（`TUI/src/app/runtime/history-panel.ts:296-330`、`:377-393`）。
5. 层间约束：`runtime/` 不引 `controller/`（现无先例），故忙错在 `controller/panels.ts` 捕获并转成提示行 + `false`。

## 3. 计划改动文件清单

| 编号 | 文件                                       | 改动                                                                     |
| ---- | ------------------------------------------ | ------------------------------------------------------------------------ |
| 1    | `TUI/src/app/controller/session-switch.ts` | 增 `SessionSwitchBusyError` 与 `busy` 判据；两个入口改「先取新后释放旧」 |
| 2    | `TUI/src/app/controller/panels.ts`         | `resumeTo` 捕获忙错 → 提示行 + 返回 `false`                              |
| 3    | `TUI/src/app/runtime/history-panel.ts`     | `resumeTo` 返回 `boolean`；`false` 时退回列表                            |
| 4    | `TUI/src/app/index.ts`                     | `#sessionSwitchDeps()` 注入 `busy`                                       |
| 5    | `TUI/tests/session-switch-guard.test.ts`   | 新增 5 条用例                                                            |
| 6    | `docs/BACKLOG.md`                          | 登记条目并标〔进行中〕                                                   |

## 4. 实现记录

| 编号 | 任务           | 落地位置                                                                                                                       | 结论                 |
| ---- | -------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| 1    | 守门与句柄顺序 | `session-switch.ts`：`assertIdle` + `SessionSwitchBusyError`；resume/create 改「先取新句柄、采纳后释放旧句柄」，失败释放新句柄 | ✓ 用例 5 条通过      |
| 2    | 面板接线       | `panels.ts` 的 `resumeTo` 捕获忙错出提示行回 `false`；`history-panel.ts` 收到 `false` 发 `history-open` 退回列表               | ✓ 类型检查通过       |
| 3    | 注入忙判据     | `index.ts` 的 `#sessionSwitchDeps()` 加 `busy: () => this.#busy()`                                                             | ✓ 与排队判据同一来源 |

## 5. 验证

| 编号 | 范围 | 命令                                                                                             | 结果       |
| ---- | ---- | ------------------------------------------------------------------------------------------------ | ---------- |
| 1    | TUI  | `pnpm -C TUI run check`                                                                          | ✓ 退出码 0 |
| 2    | TUI  | `pnpm -C TUI exec node --experimental-transform-types --test tests/session-switch-guard.test.ts` | ✓ 5 条通过 |
| 3    | 项目 | `pnpm run test:tui` / `pnpm run check` / `pnpm run build` / `pnpm run test`                      | 见第 6 节  |
| 4    | 人工 | 会话跑任务时按 `/session` 选另一个会话、执行 `/new`                                              | 待人工确认 |

## 6. 遗留

1. 人工真机确认未做：需在会话跑任务时尝试切换与 `/new`，确认只出一行提示行、面板退回列表、会话不丢。
2. 跨窗口会话无法由本 TUI 关闭（宿主 `AgentHandle.dispose` 只归创建者），按 2a 裁定不做；若将来要跨进程关闭，属宿主侧新增释放面。
3. 本条目的关闭清理与归档待提交确认后执行。

## 7. 关闭结论（2026-12-13）

用户 2026-12-13 确认无问题，条目关闭。收尾复跑四个用例文件（`session-switch-guard`、`host-alias-report`、`session-alias-status`、`c-sync/tests/alias-naming`）合计 `tests 22 / pass 22 / fail 0`，退出码 0。遗留第 2、3 条按原口径保留（跨窗口关闭不做；本条目的关闭清理已完成）。
