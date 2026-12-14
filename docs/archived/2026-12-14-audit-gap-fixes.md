# 2026-12-14 对照审计缺口修复与文档回写

## 条目标题

- c-sync：`lived-sessions` 命令回执形状不符 cCommand 约定，执行即回「返回不合约定」
- TUI：状态行 cache 段分母为 0 时给占位 `—`，计划要求 `n/a`
- c-memory：G / P 级库目录自建，未全经 cPath
- TUI：状态列显示 C 级保持项（c-memory 保持位）
- TUI：命令补全只到顶层命令名，未到子命令一级
- c-tool：`scope: "all"`（管理范围含全部代理）未实现
- c-group：成员来源缺「经 cSpawn 拉起」一路
- c-parse：命令行解析未走 tree-sitter，且失败语义缺「可用模型解析」提示
- c-tool：揭示授权集只在进程内，退出时未落 S 级、重启不恢复
- c-cascade / c-command：订阅与命令登记未随调用方 ctx 释放，只返回注销函数
- 真机验证清单：9 类断言只有单测证据，缺真实宿主下的运行确认
- TUI：状态列显示的信息需要更新（五块接线审计：6 处确定缺陷、7 项待验证）
- c-flow：只读阶段逐步放开只读类命令
- c-flow：阶段记录与变更日志的归档或清理
- 文档回写：`coagent` 的 `list` 读本进程登记，与 `PACKAGES.md` 第 7 节「经 `cSync.status` 读登记」不同
- 文档回写：`cFlow.select` 的口径是「按类型列模式」，模式间切换走 `/switch`

## 计划改动文件清单

### 批 1 修复类（c-sync 回执 / TUI cache 段 / c-memory 库目录）

- `c-sync/src/command.ts`：回调回执改 `{kind:"success", text}`
- `c-sync/tests/command-result.test.ts`（新增）：经 cCommand 路由执行的联调用例
- `TUI/src/app/layout/status-line.ts`：分母 0 给 `cache n/a`
- `TUI/tests/status-line-cache.test.ts`（新增或就近补）
- `c-memory/src/db.ts`、`c-memory/src/layout.ts`：G / P 建目录归 cPath（或 cPath 增一档目录入口，先问）
- `c-memory/tests/`：目录落位用例

### 批 2 TUI（Memory 块 / 子命令补全 / 状态列五块）

- `TUI/src/app/state/types.ts`：`StatusExtras` 增 `memory`
- `TUI/src/app/components/StatusColumn.ts`：Memory 块渲染与折叠
- `TUI/src/app/runtime/status-column.ts`：`recall` 探针与归一
- `TUI/src/app/layout/title-bar.ts`、`controller/panels.ts`
- `TUI/src/app/commands.ts`、`controller/lifecycle.ts`、`state/panels.ts`、`runtime/completion.ts`：子命令级补全
- `TUI/tests/fixtures/focus-frame-legacy.json`：按需重冻
- 状态列五块缺陷与待验证项：`adapter/host-events.ts`、`adapter/host-subagents.ts`、`adapter/host-history.ts`、`components/JobsPanel.ts`、`controller/restore.ts`

### 批 3 c-tool（scope=all / 授权落 S 级）

- `c-tool/src/index.ts`、`c-tool/src/host.ts`：按 scope 分发到子代理作用域
- `c-tool/src/reveal.ts`：授权集写 S 级与读回
- `c-tool/tests/`：子代理会话用例、授权持久化用例

### 批 4 c-group 拉起 / c-parse 命令行

- `c-group/src/service.ts`、`c-group/src/tool.ts`：拉起即入组
- `c-parse/src/commandline.ts`、`c-parse/src/index.ts`：命令行改走 tree-sitter bash 语法树；失败回执补「可用模型解析」提示
- 两侧 `tests/`

### 批 5 c-cascade / c-command 生命周期

- `c-cascade/src/types.ts`、`c-cascade/src/index.ts`：`subscribe` 加可选 ctx 入参并挂 `ctx.effect`
- `c-command/src/spec.ts`、`c-command/src/index.ts`：`register` 同上
- 消费方改传自身 ctx：`c-flow/src/index.ts`、`c-guide/src/subscribe.ts`、`c-push/src/index.ts`、`c-memory/src/context.ts`、各命令登记点
- 两侧 `tests/`

