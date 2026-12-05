# 旧代复用审计快照（基线 DSH 0.2.2-rc.1；归档于 2026-12-05）

> **已归档**（2026-12-05）：本文件是旧代（41 包）的复用审计快照（33 行审计表），只作历史对照。
> 新代（21 包）的「官方等价物 / 复用 / 并存」判定待各包批次落地后重做；在此之前不以此表作取舍依据。
> 归档原因：旧代包的对照结论对新代 `c-*` 包不成立，留在 `docs/` 顶层会误导读者。

> 职责：回答「本仓 37 个包（TUI + 36 插件）里，哪些能力官方已经有了、哪些该改用官方包、哪些该保留或并存」（审计快照 31 包：2026-10-02 基线 18 个，其后补入 `md-logic` / `md-map` / `auto-approve`，2026-10-20 补审 `herdr-use` / `md-table-check` / `background-daemon` / `preference-analysis` / `session-paths` / `script-interpreter` / `agent-group`，2026-10-22 补审 `timer` / `behavior-correction`；2026-11-03 补审 `coagent` / `tool-consult` / `escalation-hint`；2026-11-15 移除 `ponytail`（随包删除），覆盖 33 包）
> 不负责：接口怎么用（见 `docs/host/DSH-CTX-API.md`）、有哪些官方包（见 `docs/host/HOST-PACKAGES.md`）、升级差异（见 `docs/host/HOST-UPGRADE-0.2.2-rc.5.md` / `docs/host/HOST-UPGRADE-0.2.2-rc.3.md` / `docs/host/HOST-UPGRADE-0.2.2-rc.1.md` / `docs/host/HOST-UPGRADE-0.2.1-rc.5.md` / `docs/host/HOST-UPGRADE-0.2.0-rc.2.md`）
> 过期条件：官方发布新的「文件摘要 / 知识记忆 / 行级锚定编辑」类能力，或本仓新增 / 删除包时重做

> 口径：官方基线 `dsh 0.2.2-rc.1`（源码 tag 口径 372 个包目录；安装树计数与 fff 活跃挂载数字按 2026-11-16 rc.3 升级后的实测见 `docs/host/HOST-PACKAGES.md`）；本仓 **37 个包 = TUI + 36 个插件**（审计总表 **33 行** = 2026-10-22 的 31 行历史快照 + 2026-11-03 补审 3 行 − 2026-11-15 移除 `ponytail` 1 行，**尚未覆盖** `term-check` / `pin-note` / `flow-track`；清单见 `AGENTS.md`「结构与约定」）。
> 判据：① 能力是否重合（同一诉求）；② 官方是否有等价物；③ 我们是否已在复用官方底座。三者交叉后给「改用 / 保留 / 并存」。
> 结论分布：**改用 0 / 保留 23 / 并存 10**（总表 33 行；2026-10-02 审计时为 18 行 = TUI + 17 包，其后补入 `md-logic` / `md-map` / `auto-approve`，2026-10-20 补审 7 包：保留 5 `herdr-use` / `md-table-check` / `background-daemon` / `preference-analysis` / `agent-group`、并存 2 `session-paths` / `script-interpreter`，2026-10-22 补审 2 包：并存 1 `timer`、保留 1 `behavior-correction`，2026-11-03 补审 3 包：并存 1 `tool-consult`、保留 2 `coagent` / `escalation-hint`，2026-11-15 移除 `ponytail`（原保留）1 行）。改造点见 §4。**本文件经子代理审阅后修订一轮**（见 §7）：三处事实性修正是——官方**有**文件级读后改前守卫、官方**有**会话日志 FTS5 检索（缺省关闭）、「双重截断」风险不存在。
>
> 2026-10-20 重审（条目 2，主会话）：29 模块全量入表，7 个缺审包补齐；§4 的 B 已执行、D / E / FTS5 观察项明示关闭（见 §4）；基线于 **2026-10-21 升至 `0.2.1-rc.2`**（追踪文档 `docs/archived/2026-10-21-host-upgrade-0.2.1-rc.2.md`，全局安装 + HOST-PACKAGES 重生成）；§0 回查完成：总表口径更新（安装树 294 / 挂载 100），`background-daemon` 行注记保留（官方 `schedule` 未挂、自动化 #12 与自建链路职责不叠加）。

## 0. 结论总表

