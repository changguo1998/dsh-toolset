# 待开发功能清单

> 职责：待办全集：缺陷 + 功能 + 里程碑 + 插件规划
> 不负责：现状描述（新代状态表待重建；旧代快照见 `docs/archived/2026-12-05-status-old-gen-snapshot.md`）
> 过期条件：无

> 本清单只列**未完成**项；已完成项见 §1（新代尚未产生）与 `docs/archived/`（旧代快照），不在此重复。
> 设计依据：`docs/host/AGENT-ARCHITECTURE-ANALOGY.md`（架构与接口对照）、`archive/PI-DSH-FEATURE-COMPARISON.md`（pi→dsh 迁移基线差距，归档调研）。实现时以根目录 `docs/host/DSH-CTX-API.md` 对齐宿主接口。
> 基线：dsh `0.2.2-rc.5`（2026-11-19 抬版：rc.3 → rc.5 无代码改动，`install.sh` 默认版本与版本串已抬到 rc.5，宿主实装待用户执行 install.sh；对照见 `docs/host/HOST-UPGRADE-0.2.2-rc.5.md`，上一步 `0.2.2-rc.3` 见 `docs/host/HOST-UPGRADE-0.2.2-rc.3.md`）。
> 编号口径：`#N` **仅供阅读**——不用于追踪文档的命名与引用；**每次整理时按当前顺序从 1 起重新编号**（不保证稳定，勿作跨引用）；与其它层 BACKLOG 的编号互不关联，跨层引用须写明文件路径。
> 优先级：**P0** 架构主线；**P1** 核心体验补齐；**P2** 长尾。状态标记：`[x]` 已实现（仅第 1 节索引使用）、`[~]` 部分实现（注明未含部分）、无标记 = 未实现。

## 1. 已完成索引

新代（21 包）重建已完成，已通过的批次：