### 批 6 c-flow 两项

- `c-flow/src/gate.ts`：只读阶段放开只读类命令（配置白名单）
- `c-flow/src/store.ts`、`c-flow/src/index.ts`：阶段记录与变更日志归档或清理策略
- `c-flow/tests/`

### 批 7 文档回写

- `docs/new-generation/PACKAGES.md` 第 7 节「查询」一段、第 15 节 `select` 一行
- `docs/new-generation/IMPLEMENTATION.md` 5.7、5.15 第 7 条

### 批 8 真机验证清单

- 无代码改动；结论回写各包 `TASKS.md` 与本文件第 4 节

## 批次划分与验收命令

| 编号 | 批次                   | 验收命令                                                                       |
| ---- | ---------------------- | ------------------------------------------------------------------------------ |
| 1    | 批 1 修复类            | `pnpm -C c-sync run test && pnpm -C c-memory run test && pnpm -C TUI run test` |
| 2    | 批 2 TUI               | `pnpm -C TUI run check && pnpm -C TUI run test`                                |
| 3    | 批 3 c-tool            | `pnpm -C c-tool run check && pnpm -C c-tool run test`                          |
| 4    | 批 4 c-group / c-parse | `pnpm -C c-group run test && pnpm -C c-parse run test`                         |
| 5    | 批 5 生命周期          | `pnpm -C c-cascade run test && pnpm -C c-command run test`                     |
| 6    | 批 6 c-flow            | `pnpm -C c-flow run test`                                                      |
| 7    | 批 7 文档              | `pnpm run check:docs`                                                          |
| 8    | 批 8 真机验证          | 宿主内逐项执行，结论写回本文件                                                 |
| —    | 项目验收               | `pnpm run check && pnpm run build && pnpm run test && pnpm run check:docs`     |

## 执行记录

（按批次进度追加）

## 4. 执行记录

### 批 1 修复类（2026-12-14 完成）

| 编号 | 改动                                                                                                                                                                          | 结论                                                                                                                    |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1    | `c-sync/src/command.ts`：`lived-sessions` 回调改回 `{kind:"success", text}`，去掉 `ok` / `aliases` 编外字段                                                                   | 经 cCommand 路由执行不再回「返回不合约定」                                                                              |
| 1    | 新增 `c-sync/tests/command-result.test.ts`：回执只有 `kind` / `text`，`kind` 为 success，正文含表头与别名行                                                                   | `c-sync` 75 例全过                                                                                                      |
| 2    | `TUI/src/app/layout/status-line.ts`：分母 `input + cacheRead` 为 0 时给 `ctx 0` + `cache n/a`（原回 `undefined` 落占位）                                                      | `layout4` 的零总量断言同步改为 `cache n/a` / `ctx 0`；TUI 1188 例全过                                                   |
| 3    | `c-path/src/index.ts` 新增 `ensureDir(dir)`（0700、幂等，`ensure` 改经它）；`c-memory` 三级库建目录统一走 `cPath.ensureDir`，旧版 cPath 缺该方法时回落本包 `mkdir` 并告警一次 | 新增 `c-memory/tests/cpath-dirs.test.ts`（三级目录各调一次 / 旧版回落 / 读路径不建目录）与 `c-path` 的 `ensureDir` 用例 |

阶段验收：`pnpm -C c-sync run test`、`pnpm -C c-memory run test`、`pnpm -C c-path run test`、`pnpm -C TUI run test` 全过；`pnpm run check` 与 `pnpm run build` 21 包 OK。

偏差记录：`cPath.ensureDir` 是服务面新增一档（第 8 节只列 `resolve` / `ensure` / `projectCwd`），按「库路径定位与建目录经 cPath」落地的必要改动，已带向后兼容兜底；若需收回，改文档口径即可。

### 批 2 状态列 Memory 块（2026-12-14 完成）

