# 会话侧补上 `cSync.report`，状态行恢复 `@别名`（2026-12-12）

> 接取条目：`docs/BACKLOG.md`「TUI：会话侧漏了 `cSync.report`，状态行 `@别名` 永不出现」
> 状态：关闭（2026-12-13 关闭；关闭结论见第 7 节）
> 层：项目级（`TUI`）

## 1. 目标与判据

用户反馈：旧版状态行会显示会话别名（`@别名`），新版本没有。要求按既有设计补上。

判据：

1. 会话建立（启动即恢复 / 切换 / 新建）后，TUI 经 `cSync.report(自身会话 id)` 上报一次，别名表出现该会话条目。
2. 状态行环境组末尾出现 `@<别名>`（渲染与读取链路本来就有）。
3. 缺 `cSync` 面、`report` 抛错时静默跳过，不影响启动与切换。
4. `pnpm -C TUI run check` / `pnpm run test:tui` 通过，既有用例不退化。

## 2. 调研

1. 渲染与读取都在：`TUI/src/app/layout/status-line.ts:231-262` 出 `@别名` 段，`TUI/src/app/index.ts` 的 `#refreshSessionAlias` 每拍读 `cSync.aliasList()` 找本会话条目（值变化才落状态）。
2. 设计口径：`docs/new-generation/IMPLEMENTATION.md:534`「会话启动后经 `cSync.report` 上报自身 id，本层分配别名并写 Redis」；`PACKAGES.md:65` 同口径；`IMPLEMENTATION.md:673` 规定 c-spawn 拉起的会话同样由会话自身上报。
3. 旧代做法：`session-channel` 在会话出现时自动分配别名（`1.0.0:session-channel/src/service.ts:421-513` 的 `#autoAlias`，词名 + 4 位 hex，故历史别名是 `ui-llama-8e98` 一类）。
4. 新代现状：`c-sync` 只提供 `report(sessionId)`（`c-sync/src/alias.ts:31-58`，格式 `session-<序号>`），全仓无生产代码调用它；真机核对 Redis 的 1015 条别名中没有本会话 id ⇒ 状态行没有可显示的别名。

## 3. 计划改动文件清单

| 编号 | 文件                                  | 改动                                                       |
| ---- | ------------------------------------- | ---------------------------------------------------------- |
| 1    | `TUI/src/app/adapter/host-alias.ts`   | 新增上报面：`asAliasReportFace` / `reportSessionAlias`     |
| 2    | `TUI/src/app/index.ts`                | 新增 `#reportSessionAlias`；`#start()` 与 `adopt` 两处调用 |
| 3    | `TUI/tests/host-alias-report.test.ts` | 新增 4 条用例（形状守卫、成功、缺面、抛错）                |
| 4    | `docs/BACKLOG.md`                     | 登记条目并标〔进行中〕                                     |

## 3.1 别名命名规则（用户 2026-12-12 追加裁定）

| 编号 | 事项       | 口径                                                                                         |
| ---- | ---------- | -------------------------------------------------------------------------------------------- |
| 1    | 名字形状   | `<前缀><词表词>`，词取自旧代词表（818 词，名词、`[A-Za-z]{2,8}`、无重复）                    |
| 2    | 前缀       | 用户会话 `tui-`；子代理会话（`header.origin === "subagent"` 或 `delegationDepth > 0`）`sub-` |
| 3    | 取词       | `sha256(sessionId)` 前 2 字节对词表取模，同一会话每次同名（resume 复用 id 不漂移）           |
| 4    | 撞名兜底   | 在纯词名后接 `-<随机 4 位 hex>`，最多试 8 次；仍占满则报 `invalid`                           |
| 5    | 旧序号命名 | `session-<序号>` 作废（`formatAlias` / `aliasseq` 键位保留但不再使用）                       |

## 3.2 显示位置（用户 2026-12-12 追加裁定）

别名从状态行环境组末段改为**标题栏首行：状态符号组与标题之间**（`@<别名>`，青色）。
让位顺序为 ① preset → ② 别名段 → ③ 整组状态符号 → ④ 标题截断。