| 编号 | 批次                | 提交范围                                                                    | 内容与验收                                                                                                                                                                                                                                                                                                                                 |
| ---- | ------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0    | 工程骨架            | `724af742`                                                                  | 工作树、删旧代 41 包、21 包清单与脚本、旧代文档归档                                                                                                                                                                                                                                                                                        |
| 1    | 底座甲              | `411a9a89` 至 `4e7e6148`                                                    | `c-parse` / `c-command` / `c-path` / `c-cascade` / `c-boundary` / `c-sync` 六包，379 项用例（批次 2 增补后 383 项）                                                                                                                                                                                                                        |
| 2    | 底座乙              | `324b845a` 至 `c7c15592`                                                    | `c-memory` / `c-tool` / `c-spawn` 三包 257 项用例，另含 `c-path` 的 `projectCwd` 增补（回批次 1 重验）                                                                                                                                                                                                                                     |
| 3    | 组合与执行          | `c7706b7b` 至 `b7297d76`                                                    | `c-channel` / `c-guide` / `c-constrain` / `c-push` / `c-run` 五包 428 项用例；含 c-channel 去 c-memory 依赖与 c-run 增 c-path 依赖                                                                                                                                                                                                         |
| 4    | 流程                | 2026-12-06 单次提交（见 `git log` 的 `feat(c-flow)`）                       | `c-flow` 一包 135 项用例；含 `c-push` 改心跳语义（67 项，回退批次 3 重验）与临时测试 profile `profiles/new-gen-batch4/`                                                                                                                                                                                                                    |
| 5    | 固定模式            | 2026-12-07 单次提交（见 `git log` 的 `feat(c-flow-plan)`）                  | `c-flow-plan` / `c-flow-pipeline8` 两包各 12 例；含 `c-flow` 后序验收与阶段骨架（147 例，回退批次 4 重验）                                                                                                                                                                                                                                 |
| 6    | 工具面              | 2026-12-07 单次提交（见 `git log` 的 `feat(c-file)`）                       | `c-file` 43 例 / `c-group` 60 例；`c-file` 只读三工具（`read` / `edit` 包装按裁定取消），`c-group` 八动作与回报结算                                                                                                                                                                                                                        |
| 7    | 业务级              | `48992096` / `0cf63ed3` / `1df2dccb`                                        | `TUI` 三段交付（7a 入口与最小闭环、7b 命令与面板与状态列、7c cache 段与会话恢复与 `$` 模式），1294 例；`preference-analysis` 骨架（`788b425c`）；临时 profile `profiles/new-gen-batch7/`                                                                                                                                                   |
| 8    | TUI 对齐批 A 命令面 | `8b74b6e9` / `e212949b` 等                                                  | 别名 `cls` / `exit` / `thinking`，带参 `model` / `provider` / `effort` 直切，`/copy`、`/init`、`/symbol-unify`、`/detect-char-width`；用例 `tests/app-parity-commands.test.ts` 等                                                                                                                                                          |
| 9    | TUI 对齐批 C 退出链 | `161d3d0e` / `48c607f9` / `3c332a03` / `64567145`                           | 退出确认面板、`/cleanquit`、`/restart`（交接文件 + 退出码 75）、启动与退出空会话清理、stderr 桥与噪声过滤、notice 时间来源前缀、声音提醒与小终端警告                                                                                                                                                                                       |
| 10   | TUI 对齐批 D 状态面 | `dbec6769` / `e59ebec9` / `342d259a` / `f9b6571e` / `620b80e9` / `4f5089a5` | 回合区按 Step 翻页与 Home、会话区近顶扩窗、`Ctrl+↑↓` 半屏、Backspace 回退输入模式、virt-tick 闪烁、cache 命中判定、宽度按需实测与 `TUI_WIDTH_PROBE` / `TUI_WIDTH_DUMP`                                                                                                                                                                     |
| 11   | TUI 行为差异裁定    | `1ed8da01` / `8b74b6e9` / `161d3d0e`                                        | 决策 4–7 全取 a：`Tab` 不循环焦点、`Esc` 不清空输入、双击窗口 750ms、`Ctrl+D` 先弹确认面板、回合区按 Step 翻页；审计 §6 五项已定稿                                                                                                                                                                                                         |
| 12   | TUI 标题栏开关      | `935c6646` / `4cf9d93f` / `af2a4ce3` / `222f3091`                           | team 接 `agentTeams.isEnabled`、定时接 `cPush.status().scheduled`、flow 接 `cFlow.status().mode === "pipeline8"`；移除详略符号（`md-text_long`）                                                                                                                                                                                           |
| 13   | TUI `/jobs` 面板    | `919c334e`                                                                  | `/jobs` 列表、键位与 Enter 取消任务；另接 `/skills` `/tools` `/search` 与列表 Enter 主操作                                                                                                                                                                                                                                                 |
| 14   | 新代规划同构        | 主分支 `bdfcfcab` 等                                                        | 收敛为单篇 `docs/new-generation/PACKAGES.md`（21 包、14 个模型面工具），与 `IMPLEMENTATION.md` 计数一致；旧四篇删除                                                                                                                                                                                                                        |
| 15   | 收尾（批次 8）      | 见 `docs/archived/2026-12-08-new-gen-batch8.md`                             | 全量 `check` / `build` / `test`（21 包 1721 例）、`test-install.sh`、`check:docs` 全绿；`test:e2e` 空面 SKIP 并另立条目；旧包名 0 残留；新增人工验收入口 `scripts/run-new-gen.sh`；`README.md` / `README.zh.md` / `docs/PACKAGES.md` 回写到 21 包现状；人工验收经用户 2026-12-12 确认可收尾                                                |
| 16   | 模型面工具 `c_log`  | 见 `docs/archived/2026-12-12-c-log.md`                                      | 单工具取代旧代 `tui_local_log` / `notice_history`：`shell` 读会话目录 `shell.log`（含 `.1` 轮转副本），`notice` 走宿主读取链抽 `source.form='notice'` 原文；参数 `source` / `limit` / `since`；经 `cTool.register` 登记；TUI 1371 例全过                                                                                                   |
| 17   | TUI 渲染规格篇      | 见 `docs/archived/2026-12-12-tui-render-spec.md`                            | 新增 `TUI/docs/SPEC.md`：总原则、七段流水线、折行与字符宽度（`TUI_WIDTH_PROBE` / `TUI_WIDTH_DUMP`）、Box 布局、帧几何与各区域规格（标题栏 / 状态列六块 / 会话区 / 回合区 / 输入区 / 提示行 / 面板）、排版输出契约与不变量、渲染层（先擦后写 / 同步输出 / 游程增量 / 合帧）、主题契约、与旧代差异、已评估未采用三项；`check:docs` 0 错 0 警 |