| 包 | 官方最接近的面 | 重合度 | 结论 | 一句话理由 |
|---|---|---|---|---|
| `hash-edit` | `tool-fs`（`read`/`edit`）+ **`fs-observation-policy`**、`tool-str-replace-editor` | 中 | **并存** | 官方已有**文件级**「读后改前 + 版本守卫」（变更即拒 `FS_STALE_VERSION`；`0.2.2-rc.1` 起 base 缺省关闭, 可在 profile patch 打开）；`hash-edit` 的差异化是**行级 LINE:HASH 锚点定位与漂移检测 + 整批原子拒绝**，而不是「官方没有陈旧校验」 |
| `fs-digest` | `tool-fs` / `fs` / `fs-local`（缝） | 低 | **保留** | 官方**没有**文件摘要 / 结构视图工具（277 包描述扫描 + 官方模型工具名全表均无 outline / digest / summary），`fs_digest` 的 outline / signatures / pruned 三模式无对应物 |
| `session-title-cutoff` | `session-title-llm` / `session-title-all-prompts-llm` | 高（同 provider 位） | **并存** | 同占 `ctx.sessionTitle` 唯一 provider；「裁剪窗口到最近一次 git commit 之后」官方没有；已复用官方 `session-title-llm` 的生成策略（按约定路径动态 import 官方模块） |
| `command-template` | `commands`、`workflow` / `tool-workflow` | 中 | **并存** | 「人面模板目录 + 模板级模型选择 + 多步编排」官方没有（官方只有模型侧 workflow 脚本与裸命令注册）；执行侧已复用宿主 subagents / workflow / ptc |
| `context-report` | `session-stats`、`session-turn-outline`、`session-telemetry` | 中 | **保留（已收窄，2026-10-06）** | 曾**自折叠** turns / 墙钟，与官方 `sessionStats` 逐项重合 → 已按 §4 A 收窄：删除同类折叠，回合/步/墙钟改读官方投影，本包只留 token 分桶与上下文占用（官方空缺） |
| `session-channel` | `session-query`、`session-reference`、**`team/agent-team`** | 低 | **保留** | 官方两个读写面都是**只读**（查询 / 快照引用）；**同会话**持久 peer mailbox 官方有实现（`team/agent-team`，rc.3 转正已随 base 挂载，Team mode 缺省关），**跨会话 / 跨进程写**（消息、委托、共享 KV、任务回传）仍无等价物 |
| `output-compress` | `spill` / `spill-local` / `spill-policy`、`compaction-tool-result-pruner` | 中 | **并存（互补）** | 官方阈值管**模型可见面**（超预算转 preview + locator）并做 surface 裁剪；我们**读取 spill 通知与文件**做摘要入库。我们从不回写事件 → 不存在「双重截断」；要做的是把分工与阈值语义写进 DESIGN |
| `rule-engine` | `agent-instructions`、`hook-protocol`、`hooks-*`、**`repeat-tool-reminder`** | 中 | **保留** | 官方有 `agent-instructions`（静态指令文件）、`repeat-tool-reminder`（**单点**内置提醒）与外部 agent 的 hooks 接入；**规则表 + 多节点注入 + 消费者框架**官方无 |
| `symbol-normalizer` | `agent-instructions` | 低 | **保留** | 符号规范（展示归一 + 回合审查）是项目约定；官方只负责加载指令文件 |
| `memory-base` | `storage` / `storage-domain` / `storage-json`、**`session-query-sqlite`** | 中 | **保留** | 官方**有**检索面，但只覆盖**会话日志**（FTS5 搜索，base 已挂载、缺省 `openAt: never` 未开启）；缺的是**知识条目 / 持久记忆语义**：写穿入库、重要度、合并 / 淘汰 / 巩固与隐私过滤 |
| `task-engine` | `workflow` / `tool-workflow`、`tool-todo`、`plan-mode` | 中 | **保留** | 官方 workflow 是模型侧脚本编排、todo / plan 是轻状态；**门禁 + 验收（RET）+ 帧状态机 + 执行后端**官方无；执行侧已复用宿主 subagents / workflowEngine / ptcRuntime（reflect 可选读）与 approval / tokenMeter / agentDefaultModel |
| `goal-contract` | `goal` / `tool-goal`、`userQuestions` | 中 | **保留** | 官方 goal 只有状态与生命周期；「Done-when 契约起草 + 可验证条款」是扩展，且已复用官方 goals / userQuestions |
| `metric-loop` | **`tool-ralph`**、**`goal-round-driver`**、`schedule`（未挂）、`workflow` | 中 | **保留（已裁定 A，2026-10-06）** | 官方两条循环面中**只有 `goal-round-driver` 在位**（`dsh-base` 装配，需已建且 armed 的 goal）；`tool-ralph` 是 base 默认 `disabled: true`（`dsh-base/cordis.patch.yml:447-449`，一行 overlay 可恢复），本项目不启用。`metric-loop` 不可替代的是**测量命令驱动的指标循环 + plateau / 边界停止 + 状态文件跨进程**——分工口径见 `metric-loop/README.md`「与官方循环机制的分工」 |
| `security-guard` | `sandbox-policy`、`permission-presets`、`experimental-auto-review` | 中 | **并存** | 官方管「沙箱等级 + 审批预设（+ 实验性逐工具 LLM 审查，未挂）」；我们在 `tools/pre-execute` 做**命令 / 路径模式拦截**（该点官方无竞争监听，deny 可达；「先于官方策略」是当前实现事实，无显式顺序契约） |
| `auto-approve`（2026-10-18 新增包） | `user-approval`（`approval/request` 链）、`experimental-auto-review`（未挂）、`permission-presets` | 高 | **并存（自研）** | 官方只给一次性授权与全拒策略；我们在审批链上做名单 / 指纹 / 只读类 / 沙箱升级 / LLM 灰区审查的逐次裁定（未命中仍交 TUI 面板）。不挂官方 auto-review；官方 `/policy never` 仍在链分发前短路，`security-guard` 仍是最终否决者 |
| `md-logic`（2026-10-02 新增包） | `tool-fs`（`read`）、`tool-fs-search`、官方无「文件结构视图」类包 | 低 | **保留** | Markdown 逻辑结构（节树 / 块 / 链接清单，带行范围），官方无等价物；与 `fs-digest` 的分工是「轻量快览 vs 真实解析深查」 |
| `md-map`（2026-10-02 新增包） | `tool-fs-search`、官方无「文档引用图 / 影响面」类包 | 低 | **保留** | 项目级 Markdown 引用图（锚点 / 跨文档链接 / wiki / 断链 / 影响面），官方无等价物；复用 `md-logic` 做单文件解析 |
| `herdr-integration` | 无 | 无 | **保留** | 本机 herdr 面板桥，官方无对应物 |
| `TUI` | `client-ui-*`（53 包，Web / 桌面） | 低 | **保留** | 官方客户端是浏览器 / 桌面面；终端 TUI 是不同形态，且本项目「只用 TUI、走 profile 全局组合」是既定口径 |
| `ast-tools` | `tool-fs-search`（`grep` / `glob`）、`code-map` | 中 | **保留** | 官方检索是**文本级**，AST 形态查询（ast-grep）官方没有；**已注册模型侧工具** `ast_query`（search / outline / rules）+ `ast_replace`（默认 dry-run），`inject: ["tools", "fs"]`（2026-10-02 落地；2026-11-08 写面改走 `ctx.fs`） |
| `code-map` | `lsp`、`tool-fs-search` | 低 | **保留** | 项目级结构索引 / 影响面 / 候选调用图官方没有；**LSP 语义层已接线但当前不可达**（LSP 三件套不随包分发，见 §5） |
| `herdr-use`（2026-10-20 补审） | 无 | 无 | **保留** | 本机 herdr 伪终端层（读屏 / 注入 / 进程探活），官方无对应物；与 `herdr-integration`（会话桥）同域、无官方替代 |
| `md-table-check`（2026-10-20 补审） | `agent-instructions`、`rule-engine` 类 | 低 | **保留** | 回复正文表格列数检查（rule-engine 消费者，只报不改），项目专属约定；官方无等价物 |
| `background-daemon`（2026-10-20 补审） | `schedule`（未挂）、`metric-loop` 类 | 中 | **保留** | 进程内守护投递 / 重试 / 持久化（任务表 now memory/SQLite，2026-10-20 entries 5+6）；官方 `schedule` 未挂、`metric-loop` 是测量循环非投递器。**注**：0.2.1-rc.2 官方把「自动化任务」并入 Web 内置（见 `HOST-UPGRADE-0.2.1-rc.2.md` #12），若升级基线需回查是否与本包职责叠加 |
| `preference-analysis`（2026-10-20 补审） | 无 | 无 | **保留** | 偏好观测（session/event 三信号）→ 跨会话账簿 → 高置信写 memory、提议待审；官方无等价物 |
| `session-paths`（2026-10-20 补审） | `dsh-paths`（宿主目录编码面） | 高（同编码口径） | **并存** | 复刻宿主 `encodeSegment` / `projectKey` / `projectDir` / `sessionDir` 并暴露为 `sessionPaths` 服务供 7+ 插件共用，`ensureSessionDir` 是唯一写盘入口；官方编码口径一致，差异在「以服务形式共享 + 写盘约束」，不含自有能力 |
| `script-interpreter`（2026-10-20 补审） | `tool-bash`（命令执行面） | 中 | **并存** | 官方 bash 覆盖通用命令执行；本包做**语言探测驱动的解释器执行**（python / node / sh、venv/uv 探测、回执带解释器路径），bash 保留显式启用；两执行面按语言与意图区分 |
| `agent-group`（2026-10-20 补审） | `team/agent-team` + `team/tool-agent-team`（rc.3 转正，已随 `dsh-base` 挂载；Team mode 缺省关，接入见 `docs/archived/2026-11-16-agent-team-adoption.md`） | 低 | **保留** | 群组协议（组 / 成员 / 主从与平等连接 / 广播 / 懒判定结算 / 状态面），自建 session-channel 分层；官方 team 是**子代理树内的持久任务板**（成员=同树子代理、CA 任务板），无跨会话群组/等级/懒判定，不替代本包 |
| `clock-base`（原名 `timer`, 2026-10-22 补审） | `cordis-plugin-timer`（宿主定时器面） | 高（同诉求） | **并存** | 本包只把 `now()` / `schedule()` / `interval()` 与手控假时钟 `ManualClock` 包成服务 `clock` 供本仓共用（provide `clock`，不 inject 官方面）；与宿主 `cordis-plugin-timer` **并存、不包装**，排期随调用方 fiber 卸载撤销 |
| `behavior-correction`（2026-10-22 补审） | `agent-instructions`、`hook-protocol` / `hooks-*` | 低 | **保留** | rule-engine 的 `tools/pre-execute` guard 消费者：拦「该用专用工具却走 shell」并指路（现为 bash 里跑 herdr → 指向 `herdr_run` / `herdr_text` / `herdr_key`（写类）与 `herdr_read` / `herdr_list`（查看类））；官方 hooks / 静态指令无这类「意图错位」判定 |
| `coagent`（2026-11-03 补审） | `subagents`（进程内子代理）、`sessions` | 低 | **保留** | 长驻 agent 的**拉起与收尾**：经 `herdrUse` 建终端并在其交互 shell 里发 `fffdsh`，用 session-channel 的 `peers` 认领新会话；官方 `subagents` 是进程内子代理，无「终端会话 + 跨会话认领」形态，派任务与编排分别归 session-channel / agent-group |
| `tool-consult`（2026-11-03 补审） | `tools` 注册面（`tools.restrict` 遮罩原语） | 中 | **并存** | 用官方 `tools.restrict` 做单条活动遮罩，本包负责「按需求检索 + 咨询即授权 + 会话 / 回合两档揭示（会话内只增不减）」；官方工具面只给注册与遮罩原语，无按需揭示策略 |
| `escalation-hint`（2026-11-03 补审） | `tools/post-execute`（waterfall）、`sandbox-policy` | 低 | **保留** | 订阅官方 `tools/post-execute`，在「沙箱拒绝但宿主没给升级提示」时经 `additionalContexts` 追加带 `sandbox_permissions` 的重试指引（只提示不拦截）；官方无这条补齐链路 |