| 编号 | 改动                                                                                                                                                                                                                                                   | 结论            |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| 1    | `TUI/src/app/state/types.ts`：`StatusExtras` 增 `memory`（`count` + 每 owner 一条 `{owner, text}`）                                                                                                                                                    | —               |
| 2    | `TUI/src/app/runtime/status-column.ts`：新增 `memoryExtrasOf`（正文取首行、空正文视作已撤销、按 owner 排序）与 `readMemoryOnce`（读 `cMemory.recall()`，抛错保留旧快照、空列表去掉块），接进 1 秒单飞节拍；`readExtrasOnce` 携带既有 `memory` 不误清空 | —               |
| 3    | `TUI/src/app/components/StatusColumn.ts`：`extrasBlocks` 新增 Memory 块（块头 `Memory` 不带计数，条目 `• owner · 正文首行`），无条目整块不显示                                                                                                         | —               |
| 4    | `TUI/src/app/index.ts`：探针传 `readMemory: deps.cMemory`                                                                                                                                                                                              | —               |
| 5    | 新增 `TUI/tests/status-column-memory.test.ts`：归一（排序 / 首行 / 空正文跳过）、探针落状态与并存、空列表与抛错、渲染样式                                                                                                                              | TUI 1192 例全过 |

### 批 3 子命令级补全（2026-12-14 完成）

| 编号 | 改动                                                                                                                                                                                                                 | 结论            |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| 1    | `TUI/src/app/commands.ts`：`CommandCandidate` 增 `subcommands` / `params`；`completeCommandInput` 新增二级起补全（沿已输入词下钻、末段前缀过滤、`-` 前缀只出参数、slash 模式同样生效），抽 `sortCandidates` 统一排序 | —               |
| 2    | `TUI/src/app/controller/lifecycle.ts`：`candidateOf` 递归把 `cCommand.completions()` 的 `subcommands` 与 `params`（摊成 `--name` + `hint`/类型）投影进命令目录                                                       | —               |
| 3    | `TUI/src/app/runtime/completion.ts`：Tab 接受改为「只替换末段 token」，前面的命令名与子命令原样保留（一级仍是 `/name `）                                                                                             | —               |
| 4    | 新增 `TUI/tests/completion-subcommand.test.ts`：一级不受影响、二级/三级下钻与前缀过滤、`--` 只出参数、下钻不到返回空、slash 模式、装配保留投影、Tab 只替换末段                                                       | TUI 1199 例全过 |

### 批 4 状态列五块接线（2026-12-14 完成）

已核验先前完成项（12-11 条目里的 ①③④⑤⑥）：会话切换清 extras（探针首拍不算切换）、总线 `subagent/start|end` 已订阅并补拍、Agents 行已填 `work` / `tps`、goal 回填按 seq 全量、Jobs 的 `killed` 已按取消处理。

本轮补的四处：

| 编号 | 改动                                                                                                                                                 | 结论            |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| 1    | `runtime/status-column.ts`：`cFlow.status` 读失败时 `applyFlowTrack(false)`，flow-track 不再残留为绿                                                 | —               |
| 2    | 同文件：Agents 非数组回执按读失败处理（不落状态），不再误清空面板                                                                                    | —               |
| 3    | 同文件 + `index.ts`：探针新增 `enabled()`，状态列隐藏时整拍不读服务                                                                                  | —               |
| 4    | `state/reducer-session.ts`：`session-switch` / `session-identify` 时 `statusColumnScroll`、`statusExtras`、`taskTarget`、`flowTrackEnabled` 一并归零 | —               |
| 5    | 新增 `TUI/tests/status-column-session-reset.test.ts`：上述四项各一条                                                                                 | TUI 1203 例全过 |

7 项待验证的口径裁定（本轮定）：

| 编号 | 项                                   | 口径                                                                                            |
| ---- | ------------------------------------ | ----------------------------------------------------------------------------------------------- |
| 1    | Agents 块头 `n/n`                    | 保留现状：`n/n` 是「在跑 / 全部子代理」，与宿主 `activity === "running"` 口径一致，不再区分驻留 |
| 2    | 宿主 `activity:"running"` 是驻留语义 | 保留黄闪：驻留子代理可按 `activity` 语义视为活跃，避免频繁变色；不做空闲降级                    |
| 3    | Agents 非数组回执误清空              | 本轮修正（按读失败处理）                                                                        |
| 4    | Jobs 的 total 单调累积               | 保留：total 取宿主回执原值，不自行求差值                                                        |
| 5    | extras 与 agents 串在同一单飞        | 保留：任一慢读只影响本拍，下一拍重试；不拆两条单飞（避免并发读同一服务）                        |
| 6    | 状态列隐藏时仍探测                   | 本轮修正（`enabled()` 门）                                                                      |
| 7    | `statusColumnScroll` 切会话不复位    | 本轮修正（会话切换与识别时归零）                                                                |