批次验收标准与验收口径以 `docs/new-generation/IMPLEMENTATION.md` 第 4 节批次表与第 9 节为准，各批次通过后在此登记。批次 0 至 8 的追踪文档都已归档到 `docs/archived/`（`2026-12-05-new-gen-batch0.md` 至 `batch3.md`、`2026-12-06-new-gen-batch4.md`、`2026-12-07-new-gen-batch5.md`、`2026-12-07-new-gen-batch6.md`、`2026-12-07-new-gen-batch7.md`、`2026-12-08-new-gen-batch8.md`）；进行中的追踪文档在 `docs/implementation/`（TUI 对齐与对照审计）。

批次之外的修复：**插件包真实宿主装配缺口**（2026-12-08 完成）：21 包按 cordis 的 `inject` 硬依赖语义补齐声明，`c-tool` 去掉裸属性回退，`c-command` 登记同名命令前查重；路径 `profiles/new-gen-batch7/` 冒烟里未激活条目由 6 条降为 1 条（仅宿主 `hmr` 的文件监听上限），pending 由 5 条降为 0，`without inject` 由 4 条降为 0。记录见 `docs/archived/2026-12-08-plugin-assembly-fix.md`。

旧代（41 包）的完成索引已整体归档：`docs/archived/2026-12-05-backlog-old-gen-index.md`（含旧包名、旧计数与旧验收结论，只作历史对照，不再是现状来源）。旧代状态表归档见 `docs/archived/2026-12-05-status-old-gen-snapshot.md`；旧代复用审计归档见 `docs/archived/2026-12-05-architecture-reuse-old-gen-snapshot.md`。

## 2. 未完成项

> 顺序依据：**修复类置顶 → 依赖链 → 工作量升序**（2026-11-03 用户裁定重排并重新编号, 取代 2026-10-18 的「修复类优先 → 依赖深度升序 → 工作量升序」; 组内先看前置关系, 有前置项排在各自前置之后, 再按工作量升序）；同工时任「缺陷优先于行为改动 → 高优先级优先 → 保持原相对顺序」。前置关系另写在各条行内；模块级条目在跨层引用时写明文件路径（如 `<包名>/docs/BACKLOG.md`）。优先级：P0 > P1 > P2 > P3。