## 1. 保留项（24）的共同理由

官方在这 24 个诉求上**没有等价能力**（表中逐条给了最接近的官方面，或为「无」）：文件摘要 / 结构视图、行级锚定编辑（官方只有文件级）、知识条目与记忆语义、AST 形态检索、项目级结构地图、Markdown 结构视图与文档引用图、规则表 + 多节点注入 + 消费者框架、模式阶梯注入、任务门禁与验收、Done-when 契约、指标驱动的循环、跨会话写入、符号规范、终端 TUI、herdr 桥、herdr 伪终端读写、表格列数检查、进程内守护投递、偏好账簿、群组协议与状态、「该用专用工具却走 shell」的拦截指路、长驻 agent 拉起与收尾、沙箱升级提示补齐（2026-10-20 补审 5 项、2026-10-22 补审 1 项、2026-11-03 补审 2 项并入）。

两处「看起来像但没有替代」的对照：`metric-loop` 的循环诉求官方有 `tool-ralph` / `goal-round-driver`（区别在「指标测量 + 边界判定 + 跨进程状态」）；`memory-base` 的检索诉求官方有会话日志 FTS5（区别在「知识 / 记忆语义」）。

## 2. 并存项（10）的边界

| 并存对 | 谁负责哪一段 | 模型面 / 人面处理 |
|---|---|---|
| `hash-edit` ⇄ 官方 `read` / `edit`（`tool-fs` + `fs-observation-policy`） | 官方：文件级「读后改前 + 版本守卫」（`FS_STALE_VERSION`）；`hash-edit`：**行级**锚点定位与漂移检测、一次提交多条编辑且任一条失效整批拒绝。读写面已于 2026-11-08 改走 `ctx.fs`（§4 D），围栏与原子写同源，剩下的分歧只有**粒度** | 两者都在模型工具面；分歧点是**粒度**，靠工具描述区分（先例：`fs_digest` 与 `code-map` 并存） |
| `context-report` ⇄ `session-stats` / `session-turn-outline` | 官方投影：轮次 / 步数 / 墙钟 / 回合大纲；`context-report`：token 与上下文占用、三档报告（**回合/墙钟已改为读官方投影**，不再自折叠） | 只有 `context_report` 在模型面；官方投影是服务面，供我们读取（§4 A 已落地） |
| `output-compress` ⇄ `spill-policy` / `compaction-tool-result-pruner` | 官方：**模型可见面**的超预算处理（preview + locator）与 surface 裁剪；我们：以 spill 为上游输入做**有损摘要入库 + 分片**（知识库可检索），不回写事件 | 官方两行已挂载；要做的是**阈值语义的文档口径**（§4 B），不是修冲突 |
| `command-template` ⇄ `commands` / `workflow` / `tool-workflow` | 官方：命令注册表 + 模型侧 JS 编排；我们：**人面** `/playbook` 模板目录、模板级模型选择、步骤编排 | 模型面 `workflow` 官方独占；我们不注册同名工具，只注册 slash 命令 |
| `security-guard` ⇄ `sandbox-policy` / `permission-presets` | 官方：沙箱等级与审批预设；我们：危险命令 / 敏感文件的模式拦截（`tools/pre-execute`，命中即 deny） | 若将来启用 `experimental-auto-review`，需先划界（谁拥有最终否决权，见 §5） |
| `auto-approve` ⇄ `user-approval` / `permission-presets` / `experimental-auto-review` | 官方：审批服务（`ask` / `never` 策略 + 链分发 fail-closed）、沙箱与审批预设；我们：审批链上的逐次自动裁定（名单 / 指纹 / 只读类 / 升级白名单 / LLM 灰区）。`never` > 本插件 > TUI 面板 > fail-closed；`security-guard` 在更晚的单调守卫层仍可否决任何已放行调用 | 人工面保留：未命中判据的请求调 `next()` 交 TUI 面板；官方 auto-review 不挂（职责已由本包承担，见 §5） |
| `session-title-cutoff` ⇄ `session-title-*` | 官方 provider：全量 / 首条消息；我们：裁剪窗口后的 provider | `ctx.sessionTitle` 只允许一个 provider → fff 显式 `disabled: true` 关掉官方 all-prompts（设计结果，不是冲突） |
| `session-paths` ⇄ 官方 `dsh-paths` | 官方：宿主目录编码口径（`encodeSegment` / `projectKey` / `sessionDir`）；我们：复刻同一编码暴露为 `sessionPaths` 服务供 7+ 插件共用，`ensureSessionDir` 唯一写盘入口（0o600 约束） | 服务面只读消费；写盘收敛到一个入口，避免各包各自猜目录 |
| `script-interpreter` ⇄ 官方 `tool-bash` | 官方：通用命令执行（bash 面）；我们：语言探测驱动的解释器执行（python / node / sh，venv/uv 探测，回执带解释器路径），bash 显式启用为可选 | 模型侧两个工具（`bash` 官方 / `script_run` 本仓），按语言意图分流；未启用语言明确报错 |
| `clock-base` ⇄ 官方 `cordis-plugin-timer` | 官方：宿主定时器原语（`ctx.timer` 面）；我们：服务 `clock`（`now` / `schedule` / `interval` + `ManualClock`），排期随调用方 fiber 卸载撤销、缺省 unref | 双方可同时存在：本仓包用 `ctx.get("clock")` 不碰 `ctx.timer`，接入统一面是职责分工而非替代 |
| `tool-consult` ⇄ 官方 `tools` 注册面 | 官方：工具注册与 `tools.restrict` 遮罩原语（单条活动 mask）；我们：按需求检索 + 揭示策略（咨询即授权、session / turn 两档、会话内只增不减） | 只遮根代理的工具面；揭示在会话内生效，不改变官方工具注册与既有工具实现 |

