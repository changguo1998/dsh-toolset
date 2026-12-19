# 待开发功能清单

> 职责：待办全集：缺陷 + 功能 + 里程碑 + 插件规划
> 不负责：现状描述（新代状态表待重建；旧代快照见 `docs/archived/2026-12-05-status-old-gen-snapshot.md`）
> 过期条件：无

> 本清单只列**未完成**项；已完成项不在此重复——新代完成登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`，旧代快照见 `docs/archived/`。
> 参考：旧代架构讨论见 `docs/archived/2026-12-15-agent-architecture-analogy-old-gen-snapshot.md` 与 `archive/PI-DSH-FEATURE-COMPARISON.md`（均只作历史参考）。实现时以根目录 `docs/host/DSH-CTX-API.md` 对齐宿主接口。
> 基线：dsh `0.3.0-rc.4`（2026-12-18 抬版：Node 26.15.1 + `dsh 0.3.0-rc.4`；`install.sh` 默认版本、Node 门槛、根 devDep/锁与 21 包 engines 已抬到 rc.4；真实 `fff` / `fff-test` 已同步并在 15:54 重启验收（当时工具面 39 工具、21 初始完整 + 18 短说明/占位，`revealed-tools` 读回与 bash 门禁通过；2026-12-19 D4 后为 22 初始完整 + 17 短说明/占位，真实 profile 已同步并于当日 23:16 重启验收）；临时 `tmp/rc4-home` 与 `tmp/run-rc4.sh` 已清理；对照见 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`；上一步 `0.2.2-rc.5` 见 `docs/host/HOST-UPGRADE-0.2.2-rc.5.md`；Node 26 全仓测试基础设施已适配，见完成索引第 84 条；D4/D6 已完成并同步真实 profile，见完成索引第 85 条；`c_tool_query` 初始工具误报已修，见完成索引第 86 条）。
> 编号口径：`#N` **仅供阅读**——不用于追踪文档的命名与引用；**每次整理时按当前顺序从 1 起重新编号**（不保证稳定，勿作跨引用）；与其它层 BACKLOG 的编号互不关联，跨层引用须写明文件路径。
> 优先级：**P0** 架构主线；**P1** 核心体验补齐；**P2** 长尾；**P3** 可选 / 以后再评估。状态标记：`[x]` 已实现（仅归档的完成索引使用）、`[~]` 部分实现（注明未含部分）、无标记 = 未实现。

## 1. 未完成项

> 顺序依据：**修复类置顶 → 依赖链 → 工作量升序**（2026-11-03 用户裁定重排并重新编号, 取代 2026-10-18 的「修复类优先 → 依赖深度升序 → 工作量升序」; 组内先看前置关系, 有前置项排在各自前置之后, 再按工作量升序）；同工时任「缺陷优先于行为改动 → 高优先级优先 → 保持原相对顺序」；2026-12-19 按用户指示把原合并条目拆为独立条目并按工作量升序重排（本次以工作量为主序）。前置关系另写在各条行内；模块级条目在跨层引用时写明文件路径（如 `<包名>/docs/BACKLOG.md`）。优先级：P0 > P1 > P2 > P3。

