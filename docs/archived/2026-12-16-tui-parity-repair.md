# TUI 旧代漏迁全量修复（审计条目 1-65）（接取条目：`docs/BACKLOG.md`「TUI 旧代漏迁全量修复（审计条目 1-65）」）

状态：关闭　　开启：2026-12-16　　关闭：2026-12-17
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

> c-flow 任务树（2026-12-16）：根 `root5`「TUI 旧代漏迁全量修复（审计条目 1-65）……」，子节点 `root5/a1`–`root5/a7` 逐节点机械验收（a1 登记与追踪文档、a2 批 1 退出/重启/句柄/默认、a3 批 2 配置系统、a4 批 3 事件与适配层、a5 批 4 审批/输入/恢复/命令、a6 批 5 命令/面板/帮助/状态列/文档、a7 最终门禁与收尾）。a2–a7 按用户 2026-12-17 指示逐节点验收，全部通过后再提交；根节点 `root5` 随整树收尾通过（skipped）。

## 目标

把 2026-12-16 只读审计确认的 63 条旧代漏迁/回归项与 2 条补充项（P5 空白分片、控制字符告警）按用户裁定逐条修复；旧代 `tmp/old-tui/TUI/src` 仅作行为对照，新代实现落在 `TUI/src`。修复后退出链、配置与热更新、事件归一化、审批交互、恢复链、命令/面板/帮助/状态列均与旧代口径对齐或明确记录差异；补回旧关键测试保护并同步文档。

## 调研 （2026-12-16 只读审计，证据见会话审计表与 c_memory）

1. 审计范围：旧 `tmp/old-tui/TUI/src` 与新 `TUI/src` 全量对照，四路并行子审计（runtime、adapter、layout、cmd/keys）+ 主审计复核；不沿用旧审计「差异 0」与恢复文档「均已完成」口径，全部按当前 HEAD `0cdf33eb` 静态复核。
2. 已记 P 级记忆：`c_memory` 等级 P、分类「TUI旧代漏迁修复」，键 `index` + `item-01`…`item-65`，逐条记录编号、优先级、旧/新证据、用户裁定与修复方案。
3. 用户裁定：`9` 不新增审批定时器，沿用状态行 1s ticker；`12A/13A/14B/15A/16C/17C/19A/21A/22A/23A/26A/28B/35-38A/43B/51A/54A/55A/57B`；其余按审计推荐方案修复。
4. 已知明确不做（沿用 `docs/BACKLOG.md` §5、恢复任务决策 8）：`/workflows` `/loop` `/group` `/contract` `/council` 面板、历史只读浏览入口、Pin/Daemon/Group 三块；`symbol-normalizer`/`rule-engine`/`clock-base` 等未承接包；`toolBootstrap`/kickoff 保持关闭；`tui_local_log`/`notice_history` 由 `c_log` 替代。

## 决策 （用户裁定 + 推荐方案落地口径）

| 编号 | 事项                                    | 选定                                                                                                                                                                                           |
| ---- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 审批倒计时 ticker（#9）                 | 不新增定时器，沿用现有状态行 1s 节拍                                                                                                                                                           |
| 2    | `tui.config.json`/notify 缺省（#12）    | A：`files` 补回 `tui.config.json`；App 缺省与旧代一致（notify 缺省开启），标题栏图标与真实铃声同源                                                                                             |
| 3    | `messageGutter`/顶层 `theme`（#13/#14） | A/B：恢复 `messageGutter` 归一透传；接线顶层 `theme`（并入初始主题与热更新）                                                                                                                   |
| 4    | `localLog`/config 模型路由（#16/#17）   | C：不接旧开关/旧路由回落，清理死配置与文档承诺，保持 `shell.log`+`c_log` 与 `agent-default-model` 基线                                                                                         |
| 5    | 事件与注入（#19/#21/#22/#23/#26/#28）   | A/B：补齐 adapter 归一与 runtime 分支；`c-push`/`c-memory` 纳入注入白名单；字段/判据按旧代补齐                                                                                                 |
| 6    | 会话回填与命令（#35-38）                | A：恢复快照 model/modes 链与 live 优先；实现 `/fork`、`/settings`、`/config`、审批明细                                                                                                         |
| 7    | 恢复/审批/输入（#32/#33/#39-41/#45-52） | 按推荐：withTurnBoundaries、live 空回落/轮询、审批停超时/分窗↑↓/上界/id 守卫、Esc 只清焦点、Backspace 光标 0、Ctrl+P/N 守卫、`!` 回填、`$` 先回显、`/init` cwd、`/provider` `/effort` 分处理器 |
| 8    | jobsPanel 死状态（#57）                 | B：清理旧 `jobsPanel` 状态/分支/提示，统一共享列表面板；夹具/测试随之调整                                                                                                                      |
| 9    | `/symbol-unify`（#60）                  | C：保留开关与快照兼容，README/help/通知标明「仅记录偏好、不改变输出」（规则包未承接）                                                                                                          |
| 10   | 文档与测试（#62/#63）                   | 以修复后的真实代码为唯一来源同步 README/SPEC/DESIGN；补旧关键用例；不提交、不改 `docs/host/`、`STATUS.md`                                                                                      |