**内部边界补充（三）**：`md-map` ⇄ `md-logic` ——前者复用后者的单文件解析做**项目级**引用图（`md-map` 依赖 `md-logic`，`link:../md-logic`）；两者与 `code_map` 的分工写进三个工具描述：代码结构 → `code_map`，单文件 Markdown 结构 → `md_logic`，项目级文档关系 / 影响面 / 断链 → `md_map`。

**内部边界补充（二）**：`md-logic` ⇄ `fs-digest`（同一文件的结构视图，2026-10-02 起两处并存）——范围口径一致，分歧仅在解析精度（setext / HTML 块 / 缩进代码块 / 懒续行 / `html`·`hr` 两种新 kind），两个 README 互相指路：快览用 `fs_digest`，深查（链接 / 定义 / 嵌套 / 表格维度）用 `md_logic`；改 Markdown 仍用 `hash_edit`。

**内部边界补充（一）**：`memory-base` ⇄ `output-compress` **不再共库直写**（2026-10-17 重定）：本包自持每会话 `<会话目录>/digest.db`，`is_error` 摘要经 `ctx.get('memory')` 的作用域句柄推入 memory-base，因此走 `preWrite` 与隐私闸（`skipped` 即不重试）。两包之间仍需一份一致的隐私常量——见 §4 观察项。