- **#1 P2 TUI 退出链 2 例测试对 `DSH_RESTART_FILE` / `DSH_TUI_RESTART_FILE` 敏感**（登记 2026-12-18）：当前 DSH 会话环境带该变量时 `TUI/tests/app-exit-commands.test.ts`「/restart 未声明交接文件时只提示、不退出」与 `TUI/tests/app-ctrl-c.test.ts`「窗口内第二次 Ctrl+C 打开退出确认面板」失败（后者因多出重启选项由 3 项变 4 项，前者退出 75），`env -u` 后全过。期望：两例自隔离重启交接环境变量（保存 / 清空 / 恢复），在有、无该变量的环境下均通过。优先级 P2。来源：2026-12-18 强制全量测试登记。
- **#2 P2 TUI `config-hot-update.ts` 的 `internal/update` 签名与注释过时**（登记 2026-12-19）：宿主 rc.4 的 `internal/update` 为两参 waterfall `(resolvedConfig, next)`，TUI handler（`TUI/src/app/config-hot-update.ts:77-108`）仍写 `(next, noSave, nextStep)` 并注释「不调 nextStep 否决重启」；因忽略多余参数且返回 `undefined` 仍能工作，但命名 / 注释与测试替身均已过时。期望：按 rc.4 签名改 handler 与注释，更新单测与装配测试，补守成用例锁定「不调 `next` 即否决重启」。优先级 P2。来源：`docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.2 第 14 项 / §3.3。
- **#3 P2 TUI 空会话清理的 live 集合恒为空**（登记 2026-12-19）：`TUI/src/app/controller/lifecycle.ts:259-264` 读 `entry.sessionId`，而 `ctx.sessions.list()` 返回的会话用 `id` / `header.id`，导致 `live` 集合恒空，空会话清理可能把 live 会话算进待删清单。期望：按 `id` / `header.id` 收集 live 会话 id，补用例覆盖 live 会话不被清理。优先级 P2。来源：`docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.3 第 3 项。
- **#4 P2 `c-boundary` 执行后拦下无效**（登记 2026-12-19）：`c-boundary/src/host.ts:414-420` 在 post-execute 判定 `deny` 时返回 `{kind:"deny", reason}`，而宿主 `PostToolDecision` 仅 `accept` / `block`（rc.4 与 rc.5 皆然），宿主按接受处理。期望：改回 `{kind:"block", feedback:[...]}` 并补真实宿主集成测试验证结果被拦下。优先级 P2。来源：`docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.3 第 1 项。
- **#5 P2 `c-path` 宿主用例触发 inotify `ENOSPC` 告警**（登记 2026-12-18）：`c-path/tests/host-parity.test.ts` 在并行全量测试时触发宿主 watcher 上限告警（本机 `fs.inotify.max_user_watches=65536`），用例仍 50/50 通过；单包复测未再现。期望：确认为环境限制并记录，或降低测试并行 watcher 占用（仓库内目前无对应改动面）。优先级 P2。来源：2026-12-18 强制全量测试登记。
- **#6 P2 TUI `/tools` 适配宿主 0.3.0-rc.4**（登记 2026-12-18）：宿主已移除 `ctx.tools.schemas`，`/tools` 可用性检查与列表仍依赖 `asTools` 的 `schemas` 判定（`TUI/src/app/adapter/host-panels.ts:31-35,61-63,221-224,227-239`），当前报「宿主工具服务不可用」；`tools.get(name)` 仍可用。期望：`asTools` / `readToolRows` 改读 `tools.getAll(agentScope?)` 并投影 `name/description/parameters`，详情保留 `get(name, scope?)`，同步单测与 README。优先级 P1。来源：`docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.1 第 2 项。
- **#7 P2 e2e 在 rc.4 重跑与状态回填**（登记 2026-12-18）：`e2e/README.md` 的通过状态为 2026-12-11（rc.5 时期）实测，升 rc.4 后未重跑；需按当前 c-tool 工具面与审批流程复跑并回填，`e2e/new-gen.test.ts:7` 的依赖说明也需与 README 前置核对。期望：rc.4 下四例（含 `E2E_TOOLS=1`）实测通过并回填 README 状态。优先级 P2。来源：`docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §5.2 第 7 项。
- **#8 P1 TUI `/fork` 适配宿主 0.3.0-rc.4**（登记 2026-12-18）：宿主已移除 `ctx.sessions.fork`，`SessionStore.fork` 在 rc.4 删除（`TUI/src/app/controller/panels.ts:216-248`、`adapter/types/session.ts:140-157`、`adapter/session-records.ts:285-303`），`/fork` 当前报「sessions 服务不可用」；可选方向见 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.1 方案 A / B（D3 待裁定）。期望：先定分叉后是否切换 / 子 Agent 生命周期口径与路线，再改实现、错误码映射、单测与 e2e。优先级 P1。来源：`docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.1 第 3 项、§5.1 D3。