## 规划

1. a1：登记 BACKLOG、建本追踪文档、完成 P 级记忆索引（已完成）。
2. a2：退出链/重启/句柄/默认接线（#1-8、#10、#12、#15、#51）。
3. a3：配置系统与热更新（#11、#13、#14、#16、#17）。
4. a4：事件归一化与适配层（#18-31、#34、#41、#43、#64、#65）。
5. a5：审批/输入/恢复/命令（#32、#33、#35-40、#42、#45-52、#61）。
6. a6：命令/面板/帮助/状态列/文档（#36、#37、#53-60、#62、#63）。
7. a7：全量门禁（check/build/test/check:docs）、归档、BACKLOG 清理与完成索引登记。

## 计划改动文件清单

1. `TUI/src/main.ts`：默认 `frameIntervalMs: 100`、审批超时默认、热更新与 `internal/update`、`process.once("exit")`、重启 env 兼容、初始句柄移交、`messageGutter`/`theme`/`cwd` 接线、`/settings` `/config` 服务读面、jobs 订阅、宿主服务注入。
2. `TUI/src/app/config.ts`：`messageGutter`、顶层 `theme`、移除 `localLog` 死配置、热更新纯函数（`planConfigUpdate`/`stableJson` 等）。
3. `TUI/src/app/adapter/exit-guards.ts`、`TUI/src/app/controller/lifecycle.ts`、`TUI/src/app/controller/panels.ts`、`TUI/src/app/runtime/lifecycle.ts`、`TUI/src/app/index.ts`：退出顺序、退出码 75、`/quit` 清理与超时、初始句柄、Esc/Backspace/Ctrl+P/N/`!`/`$`/`/init`/`/provider`/`/effort`、ticker 首拍、jobs 订阅、启动日志队列。
4. `TUI/src/app/adapter/host-events.ts`、`normalize.ts`、`history-normalize.ts`、`host-history.ts`、`host-approval.ts`、`host-jobs.ts`、`host-subagents.ts`、`host-panels.ts`、`host-policy.ts`、`host-session.ts`、`host-title.ts`、`host-model.ts`、`types/*`：事件归一、seq、attempt、notice/spliced、注入白名单、withTurnBoundaries、plan 布尔、审批明细、字段补齐、jobs 订阅。
5. `TUI/src/app/runtime/events.ts`、`keys.ts`、`local-shell.ts`、`session-state.ts`、`events` 桥、`controller/session-switch.ts`、`controller/restore.ts`、`controller/command-actions.ts`、`runtime/local-commands.ts`、`runtime/list-panels.ts`、`runtime/question-panel.ts`：分支/键位/命令/回填/恢复。
6. `TUI/src/app/state/*`：`focus-clear`、审批分窗/滚动上界、task 折叠刷新、死 `jobsPanel` 清理、`strippedChars` 计数清理、`approval-no-timeout` 接线、hint/README 同步。
7. `TUI/src/app/layout/help.ts`、`hints.ts`、`StatusColumn.ts`、`top-region.ts`、`title-bar.ts`、`status-column.ts`、`runtime/help.ts`、`status-line.ts`：帮助键表、提示行、L3 折叠、标题符号探针解耦。
8. `TUI/src/app/config-edit.ts`（新增，旧 `config-edit.ts` 移植）、`TUI/src/app/config-hot-update.ts`（新增，热更新分类与钩子）、`TUI/src/app/adapter/approval-tool-calls.ts`（新增，旧缓存移植）、`TUI/src/app/adapter/host-config.ts`（新增，settings / configEditor 适配）、`TUI/src/app/commands.ts`、`help` 命令目录、`/fork` `/settings` `/config` `/clean` 路由。
9. `TUI/tests/*`：新增/补充 `config-hot-update`、`config-edit`、`settings-fork`、`p5-blank-chunk`、`width-probe` 失败与 resize、`approval-panel`、`exit-confirm`/`cleanquit`/`restart`、`focus-keep`/Esc、`input-history`、`notice-format`、`help`、`command-panel` Enter/hints、`task-panel-fold`、`status-wrap-strategy` 等用例；更新因行为修正而变更的旧断言与夹具。
10. `TUI/package.json`、`TUI/tui.config.json`：`files` 补 `tui.config.json`；缺省配置核对。
11. `TUI/README.md`、`TUI/docs/SPEC.md`、`TUI/docs/DESIGN.md`：按真实实现同步键位、状态列、配置、事件、/symbol-unify 限制与默认值。
12. `docs/BACKLOG.md`、`docs/implementation/2026-12-16-tui-parity-repair.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`：登记、归档与完成索引。

