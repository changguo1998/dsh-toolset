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

新代（21 包）重建中，已通过的批次：

| 编号 | 批次       | 提交范围                                                   | 内容与验收                                                                                                                                                                               |
| ---- | ---------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | 工程骨架   | `724af742`                                                 | 工作树、删旧代 41 包、21 包清单与脚本、旧代文档归档                                                                                                                                      |
| 1    | 底座甲     | `411a9a89` 至 `4e7e6148`                                   | `c-parse` / `c-command` / `c-path` / `c-cascade` / `c-boundary` / `c-sync` 六包，379 项用例（批次 2 增补后 383 项）                                                                      |
| 2    | 底座乙     | `324b845a` 至 `c7c15592`                                   | `c-memory` / `c-tool` / `c-spawn` 三包 257 项用例，另含 `c-path` 的 `projectCwd` 增补（回批次 1 重验）                                                                                   |
| 3    | 组合与执行 | `c7706b7b` 至 `b7297d76`                                   | `c-channel` / `c-guide` / `c-constrain` / `c-push` / `c-run` 五包 428 项用例；含 c-channel 去 c-memory 依赖与 c-run 增 c-path 依赖                                                       |
| 4    | 流程       | 2026-12-06 单次提交（见 `git log` 的 `feat(c-flow)`）      | `c-flow` 一包 135 项用例；含 `c-push` 改心跳语义（67 项，回退批次 3 重验）与临时测试 profile `profiles/new-gen-batch4/`                                                                  |
| 5    | 固定模式   | 2026-12-07 单次提交（见 `git log` 的 `feat(c-flow-plan)`） | `c-flow-plan` / `c-flow-pipeline8` 两包各 12 例；含 `c-flow` 后序验收与阶段骨架（147 例，回退批次 4 重验）                                                                               |
| 6    | 工具面     | 2026-12-07 单次提交（见 `git log` 的 `feat(c-file)`）      | `c-file` 43 例 / `c-group` 60 例；`c-file` 只读三工具（`read` / `edit` 包装按裁定取消），`c-group` 八动作与回报结算                                                                      |
| 7    | 业务级     | `48992096` / `0cf63ed3` / `1df2dccb`                       | `TUI` 三段交付（7a 入口与最小闭环、7b 命令与面板与状态列、7c cache 段与会话恢复与 `$` 模式），1294 例；`preference-analysis` 骨架（`788b425c`）；临时 profile `profiles/new-gen-batch7/` |

其余批次进度以 `docs/new-generation/IMPLEMENTATION.md` 第 4 节的批次表与各包 `PLAN.md` / `TASKS.md` 为准，各批次通过后在此登记。已关闭批次的追踪文档都在 `docs/archived/`（`2026-12-05-new-gen-batch0.md` 至 `batch3.md`、`2026-12-06-new-gen-batch4.md`、`2026-12-07-new-gen-batch5.md`、`2026-12-07-new-gen-batch6.md`、`2026-12-07-new-gen-batch7.md`）。

批次之外的修复：**插件包真实宿主装配缺口**（2026-12-08 完成）：21 包按 cordis 的 `inject` 硬依赖语义补齐声明，`c-tool` 去掉裸属性回退，`c-command` 登记同名命令前查重；路径 `profiles/new-gen-batch7/` 冒烟里未激活条目由 6 条降为 1 条（仅宿主 `hmr` 的文件监听上限），pending 由 5 条降为 0，`without inject` 由 4 条降为 0。记录见 `docs/implementation/2026-12-08-plugin-assembly-fix.md`。

旧代（41 包）的完成索引已整体归档：`docs/archived/2026-12-05-backlog-old-gen-index.md`（含旧包名、旧计数与旧验收结论，只作历史对照，不再是现状来源）。旧代状态表归档见 `docs/archived/2026-12-05-status-old-gen-snapshot.md`；旧代复用审计归档见 `docs/archived/2026-12-05-architecture-reuse-old-gen-snapshot.md`。

## 2. 未完成项

> 顺序依据：**修复类置顶 → 依赖链 → 工作量升序**（2026-11-03 用户裁定重排并重新编号, 取代 2026-10-18 的「修复类优先 → 依赖深度升序 → 工作量升序」; 组内先看前置关系, 有前置项排在各自前置之后, 再按工作量升序）；同工时任「缺陷优先于行为改动 → 高优先级优先 → 保持原相对顺序」。前置关系另写在各条行内；模块级条目在跨层引用时写明文件路径（如 `<包名>/docs/BACKLOG.md`）。优先级：P0 > P1 > P2 > P3。