### 批 5 c-tool：scope=all 与揭示授权落 S 级（2026-12-14 完成）

| 编号 | 改动                                                                                                                                                                                                                         | 结论                                           |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| 1    | `c-tool/src/host.ts`：`scope: "all"` 时初始作用域与 `admit` 都连子代理一起接管（原来只取根代理）                                                                                                                             | 子代理作用域套短说明；`scope: "root"` 行为不变 |
| 2    | `c-tool/src/index.ts`：去掉「scope=all 尚未实现」告警；新增首见会话读回授权、会话释放与卸载前把授权写 S 级                                                                                                                   | —                                              |
| 3    | `c-tool/src/reveal.ts`：`MemoryFaceLike` 增可选 `write` / `read`；新增 `GRANT_CATEGORY` / `GRANT_KEY`、`persistGrants`、`loadGrants`、`grantNamesOf`                                                                         | 缺 S 级写口时只告警一次并退回纯内存            |
| 4    | 新增 `c-tool/tests/scope-all.test.ts`（root 与 all 两种口径、新代理补做）与 `c-tool/tests/reveal-persist.test.ts`（写盘 / 读回 / 重启后回「已揭示」/ 缺写口告警）；`tests/fake-ctx.ts` 的假 cMemory 增 S 级 `write` / `read` | c-tool 89 例全过                               |

### 批 7 订阅与登记随调用方 ctx 释放（2026-12-14 完成）

| 编号 | 改动                                                                                                                                                                                                                                                                      | 结论                               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| 1    | `c-cascade`：`SubscribeOptions` 增可选 `ctx`；`subscribe` 命中 `ctx.effect` 时把注销挂上去（`bindToCallerCtx`，effect 抛错只告警，双路径幂等）                                                                                                                            | 不给 ctx 行为不变                  |
| 2    | `c-command`：新增 `RegisterOptions`（含可选 `ctx`），`register(spec, options?)` 同样挂 `ctx.effect`                                                                                                                                                                       | 同上                               |
| 3    | 消费方改传自身 ctx：`c-flow`（`turn/end` 订阅）、`c-guide`（订阅与 `guide` 命令）、`c-memory`（降级注入的两条订阅与 `memory` 命令）、`c-push`（两条回合订阅与 `push` 命令）、`c-sync`（`lived-sessions` 命令）、`c-flow` 的五个 flow 命令；各包的结构面类型同步加可选参数 | —                                  |
| 4    | 新增 `c-cascade/tests/caller-ctx.test.ts` 与 `c-command/tests/caller-ctx.test.ts`：ctx 析构自动撤销、不给 ctx 行为不变、双路径幂等、无 effect 不抛错                                                                                                                      | c-cascade 60 / c-command 84 例全过 |

全仓 `pnpm run test`：21 包全绿（TUI 1203 例、总用例数较上轮 +8）。

### 批 6-a c-group「拉起即入组」（2026-12-14 完成）

| 编号 | 改动                                                                                                                                                                                                                                                                                                        | 结论                                     |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| 1    | `c-group/src/types.ts`：`MemberInput` 增 `spawn` / `model` / `permission` / `cwd` / `prompt`（仅 add-member 用）                                                                                                                                                                                            | —                                        |
| 2    | `c-group/src/service.ts`：`addMember` 在解析不到或不在线且带 `spawn: true` 时转拉起路径；新增 `#spawnAndWait`（记别名表基线 → `cSpawn.spawn` → 按 `spawnIntervalMs` 轮询 `cSync.aliasList` 取新会话 → 入组；超时回 `unavailable` 并写明 tab）；`spawnWaitMs` / `spawnIntervalMs` 可注入（缺省 30000 / 200） | 缺面 / 拉起失败 / 等不到上报各回明确错误 |
| 3    | `c-group/src/tool.ts`：`c_group` 参数面补 `spawn` / `model` / `permission` / `cwd` / `prompt`，`add-member` 解析进 `MemberInput`                                                                                                                                                                            | 其余动作不受影响                         |
| 4    | 新增 `c-group/tests/spawn-member.test.ts`（5 例）并扩展假 cSpawn（回执 tab id、拉起回调、失败开关）                                                                                                                                                                                                         | c-group 68 例全过                        |