## 明确不做

1. 不新增审批倒计时定时器（用户裁定 #9）。
2. 不恢复 `localLog` 旧开关与 `config.provider/model/reasoningEffort` 回落（#16C/#17C）；不实现 symbol-normalizer/rule-engine 规则包。
3. 不接 `/workflows` `/loop` `/group` `/contract` `/council`、历史只读入口、Pin/Daemon/Group 三块；不改 `docs/host/`、`STATUS.md`、其他包。
4. 不提交（待用户确认）；不清理 `tmp/` 审计脚本（被忽略，收尾按需）。

## 实现记录

1. 批 1（退出/重启/句柄/默认接线）：`main.ts` 真机缺省 `frameIntervalMs: 100`；`resolveApprovalTimeoutMs` 取 `approval.timeoutMs` > `approvalTimeoutMs` > 60s；`tui.config.json` 加入 `files`；`notify.enabled` 缺省开启并接真实铃声（`createBell`：任务结束一声、审批/问答需交互一声且超阈值每秒催）；`finishExit` 先跑退出清理并把进度上屏（5s 超时），`dispose({exit:false, beforeClose})` 在句柄释放后删当前会话再 `exit(0)`；`/quit` 走同一链；`/restart` 写交接文件（`DSH_TUI_RESTART_FILE` 优先、兼容 `DSH_RESTART_FILE`）后 `exit(75)`，无启动器只提示；初始句柄改由 App 托管，`apply` 注册 `process.once("exit")` 兜底并随卸载移除；`/new`、`/init`、初始会话与状态行共用 `config.cwd`（#51）；ticker 首拍立即执行并刷新模型段（#10）。
2. 批 2（配置系统）：`config.ts` 增 `TuiDisplayConfig` / `normalizeTuiDisplayConfig`（0..20，缺省 4，非法回退并告警）、移除 `localLog` 死配置；`main.ts` 接顶层 `theme`（优先 `colorschema.active`）与 `messageGutter`；新增 `config-hot-update.ts`（`LIVE_CONFIG_KEYS=["theme"]`、`planConfigUpdate`、`stableJson`、`makeConfigHotUpdateHandler`），`internal/update` 一律否决重建、`theme` 就地应用、其余键提示重启；`/settings`（`host-config.readSettings`，secret 脱敏）与 `/config`（`config-edit.ts` 解析/点路径/类型校验/格式化 + `host-config.editConfigEntry` 重查 Entry 后写 profile patch）接通。
3. 批 3（事件与适配层）：`host-events.ts` 补 `turnEndNotice`、notice/spliced 去重、`inbox-claim`、`assistant/attempt` 与 `assistant/message` finalize/interrupted、块级去重、`compaction/summary|prune`（携 `seqs`）、`feedback`/`schedule`/`ptc`、`plan/mode` 布尔、`permission/preset`、`workflow`/`command` 配对/`hook` exitCode/`code-dispatch`/`surfaceOp` 跳过/`#recordInactiveActivity`；`normalize.ts` 注入白名单补 `c-push`/`c-memory`；全部出站事件与 bridge 交付携 `seq`，`compaction-prune.seqs` 在渲染层按事件号遮蔽；`runtime/events.ts` 补 finalize/interrupted/notice 前缀/tool-result `callId`/shadow/code-dispatch/schedule/feedback/question source；`#applyDelivery` 加 P5 跨来源纯空白丢弃与 `bootLogPending`；`#warnStrippedChars` 在 turn 结束告警并清零；`host-jobs.ts` 提供 `jobs.events.subscribe({owner})`，App 订阅并在切会话/收尾重订与退订；`host-approval.ts` 接审批明细缓存、`approval-closed` id 守卫与停超时；`withTurnBoundaries` 补恢复历史回合边界。
4. 批 4（审批/输入/恢复/命令）：`controller/restore.ts` 模型回填链改为「日志 `model/selection` → 快照 → 最近 `request/header` → 宿主实时默认」，模式/策略按「日志 → 快照 → `permissionPresets` 默认」，plan 布尔归一；`snapshotOfState` 写 `model`/`modes`/`policy`；`keys.ts` Esc 空焦点清焦点（不打断/不丢正文）、Backspace 判 `inputCursor===0`、Ctrl+P/N 面板焦点守卫、审批键停超时/隐藏倒计时/滚动上界；`local-shell.ts` 先回显 `$ 命令` 再执行、`isDisposed` 丢弃迟到回执；`!` 打断先并入排队文本；`/init` 按会话 cwd 判 `AGENTS.md` 并直接发送、回显 `/init`；`/provider` 保留 model/effort 并校验组合、`/effort` 校验等级（`selectProvider`/`selectEffort`）；`list-panels.ts` blocked 行先关面板再提示；`panels.ts` 接 `/fork`（`sessions.fork` 与错误码中文映射）。
5. 批 5（面板/帮助/状态列/文档）：`/clean` 别名、`/settings` `/config` `/fork` 入本地命令目录（共 40 条、6 别名）；`/help` 键位表按 `keys.ts` 重写并补面板提示行；`commandPanelHint` 按 kind 出提示（jobs 取消、task 空格、全局 r 刷新、workflows 只读）；`reducer-panel.ts` 保鲜重拉保留已有折叠选择、新行用默认并按可见行收拢高亮；清理 `jobsPanel` 死状态/action/布局/夹具引用，统一共享列表面板；标题栏靶子/flow-track 探针与状态列显隐解耦（隐藏态 `titleOnly` 仍刷标题符号）；`StatusColumn.ts` L3 下 Task/Todo 单行截断；`commands.ts` 同步 `/task`、`/memory`、`/symbol-unify` 等描述；README/SPEC/DESIGN 按真实实现同步（配置、命令表、事件、键位、标题栏段序、状态列隐藏态、`/symbol-unify` 限制、热更新、`localLog` 移除等）。
6. 收尾：补齐 `config-hot-update`/`config-edit`/`settings-fork`/`exit-flow`/`restore-chain`/`host-history-boundaries`/`parity-app`/`p5-blank-chunk` 与既有套件追加用例，重冻 `focus-frame` 夹具；将本次流程问题登记 `docs/BACKLOG.md`；按 a2→a7 逐节点机械验收；归档本追踪文档、清理 BACKLOG 条目并追加完成索引。