## 3. 已复用的官方面（按代码实测重写，2026-10-02）

形态：`inject`（硬依赖）/ `get`（执行期惰性读）/ `reflect`（可选读）/ 事件（订阅或应答）/ `import`（按约定路径动态 import 官方模块）。

| 包 | 复用的官方底座 |
|---|---|
| `TUI` | inject `agents`；get `agentDefaultModel` / `agentPresets` / `commands` / `jobs` / `llm` / `permissionPresets` / `profileContext` / `sessionQuery` / `sessions` / `sessionTitle` / `settings` / `skills` / `subagents` / `tools` / `web` / `workflowEngine`；事件 `approval/request`（以应答者身份挂在 waterfall 链上，**不是**用 `ctx.approval`）、`session/event` |
| `task-engine` | inject `tools`；get `subagents` / `workflowEngine` / `approval` / `agentDefaultModel` / `tokenMeter`（执行期惰性解析；`subagents` / `workflowEngine` 在 apply 期不可见属已知） |
| `command-template` | inject `commands`；import `dsh-subagent`（按约定路径解析后动态 import） |
| `context-report` | inject `sessionProjections` / `sessions` / `tools`；get `tokenMeter` |
| `goal-contract` | inject `tools` / `userQuestions` / `goals` |
| `session-title-cutoff` | inject `sessionTitle` / `llm`；import `dsh-session-title-llm`（复用官方生成策略） |
| `session-channel` | inject `tools` / `agents` / `sessions` |
| `rule-engine` | inject `agents` / `sessions`；事件 `session/event`、`agent/pre-step` 等注入节点 |
| `memory-base` | 事件 `session/event`（写穿入库白名单）、`compaction/end`、`compaction/summary`（巩固触发） |
| `output-compress` | reflect 可选读 `ptcRuntime`（宿主沙箱后端）；事件 `session/event` 的 `tool/result`（只读，不回写） |
| `security-guard` | inject `tools`；事件 `tools/pre-execute`（拦截点） |
| `code-map` / `fs-digest` | inject `tools`；get `lsp`（**当前不可达**，见 §5） |
| `hash-edit` / `ast-tools` | inject `tools` / `fs`（`ast-tools` 2026-10-02 起注册 `ast_query` / `ast_replace`，同时保留库 / 服务面；两包写面 2026-11-08 起经 `ctx.fs`，见 §4 D） |
| `md-logic` | inject `tools` / `fs`（注册 `md_logic`：structure / blocks / links / replace；解析用 `marked` 实例，文件读写经 `ctx.fs`） |
| `md-map` | inject `tools` / provide `mdMap`（注册 `md_map`：index / refresh / callers / impact / orphans / report / summary）；组合 `md-logic` 的解析，不做解析本身 |
| `metric-loop` / `herdr-integration` / `symbol-normalizer` | inject `tools` / `agents` / —（`symbol-normalizer` 消费本仓 `ruleEngine` 服务） |
| `background-daemon`（2026-10-20 补入） | inject `agents` / `sessions` / `commands` / `tools`；可选 get `guard`；`memory` 经 `ctx.inject(["memory"],cb)` 晚挂（2026-10-20，条目 5+6） |

