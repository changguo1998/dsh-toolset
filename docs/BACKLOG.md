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

- **TUI：状态列显示的信息需要更新（五块接线审计：6 处确定缺陷、7 项待验证）**（登记 2026-12-11）：用户反馈状态列显示的信息需要更新，并要求先核对已接的块是否接对。现状：九块位只接五块（Goal / Todo / Jobs / Agents / Task；原 Flow 块已随 `9289f27e` 删除，Todo 块改吃 c-flow 的同父兄弟集合，`TUI/src/app/layout/title-bar.ts` 的 `renderStatusColumn`），Pin / Daemon / Group 因无服务面省略（§6 裁定）。只读审计（2026-12-11）结论——**确定缺陷**：①Task 跨会话残留：`c-flow/src/index.ts:334-338` 无树时抛错，探针把抛错当读失败保留旧快照（`TUI/src/app/runtime/status-column.ts:231-235`），而 `statusExtras` 是全局字段且会话切换只清 model（`TUI/src/app/state/types.ts:686`、`controller/restore.ts:147-154`）⇒ 切到无树会话仍显示上一会话的树；②同一来源使标题栏 flow-track 符号残留为绿（`status-column.ts:237-244` 只在成功路径写）；③Agents 即时刷新是死码：`subagent/start|end` 是 cordis 总线事件（`dsh-subagent/lib/types/index.d.ts:86,94`），`adapter/host-events.ts:589-591` 却在 session 事件归一里判它、`main.ts:314-350` 也没订阅 ⇒ 实际只有 1 秒节拍；④Agents 行不填 `work` / `tps` / `diagnostic`（`adapter/host-subagents.ts:75-80`），`components/StatusColumn.ts:643-665` 的工作摘要、tps 闪烁、诊断红标三个分支不可达（旧代 `dsh-panels.ts:266-280` 有填）；⑤Goal 会话切换回填只留末条 `goal/change` 且不传 `roundsStarted`（`adapter/host-history.ts:235-242`、`controller/restore.ts:207-234`），旧代按 seq 全量回放（`git show 1.0.0:TUI/src/app/adapter/dsh-session.ts:327-355`）⇒ 历史 goal 与 `n/999` 进度丢失；⑥Jobs 的 `killed` 未识别，显示成 `✓` 完成并加删除线（`components/JobsPanel.ts:92` 只认 `cancelled/canceled`，宿主枚举是 `killed`，`dsh-jobs/lib/types/view.d.ts:15`）。**待验证**：Agents 块头恒 `n/n`、宿主 `activity:"running"` 是「会话驻留」语义（空闲驻留子代理长期黄闪）；Agents 非数组回执会误清空（与 `status-column.ts:11-12` 自述矛盾）；Jobs 的 total 单调累积；extras 与 agents 串在同一单飞里任一阻塞四块同时停更；状态列隐藏时仍每拍探测；`statusColumnScroll` 切会话不复位。契约侧无问题：Todo 整链、Jobs 的 `list(caller?: SessionId)` 传参、Agents 的 `listDescendants(rootSessionId)` 与 `aliasList` 形状、Task 的 `cFlow.status({ sessionId })` 入参与字段映射、五块空态与缺服务降级均与宿主 0.2.2-rc.5 对得上 → 期望: 按上述 6 条修法逐项修正（会话切换清 extras 与 flow-track、补总线订阅或删死分支、回填全量 goal、`killed` 状态映射），并对 7 项待验证逐条定口径；补对应守成用例 → P1 → 来源: 2026-12-11 用户反馈「状态列显示的信息需要更新」「实际接的这些也要检查一下是不是接对了」。