### 批 6-b c-parse 命令行改走 tree-sitter（2026-12-14 完成）

| 编号 | 改动                                                                                                                                                                                                                                                     | 结论                                 |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| 1    | 新增 `c-parse/src/commandline-tree.ts`：从 tree-sitter bash 语法树产出命令行结构（命令节点边界、列表 / 管道同层深度递进、命令替换与 shell `-c` 递归、词数上限与深度上限沿用词法版口径），并提供 `commandlineWithFallback`（树优先、词法兜底并带原因）    | 与词法版在常见写法上词段与命令位一致 |
| 2    | `c-parse/src/index.ts`：`structure({ kind: "commandline" })` 改走 `commandlineWithFallback`；解析不出时回 `reason: "empty-structure"` + `hint: "解析不出命令行结构，可用模型解析"`，回落词法时回执带回落提示；`CommandlineStructureResult` 增可选 `hint` | —                                    |
| 3    | 新增 `c-parse/tests/commandline-tree.test.ts`（7 例：管道深度、引号拼接、命令替换来源、shell `-c`、与词法版一致性、语法不可用回落、structure 后端生效）                                                                                                  | c-parse 93 例全过                    |

### 批 8 c-flow 两项（2026-12-14 完成）

| 编号 | 改动                                                                                                                                                                                    | 结论                                                                                                                   |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 1    | `c-flow/src/config.ts` + `types.ts`：配置增 `readonlyShellAllow`（只读命令名白名单）、`stagesKeep` / `logsKeep`（保留条数，0 = 不清理），非法值回退缺省并告警                           | 缺省行为与改造前一致                                                                                                   |
| 2    | `c-flow/src/gate.ts`：只读阶段的 shell 通道从「整体拦」改为「白名单内的简单命令放行」——`isReadonlyCommand` 要求白名单非空、命令不含 `;` `                                               | ` `&` 重定向/命令替换等组合符、去前导赋值后首词在名单内；其余照旧拦。`scriptOf`兼容`command`/`script`/`cmd` 三种参数名 | 写类工具不受白名单影响 |
| 3    | `c-flow/src/store.ts`：`commit` 后按保留条数把最早的阶段记录 / 日志搬到 P 级分类 `c-flow-archive`（键带 `stage-` / `log-` 前缀，正文原样）并从 S 级删除；任一步抛错按「本次不清理」处理 | 缺省 0 = 不动                                                                                                          |
| 4    | 新增 `c-flow/tests/gate-readonly-shell.test.ts`（5 例）与 `c-flow/tests/archive.test.ts`（3 例）                                                                                        | c-flow 182 例全过                                                                                                      |

### 批 9 文档回写（2026-12-14 完成）

| 编号 | 改动                                                                                                                                                                                           | 结论              |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| 1    | `PACKAGES.md` 第 7 节「查询」一段：写明 `coagent` 的 list 只列本进程拉起的常驻会话，跨进程寻址经 cSync 别名表，面板经 `aliasList` 读                                                           | —                 |
| 2    | `PACKAGES.md` 第 15 节 `cFlow.select` 一行与 `IMPLEMENTATION.md` 5.15 第 7 条、`select` 接口行：改为「按类型列模式、唯一候选选定、多候选回清单」，并写明分解模式切换由 `switch` + 待用模式承担 | —                 |
| 3    | `IMPLEMENTATION.md` 5.7 第 1 条补「list 只列本进程登记」                                                                                                                                       | `check:docs` 通过 |

### 真机验证（2026-12-14 延后，用户裁定）

部署步骤 `sh scripts/install.sh --profile fff --sync` 需写 `~/.dsh`，超出本会话可写范围、提权被拒，用户裁定「真机部署测试延后」。九项断言的处置与降级口径如下（明细方法见第 5 节）。2026-12-14 用户完成部署并重启宿主后，其中第 6、7 项已转到真机复核，结论见本表与末节「真机确认记录」：

