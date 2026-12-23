# 待开发功能清单

> 职责：待办全集：缺陷 + 功能 + 里程碑 + 插件规划
> 不负责：现状描述（新代状态表待重建；旧代快照见 `docs/archived/2026-12-05-status-old-gen-snapshot.md`）
> 过期条件：无

> 本清单只列**未完成**项；已完成项不在此重复——新代完成登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`，旧代快照见 `docs/archived/`。
> 参考：旧代架构讨论见 `docs/archived/2026-12-15-agent-architecture-analogy-old-gen-snapshot.md` 与 `archive/PI-DSH-FEATURE-COMPARISON.md`（均只作历史参考）。实现时以根目录 `docs/host/DSH-CTX-API.md` 对齐宿主接口。
> 基线：dsh `0.3.0-rc.4`（2026-12-18 抬版：Node 26.15.1 + `dsh 0.3.0-rc.4`；`install.sh` 默认版本、Node 门槛、根 devDep/锁与 21 包 engines 已抬到 rc.4；真实 `fff` / `fff-test` 已同步并在 15:54 重启验收（当时工具面 39 工具、21 初始完整 + 18 短说明/占位，`revealed-tools` 读回与 bash 门禁通过；2026-12-19 D4 后为 22 初始完整 + 17 短说明/占位，真实 profile 已同步并于当日 23:16 重启验收）；临时 `tmp/rc4-home` 与 `tmp/run-rc4.sh` 已清理；对照见 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`；上一步 `0.2.2-rc.5` 见 `docs/host/HOST-UPGRADE-0.2.2-rc.5.md`；Node 26 全仓测试基础设施已适配，见完成索引第 84 条；D4/D6 已完成并同步真实 profile，见完成索引第 85 条；`c_tool_query` 初始工具误报已修，见完成索引第 86 条；2026-12-19 rc.4 后续项（TUI `/tools`、`/fork`、TUI 余项、`c-boundary`、e2e 与 c-path 环境记录）已完成，见完成索引第 90–93 条；2026-12-20 08:32 真实 `fff` / `fff-test` 已同步 21 包并重启（08:35 起新会话；`/tools` 真机验收通过；`/fork` 子会话 `/session` 切换修复 `04c5971a` 见完成索引第 94 条）；08:59 再次同步 21 包并重启（含 `04c5971a` / `6a20216e` / `f5398e44`）；2026-12-20 真机验收余项核验与 `/config` 文案修正见完成索引第 96 条；`time-context` 折叠见第 97 条；TUI bundle 挂载 `time-context` 于 09:03 同步 `fff`，09:05 重启后真机验收通过（注入与提示行正常），`/fork` → `/session` 切换同轮复验通过，见第 98–99 条；TUI 历史与日志读取迁移 live `Session.readEvents()` 见第 100 条；2026-12-20 隔离真宿主验证与 c-flow 缺陷登记见第 101 条；2026-12-20 修复 c-flow 失败归类、logger 告警出口与 side 排除三项并关闭，见第 102 条；2026-12-20 告警消息前缀去重已完成并关闭，见第 103 条；2026-12-20 TUI 恢复旧会话后新输入位于回合分隔线上方修复已完成并关闭，见第 104 条；2026-12-20 状态列 Memory 块过滤 c-tool 揭示项（`72849a8b`，快速流程）；2026-12-20 c-tool 重启后补投揭示全文已完成并关闭，见第 105 条；2026-12-20 c-tool 重启补投时告警并清理未提供的已授权工具已完成并关闭，见第 106 条；2026-12-23 TUI herdr 面板状态显示（旧版 herdr-integration 功能）已完成并关闭，见第 107 条；2026-12-23 c-flow 保持位初始化触发点已完成并关闭（真实 `fff` 同步重启后首回合保持位可见），见第 108 条；2026-12-23 清理挂起/暂缓项：删除 `preference-analysis` 骨架包（本仓 20 包 = TUI + 19 插件），登记 `auto-approve` / `term-check` / `symbol-normalizer` / `c_file_refs doc-anchor` 条目，`output-compress` 作为新包挂起，见 §1、§5 与完成索引第 109 条；2026-12-23 接取 `c_file_refs doc-anchor` / `term-check` / `symbol-normalizer` 三条（各条目独立追踪文档：`docs/implementation/2026-12-23-c-file-refs-doc-anchor.md`、`docs/implementation/2026-12-23-c-guide-term-check.md`、`docs/implementation/2026-12-23-tui-symbol-normalizer.md`）；2026-12-23 `c_log` 新增 `tui` / `runtime` 内存缓冲来源已完成并关闭（真实 `fff` 23:34 同步并重启后真机验收，见完成索引第 110 条），§1 现有 4 项新登记条目（含 3 项进行中，2026-12-23））。
> 编号口径：`#N` **仅供阅读**——不用于追踪文档的命名与引用；**每次整理时按当前顺序从 1 起重新编号**（不保证稳定，勿作跨引用）；与其它层 BACKLOG 的编号互不关联，跨层引用须写明文件路径。
> 优先级：**P0** 架构主线；**P1** 核心体验补齐；**P2** 长尾；**P3** 可选 / 以后再评估。状态标记：`[x]` 已实现（仅归档的完成索引使用）、`[~]` 部分实现（注明未含部分）、无标记 = 未实现。

