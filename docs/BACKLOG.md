# 待开发功能清单

> 职责：待办全集：缺陷 + 功能 + 里程碑 + 插件规划
> 不负责：现状描述（新代状态表待重建；旧代快照见 `docs/archived/2026-12-05-status-old-gen-snapshot.md`）
> 过期条件：无

> 本清单只列**未完成**项；已完成项不在此重复——新代完成登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`，旧代快照见 `docs/archived/`。
> 设计依据：`docs/host/AGENT-ARCHITECTURE-ANALOGY.md`（架构与接口对照）、`archive/PI-DSH-FEATURE-COMPARISON.md`（pi→dsh 迁移基线差距，归档调研）。实现时以根目录 `docs/host/DSH-CTX-API.md` 对齐宿主接口。
> 基线：dsh `0.2.2-rc.5`（2026-11-19 抬版：rc.3 → rc.5 无代码改动，`install.sh` 默认版本与版本串已抬到 rc.5，宿主实装待用户执行 install.sh；对照见 `docs/host/HOST-UPGRADE-0.2.2-rc.5.md`，上一步 `0.2.2-rc.3` 见 `docs/host/HOST-UPGRADE-0.2.2-rc.3.md`）。
> 编号口径：`#N` **仅供阅读**——不用于追踪文档的命名与引用；**每次整理时按当前顺序从 1 起重新编号**（不保证稳定，勿作跨引用）；与其它层 BACKLOG 的编号互不关联，跨层引用须写明文件路径。
> 优先级：**P0** 架构主线；**P1** 核心体验补齐；**P2** 长尾。状态标记：`[x]` 已实现（仅归档的完成索引使用）、`[~]` 部分实现（注明未含部分）、无标记 = 未实现。

## 1. 已完成索引

