# 待开发功能清单

> 职责：待办全集：缺陷 + 功能 + 里程碑 + 插件规划
> 不负责：现状描述（新代状态表待重建；旧代快照见 `docs/archived/2026-12-05-status-old-gen-snapshot.md`）
> 过期条件：无

> 本清单只列**未完成**项；已完成项不在此重复——新代完成登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`，旧代快照见 `docs/archived/`。
> 参考：旧代架构讨论见 `docs/archived/2026-12-15-agent-architecture-analogy-old-gen-snapshot.md` 与 `archive/PI-DSH-FEATURE-COMPARISON.md`（均只作历史参考）。实现时以根目录 `docs/host/DSH-CTX-API.md` 对齐宿主接口。
> 基线：dsh `0.3.0-rc.4`（2026-12-18 抬版：Node 26.15.1 + `dsh 0.3.0-rc.4`；`install.sh` 默认版本、Node 门槛、根 devDep/锁与 21 包 engines 已抬到 rc.4；真实 `fff` / `fff-test` 已同步并在 15:54 重启验收（当时工具面 39 工具、21 初始完整 + 18 短说明/占位，`revealed-tools` 读回与 bash 门禁通过；2026-12-19 D4 后为 22 初始完整 + 17 短说明/占位，真实 profile 已同步并于当日 23:16 重启验收）；临时 `tmp/rc4-home` 与 `tmp/run-rc4.sh` 已清理；对照见 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`；上一步 `0.2.2-rc.5` 见 `docs/host/HOST-UPGRADE-0.2.2-rc.5.md`；Node 26 全仓测试基础设施已适配，见完成索引第 84 条；D4/D6 已完成并同步真实 profile，见完成索引第 85 条；`c_tool_query` 初始工具误报已修，见完成索引第 86 条；2026-12-19 rc.4 后续项（TUI `/tools`、`/fork`、TUI 余项、`c-boundary`、e2e 与 c-path 环境记录）已完成，见完成索引第 90–93 条；2026-12-20 08:32 真实 `fff` / `fff-test` 已同步 21 包并重启（08:35 起新会话；`/tools` 真机验收通过；`/fork` 子会话 `/session` 切换修复 `04c5971a` 见完成索引第 94 条）；08:59 再次同步 21 包并重启（含 `04c5971a` / `6a20216e` / `f5398e44`）；2026-12-20 真机验收余项核验与 `/config` 文案修正见完成索引第 96 条；`time-context` 折叠见第 97 条；TUI bundle 挂载 `time-context` 于 09:03 同步 `fff`，09:05 重启后真机验收通过（注入与提示行正常），`/fork` → `/session` 切换同轮复验通过，见第 98–99 条；TUI 历史与日志读取迁移 live `Session.readEvents()` 见第 100 条；2026-12-20 隔离真宿主验证与 c-flow 缺陷登记见第 101 条，§1 现有 c-flow workflow 失败归类缺陷、logger 告警出口与 side 排除 3 项）。
> 编号口径：`#N` **仅供阅读**——不用于追踪文档的命名与引用；**每次整理时按当前顺序从 1 起重新编号**（不保证稳定，勿作跨引用）；与其它层 BACKLOG 的编号互不关联，跨层引用须写明文件路径。
> 优先级：**P0** 架构主线；**P1** 核心体验补齐；**P2** 长尾；**P3** 可选 / 以后再评估。状态标记：`[x]` 已实现（仅归档的完成索引使用）、`[~]` 部分实现（注明未含部分）、无标记 = 未实现。

## 1. 未完成项

> 顺序依据：**修复类置顶 → 依赖链 → 工作量升序**（2026-11-03 用户裁定重排并重新编号, 取代 2026-10-18 的「修复类优先 → 依赖深度升序 → 工作量升序」; 组内先看前置关系, 有前置项排在各自前置之后, 再按工作量升序）；同工时任「缺陷优先于行为改动 → 高优先级优先 → 保持原相对顺序」；2026-12-19 按用户指示把原合并条目拆为独立条目并按工作量升序重排（本次以工作量为主序）；同批 8 项与 2026-12-20 的 `/fork` 切换修复、文档状态同步、真机验收余项核验、`time-context` 折叠、TUI bundle 挂载 `time-context`、TUI 历史与日志读取迁移 `Session.readEvents()` 均已完成并清理，§1 现有 c-flow workflow 失败归类缺陷、logger 告警出口与 side 排除 3 项（2026-12-20 登记）。前置关系另写在各条行内；模块级条目在跨层引用时写明文件路径（如 `<包名>/docs/BACKLOG.md`）。优先级：P0 > P1 > P2 > P3。