- **c-flow: 只读阶段逐步放开只读类命令**（登记 2026-12-06）：批次 4 定稿的只读阶段拦截取「写类工具名单 + 只读阶段整体拦 `bash` 与 `c_run`」, 只读阶段连只读 shell 也用不了（`c-flow/src/gate.ts` 的 `WRITE_TOOL_NAMES` / `SHELL_TOOL_NAMES` 现状未改）→ 期望: 把整体拦收窄为可配置的只读命令白名单(配置追加, 不改接口), 先放行只读类命令, 写类命令继续拦, 并补对应守成用例 → P2 → 来源: 批次 4 决策 10 的后续放开口径（`docs/implementation/2026-12-06-new-gen-batch4.md`）。
- **c-flow: 阶段记录与变更日志的归档或清理**（登记 2026-12-06）：批次 4 定稿取「不设上限, 全部保留」（决策 7），阶段记录与变更日志条数随时间增长, `cMemory.read` 全量返回会变慢 → 期望: 定一份归档或清理策略(按条数或时间窗归档到 P 级或落文件), 并补对应用例 → P2 → 来源: 批次 4 决策 7 的代价记账（`docs/implementation/2026-12-06-new-gen-batch4.md`）。

- **c-flow：语义验收与 `subagent` / `workflow` 后端不传 provider，宿主回 `no subagent provider registered for "undefined"`**（登记 2026-12-13）：本会话真机验收「DFS 当前叶子」模型时，`c_flow_decompose({ mode: "plan" })` 建出的 `root/a1` 每次语义验收都记 `SubagentError: no subagent provider registered for "undefined"`，节点直接 `blocked`、整树走不到 `done`。现状：`c-flow/src/accept.ts:141` 与 `c-flow/src/executor.ts:98-124` 调 `ctx.subagents.startActivation({ prompt, parent })` 不带 `provider` / `model`，`c-flow/src/hosts.ts:20-21` 的注释写「provider 名（本批不指定, 留给宿主缺省）」，而宿主按名字解析 provider、拿到 `undefined` 即抛错 → 期望：从父 agent 的 route 取 `provider` / `model` 一并传入，取不到时仍 fail-closed 并给出可读原因；补守成用例（有 route 时透传、无 route 时 `blocked`）→ P1 → 来源：2026-12-13 本会话真机验收（父 agent 已能取到，失败点前移到本项）。

- **c-flow：节点 `blocked` 当回合不 `cPush.pause()`，比裁定「立即停下」晚一回合**（登记 2026-12-13）：本会话实测 `root/a1` 变 `blocked` 后 `loop.state` 仍是 `idle`、`paused:false`，要到下一回合末才变 `paused`（消息「推进已暂停，本次回合末不推进」）。现状：`c-flow/src/engine.ts:388-424` 的 `blocked` 分支只写节点状态与变更日志，`pausePush()` 只在 `failed` 分支（`:466`）与下一回合末的检查（`:513-520`）里调 → 期望：`blocked` 分支与 `failed` 对齐，当回合即 `pausePush()` 并投递停住提示，补守成用例（`blocked` 后当回合 `loop.state` 即 `paused`）→ P2 → 来源：同上。

- **c-flow：无阶段节点的阶段记录把 `stage` 写成节点 id**（登记 2026-12-13）：本会话机械验收路径中 `root/a1`、`root/a2` 都没有 `stage` 字段，阶段记录写成 `"stage": "root/a1"` / `"stage": "root/a2"`（`stageNameOf` 回落成节点 id），与有阶段时的阶段名（如「规划」）不可区分 → 期望：回落改成可读占位（如「（无阶段）」），或规定该字段仅在有阶段时写，补对应用例 → P3 → 来源：同上。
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
- **TUI: Pin / Daemon / Group 三块缺数据面**（2026-12-12 用户裁定**不做**，2026-12-13 从 §2 移到此处）：状态列九块只接 Goal / Todo / Jobs / Agents / Task 五块，Pin / Daemon / Group 整块省略——本仓 20 个插件无 `pin-note`、`background-daemon` 服务面，`c-group` 只有模型工具、无只读面；标题栏三处开关已另接真实服务（`935c6646` / `4cf9d93f` / `af2a4ce3`），详略符号已移除（`222f3091`）→ 恢复条件: 后续新增对应插件或只读服务面时再接三块 → 来源: 审计第 2.4 节第 51、55、56 项与第 3 节第 15、17 项，决策 8。