## 测试与证据

1. `pnpm -C TUI run check`：通过（tsc --noEmit）。
2. `pnpm -C TUI run build`：通过（tsc -p tsconfig.json）。
3. `pnpm -C TUI run test`：1328 例全部通过（fail 0）；`pnpm run test:tui` 同结果。
4. `pnpm run check` / `pnpm run build`：21 包全部 OK。
5. `pnpm run test`：21 包全部 OK，其中 TUI 1328/1328、c-flow 201/201、c-spawn 98/98、c-tool 92/92、c-memory 93/93 等。
6. `pnpm run check:docs`：96 篇现行 Markdown / 706 个 .ts，错误 0 / 警告 0。
7. `format` 已作用于本次改动的 TS 与 Markdown（夹具 JSON、package.json 按约定跳过）；`git diff --check` 通过。
8. c-flow 逐节点验收：a2（阶段记录 seq 24，retries 2）、a3（seq 25）、a4（seq 26）、a5（seq 27）、a6（seq 28）、a7（seq 29）依次通过；根节点 `root5` 于整树收尾时通过（seq 30，skipped，整树推进完成）。

## 偏差

1. 流程偏差：批 2–5 在本任务中与本应顺序推进的批 1 并行实现，导致 c-flow 树停在 `a2` 时工作区已有后续批改动；a2 自动验收两次失败于后续批测试的类型错误。已按用户指示把流程问题登记到 `docs/BACKLOG.md`（「流程：c-flow 节点未验收通过时仍并行实现后续批次」），本任务不修复流程本身；a2–a7 改为逐节点验收，全部通过后提交。
2. a6 节点原 `acceptCommand` 写了 `pnpm -C TUI run check:docs`（TUI 无此脚本，根脚本为 `pnpm run check:docs`）；已把该节点验收命令修正为 `pnpm run check:docs`，其余不变，并记录于此。
3. 既定的不承接范围保持：`localLog` 旧开关与旧模型回落（16C/17C）、`/workflows` `/loop` `/group` `/contract` `/council`、历史只读浏览入口、Pin/Daemon/Group、`symbol-normalizer`/`rule-engine` 规则包、`toolBootstrap`/kickoff；`/symbol-unify` 按裁定 C 保留开关/图标/快照并明确提示原文透传。
4. `jobsPanel` 死状态清理后，`focus-frame` 夹具删除 `panel-jobsPanel@w60` 场景并重冻 `panel-completion@w60`（命令描述更新）。
5. 本次改动按项目规范合并为一次 `feat(tui)` 提交（含代码、测试、文档、归档与 BACKLOG / 完成索引），不推送；提交前 `git status` 仅含本任务相关改动。