> 2026-10-20 补审的其余 6 个包（`herdr-use` / `md-table-check` / `preference-analysis` / `session-paths` / `script-interpreter` / `agent-group`）运行时主要消费**本仓**服务面（`ruleEngine` / `guard` / `sessionChannel` / `agentGroup` / `sessionPaths` / `memory`），对官方底座无新增依赖（`script-interpreter` / `herdr-use` / `agent-group` 仅 inject `tools` 面板或服务面）。
> 2026-10-22 补审的 2 个包对官方底座**无新增消费**：`clock-base` 只 provide 服务 `clock`（不 inject 官方面，与宿主 `cordis-plugin-timer` 并存不包装）；`behavior-correction` 只 inject 本仓 `ruleEngine`。
> 2026-11-03 补审的 3 个包：`coagent` inject `tools` / `herdrUse` / `sessionChannel`（后两者为本仓服务面）、get `herdrUse` / `sessionChannel`；`tool-consult` inject `tools` / `agents` 并经宿主 `tools.restrict` 遮罩工具面；`escalation-hint` 只订阅宿主 `tools/post-execute`（waterfall，`prepend: true`），对官方底座无其他新增依赖。

## 4. 可执行改造清单（未立项，用户择时）

| # | 改造 | 改动位置 | 工作量 | 依赖 / 前置 |
|---|---|---|---|---|
| A | ~~`context-report` **改用已挂的 `sessionStats` / `turnOutline`** 提供轮次 / 墙钟 / 大纲，去掉自己的同类折叠（保留 token / 上下文占用口径）~~ **已完成（2026-10-06）**：轮次 / 步 / 墙钟改读 `sessionStats`，自折叠已删；`turnOutline` 未接（属新增能力，另议） | `context-report/src/{fold,main,report,types,schema}.ts` | 已完成 | 口径已对齐（官方视图字段 `ttftMs` / `ttftSteps`，非 `firstTokenTime`）；追踪文档 `docs/archived/2026-10-05-context-report-official-projections.md` |
| B | `output-compress`：把与官方 `spill-policy` / `compaction-tool-result-pruner` 的**分工与阈值语义**写进 DESIGN，并记录「spill 文件 + 知识库」双份存储的取舍 | `output-compress/docs/DESIGN.md` | **已完成（2026-10-20 重审计复核）** | 分工 / 阈值节已存在（`spill-policy` 分工表 + `maxInlineTokens` 阈值语义 + 不构成双重截断），见该文件 §1 / §2 |
| C | ~~`metric-loop` 唤醒链缺口：挂 `@deepseek-ai/dsh-schedule`，或把提示改为不依赖宿主 schedule；另一条路是评估「改用官方承担循环」~~ **已裁定（2026-10-06 选 A）**：保留 `metric-loop` 承担指标循环（测量 + 收敛 + 边界停止 + 跨进程状态），与官方循环的分工写进 README；**不挂** `schedule`、**不启用** `tool-ralph`、不改循环代码。`schedule` 提示本身的字段缺陷另立条目（`docs/BACKLOG.md` §2） | `metric-loop/README.md`（口径） | 已完成 | 追踪文档 `docs/archived/2026-10-05-metric-loop-official-loops.md` |
| D | ~~`hash-edit` / `fs-digest` 可选改用 `ctx.fs` 读（沙箱一致，替代直接 `node:fs`）~~ **已重开并落地（2026-11-08, 仅 `hash-edit` 的读写面）**：`hash-read` / `hash_edit`、`ast_replace`、`md_logic replace` 三个文件编辑工具的读写面全改走 `ctx.fs`，各自新增 `src/io.ts`（接口 + node 缺省实现）与 `src/ctx-fs-io.ts`（`ctx.fs` 实现：会话 cwd、`fs/write-intent` 瀑布、会话沙箱策略、读写后 `fs/observed`、`FsError` 码映射）；写回按读到的版本传 `replaceIfVersion`，围栏拒绝映射成各包对外码（`stale` / `sandbox_denied` 等）。行级锚点仍是 `hash-edit` 独有粒度——官方文件级版本守卫不替代它。`fs-digest` 是纯只读包，维持现状 | `hash-edit/src/{io,ctx-fs-io,fs,index}.ts`、`ast-tools/src/{io,ctx-fs-io,replace,index}.ts`、`md-logic/src/{io,ctx-fs-io,edit,tools,index}.ts` | 已完成 | 追踪文档 `docs/archived/2026-11-08-tool-write-path-fence.md`（项目级）；包级记录见三包 `docs/archived/` 下同名文档。原关闭理由（改写会引入围栏、且官方守卫是文件级）**仍成立**，本次是用户裁定的取舍变更：宁要围栏与版本守卫同源，不保留绕开围栏的直写能力 |
| E | 把「可挂但不该挂」清单（§5）落到**非生成型**文档（`docs/BACKLOG.md` 观察项 / `profiles/example/cordis.patch.yml` 注释） | （不实施） | **已关闭（2026-10-20 重审计明示关闭）** | 关闭理由：§5 清单位于 `docs/ARCHITECTURE-REUSE.md`（本仓自维护、**非宿主重生成**，升宿主不会被覆盖），已满足「不随 HOST-PACKAGES 重生成丢失」的原始意图；其中 `experimental-auto-review` / `schedule` 等已在各自条目与本节注记中登记，无需搬移 |

