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

新代（21 包）重建中：批次 0「工程骨架」（提交 `724af742`）与批次 1「底座甲」（提交 `411a9a89` 至 `4e7e6148`，`c-parse` / `c-command` / `c-path` / `c-cascade` / `c-boundary` / `c-sync` 六包，379 项用例全过）已通过；其余批次进度以 `docs/new-generation/IMPLEMENTATION.md` 第 4 节的批次表与各包 `PLAN.md` / `TASKS.md` 为准，各批次通过后在此记录。批次 0 追踪文档 `docs/implementation/2026-12-05-new-gen-batch0.md`，批次 1 追踪文档 `docs/archived/2026-12-05-new-gen-batch1.md`。

旧代（41 包）的完成索引已整体归档：`docs/archived/2026-12-05-backlog-old-gen-index.md`（含旧包名、旧计数与旧验收结论，只作历史对照，不再是现状来源）。旧代状态表归档见 `docs/archived/2026-12-05-status-old-gen-snapshot.md`；旧代复用审计归档见 `docs/archived/2026-12-05-architecture-reuse-old-gen-snapshot.md`。

## 2. 未完成项

> 顺序依据：**修复类置顶 → 依赖链 → 工作量升序**（2026-11-03 用户裁定重排并重新编号, 取代 2026-10-18 的「修复类优先 → 依赖深度升序 → 工作量升序」; 组内先看前置关系, 有前置项排在各自前置之后, 再按工作量升序）；同工时任「缺陷优先于行为改动 → 高优先级优先 → 保持原相对顺序」。前置关系另写在各条行内；模块级条目在跨层引用时写明文件路径（如 `<包名>/docs/BACKLOG.md`）。优先级：P0 > P1 > P2 > P3。

- **新代实现 批次 2: 底座乙**〔进行中: 2026-12-05〕（登记 2026-12-05）：按 `docs/new-generation/IMPLEMENTATION.md` 第 3 节与第 4 节批次表第 2 行, 在工作树 `.worktree/new-gen`(分支 `next`) 内建 `c-memory` / `c-tool` / `c-spawn` 三个包: 每包先写 `PLAN.md` 与 `TASKS.md`(先经审阅通过再动代码), 再实现 `src/` 与 `tests/` 并登记 cordis bundle; 依赖批次 1 已交付的 `c-path` / `c-boundary` / `c-sync`, `c-tool` 对 `c-memory` 只在调用期经 `ctx.get` 取服务(不进 `inject`, 不产生构建边); 构建与联调按 `c-tool` → `c-memory` 两波 → P1 → 来源：用户 2026-12-05 会话指令（开始批次 2）。追踪文档 `docs/implementation/2026-12-05-new-gen-batch2.md`。

- **新代规划: 模型面工具清单同构与逐包核定**〔进行中: 2026-11-21〕（登记 2026-11-21）：新代规划原为四篇（服务面 / 服务面包 / 模型面 / 模型面包）, 形态与口径不一, 且未逐包核对现状 41 个包的模型面工具归属 → 已按用户裁定收敛为单篇包级总览 `docs/new-generation/PACKAGES.md`（21 个包, 每包按功能边界 / 技术方案 / 接口工具三组; 模型面工具 19 个）, 原四篇内容并入后已删除（现状 41 包 57 个工具的逐项去向与迁移判定只在 git 历史可查, 提交 `bdfcfcab` 及之前）→ P1 → 来源：用户 2026-11-21 会话指令（先补全接口, 后裁定格式对齐, 再逐包核定）。

## 3. 里程碑

新代里程碑即 `docs/new-generation/IMPLEMENTATION.md` 第 4 节的批次表（批次 0 骨架 → 1–7 逐层 → 8 收尾）；各批验收标准写在批次表与第 9 节「验收口径」，进度在本文件 §2 记录。

旧代里程碑与已完成项见 `docs/archived/2026-12-05-backlog-old-gen-index.md`。

## 4. 插件规划（未建包）

> 每个包 = 本仓库一个目录（`package.json` 的 `dsh.bundle` + `cordis.patch.yml` 集成契约）；命名与接口以 `docs/new-generation/PACKAGES.md` 为准，包清单见 `docs/PACKAGES.md`。

当前无未建包插件：新代 21 包全部由 `docs/new-generation/PACKAGES.md` 定名。

## 5. TUI 侧

→ TUI 随批次 7 重建，本清单只维护跨包功能项；TUI 包内的待办在那个包的 `docs/BACKLOG.md`（建成后建）。

## 6. 挂起（未来计划，暂不接取）

> 用户裁定挂起、暂不接取；**保留调研结论备查**，避免以后重复排查。每条写明恢复条件；恢复后再挪回 §2 并重新排序编号。

（当前无挂起项。）