| 编号 | 断言                                         | 处置         | 降级口径                                                                                                                                                                                                                                                                   |
| ---- | -------------------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | c-boundary 四路判定转交                      | 部分真机确认 | `/guard` 面板列出判别者 `c-run:interpreter`（用途 judge、时机 pre-execute）；`python3 -c …` 直调被该判别者判 deny，说明「执行前拦」一路真机生效；送审、审批否决、执行后拦三种时机未触发，仍以 63 例作代理证据                                                              |
| 2    | c-constrain 工具执行前拦截                   | 延后         | `c-constrain` 62 例覆盖名单命中与提示拼接                                                                                                                                                                                                                                  |
| 3    | c-run 拦截宿主 bash 直调解释器               | 已真机确认   | 在本会话 bash 里执行 `python3 -c "print('c-run 拦截探针')"` 被拦，回「改用 `c_run` 执行(python / node): 需按工作目录选解释器并做语法检查」，该文案出自 `c-run/src/guard.ts:44`                                                                                             |
| 4    | c-spawn 的 herdr / 就绪差集 / kill           | 部分真机确认 | `coagent spawn` 回 tab `w18M:t13` 与 pid 1101199，`coagent list` 列出该记录（state `starting`）；4 分钟内子会话未上报就绪、也未建会话目录；`coagent kill` 后 `list` 回「本会话没有拉起记录」，进程退出通路可用                                                             |
| 5    | c-flow 的 subagent / workflow 后端与语义验收 | 受阻         | 本会话树 `root` 与 `root/a1`–`a13` 全部 `done`，`c_flow_run new` 拒绝覆盖已有树（`c-flow/src/index.ts:382`），建不了新后端的节点；需 `/flow rollback root` 清树或换新会话后才能补测（用户 2026-12-14 未授权清树），仍以 182 例作代理证据                                   |
| 6    | c-cascade 18 个事件实际订阅                  | 部分真机确认 | `/guard` 面板真机可打开并显示判别条目；本会话内 `turn/end`、`compaction/start`、`compaction/end` 等事件实际触发并被消费；其余事件仍以 `c-cascade` 60 例作代理证据                                                                                                          |
| 7    | c-memory 重启读回与跨压缩保持                | 已真机确认   | 重启后 S 级分类原样读回（`flow-log` 56 / `flow-meta` 1 / `flow-node` 14 / `flow-stage` 36），c-flow 任务树随之恢复；本会话多轮 `/compact` 之后，保持位段 `[c-memory] 跨压缩保持项（1 条；本会话内一直有效）：` 仍随装配重现，已揭示的 `c_flow_status` 无需重新揭示即可调用 |
| 8    | c-push 回合末与定时注入                      | 受阻         | 任务树全部完成时 `c_flow_status` 的 `loop.state` 停在 `idle`、文案「推进已暂停，本次回合末不推进」，无未完成任务即不产生注入，无法观察；需清树或有未完成任务后再测，仍以 72 例作代理证据                                                                                   |
| 9    | c-tool 影子短说明与条件工具移出              | 延后         | `c-tool` 89 例覆盖短说明、静态移出与撤销恢复原状；`scope=all` 新增 3 例                                                                                                                                                                                                    |

结论：第 3、7 项已真机确认；第 1、4、6 项部分确认；第 5、8 项因会话树已全部完成而受阻（需清树或换新会话）；第 2 项缺登记方、第 9 项未触发，仍以各包单测作代理证据。

## 5. 真机验证清单（待用户执行）

部署已由用户于 2026-12-14 执行（`~/.dsh` 此前不在可写范围）；下表留作复核方法，结论列已按本轮真机结果回填。

```sh
sh scripts/install.sh --profile fff --sync   # 把本轮改动装进 profile（用户执行）
# 然后重启宿主（退出当前 dsh 会话并重新 dsh --profile fff）
```