- **TUI 旧代↔新代功能对照缺口：批次 B 面板族接线（余项）**（登记 2026-12-08；2026-12-12 用户裁定**不做**）：`/jobs` `/skills` `/tools` `/search` 与列表 Enter 主操作已接（`919c334e`）；未接的 `/workflows` `/loop` `/group` `/contract` `/council` 五个面板（分别依赖 `workflow` 运行集合、`metricLoop`、`agentGroup`、goal-contract 与 `subagents.startActivation`，本仓无对应服务面）与历史面板只读浏览进入键（`history-view` action 与 reducer 已在，无派发方）按此裁定不做 → 恢复条件: 后续新增上述服务面，或明确提出历史会话只读浏览需求时再评估 → P3 → 来源: `docs/implementation/2026-12-08-old-new-parity-audit.md` 第 2 节与 `docs/implementation/2026-12-08-tui-parity-restore.md` 偏差 1。
- **TUI: Pin / Daemon / Group 三块缺数据面**（登记 2026-12-08；2026-12-12 用户裁定**不做**）：状态列九块只接 Goal / Todo / Jobs / Agents / Task / Flow 六块，Pin / Daemon / Group 整块省略——本仓 20 个插件无 `pin-note`、`background-daemon` 服务面，`c-group` 只有模型工具、无只读面；标题栏三处开关已另接真实服务（`935c6646` / `4cf9d93f` / `af2a4ce3`），详略符号已移除（`222f3091`）→ 恢复条件: 后续新增对应插件或只读服务面时再接三块 → P3 → 来源: 审计第 2.4 节第 51、55、56 项与第 3 节第 15、17 项，决策 8。
- **新代 e2e 用例面：进程内装配形态缺 `profile-boot`**（登记 2026-12-08）：`e2e/README.md` 设想经 `@deepseek-ai/dsh/profile-boot` 的 `runProfile()` 在进程内装配真宿主跑七类场景（一轮对话、流程建树到验收、跨会话消息、常驻会话拉起退出、TUI 最小交互、c-file 结构与引用、c-group 编组回报），而宿主 `0.2.2-rc.5` 安装目录里只有 `dsh-app-boot`、没有 profile-boot，故 `test:e2e` 至今是空面并给 SKIP；当前改由 `scripts/run-new-gen.sh`（临时 `DSH_HOME` + 临时 profile，人工或配合 `script -qec` 机械断言）覆盖真宿主验收 → 期望: 定一条路——要么等宿主放出 profile-boot 再按文档补进程内用例，要么把真宿主验收固化成子进程形态的 e2e（`scripts/run-new-gen.sh` 已是雏形，补断言即可）→ P1 → 来源: 批次 8 收尾时的复核（`docs/archived/2026-12-08-new-gen-batch8.md`）。
- **TUI: 控制器 `src/app/index.ts` 体积与旧适配层清理**（登记 2026-12-07, 2026-12-12 更新）：控制器已 2588 行（旧代靠 `runtime/*` 拆分）；旧适配层 11 件（`adapter/{approval-tool-calls,context,contracts,perf,search-aggregate,session-ui-state,tool-bootstrap,dsh-events,dsh-session,dsh-panels,dsh-approval}.ts`）生产运行时不走，但并非零引用——`adapter/dsh.ts` 的公共导出桶仍被多个 `src` 文件按类型引用，`createRealDshAdapter` 被 6 个用例引用，故删除需连同类型导出一起迁 → 期望: 把控制器按职责拆回若干模块，拆掉旧工厂与随之无引用的适配层，同步改类型来源与用例 → P2 → 来源: 批次 7 的 7b-6 / 7c 收尾边界与 2026-12-08 审计第 3 节第 34 项。
- **c-flow: 只读阶段逐步放开只读类命令**（登记 2026-12-06）：批次 4 定稿的只读阶段拦截取「写类工具名单 + 只读阶段整体拦 `bash` 与 `c_run`」, 只读阶段连只读 shell 也用不了（`c-flow/src/gate.ts` 的 `WRITE_TOOL_NAMES` / `SHELL_TOOL_NAMES` 现状未改）→ 期望: 把整体拦收窄为可配置的只读命令白名单(配置追加, 不改接口), 先放行只读类命令, 写类命令继续拦, 并补对应守成用例 → P2 → 来源: 批次 4 决策 10 的后续放开口径（`docs/implementation/2026-12-06-new-gen-batch4.md`）。
- **c-flow: 阶段记录与变更日志的归档或清理**（登记 2026-12-06）：批次 4 定稿取「不设上限, 全部保留」（决策 7），阶段记录与变更日志条数随时间增长, `cMemory.read` 全量返回会变慢 → 期望: 定一份归档或清理策略(按条数或时间窗归档到 P 级或落文件), 并补对应用例 → P2 → 来源: 批次 4 决策 7 的代价记账（`docs/implementation/2026-12-06-new-gen-batch4.md`）。

## 3. 里程碑

新代里程碑即 `docs/new-generation/IMPLEMENTATION.md` 第 4 节的批次表（批次 0 骨架 → 1–7 逐层 → 8 收尾）；各批验收标准写在批次表与第 9 节「验收口径」，已通过批次登记在本文件 §1，未完成项在 §2。

旧代里程碑与已完成项见 `docs/archived/2026-12-05-backlog-old-gen-index.md`。

## 4. 插件规划（未建包）

> 每个包 = 本仓库一个目录（`package.json` 的 `dsh.bundle` + `cordis.patch.yml` 集成契约）；命名与接口以 `docs/new-generation/PACKAGES.md` 为准，包清单见 `docs/PACKAGES.md`。

当前无未建包插件：新代 21 包全部由 `docs/new-generation/PACKAGES.md` 定名。

## 5. TUI 侧

→ TUI 随批次 7 重建完成，包内暂无独立 `docs/BACKLOG.md`；本清单只维护跨包条目，TUI 相关项记在 §2。

## 6. 挂起（未来计划，暂不接取）

> 用户裁定挂起、暂不接取；**保留调研结论备查**，避免以后重复排查。每条写明恢复条件；恢复后再挪回 §2 并重新排序编号。

（当前无挂起项。）