**新增观察项（本次审阅补出）**：① `memory-base` ⇄ `output-compress` 共库直写的隐私边界（两包写入口径需同步）；② ~~是否用配置开启 `session-query-sqlite` 的 FTS5（`openAt: first-search`）并与知识库做分工验证~~ **已关闭（2026-10-20 重审计）**：维持 `openAt: never` —— 官方会话日志检索面不在当前需求内，memory-base 已自建双 FTS5 承载知识库检索，开启官方面徒增分工维护面；③ `rule-engine` 与官方 `repeat-tool-reminder` 的注入重复度评估（**2026-10-05 已评估关闭**：注入点与通道均不同——官方走 `tools/post-execute` 的 `additionalContexts`、不产生消息记录，本引擎走 next-step 消息注入，预算互不挤占；见 `rule-engine/README.md`「与官方 `repeat-tool-reminder` 的分工」）。

## 5. 判定为「可挂但不该挂」的官方面

| 官方面 | 为什么不挂 |
|---|---|
| `tool-str-replace-editor` | 与官方 `read` / `edit` 功能重叠，再挂等于给模型两套文本编辑器；若将来要挂，应先决定是否用它取代 `read` / `edit` 的一部分 |
| `experimental-auto-review` | 逐工具 LLM 授权审查。**已由本仓 `auto-approve` 承担**（确定性名单 / 指纹 / 只读类 / 升级白名单在前，LLM 灰区审查兜底，2026-10-18 落地）；再挂官方包会在同一条 `tools/pre-execute` 链上做两次模型审查，experimental 且默认关闭，故不挂 |
| `schedule` / `time-context` / `client-ui-schedule` | 与 `metric-loop` 唤醒链相关（§4 C）；是否挂需用户裁定，且会改模型工具面 |
| `hooks-claude-code` / `hooks-codex` | 面向外部 agent 的 hook 协议接入，本项目不用这些外部 agent |
| LSP 三件套（`lsp` / `lsp-stdio` / `tool-lsp`） | **不随包分发**（`HOST-PACKAGES.md` §4）：fff 下 `ctx.get('lsp')` 恒 undefined → `code-map` 的 `precision: "lsp"` 与 `fs-digest` 的 LSP 定位路径当前**不可达**（缺省走 structural 回落）。要用需自行从源码仓库安装 |
| `host-webserver` / `client-ui-*` / `web-frontend` | 用户裁定的排除面（Web / 客户端） |

