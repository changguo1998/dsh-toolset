# 待开发功能清单

> 职责：待办全集：缺陷 + 功能 + 里程碑 + 插件规划
> 不负责：现状描述（新代状态表待重建；旧代快照见 `docs/archived/2026-12-05-status-old-gen-snapshot.md`）
> 过期条件：无

> 本清单只列**未完成**项；已完成项不在此重复——新代完成登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`，旧代快照见 `docs/archived/`。
> 设计依据：`docs/host/AGENT-ARCHITECTURE-ANALOGY.md`（架构与接口对照）、`archive/PI-DSH-FEATURE-COMPARISON.md`（pi→dsh 迁移基线差距，归档调研）。实现时以根目录 `docs/host/DSH-CTX-API.md` 对齐宿主接口。
> 基线：dsh `0.2.2-rc.5`（2026-11-19 抬版：rc.3 → rc.5 无代码改动，`install.sh` 默认版本与版本串已抬到 rc.5，宿主实装待用户执行 install.sh；对照见 `docs/host/HOST-UPGRADE-0.2.2-rc.5.md`，上一步 `0.2.2-rc.3` 见 `docs/host/HOST-UPGRADE-0.2.2-rc.3.md`）。
> 编号口径：`#N` **仅供阅读**——不用于追踪文档的命名与引用；**每次整理时按当前顺序从 1 起重新编号**（不保证稳定，勿作跨引用）；与其它层 BACKLOG 的编号互不关联，跨层引用须写明文件路径。
> 优先级：**P0** 架构主线；**P1** 核心体验补齐；**P2** 长尾。状态标记：`[x]` 已实现（仅归档的完成索引使用）、`[~]` 部分实现（注明未含部分）、无标记 = 未实现。

## 1. 未完成项

> 顺序依据：**修复类置顶 → 依赖链 → 工作量升序**（2026-11-03 用户裁定重排并重新编号, 取代 2026-10-18 的「修复类优先 → 依赖深度升序 → 工作量升序」; 组内先看前置关系, 有前置项排在各自前置之后, 再按工作量升序）；同工时任「缺陷优先于行为改动 → 高优先级优先 → 保持原相对顺序」。前置关系另写在各条行内；模块级条目在跨层引用时写明文件路径（如 `<包名>/docs/BACKLOG.md`）。优先级：P0 > P1 > P2 > P3。

- **TUI：`/task` 面板只列未完成节点，整树完成后面板为空**（2026-12-14 登记, 〔进行中〕）。现状见 `TUI/src/app/adapter/host-lists.ts` 的 `normalizeFlowRows`（只取 `status.pending`）；期望改为按 `status.tree` 显示完整任务树，并按状态决定符号与缩进。追踪文档 `docs/implementation/2026-12-14-tui-task-panel-tree.md`。
- **TUI：切换会话时也清理空会话**（2026-12-14 登记, 〔进行中〕）。现状：`cleanEmptySessions` 只在启动与优雅退出两个时机跑；期望切到另一个会话后也按同一套判据清一次。追踪文档同上。
- **TUI：状态列 Jobs 块改用 bash 工具参数里的 `description` 作展示标签**（2026-12-14 登记, 〔进行中〕）。现状：`JobView` 无 description，状态列显示 `label`（= 命令原文）；期望有 description 时显示它。追踪文档 `docs/implementation/2026-12-14-tui-jobs-description.md`。

上一条之外，2026-12-14 的 16 条（对照审计缺口、修复与文档回写）已完成，登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 42–57 行。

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

- **TUI 旧代↔新代功能对照缺口：批次 B 面板族接线（余项）**（2026-12-12 用户裁定**不做**，2026-12-13 从 §2 移到此处）：`/jobs` `/skills` `/tools` `/search` 与列表 Enter 主操作已接（`919c334e`）；未接的 `/workflows` `/loop` `/group` `/contract` `/council` 五个面板（分别依赖 `workflow` 运行集合、`metricLoop`、`agentGroup`、goal-contract 与 `subagents.startActivation`，本仓无对应服务面）与历史面板只读浏览进入键（`history-view` action 与 reducer 已在，无派发方）按此裁定不做 → 恢复条件: 后续新增上述服务面，或明确提出历史会话只读浏览需求时再评估 → 来源: `docs/implementation/2026-12-08-old-new-parity-audit.md` 第 2 节与 `docs/implementation/2026-12-08-tui-parity-restore.md` 偏差 1。
- **TUI: Pin / Daemon / Group 三块缺数据面**（2026-12-12 用户裁定**不做**，2026-12-13 从 §2 移到此处）：状态列九块只接 Goal / Todo / Jobs / Agents / Task 五块，Pin / Daemon / Group 整块省略——本仓 20 个插件无 `pin-note`、`background-daemon` 服务面，`c-group` 只有模型工具、无只读面；标题栏三处开关已另接真实服务（`935c6646` / `4cf9d93f` / `af2a4ce3`），详略符号已移除（`222f3091`）→ 恢复条件: 后续新增对应插件或只读服务面时再接三块 → 来源: 审计第 2.4 节第 51、55、56 项与第 3 节第 15、17 项，决策 8。