## 1. 未完成项

> 顺序依据：**修复类置顶 → 依赖链 → 工作量升序**（2026-11-03 用户裁定重排并重新编号, 取代 2026-10-18 的「修复类优先 → 依赖深度升序 → 工作量升序」; 组内先看前置关系, 有前置项排在各自前置之后, 再按工作量升序）；同工时任「缺陷优先于行为改动 → 高优先级优先 → 保持原相对顺序」；2026-12-19 按用户指示把原合并条目拆为独立条目并按工作量升序重排（本次以工作量为主序）；同批 8 项与 2026-12-20 的 `/fork` 切换修复、文档状态同步、真机验收余项核验、`time-context` 折叠、TUI bundle 挂载 `time-context`、TUI 历史与日志读取迁移 `Session.readEvents()` 均已完成并清理；2026-12-20 登记的 c-flow workflow 失败归类缺陷、logger 告警出口与 side 排除 3 项已完成并清理；2026-12-20 告警消息前缀去重已完成并清理；2026-12-20 TUI 恢复旧会话后新输入位于回合分隔线上方修复已完成并清理；2026-12-20 c-tool 重启后补投揭示全文已完成并清理；2026-12-20 c-tool 重启补投时告警并清理未提供的已授权工具已完成并清理；2026-12-23 TUI herdr 面板状态显示条目已完成并清理；2026-12-23 c-flow 保持位初始化条目已完成并清理；2026-12-23 清理挂起/暂缓项条目已完成并清理；2026-12-23 c_log 内存缓冲来源条目已完成并清理（追踪文档归档为 `docs/archived/2026-12-23-c-log-local-notices.md`，见完成索引第 110 条）；2026-12-23 接取 term-check / symbol-normalizer / c_file_refs doc-anchor 三条并置进行中（各条目独立追踪文档：`docs/implementation/2026-12-23-c-guide-term-check.md`、`docs/implementation/2026-12-23-tui-symbol-normalizer.md`、`docs/implementation/2026-12-23-c-file-refs-doc-anchor.md`），§1 现有 4 项新登记条目（含 3 项进行中，2026-12-23）。前置关系另写在各条行内；模块级条目在跨层引用时写明文件路径（如 `<包名>/docs/BACKLOG.md`）。优先级：P0 > P1 > P2 > P3。