已完成项已归档：新代 33 条完成登记（批次 0 至 8、批次外装配修复、TUI 与运行时缺陷修复）见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`；旧代 41 包完成索引见 `docs/archived/2026-12-05-backlog-old-gen-index.md`。

## 2. 未完成项

> 顺序依据：**修复类置顶 → 依赖链 → 工作量升序**（2026-11-03 用户裁定重排并重新编号, 取代 2026-10-18 的「修复类优先 → 依赖深度升序 → 工作量升序」; 组内先看前置关系, 有前置项排在各自前置之后, 再按工作量升序）；同工时任「缺陷优先于行为改动 → 高优先级优先 → 保持原相对顺序」。前置关系另写在各条行内；模块级条目在跨层引用时写明文件路径（如 `<包名>/docs/BACKLOG.md`）。优先级：P0 > P1 > P2 > P3。

- **TUI：状态列显示的信息需要更新（六块接线审计：8 处确定缺陷、9 项待验证）**（登记 2026-12-11）：用户反馈状态列显示的信息需要更新，并要求先核对已接的块是否接对。现状：九块位只接六块（Goal / Todo / Jobs / Agents / Task / Flow，`TUI/src/app/layout/title-bar.ts` 的 `renderStatusColumn`），Pin / Daemon / Group 因无服务面省略（§6 裁定）。只读审计（2026-12-11）结论——**确定缺陷**：①Task / Flow 跨会话残留：`c-flow/src/index.ts:334-338` 无树时抛错，探针把抛错当读失败保留旧快照（`TUI/src/app/runtime/status-column.ts:231-235`），而 `statusExtras` 是全局字段且会话切换只清 model（`TUI/src/app/state/types.ts:686`、`controller/restore.ts:147-154`）⇒ 切到无树会话仍显示上一会话的树；②同一来源使标题栏 flow-track 符号残留为绿（`status-column.ts:237-244` 只在成功路径写）；③Agents 即时刷新是死码：`subagent/start|end` 是 cordis 总线事件（`dsh-subagent/lib/types/index.d.ts:86,94`），`adapter/host-events.ts:589-591` 却在 session 事件归一里判它、`main.ts:314-350` 也没订阅 ⇒ 实际只有 1 秒节拍；④Agents 行不填 `work` / `tps` / `diagnostic`（`adapter/host-subagents.ts:75-80`），`components/StatusColumn.ts:643-665` 的工作摘要、tps 闪烁、诊断红标三个分支不可达（旧代 `dsh-panels.ts:266-280` 有填）；⑤Goal 会话切换回填只留末条 `goal/change` 且不传 `roundsStarted`（`adapter/host-history.ts:235-242`、`controller/restore.ts:207-234`），旧代按 seq 全量回放（`git show 1.0.0:TUI/src/app/adapter/dsh-session.ts:327-355`）⇒ 历史 goal 与 `n/999` 进度丢失；⑥Jobs 的 `killed` 未识别，显示成 `✓` 完成并加删除线（`components/JobsPanel.ts:92` 只认 `cancelled/canceled`，宿主枚举是 `killed`，`dsh-jobs/lib/types/view.d.ts:15`）；⑦Flow 把「非当前节点」一律当已完成（`StatusColumn.ts:349-350`），叠加 L1 折叠（`title-bar.ts:261-264`）后整棵树只剩当前节点、pending 被算进「已隐藏」；⑧Flow 的 `failed` 无映射，落到默认 `●` 黄与 pending 无法区分（`StatusColumn.ts:318-331` × `c-flow/src/types.ts:16`）。**待验证**：Agents 块头恒 `n/n`、宿主 `activity:"running"` 是「会话驻留」语义（空闲驻留子代理长期黄闪）；Agents 非数组回执会误清空（与 `status-column.ts:11-12` 自述矛盾）；Jobs 的 total 单调累积；extras 与 agents 串在同一单飞里任一阻塞四块同时停更；状态列隐藏时仍每拍探测；`statusColumnScroll` 切会话不复位；Flow 自由模式标题退成 `root@idle`；`title-bar.ts:46` / `state/types.ts:677` 注释仍写旧 `flowTrack.enabled` 口径。契约侧无问题：Todo 整链、Jobs 的 `list(caller?: SessionId)` 传参、Agents 的 `listDescendants(rootSessionId)` 与 `aliasList` 形状、Task / Flow 的 `cFlow.status({ sessionId })` 入参与字段映射、六块空态与缺服务降级均与宿主 0.2.2-rc.5 对得上 → 期望: 按上述 8 条修法逐项修正（会话切换清 extras 与 flow-track、补总线订阅或删死分支、回填全量 goal、`killed` / `failed` 状态映射、`done` 判定改为 `status === "done"`），并对 9 项待验证逐条定口径；补对应守成用例 → P1 → 来源: 2026-12-11 用户反馈「状态列显示的信息需要更新」「实际接的这些也要检查一下是不是接对了」。

- **c-flow: 只读阶段逐步放开只读类命令**（登记 2026-12-06）：批次 4 定稿的只读阶段拦截取「写类工具名单 + 只读阶段整体拦 `bash` 与 `c_run`」, 只读阶段连只读 shell 也用不了（`c-flow/src/gate.ts` 的 `WRITE_TOOL_NAMES` / `SHELL_TOOL_NAMES` 现状未改）→ 期望: 把整体拦收窄为可配置的只读命令白名单(配置追加, 不改接口), 先放行只读类命令, 写类命令继续拦, 并补对应守成用例 → P2 → 来源: 批次 4 决策 10 的后续放开口径（`docs/implementation/2026-12-06-new-gen-batch4.md`）。
- **c-flow: 阶段记录与变更日志的归档或清理**（登记 2026-12-06）：批次 4 定稿取「不设上限, 全部保留」（决策 7），阶段记录与变更日志条数随时间增长, `cMemory.read` 全量返回会变慢 → 期望: 定一份归档或清理策略(按条数或时间窗归档到 P 级或落文件), 并补对应用例 → P2 → 来源: 批次 4 决策 7 的代价记账（`docs/implementation/2026-12-06-new-gen-batch4.md`）。

- **c-flow: 任务列表改为「DFS 当前叶子 + 分解」模型**（登记 2026-12-13，〔进行中〕）：用户 2026-12-13 裁定的新语义——①根只由 `c_flow_run new` 创建，`c_flow_decompose` 只分解已有节点、且只能分解当前任务节点（`parentId` 可省，缺省即当前任务，指向其他节点一律拒绝）；固定模式分两步：`new` 建根后 `decompose(mode)` 在根下按阶段表建阶段子节点。②当前任务 = 后序第一个「状态非 `done` 且（无子节点或子节点全 `done`）」的节点，即先序 DFS 的第一个未完成叶子，待验收父节点优先于其他分支叶子（`failed` / `blocked` 也算未完成、仍是当前任务）；父节点任务是否完成需单独验收（子节点验收只针对子任务），验收方式按父节点原声明（机械命令 / 一次性子代理 / `skipped`），分解不得覆盖父节点验收声明。③保持位清单仍只写当前任务一段（当前节点 id、阶段名、目标 + 执行规划条目）。④分解后原叶子自动变父节点，子节点继承父节点的 `stage`（含 `readonly`），`container` 字段作废（有子节点即等子）。⑤推进状态：`c-push` 的 `pause` 既暂停心跳推进、也暂停回合末推进；`c_flow_run new` 建根后切到暂停，分解不改推进状态（原来暂停仍暂停、原来推进仍推进），模型选「完成」经 `c_flow_run continue` 才开「操作—验证」循环。⑥TUI：Todo 块横向列「当前节点 + 同父兄弟」，Task 块纵向列「根 → 当前节点」路径，Flow 块删除。⑦停住口径：当前任务为 `failed` / `blocked` 时推进立即停下、等用户指令，不再自动操作（不重置状态、不跳过、不重跑）；模型显式 `c_flow_run continue` 时才置回 `pending`、重试计数清零并重跑一次。⑧Todo 块数据源改吃 c-flow 兄弟集合，宿主 `todo` 完全退出状态列；整树完成时保留末节点完成态。⑨分解不限叶子（含子全 `done` 的中间节点），服务面与工具面同受限；分解 `failed` / `blocked` 节点不改其父状态。⑩分解时每个子任务必须显式声明 `mechanical`（带命令）或 `semantic`（带标准）验收，缺声明即拒绝整次分解。现状：`decompose` 不给 `parentId` 时按模式起根（`c-flow/src/index.ts:518-534`）、当前节点取后序可验收节点并回绕（`c-flow/src/tree.ts:254-278`）、`container` 由模型声明（`c-flow/src/tree.ts:144`）、分解不动 `currentNodeId`（`c-flow/src/index.ts:466-507`）、`c_flow_run new` 只建自由根（`c-flow/src/index.ts:757-761`）、回合末推进不读 `cPush.status()`（`c-flow/src/engine.ts:478-520`）、状态列 Task / Flow 两块画根到当前链路与全树（`TUI/src/app/runtime/status-column.ts:123-176`）→ 期望: 按 ① 至 ⑩ 改实现与文档（`c-flow/DESIGN.md` §2.1 第 19、22 条与后序验收口径、`c-flow/PLAN.md` 决策 12 与 13、`docs/new-generation/IMPLEMENTATION.md` 5.0.2 第 9、10 条与 5.15 第 1、13 条、`TUI/docs/SPEC.md` §5.3），补守成用例 → P1 → 来源: 2026-12-13 用户「现在要逐渐往设计的方向迁移。模型通过 c-flow 创建节点来设定任务列表」与同轮补充裁定。

- **c-flow：宿主 rc.5 的 `turn/end` 实参不带 `session.agent`，语义验收与 `subagent` / `workflow` 后端一律 `blocked`**（登记 2026-12-12，〔进行中〕）：真机验收（`c_flow_run new` + `c_flow_decompose({ mode: "plan" })`）每回合都记「取不到父 agent（turn/end 实参上没有 session.agent），节点 root/a1 的语义验收跑不了」，节点直接 `blocked`、`cPush.pause()`，整树走不到 `done`。宿主 `ctx.agents` 是 `AgentRegistry`（`@deepseek-ai/dsh-agent`），其 `get(sessionId)` 按会话 id 取活 agent（`c-flow/src/hosts.ts:109-112` 只读 `session.agent`）→ 期望：`parent` 取法改为「先读 `session.agent`，取不到再问 `ctx.agents.get(sessionId)`」，两处都没有才按缺面 `blocked`；补守成用例（有 `agents` 面时语义验收通过、无 `agents` 面时仍 `blocked`）→ P1 → 来源：2026-12-12 用户「你现在做真机测试」后的真机发现。

- **c-flow：`flow rollback` 置上的中止位不复位，回滚后推进永久停摆**（登记 2026-12-12，〔进行中〕）：`flow rollback` 调 `engine.abort()`（`c-flow/src/index.ts:690`），回合末推进一进来即跳过（`c-flow/src/engine.ts:651-654`），而中止位只有 `engine.reset()`（插件重载时调，`c-flow/src/index.ts:1009`）会清；`c_flow_run continue` 只做 `push.advance()` 与 `setPaused(false)`（`c-flow/src/index.ts:822-826`），故回滚后 `continue` 无法恢复推进，`loop.message` 也停在「推进已中止…」旧文案 → 期望：`continue` 先清中止位再开推进并记一行「推进已开启」，补守成用例（回滚后回合末跳过、`continue` 后恢复推进）→ P1 → 来源：同上。

- **TUI：会话切换与新建加守门，并收紧句柄口径**（登记 2026-12-12，〔进行中〕）：用户 2026-12-12 裁定四条——①「正在进行任务」的判据只取宿主运行态（`agentStatus !== "idle"` / `inputStatus === "running"` / 压缩中，即 `App.#busy()`）；②「关掉其他会话」只在本 TUI 范围内做：任何时刻至多一个活句柄，切换/新建成功后释放旧句柄、失败时释放已取到的新句柄并保留旧句柄；③拒绝时出一行提示行，不进面板错误阶段；④新建会话（`/new`）同样受拦。现状：切换是「先释放旧句柄再 `agents.resume`」（`TUI/src/app/controller/session-switch.ts:56-73`），resume 失败会让会话丢失；切换与新建都不看运行态，会话在跑时也能切走 → 已按四条改完：`session-switch.ts` 增 `SessionSwitchBusyError` 与 `busy` 判据、句柄顺序改为「先取新、成功后释放旧」；`controller/panels.ts` 的 `resumeTo` 捕获忙错出提示行并回 `false`；`runtime/history-panel.ts` 收到 `false` 退回列表；`index.ts` 注入 `busy` → 期望：守成用例补到 `TUI/tests/session-switch-guard.test.ts`（5 条）→ P1 → 来源：2026-12-12 用户「修改一下会话切换功能, 切换到某个会话时,关掉其他会话.如果某个会话正在进行任务, 那么应该不允许切换到其他会话」与同轮 1a / 2a / 3a / 4b 的口径裁定。