## 6. 复现命令

```sh
# 官方能力面扫描（关键结论的证据）
D="$(npm root -g)/@deepseek-ai/dsh/node_modules/@deepseek-ai"
for p in "$D"/dsh-*; do node -p "const j=require('$p/package.json'); [j.name,(j.description||'')].join(' | ')"; done \
  | grep -iE 'digest|summar|outline|search|fts|version-guard|read-before'

# 已挂官方行（对齐 HOST-PACKAGES §1）
dsh --profile fff --dump-config | grep -oE "name: '@deepseek-ai/[^']+'" | sort -u

# 本仓各包实际消费的官方面（§3 的生成口径）
for d in TUI */; do
  echo "== $d"
  grep -rhoE "inject *[:=] *\[[^]]*\]|ctx\.(get|reflect\.get)\(['\"][A-Za-z.]+['\"]\)|loadHost\(['\"]@deepseek-ai/[a-z-]+" $d/src 2>/dev/null | sort -u
done
```

## 7. 修订记录（2026-10-02，子代理审阅后）

| 原结论 | 修正后 | 依据 |
|---|---|---|
| 「官方 `edit` 无陈旧校验」 | 官方**有**文件级读后改前 + 版本守卫 | `dsh-fs-observation-policy` 描述与 README、`dsh-fs-local/lib/index.js:888`（`FS_STALE_VERSION`）、`0.2.2-rc.1` 起 base 缺省关闭（profile patch 可开） |
| 「官方无检索 / 记忆类包」 | 官方**有**会话日志 FTS5 检索（已挂载、缺省 `openAt: never`）；缺的是知识 / 记忆语义 | `dsh-session-query-sqlite` 描述、base `cordis.patch.yml:145-152` |
| 「`output-compress` 与官方 spill 可能双重截断」 | **不存在**：我们不回写事件，只以 spill 为上游输入做摘要入库；改为「阈值语义文档化」 | `output-compress/src/hooks.ts`（只读订阅）、`trigger.ts`（解析官方 spill 通知） |
| 「§3 已复用官方面」凭印象填写 | 按代码实测重写（删 8 处不存在项、补 4 处漏记，LSP 标为不可达） | §3 的生成命令 |
| 「`metric-loop` 官方只有 schedule」 | 官方还有 `tool-ralph`（循环）与 `goal-round-driver`（自主续跑），均已挂载 | `HOST-PACKAGES.md` 对应行、base patch |
| 2026-10-20 重审计（条目 2）：总表 22 → 29 行 | 补审 7 包（`herdr-use` / `md-table-check` / `background-daemon` / `preference-analysis` / `session-paths` / `script-interpreter` / `agent-group`）：保留 5、并存 2（`session-paths` 与官方 `dsh-paths`、`script-interpreter` 与官方 `tool-bash`）；结论分布「改用 0 / 保留 21 / 并存 8」 | 各包 README/DESIGN + 源码实测（inject/get/loadHost grep）+ `HOST-PACKAGES.md` 口径；`background-daemon` 的 memory 晚挂 2026-10-20 落地（条目 5+6） |
| §4 的 B / D / E 与 FTS5 观察项重判 | B **已执行**（`output-compress/docs/DESIGN.md` 分工节存在）；D / E / FTS5 **明示关闭**（理由见 §4 各行与观察项②） | 实测 `output-compress/docs/DESIGN.md` 内容；官方 `session-query-sqlite` 缺省 `openAt: never` 维持 |
| 2026-10-22 补审（条目 3）：总表 29 → 31 行 | 补入 `clock-base`（原名 `timer`, 并存，与宿主 `cordis-plugin-timer` 分工）与 `behavior-correction`（保留，rule-engine guard 消费者）；结论分布「改用 0 / 保留 22 / 并存 9」；模块计数口径改为「31 个包 = TUI + 30 插件」 | 各包 README（`timer/README.md` / `behavior-correction/README.md`）+ 源码实测 `inject` / `provide`；`AGENTS.md` 的 31 包口径；追踪文档 `docs/archived/2026-10-22-docs-consistency.md` |
| 2026-11-03 补审（条目「复用审计补审 3 包」）：总表 31 → 34 行 | 补入 `coagent`（保留）、`tool-consult`（并存，与官方 `tools.restrict` 遮罩原语分工）、`escalation-hint`（保留）；结论分布「改用 0 / 保留 24 / 并存 10」；31 行快照保留为历史口径，当前口径写 34 包 | 三包 `src` 实测（`inject` / `ctx.get` / `tools.restrict` / `tools/post-execute`）+ 各包 README；追踪文档 `docs/archived/2026-11-03-backlog-batch-four.md` |