## 3.3 切换会话后别名残留（2026-12-12 真机发现）

真机现象：加载旧会话后，标题栏显示的仍是启动会话的别名。根因：`#refreshSessionAlias` 在
「本会话没有别名」时 dispatch `{ type: "status", status: {} }`，而 `setSystemStatus` 是浅合并
（`TUI/src/app/state/updates.ts:218`），空对象等于不改——上一个会话的别名留在 `systemStatus.alias`
里。修法：`SystemStatus.alias` 类型放成 `string | undefined`，刷新时显式写 `{ alias }`（无别名即
写入 `undefined`，标题栏据此不出段）。

## 4. 实现记录

| 编号 | 任务     | 落地位置                                                                                                                                                                        | 结论                                                    |
| ---- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 1    | 上报面   | `adapter/host-alias.ts`：结构守卫 + 上报（缺面 / 抛错回 `false`）                                                                                                               | ✓ 用例 4 条通过                                         |
| 2    | 触发点   | `index.ts`：`#start()` 报启动会话、`adopt` 报切换 / 新建后的会话；同会话只报一次（`#aliasReported`）                                                                            | ✓ 类型检查通过                                          |
| 3    | 显示链路 | 未改动：`#refreshSessionAlias` 读 `aliasList`，状态行按 `status.alias` 出段                                                                                                     | ✓ 上报后即可显示                                        |
| 6    | 别名残留 | `TUI/src/app/state/types.ts`（`alias?: string \| undefined`）、`TUI/src/app/index.ts`（刷新时显式写 `{ alias }`，无别名写 `undefined`）                                         | ✓ `TUI/tests/session-alias-status.test.ts` 回归用例通过 |
| 5    | 显示位置 | `TUI/src/app/layout/title-bar.ts`（符号组与标题之间插别名段、让位链加一级）、`TUI/src/app/layout/status-line.ts`（删别名段与其宽度预算）                                        | ✓ `TUI/tests/session-alias-status.test.ts` 4 条通过     |
| 4    | 命名规则 | `c-sync/src/alias-words.ts`（词表 + 取词 + 后缀）、`c-sync/src/alias.ts`（`report` 走新命名、`normalAliasPrefix`）、`TUI/src/app/adapter/host-alias.ts`（`aliasPrefixOfAgent`） | ✓ c-sync 6 条 + TUI 6 条用例通过                        |

## 5. 验证

| 编号 | 范围 | 命令                                                                                          | 结果       |
| ---- | ---- | --------------------------------------------------------------------------------------------- | ---------- |
| 1    | TUI  | `pnpm -C TUI run check`                                                                       | ✓ 退出码 0 |
| 2    | TUI  | `pnpm -C TUI exec node --experimental-transform-types --test tests/host-alias-report.test.ts` | ✓ 4 条通过 |
| 3    | 项目 | `pnpm run test:tui` / `pnpm run check` / `pnpm run build` / `pnpm run test`                   | 见第 6 节  |
| 4    | 人工 | 重启宿主看**标题栏**符号组与标题之间出现 `@别名`、状态行不再有别名段                          | 待人工确认 |

## 6. 遗留

1. 人工真机确认未做：重启后状态行应出现 `@session-<序号>`；切换会话后应出现新会话的别名。
2. 别名格式沿用新代 `session-<序号>`（旧代词名格式未移植）；存量约 1000 条旧代别名未清理，是否迁移或清理需用户裁定。
3. 会话退出时撤销别名未做（设计里由会话侧退出撤销；当前 TUI 退出不调 `aliasClear`，别名会残留），需要时另立条目。
4. 本条目的关闭清理与归档待提交确认后执行。

## 7. 关闭结论（2026-12-13）

用户 2026-12-13 确认无问题，条目关闭。收尾复跑四个用例文件（`host-alias-report`、`session-alias-status`、`c-sync/tests/alias-naming`、`session-switch-guard`）合计 `tests 22 / pass 22 / fail 0`，退出码 0。遗留第 2、3 条（旧代别名存量清理、退出时撤销别名）仍属待裁定项，需要时另立条目。