- **TUI：会话侧漏了 `cSync.report`，状态行 `@别名` 永不出现**（登记 2026-12-12，〔进行中〕）：用户反馈「之前在状态行会显示会话别名，新版本没有了」。设计口径本来就有——`docs/new-generation/IMPLEMENTATION.md:534` 与 `PACKAGES.md:65` 写「会话启动后经 `cSync.report` 上报自身 id，由 c-sync 分配别名并写 Redis」，即**分配归 c-sync、上报归会话侧**；旧代由 `session-channel` 在会话出现时自动分配（`1.0.0:session-channel/src/service.ts:421-513` 的 `#autoAlias`）。新代实现漏了上报一环：全仓无生产代码调用 `cSync.report`，别名表里没有根会话条目（真机核对 Redis 1015 条别名中无本会话 id），故状态行 `TUI/src/app/layout/status-line.ts:231-239` 的 `@别名` 段永远为空。修法：新增 `TUI/src/app/adapter/host-alias.ts`（`asAliasReportFace` / `reportSessionAlias`，缺面与抛错静默回 `false`），并在 `TUI/src/app/index.ts` 的会话建立处上报——启动即恢复的会话在 `#start()` 报一次，切换 / 新建在 `adopt` 里对新会话报一次（同会话只报一次）；命名按用户同轮追加裁定改为「`<前缀><词表词>`，用户会话 `tui-`、子代理会话 `sub-`，撞名接随机 4 位 hex」，旧 `session-<序号>` 作废（词表移植旧代 818 词到 `c-sync/src/alias-words.ts`）；显示位置按用户同轮追加裁定从状态行改到标题栏（状态符号组与标题之间，让位顺序 ① preset → ② 别名 → ③ 符号组 → ④ 标题）；真机又发现「加载旧会话后仍显示启动会话的别名」——根因是刷新时用空对象 dispatch（`setSystemStatus` 是浅合并，空对象不改字段），已改为显式写 `{ alias }`（无别名写 `undefined`）→ 期望：守成用例 `TUI/tests/host-alias-report.test.ts`（6 条）、`c-sync/tests/alias-naming.test.ts`（6 条）与 `TUI/tests/session-alias-status.test.ts`（5 条，含别名残留的守成测试）→ P1 → 来源：2026-12-12 用户「另外,之前在状态行会显示会话别名,现在新版本没有了.这个也加上」与「查阅文档,我记得有设计别名由谁分配,是实现时没有做」。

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