- **#1 承接 term-check：助手回复术语检查**〔进行中: 2026-12-23〕（2026-12-23）：现象：仓库文档术语由 `dev/standard` 守护，但助手回复正文中的旧称无检查与纠正提示（旧代 term-check 未承接）。→ 期望：按 `docs/GLOSSARY.md` 禁止术语表（构建期快照）扫描助手回复正文，命中旧称时注入更正提示（每回合每词首次、豁免规则与 `dev/standard` 一致、只报不改）；未命中不注入。→ 优先级：P2 → 来源：用户 2026-12-23 裁定；旧代 term-check README（git `724af742^`）。
- **#2 承接 symbol-normalizer：符号规范与 `/symbol-unify` 生效**〔进行中: 2026-12-23〕（2026-12-23）：现象：TUI `/symbol-unify` 仅记录偏好并提示输出原文透传，旧代 symbol-normalizer 的展示层归一、符号规范开局指南与回合审查未承接。→ 期望：按 `docs/GLOSSARY.md` 符号规范做展示层别名归一、会话开局注入符号规范指南、回合审查违规符号并提示模型；`/symbol-unify` 开关实际生效。→ 优先级：P2 → 来源：用户 2026-12-23 裁定；旧代 symbol-normalizer README（git `724af742^`）。
- **#3 c_file_refs 支持 doc / anchor 目标（最小口径）**〔进行中: 2026-12-23〕（2026-12-23）：现象：`c_file_refs` 参数 schema 与类型列出 `doc` / `anchor`，实现固定回 `unsupported-target`；README 写本期未实现、PLAN 写待参数口径。→ 期望：先定文档路径 / 锚点参数并回写契约；覆盖 Markdown 互链（`[x](doc.md#a)`、`[[doc#a]]`）与行内代码路径引用，返回按文件分组的引用位置；不做旧代 `md-map` 全量能力（wiki / 断链 / 影响面 / 报告）与代码内路径引用。→ 优先级：P3 → 来源：用户 2026-12-23 裁定；`docs/new-generation/IMPLEMENTATION.md` 5.0.2 第 8 条、5.14。
- **#4 承接 auto-approve：审批链自动裁定**（2026-12-23）：现象：旧代 auto-approve 随新代重建未承接，当前审批依赖宿主 `/policy` 与人工面板逐次应答，缺少白名单、同会话指纹、人工放行学习与 LLM 灰区自动裁定。→ 期望：在 `approval/request` 应答者上按优先级自动裁定（显式拒绝 > 同会话指纹 > 人工放行学习形态 > 只读工具 > 路径 / 命令 / 沙箱升级白名单 > LLM 灰区审查；未命中交人工面板），`tools/pre-execute` 记录 `callId` 参数并保留审计记录；自动放行不等于沙箱放行。→ 优先级：P2 → 来源：用户 2026-12-23 裁定；旧代 auto-approve README（git `724af742^`）与 `docs/archived/2026-10-16-auto-approval-design.md`。