| 编号 | 断言                                                             | 验证方法                                                        | 结论                                        |
| ---- | ---------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------- |
| 1    | c-boundary 四路判定转交（执行前拦 / 送审、审批时否决、执行后拦） | 用未揭示工具触发判别；`/guard` 面板看到判别者与顺序             | △ 部分确认（执行前拦与面板已见）            |
| 2    | c-constrain 工具执行前拦截                                       | 临时登记一个禁用工具后调用，应回设定提示                        | 待验证                                      |
| 3    | c-run 拦截宿主 bash 直调解释器                                   | 宿主 bash 开放时执行解释器直调，应被判别拦下                    | ✓ 已确认                                    |
| 4    | c-spawn 的 herdr 开 tab / 就绪差集 / kill                        | `coagent spawn` 后 `coagent list` 看到记录与别名，`kill` 后消失 | △ 部分确认（拉起与 kill 已见，就绪未上报）  |
| 5    | c-flow 的 subagent 与 workflow 后端、语义验收                    | 建一个 `backend: subagent` 与一个 `workflow` 节点并推进一回合   | 受阻（会话树已满, 需清树）                  |
| 6    | c-cascade 18 个事件实际订阅                                      | 触发 turn / tool / approval / compaction 各一次，看守卫面板反应 | △ 部分确认（面板与 turn / compaction 已见） |
| 7    | c-memory 重启读回与跨压缩保持                                    | 写 S 级条目 → 重启 → 读回；压缩后保持位仍在                     | ✓ 已确认                                    |
| 8    | c-push 回合末与定时注入                                          | `/push on` 后空回合看是否注入；`schedule` 后等一次定时          | 受阻（任务树全完成后 loop 停 idle）         |
| 9    | c-tool 影子短说明与条件工具移出                                  | 看模型面工具说明是否为短说明；条件工具不在列表里                | 待验证                                      |

## 6. c-flow 记账现状（环境约束）

本轮的十节点任务表建在 `c-flow` 的会话根 `root` 下（`root/a4`–`root/a13`）。首个节点 `root/a4` 的验收命令含 `pnpm -C TUI run test`，实测该套件单跑约 **61 秒**，超过 `c-run` 的 60 秒上限（`commandTimeoutMs` 缺省值），因此连续 8 次都以退出码 124 打回、节点置 `failed`，后续节点未能开始验收。

- 已用等价的逐包命令手工跑过并通过（`c-sync` 75 / `c-memory` 93 / `TUI` 1203 例，见第 4 节批 1 记录）；
- 复用需要用户执行 `/flow rollback root` 后用「只跑新测试文件 + 快包 / 只跑 `check`」的轻量验收命令重建节点；
- 建议长期口径：节点验收命令不要包含整包测试套件，或把 `c-flow` 的 `commandTimeoutMs` 调到 180000。

### 补记：TUI 审批用例未释放 App 导致整包测试耗时 61 秒（2026-12-14）

`TUI/tests/app-approval.test.ts` 四个用例都没有调用 `app.dispose()`，App 的审批倒计时定时器把进程挂住到缺省上限，单文件耗时 **60.2 秒**（用例本身 11 毫秒）；这也是 `root/a4` 验收命令里 `pnpm -C TUI run test` 超 60 秒上限的根因。

补上 `app.dispose({ exit: false })` 后：该文件 0.2 秒、TUI 整包 **1203 例 4.9 秒**（原 61 秒），`pnpm run check` 3.6 秒。c-flow 节点验收从此可在上限内完成。

### 节点验收实测（2026-12-14，会话内手工执行）

节点验收命令逐条实跑（均在 c-run 60 秒上限内），耗时取整：

| 节点     | 验收命令要点                            | 实测  | 结果           |
| -------- | --------------------------------------- | ----- | -------------- |
| root/a4  | c-sync + c-memory + TUI 测试            | ~12 s | ✓              |
| root/a5  | 新用例存在 + TUI check + TUI 测试       | 6.9 s | ✓              |
| root/a6  | 新用例存在 + TUI check + TUI 测试       | 6.9 s | ✓              |
| root/a7  | `pnpm -C TUI run test`                  | 4.9 s | ✓              |
| root/a8  | c-tool 两份新用例存在 + check + 测试    | 1.2 s | ✓              |
| root/a9  | c-group + c-parse 测试                  | 0.8 s | ✓              |
| root/a10 | c-cascade + c-command 测试 + 全仓 check | 4.2 s | ✓              |
| root/a11 | `pnpm -C c-flow run test`               | 0.6 s | ✓              |
| root/a12 | `check:docs` + 全仓 check               | 3.9 s | ✓              |
| root/a13 | 语义验收：真机九项                      | —     | 延后（见上节） |