- **#1 c-flow：执行后端非正常结束被按成功继续**（2026-12-20）：现象：workflow 脚本抛错时宿主 `workflow/end` 为 `stopReason=error`，c-flow 仍按成功执行验收并把节点置 `done`（2026-12-20 隔离真宿主复现两次；`root/a1` 阶段 `passed`、验收命令照跑、未 `cPush.pause()`）；按 `c-flow/DESIGN.md:20,215` 与 `c-flow/PLAN.md:200` 应置 `failed` 并停住。同源：subagent 后端也未检查 `stopReason` / `diagnostic`，非 `completed` 结果预计同样按 `done` 处理（未单独实测）；另按源码 `WorkflowResult.value` 未被读取，workflow 成功回执摘要可能为空。→ 期望：workflow 的 `stopReason !== "completed"`（含 `error` / `cancelled`）与 subagent 非 `completed` 结果统一按 `failed` 处理（带宿主错误 / 诊断摘要），写阶段记录与日志并 `cPush.pause()`，不进入验收；成功路径读取 `WorkflowResult.value` 作摘要。→ 优先级：P1 → 来源：2026-12-20 隔离真宿主验证（`docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.3 第 6 条、§5.3 第 22 行；完成索引第 101 条）。
- **#2 logger：c-boundary / c-constrain 的告警出口未走真宿主 logger，固定回落 stderr**（2026-12-20）：现象：Cordis rc.4 的 `ctx.logger` 是可调用的 `LoggerService` 函数对象（兼具 `ctx.logger(scope)` 与 `.warn` 等方法），但两包告警出口只在 `typeof logger === "object"` 时取 `.warn`，真宿主下恒判否并回落 `process.stderr.write`；单测以对象形假 logger 驱动，未暴露；同口径还见 `c-run` / `c-tool`（本轮未实测）。→ 期望：告警优先经宿主 `ctx.logger` 输出，stderr 仅作兜底；同步类型、用例并核对同口径包；排查与定位见 `docs/archived/2026-12-20-verification-writeback-and-cflow-defect.md`「调研」第 3 节。→ 优先级：P2 → 来源：2026-12-20 隔离真宿主验证（`docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §5.3 第 22 行；完成索引第 101 条）。
- **#3 side / rewind：TUI 历史、`-c` 与根会话候选排除 side**（2026-12-20）：现象：宿主 rc.4 中 `side` 是 Web 实验包 `@deepseek-ai/dsh-client-ui-sidechat` 的辅助分支（左侧栏与会话检索排除），`rewind` 是普通会话（`client-ui-rewind` 已移除，无新生产者）；本仓 TUI 历史与 `-c` 不读 `origin`，共享目录同 cwd 的 side 会话会进列表并可被 `-c` 恢复；c-flow / c-push / c-channel 只排除 `subagent`，side 可抢占根会话或按顶层候选处理（详见 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.2 第 10 行）。→ 期望（用户 2026-12-20 选定推荐方案）：仅排除 `side`——TUI 历史列表与 `-c` 不列、不选 `origin: "side"` 会话；c-flow / c-push / c-channel 的根 / 顶层候选排除 `origin: "side"`；`origin: "rewind"` 按宿主口径保持普通会话，不排除；补对应用例并回写相关文档。→ 优先级：P2 → 来源：2026-12-20 隔离真宿主验证与用户裁定（完成索引第 101 条；排查细节见 `docs/archived/2026-12-20-verification-writeback-and-cflow-defect.md`「调研」第 2 节）。

2026-12-14 的三条 TUI 条目、16 条审计缺口条目、c-sync 的 `lived-sessions` 列对齐条目、c-tool 揭示授权落盘条目、c-flow / TUI 的多树条目、TUI 的 `-c` 恢复条目、2026-12-15 的 TUI 状态行性能采集条目、文档过时内容清理条目、TUI CLI 启动模型参数条目、初始工具集调整条目、c-push `/heartbeat on|off` 心跳命令条目、回合末唤醒竞态修复条目、2026-12-16/17 的 TUI 旧代漏迁修复（审计条目 1-65）条目、c-flow 节点推进顺序约束条目、c-run 取消语言自动识别条目、c-flow 语义验收证据命令 / 判词误判修复条目、c-tool 揭示授权异步拒绝修复条目、TUI 致命异常文本绕过 stderr 桥条目、c-push / c-flow 停住或完成回合零收尾回合条目与测试 / 检查 / 构建按包哈希跳过未变包条目均已完成；2026-12-18 的 c-tool 适配宿主 0.3.0-rc.4 工具根注册表条目、宿主抬版（安装默认、Node 门槛、engines、锁与文档）条目与 Node 26 全仓测试基础设施适配条目、2026-12-19 的 `apply_patch` D4 裁定与 profile 配置核对条目、2026-12-19 的 `c_tool_query` 宿主初始工具误报修复条目、2026-12-19 的并行负载两处测试时序竞态修复条目、`c-spawn` `herdrSocketPath` 缺省路径修复条目、文档状态同步条目、TUI 退出链环境隔离 / `config-hot-update` 契约 / live 集合 / `/tools` / `/fork` 适配条目、`c-boundary` 执行后拦下改 `block` 条目、e2e rc.4 重跑与 `c-path` inotify 环境限制记录条目、2026-12-20 的 `/fork` 子会话 `/session` 切换修复条目、真实 profile 同步/重启与 `/fork` 切换修复状态文档更新条目、真机验收余项核验及 `/config` 文案修正条目、`time-context` 实时/历史统一折叠为提示行条目、TUI bundle 挂载 `time-context`（默认配置）条目、TUI 历史与日志读取迁移 live `Session.readEvents()` 条目与 2026-12-20 真宿主验证结果回写条目均已完成（c-flow 执行后端失败归类缺陷条目保留在 §1），登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 61–120 行。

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