2026-12-14 的三条 TUI 条目、16 条审计缺口条目、c-sync 的 `lived-sessions` 列对齐条目、c-tool 揭示授权落盘条目、c-flow / TUI 的多树条目、TUI 的 `-c` 恢复条目、2026-12-15 的 TUI 状态行性能采集条目、文档过时内容清理条目、TUI CLI 启动模型参数条目、初始工具集调整条目、c-push `/heartbeat on|off` 心跳命令条目、回合末唤醒竞态修复条目、2026-12-16/17 的 TUI 旧代漏迁修复（审计条目 1-65）条目、c-flow 节点推进顺序约束条目、c-run 取消语言自动识别条目、c-flow 语义验收证据命令 / 判词误判修复条目、c-tool 揭示授权异步拒绝修复条目、TUI 致命异常文本绕过 stderr 桥条目、c-push / c-flow 停住或完成回合零收尾回合条目与测试 / 检查 / 构建按包哈希跳过未变包条目均已完成；2026-12-18 的 c-tool 适配宿主 0.3.0-rc.4 工具根注册表条目、宿主抬版（安装默认、Node 门槛、engines、锁与文档）条目与 Node 26 全仓测试基础设施适配条目、2026-12-19 的 `apply_patch` D4 裁定与 profile 配置核对条目、2026-12-19 的 `c_tool_query` 宿主初始工具误报修复条目、2026-12-19 的并行负载两处测试时序竞态修复条目、`c-spawn` `herdrSocketPath` 缺省路径修复条目、文档状态同步条目、TUI 退出链环境隔离 / `config-hot-update` 契约 / live 集合 / `/tools` / `/fork` 适配条目、`c-boundary` 执行后拦下改 `block` 条目、e2e rc.4 重跑与 `c-path` inotify 环境限制记录条目、2026-12-20 的 `/fork` 子会话 `/session` 切换修复条目、真实 profile 同步/重启与 `/fork` 切换修复状态文档更新条目、真机验收余项核验及 `/config` 文案修正条目、`time-context` 实时/历史统一折叠为提示行条目、TUI bundle 挂载 `time-context`（默认配置）条目、TUI 历史与日志读取迁移 live `Session.readEvents()` 条目与 2026-12-20 真宿主验证结果回写条目均已完成；2026-12-20 的 c-flow 执行后端失败归类、logger 告警出口与 side 排除三项修复条目均已完成；2026-12-20 告警消息前缀去重已完成并清理，见第 103 条；2026-12-20 TUI 恢复旧会话后新输入位于回合分隔线上方修复已完成并清理，见第 104 条；2026-12-20 c-tool 重启后补投揭示全文已完成并清理，见第 105 条；2026-12-20 c-tool 重启补投时告警并清理未提供的已授权工具已完成并清理，见第 106 条；2026-12-23 TUI herdr 面板状态显示（旧版 herdr-integration 功能）已完成并关闭，见第 107 条；2026-12-23 c-flow 保持位初始化触发点已完成并关闭，见第 108 条；2026-12-23 `c_log` 新增 `tui` / `runtime` 内存缓冲来源已完成并关闭，见第 110 条；登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 61–127 行。

## 2. 里程碑

新代里程碑即 `docs/new-generation/IMPLEMENTATION.md` 第 4 节的批次表（批次 0 骨架 → 1–7 逐层 → 8 收尾）；各批验收标准写在批次表与第 9 节「验收口径」，已通过批次登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`，未完成项在本文件 §1。

旧代里程碑与已完成项见 `docs/archived/2026-12-05-backlog-old-gen-index.md`。

## 3. 插件规划（未建包）

> 每个包 = 本仓库一个目录（`package.json` 的 `dsh.bundle` + `cordis.patch.yml` 集成契约）；命名与接口以 `docs/new-generation/PACKAGES.md` 为准，包清单见 `docs/PACKAGES.md`。

当前无在建的未建包插件；本仓现为 20 包（TUI + 19 插件，2026-12-23 删除 `preference-analysis` 骨架包）。挂起的新包规划见 §5（`output-compress`）。

## 4. TUI 侧

→ TUI 随批次 7 重建完成，包内暂无独立 `docs/BACKLOG.md`；本清单只维护跨包条目，TUI 相关项记在 §1。

## 5. 挂起（未来计划，暂不接取）

> 用户裁定挂起、暂不接取；**保留调研结论备查**，避免以后重复排查。每条写明恢复条件；恢复后再挪回 §1 并重新排序编号。

- **新增 output-compress 包（大输出摘要与切片索引）**（2026-12-23 用户裁定先挂起，暂不接取）：目标：订阅宿主 `session/event`（`tool/call` 记 `callId → toolName`，`tool/result` 走摘要管线），对超阈值输出（宿主 spill 通知或 `minBytes` 阈值）生成确定性摘要与切片索引，写入自持 `digest.db`（每会话一个），支持按需检索并定位回原始输出；`is_error` 摘要可另入 `c-memory`。旧代实现见 git `724af742^:output-compress/README.md` 与 `docs/archived/2026-10-17-output-compress-scope-handle.md`；新代此前按不承接由宿主 spill 与 c-run 尾部落盘替代 → 恢复条件：需要大输出摘要 / 切片索引能力时再接取，并评估与宿主 spill、c-run 溢写、c-memory 的关系 → 来源：用户 2026-12-23 裁定；`docs/new-generation/IMPLEMENTATION.md` §7、§8 风险 8。