- **新代实现 批次 8: 收尾**〔进行中: 2026-12-08〕（登记 2026-12-08）：批次 1–7 已交付 21 个包，本批做全量验收与收尾——全量 `check` / `build` / `test`、`scripts/test-install.sh`、`test:e2e`、`check:docs`、旧包名无残留，随后按需回写 `README.md` / `README.zh.md` / `AGENTS.md` / `docs/PACKAGES.md` / `docs/new-generation/*`，并把各批追踪文档与条目清理到位 → 期望: 各判据全绿（`test:e2e` 按实测只有空面 SKIP，缺口另立条目），人工验收经 `scripts/run-new-gen.sh` 起一次 TUI → P0 → 来源: `docs/new-generation/IMPLEMENTATION.md` 第 4 节批次表第 8 行。
- **TUI 旧代↔新代功能对照缺口：批次 A 命令面补齐**〔进行中: 2026-12-08〕（登记 2026-12-08）：对照审计见 `docs/implementation/2026-12-08-old-new-parity-audit.md`（旧代 45 条命令里 ✗ 21 条、△ 9 条）→ 本批做纯本地命令：别名 `cls` / `exit` / `clean` / `thinking`、带参 `model` / `provider` / `effort` 直切、`copy`（OSC52）、`init`、`symbol-unify`、`detect-char-width`（含宽度重测入口）→ P1 → 来源: 2026-12-08 用户要求「先统计旧代功能再逐项检查」。
- **TUI 旧代↔新代功能对照缺口：批次 B 面板族接线**〔进行中: 2026-12-08〕（登记 2026-12-08）：旧代 `/jobs`、`/skills`、`/tools`、`/workflows`、`/loop`、`/search`、`/group`、`/contract`、`/council` 面板与列表 Enter 的「详情 / guard 策略 / 中断子代理」三动作均未接；数据面代码仍在死副本 `adapter/dsh-panels.ts`（零引用）→ 需要把它们搬到 `adapter/host-*.ts` 再接线 → P1 → 来源: 同上审计第 2 节。
- **TUI 旧代↔新代功能对照缺口：批次 C 退出与日志链**〔进行中: 2026-12-08〕（登记 2026-12-08）：退出确认面板、`/cleanquit`、`/restart` 与交接文件（退出码 75）、启动与退出空会话清理、stderr 桥与噪声过滤、notice 时间来源前缀、声音提醒与按键停铃、小终端警告 → P1（与本文「退出确认面板」条目合并推进）→ 来源: 同上审计第 2.4 / 3 节。
- **TUI 旧代↔新代功能对照缺口：批次 D 状态面与滚动档次**〔进行中: 2026-12-08〕（登记 2026-12-08）：Pin / Daemon / Group 三块、标题栏 flow / daemon / team 开关、cache 判定、virt-tick 闪烁、符号宽度自校正与 `TUI_WIDTH_PROBE`/`TUI_WIDTH_DUMP`、回合区按 Step 翻页与 Home、会话区近顶扩窗、Ctrl+↑↓ 半屏、Backspace 回退输入模式 → P2 → 来源: 同上审计第 2.3 / 2.4 节。
- **TUI 旧代↔新代行为差异待裁定**〔进行中: 2026-12-08〕（登记 2026-12-08）：`Tab` 空输入是否循环焦点（旧代 2026-10-14 裁定取消）、`Esc` 是否清空输入（旧代不清）、`Ctrl+C` 双击窗口 750ms / 1500ms、`Ctrl+D` 是否先弹确认、回合区 PgUp/PgDn 单位（按 Step / 固定 10 行）→ 期望: 由用户逐项裁定后按裁定对齐 → P1 → 来源: 同上审计第 6 节。
- **TUI: Pin / Daemon / Group 三块与标题栏 flow / daemon / team 开关缺服务面**（登记 2026-12-08）：2026-12-08 决策定为「登记不做」——本仓 20 个插件里没有 `pin-note`、`background-daemon`、`agentGroup` 服务面，补面等于新增插件，超出 TUI 对齐任务范围；无面时整块省略本就是旧代口径 → 期望: 若后续新增对应插件，再接状态列三块与标题栏 flow / daemon / team 开关（渲染层与状态字段已就位）→ P3 → 来源: `docs/implementation/2026-12-08-old-new-parity-audit.md` 第 2.4 节第 51、55、56 项与第 3 节第 15、17 项，决策 8。
- **TUI: 模型面工具 `tui_local_log` / `notice_history` 未接**（登记 2026-12-08）：旧代经宿主 `tools.register` 提供两个模型可见工具（本地输出旁路日志、notice 历史原文），新代无 `tools.register` 调用，`adapter/local-log.ts` 与 `adapter/notice-history.ts` 的数据面也未移植 → 期望: 接 `tools.register` 并移植两份数据面（zstd 多帧解压与 `source.form='notice'` 抽取）→ P2 → 来源: 同上审计第 3 节第 23–26 项，决策 9（拆独立任务）。
- **新代 e2e 用例面：进程内装配形态缺 `profile-boot`**（登记 2026-12-08）：`e2e/README.md` 设想经 `@deepseek-ai/dsh/profile-boot` 的 `runProfile()` 在进程内装配真宿主跑七类场景（一轮对话、流程建树到验收、跨会话消息、常驻会话拉起退出、TUI 最小交互、c-file 结构与引用、c-group 编组回报），而宿主 `0.2.2-rc.5` 安装目录里只有 `dsh-app-boot`、没有 profile-boot，故 `test:e2e` 至今是空面并给 SKIP；当前改由 `scripts/run-new-gen.sh`（临时 `DSH_HOME` + 临时 profile，人工或配合 `script -qec` 机械断言）覆盖真宿主验收 → 期望: 定一条路——要么等宿主放出 profile-boot 再按文档补进程内用例，要么把真宿主验收固化成子进程形态的 e2e（`scripts/run-new-gen.sh` 已是雏形，补断言即可）→ P1 → 来源: 批次 8 收尾时的复核（`docs/implementation/2026-12-08-new-gen-batch8.md`）。
- **TUI: 退出确认面板与 `/cleanquit`、`/restart`**（登记 2026-12-08）：旧代的 `Ctrl+D`、双击 `Ctrl+C` 与 `/cleanquit` 都先弹一个合成问答面板（默认高亮「取消」），避免终端/复用器注入的单字节直接结束会话；新代按下即退出，没有确认层，也没有 `/cleanquit`（删除本会话后退出）与 `/restart`（退出码 75 + 交接文件）→ 期望: 用既有问答面板机制做合成确认面板，补两条命令与退出收尾顺序（删会话发生在句柄释放之后、渲染器关闭之前）→ P2 → 来源: 键位对齐时发现的缺口（`docs/archived/2026-12-07-new-gen-batch7.md` 与 2026-12-08 的键位提交）。
- **TUI: `/jobs` 面板与历史会话只读浏览阶段**（登记 2026-12-08）：旧代 `/jobs` 面板（列表 + `Enter` 取消任务）未接；历史面板的 view 阶段（进入某会话只读浏览消息，`↑/↓` 滚动、`PgUp/PgDn` 整段、`Esc` 返回）状态机、渲染与键位都在，但没有进入它的键（旧代同样空缺，故非退化） → 期望: 接 `/jobs`（宿主 `jobs.list` / `kill`，状态列的 Jobs 块已有同源读口）与历史面板的进入键 → P3 → 来源: 同上。：旧代 `TUI/docs/SPEC.md`（894 行）未随新代复制；分层、事件流、状态层与边界已写进新建的 `TUI/docs/DESIGN.md`，但折行、宽度实测、增量重绘与防闪烁的逐条算法仍缺规格篇 → 期望: 按新代实现补渲染规格篇（或明确把规格并入 `DESIGN.md`）→ P2 → 来源: 批次 8 收尾时的文档回写（`docs/implementation/2026-12-08-new-gen-batch8.md`）。
- **TUI 渲染规格篇待补（`TUI/docs/SPEC.md`）**（登记 2026-12-08）：旧代 `TUI/docs/SPEC.md`（894 行）未随新代复制；分层、事件流、状态层与边界已写进新建的 `TUI/docs/DESIGN.md`，但折行、宽度实测、增量重绘与防闪烁的逐条算法仍缺规格篇 → 期望: 按新代实现补渲染规格篇（或明确把规格并入 `DESIGN.md`）→ P2 → 来源: 批次 8 收尾时的文档回写（`docs/implementation/2026-12-08-new-gen-batch8.md`）。
- **TUI: `c_log` 日志回读工具与本地旁路日志未实现**（登记 2026-12-07）：`IMPLEMENTATION.md` 5.21 原定模型面工具 `c_log`（按选项取 `shell` 本地输出旁路日志或 `notice` 宿主 notice 历史原文）本代未登记，`$` 模式改为把输出写会话目录 `shell.log` 供模型按需读 → 期望: 定取舍——要么补 `c_log` 工具并接 `cTool` 登记（需先解决上一条 `inject` 缺口），要么把 5.21 的 `c_log` 一项正式撤掉 → P2 → 来源: 批次 7 的 7c 段收尾记录（`docs/archived/2026-12-07-new-gen-batch7.md`）。
- **TUI: 状态列 Pin / Daemon / Group 三块缺数据面**（登记 2026-12-07）：新代 21 包无 `pin-note` 与 `background-daemon`，`c-group` 只有 `c_group` 模型工具、无只读服务面，故状态列九块只接了 Goal / Todo / Jobs / Agents / Task / Flow 六块，三块整块省略 → 期望: 定取向——要么给 `c-group` 补只读服务面并评估是否新建 pin / daemon 能力，要么把旧代 DESIGN 的九块口径收窄为六块并回写文档 → P2 → 来源: 批次 7 的 7b-5 段（同文件）。
- **TUI: 控制器 `src/app/index.ts` 体积与旧代工厂链路清理**（登记 2026-12-07）：控制器已 1751 行（旧代靠 `runtime/*` 拆分），另有旧代适配层 11 件（`adapter/{approval-tool-calls,context,contracts,perf,search-aggregate,session-ui-state,tool-bootstrap,dsh-events,dsh-session,dsh-panels,dsh-approval}.ts`）生产运行时不走但仍被 `adapter/dsh.ts` 的 `createRealDshAdapter` 与 6 个旧用例引用 → 期望: 把控制器按职责拆回若干模块，并拆掉 `dsh.ts` 的旧工厂与随之无引用的 11 件，同时删掉对应用例 → P2 → 来源: 批次 7 的 7b-6 / 7c 收尾边界（同文件）。
- **c-flow: 只读阶段逐步放开只读类命令**（登记 2026-12-06）：批次 4 定稿的只读阶段拦截取「写类工具名单 + 只读阶段整体拦 `bash` 与 `c_run`」, 只读阶段连只读 shell 也用不了 → 期望: 把整体拦收窄为可配置的只读命令白名单(配置追加, 不改接口), 先放行只读类命令, 写类命令继续拦, 并补对应守成用例 → P2 → 来源: 批次 4 决策 10 的后续放开口径（`docs/implementation/2026-12-06-new-gen-batch4.md`）。
- **c-flow: 阶段记录与变更日志的归档或清理**（登记 2026-12-06）：批次 4 定稿取「不设上限, 全部保留」（决策 7），阶段记录与变更日志条数随时间增长, `cMemory.read` 全量返回会变慢 → 期望: 定一份归档或清理策略(按条数或时间窗归档到 P 级或落文件), 并补对应用例 → P2 → 来源: 批次 4 决策 7 的代价记账（`docs/implementation/2026-12-06-new-gen-batch4.md`）。
- **新代规划: 模型面工具清单同构与逐包核定**〔进行中: 2026-11-21〕（登记 2026-11-21）：新代规划原为四篇（服务面 / 服务面包 / 模型面 / 模型面包）, 形态与口径不一, 且未逐包核对现状 41 个包的模型面工具归属 → 已按用户裁定收敛为单篇包级总览 `docs/new-generation/PACKAGES.md`（21 个包, 每包按功能边界 / 技术方案 / 接口工具三组; 模型面工具 19 个）, 原四篇内容并入后已删除（现状 41 包 57 个工具的逐项去向与迁移判定只在 git 历史可查, 提交 `bdfcfcab` 及之前）→ P1 → 来源：用户 2026-11-21 会话指令（先补全接口, 后裁定格式对齐, 再逐包核定）。

## 3. 里程碑

新代里程碑即 `docs/new-generation/IMPLEMENTATION.md` 第 4 节的批次表（批次 0 骨架 → 1–7 逐层 → 8 收尾）；各批验收标准写在批次表与第 9 节「验收口径」，已通过批次登记在本文件 §1，未完成项在 §2。

旧代里程碑与已完成项见 `docs/archived/2026-12-05-backlog-old-gen-index.md`。

## 4. 插件规划（未建包）

> 每个包 = 本仓库一个目录（`package.json` 的 `dsh.bundle` + `cordis.patch.yml` 集成契约）；命名与接口以 `docs/new-generation/PACKAGES.md` 为准，包清单见 `docs/PACKAGES.md`。

当前无未建包插件：新代 21 包全部由 `docs/new-generation/PACKAGES.md` 定名。

## 5. TUI 侧

→ TUI 随批次 7 重建，本清单只维护跨包功能项；TUI 包内的待办在那个包的 `docs/BACKLOG.md`（建成后建）。

## 6. 挂起（未来计划，暂不接取）

> 用户裁定挂起、暂不接取；**保留调研结论备查**，避免以后重复排查。每条写明恢复条件；恢复后再挪回 §2 并重新排序编号。

（当前无挂起项。）