- **TUI 旧代↔新代功能对照缺口：批次 B 面板族接线（余项）**（2026-12-12 用户裁定**不做**，2026-12-13 从 §2 移到此处）：`/jobs` `/skills` `/tools` `/search` 与列表 Enter 主操作已接（`919c334e`）；未接的 `/workflows` `/loop` `/group` `/contract` `/council` 五个面板（分别依赖 `workflow` 运行集合、`metricLoop`、`agentGroup`、goal-contract 与 `subagents.startActivation`，本仓无对应服务面）与历史面板只读浏览进入键（`history-view` action 与 reducer 已在，无派发方）按此裁定不做 → 恢复条件: 后续新增上述服务面，或明确提出历史会话只读浏览需求时再评估 → 来源: `docs/implementation/2026-12-08-old-new-parity-audit.md` 第 2 节与 `docs/implementation/2026-12-08-tui-parity-restore.md` 偏差 1。
- **TUI: Pin / Daemon / Group 三块缺数据面**（2026-12-12 用户裁定**不做**，2026-12-13 从 §2 移到此处）：状态列九块只接 Goal / Todo / Jobs / Agents / Task / Flow 六块，Pin / Daemon / Group 整块省略——本仓 20 个插件无 `pin-note`、`background-daemon` 服务面，`c-group` 只有模型工具、无只读面；标题栏三处开关已另接真实服务（`935c6646` / `4cf9d93f` / `af2a4ce3`），详略符号已移除（`222f3091`）→ 恢复条件: 后续新增对应插件或只读服务面时再接三块 → 来源: 审计第 2.4 节第 51、55、56 项与第 3 节第 15、17 项，决策 8。