结论：a4–a12 的验收命令全部通过；TUI 审批用例释放 App 后整包 61 s → 4.9 s，是这批命令能落在上限内的前提。

### 真机确认记录（2026-12-14 重启后，新版已生效）

部署：用户已执行 `install.sh --profile fff --sync` 并重启；profile 副本内已核对到本轮代码（`c-sync` 的 `kind:"success"`、`c-tool` 的 `revealed-tools`、`c-flow` 的 `readonlyShellAllow`、`c-path.ensureDir`、`c-parse.commandlineWithFallback`、TUI 状态列 `memory`）。

| 编号 | 项                             | 结论       | 证据                                                                                                              |
| ---- | ------------------------------ | ---------- | ----------------------------------------------------------------------------------------------------------------- |
| 1    | TUI 状态列 Memory 块           | ✓ 真机确认 | 用户 2026-12-14 复述「现在状态列有Memory块」；跨重启后 c-flow 任务树亦从 S 级恢复（`root/a4`–`root/a13` 全 done） |
| 2    | c-flow 任务树跨重启存续        | ✓ 真机确认 | 重启后 `c_flow_status` 回执含十三节点与全部阶段记录                                                               |
| 3    | c-spawn 装配                   | ✓ 部分确认 | `coagent list` 正常回执（无拉起记录）；herdr 实拉与 kill 待补                                                     |
| 4    | c-memory 保持位注入            | ✓ 真机确认 | 重启后保持位清单随揭示逐条出现                                                                                    |
| 5    | c-memory 保持位跨压缩          | ✓ 真机确认 | 本会话多轮 `/compact` 后，保持位段仍随每次装配重现，已揭示的 `c_flow_status` 无需重新揭示即可调用                 |
| 6    | 状态行 cache 段占位            | ✓ 真机确认 | cache 读数为 0 时状态行显示 `cache n/a` 与 `ctx 0`（批 1 第 2 项）                                                |
| 7    | `/memory` 只显示 S 级          | ✓ 正常     | `~/.dsh/c-memory/global.db` 与 `<仓库>/.dsh/memory/project.db` 均未创建，G/P 级为空、只剩 S 级属预期              |
| 8    | `/guard` 面板                  | ✓ 真机确认 | 面板可打开并显示判别条目（第 4 节表第 6 项的代理证据之一）                                                        |
| 9    | `/task` 整树与会话切换清理     | ✓ 真机确认 | 详见 `docs/archived/2026-12-14-tui-task-panel-tree.md` 第 6 节                                                    |
| 10   | Jobs 块显示 bash `description` | ✓ 真机确认 | 详见 `docs/archived/2026-12-14-tui-jobs-description.md` 第 5 节                                                   |

| 11 | c-run 拦截 bash 直调解释器 | ✓ 真机确认 | `python3 -c …` 被拦并提示改用 `c_run`（文案出自 `c-run/src/guard.ts:44`） |
| 12 | `/guard` 面板列出判别者 | ✓ 真机确认 | 面板出现 `c-run:interpreter` 一行（judge · pre-execute） |
| 13 | c-spawn 拉起与 kill | △ 部分确认 | `coagent spawn` 回 tab `w18M:t13`、pid 1101199；`list` 见 `starting`；`kill` 后记录清空；就绪未上报 |
| 14 | c-tool 揭示授权跨重启读回 | ✓ 真机确认 | 揭示后 S 级立即写入 `c-tool` / `revealed-tools`，再重启后查询回 `already-revealed`（修法见 `f28d153f`） |
| 15 | c-sync `lived-sessions` 列对齐 | ✓ 真机确认 | 安装副本含 `alignColumns`，用户复核「lived-sessions 没有问题」（修法见 `046b8bce`） |

上述 14、15 两项此前列为「待复核」，现均已通过：`c-tool` 的根因是退出时机才落盘，改为首次揭示即写 S 级后跨重启读回正常（追踪文档 `docs/archived/2026-12-14-c-tool-reveal-persist.md`）。

受阻两项的恢复条件：`/flow rollback root` 清掉已完成的会话树，或换新会话后重建带 `subagent` / `workflow` 后端与未完成节点的树，即可补测 c-flow 后端分派与 c-push 回合末/定时注入。