2026-12-14 的三条 TUI 条目、16 条审计缺口条目、c-sync 的 `lived-sessions` 列对齐条目、c-tool 揭示授权落盘条目、c-flow / TUI 的多树条目、TUI 的 `-c` 恢复条目、2026-12-15 的 TUI 状态行性能采集条目、文档过时内容清理条目、TUI CLI 启动模型参数条目、初始工具集调整条目、c-push `/heartbeat on|off` 心跳命令条目、回合末唤醒竞态修复条目、2026-12-16/17 的 TUI 旧代漏迁修复（审计条目 1-65）条目、c-flow 节点推进顺序约束条目、c-run 取消语言自动识别条目、c-flow 语义验收证据命令 / 判词误判修复条目、c-tool 揭示授权异步拒绝修复条目、TUI 致命异常文本绕过 stderr 桥条目、c-push / c-flow 停住或完成回合零收尾回合条目与测试 / 检查 / 构建按包哈希跳过未变包条目均已完成；2026-12-18 的 c-tool 适配宿主 0.3.0-rc.4 工具根注册表条目、宿主抬版（安装默认、Node 门槛、engines、锁与文档）条目与 Node 26 全仓测试基础设施适配条目、2026-12-19 的 `apply_patch` D4 裁定与 profile 配置核对条目、2026-12-19 的 `c_tool_query` 宿主初始工具误报修复条目、2026-12-19 的并行负载两处测试时序竞态修复条目、`c-spawn` `herdrSocketPath` 缺省路径修复条目与文档状态同步条目亦已完成，登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 61–108 行。

## 2. 里程碑

新代里程碑即 `docs/new-generation/IMPLEMENTATION.md` 第 4 节的批次表（批次 0 骨架 → 1–7 逐层 → 8 收尾）；各批验收标准写在批次表与第 9 节「验收口径」，已通过批次登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`，未完成项在本文件 §1。

旧代里程碑与已完成项见 `docs/archived/2026-12-05-backlog-old-gen-index.md`。

## 3. 插件规划（未建包）

> 每个包 = 本仓库一个目录（`package.json` 的 `dsh.bundle` + `cordis.patch.yml` 集成契约）；命名与接口以 `docs/new-generation/PACKAGES.md` 为准，包清单见 `docs/PACKAGES.md`。

当前无未建包插件：新代 21 包全部由 `docs/new-generation/PACKAGES.md` 定名。

## 4. TUI 侧

→ TUI 随批次 7 重建完成，包内暂无独立 `docs/BACKLOG.md`；本清单只维护跨包条目，TUI 相关项记在 §1。

## 5. 挂起（未来计划，暂不接取）

> 用户裁定挂起、暂不接取；**保留调研结论备查**，避免以后重复排查。每条写明恢复条件；恢复后再挪回 §1 并重新排序编号。

- **TUI 旧代↔新代功能对照缺口：批次 B 面板族接线（余项）**（2026-12-12 用户裁定**不做**，2026-12-13 从 §2 移到此处）：`/jobs` `/skills` `/tools` `/search` 与列表 Enter 主操作已接（`919c334e`）；未接的 `/workflows` `/loop` `/group` `/contract` `/council` 五个面板（分别依赖 `workflow` 运行集合、`metricLoop`、`agentGroup`、goal-contract 与 `subagents.startActivation`，本仓无对应服务面）与历史面板只读浏览进入键（`history-view` action 与 reducer 已在，无派发方）按此裁定不做 → 恢复条件: 后续新增上述服务面，或明确提出历史会话只读浏览需求时再评估 → 来源: `docs/archived/2026-12-08-old-new-parity-audit.md` 第 2 节与 `docs/archived/2026-12-08-tui-parity-restore.md` 偏差 1。
