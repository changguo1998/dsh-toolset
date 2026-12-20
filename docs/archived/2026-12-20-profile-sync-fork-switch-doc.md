# 文档：同步 2026-12-20 真实 profile 同步/重启与 `/fork` 切换修复状态（接取条目：`docs/BACKLOG.md`「文档：同步 2026-12-20 真实 profile 同步/重启与 `/fork` 切换修复状态」）

状态：关闭　　开启：2026-12-20　　关闭：2026-12-20
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 回写 2026-12-20 真实 `fff` / `fff-test` 同步（08:32）并重启、08:35 起新会话、`/tools` 真机验收通过、`/fork` 暴露 live 切换限制并已修复（`04c5971a`）的事实。
2. 区分已同步项与待同步项：截至 08:43，`fff` 快照只有 `04c5971a` 之前的构建；`04c5971a` 已在仓库与 `fff-test` link，`fff` 快照待 `--sync` + 重启。
3. 消除现行文档中「`c-spawn` 真实 `fff` 未同步」「真实 profile 基线停在 23:16 / 未同步 c-spawn」等过时表述；历史归档追踪文档保留关闭时点原文。

## 调研 （来源：本仓 git / 磁盘产物、真实 profile 与 `~/.dsh` 现场、2026-12-20 用户验收，08:44 核查）

1. **仓库**：HEAD `04c5971a`（2026-12-20 08:43:46，`fix(tui): /session 可直接采纳在册 fork 子句柄切换`）；前序 `fef56424`、`b8a02744`、`d3d8fc44`；工作区干净；仓库 `TUI/dist` 等 21 包由 08:42:38 构建刷新。
2. **真实 profile 现场**：
   - `~/.dsh/profiles/fff` 快照目录 mtime 08:32:11；`fff` 的 `cordis.patch.yml` 08:31、`cordis.yml` 08:32；`node_modules/@dsh-toolset` 21 包均为实体目录。
   - `~/.dsh/profiles/fff-test` 的 21 包均为指向仓库的符号链接（`tui → …/TUI` 等），链接目标已是仓库 08:42:38 新构建。
   - 逐包 dist 哈希比对（08:44）：`fff` 快照中 20/21 包与仓库一致（含 `c-spawn` socket 修复、`c-boundary` block 等）；仅 `TUI` 不一致，差异 19 个文件（`panels` / `session-switch` / `index` / `history-panel` 产物与对应测试产物），即 `fff` 快照 TUI 停在本轮 `/fork` 切换修复（08:32）之前的构建。`fff-test` 因 link 已指向新构建。
   - 会话：08:32 有 `tui-mxs4rwk0-b3xqn5uc`；08:35:39 新会话 `tui-mxv47brq-2d90xz5q` 创建，`fff` 的 `tui-width-symbols.json` 08:41:30 更新；即 08:32 同步并重启，08:35 起新会话。
3. **用户验收**：`/tools` 正常；`/fork` 成功创建子会话，但随后切换会话提示「live 会话不可切换（已是当前活跃或仍在内存在线）」；已按方案 A 以 `04c5971a` 修复（采纳在册句柄切换），待同步 `fff` 并重启后复验。
4. **现行文档过时点**：
   - `docs/host/HOST-UPGRADE-0.3.0-rc.4.md:6` 注记止于 2026-12-19；`:299` §5.3 第 11 行仍写「`c-spawn` 真实 `fff` 未同步」；`:301` 第 13 行未记录 2026-12-20 `/fork` 切换补丁；§5.3 无 2026-12-20 同步/重启行；§5.1 D3 未记录切换补丁。
   - `docs/host/HOST-PACKAGES.md:1124` 仍写「`c-spawn` socket 缺省修复仅重建仓库 dist，真实 `fff` 快照未同步」。
   - `profiles/README.md:54` 仍写 `c-spawn` 真实 `fff` 快照未同步。
   - `docs/BACKLOG.md:9` 基线只记到 2026-12-19 23:16 同步；未记 2026-12-20 08:32 同步与 `/fork` 切换补丁状态。
   - 归档追踪文档 `2026-12-19-c-spawn-socket-default.md`、`2026-12-19-c-boundary-post-execute-block.md`、`2026-12-19-e2e-rc4-and-env-note.md`、`2026-12-20-tui-fork-live-switch.md` 等保留关闭时点「未同步 / 待真机」记录；按既有「历史归档文档不改」口径保留，由现行文档统一记录最新状态。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 同步状态表述：
   - a 选定：**以「已同步（08:32，至 `d3d8fc44` 构建）」与「待同步（`04c5971a` 的 TUI 修复仅在仓库与 `fff-test` link，`fff` 快照 TUI 仍为 08:32 构建）」两段写清**；
   - b 笼统写「真实 profile 已同步」。
   - 理由：a 与逐包哈希核对结果一致，避免用户误以为 `fff` 已含 `/fork` 切换修复。
2. 历史归档文档处理：
   - a 选定：**不改写归档追踪文档的关闭时点记录；仅在现行 `HOST-UPGRADE`、`HOST-PACKAGES`、`profiles/README`、`BACKLOG` 基线写最新状态**；
   - b 逐篇修改归档文档中的「未同步」句。
   - 理由：沿用 2026-12-19 `profile-sync-doc-status` 任务确立的历史归档不改口径；归档文档是当时过程证据，最新现状由现行文档承担。
3. 范围：
   - 选定：**只改 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/host/HOST-PACKAGES.md`、`profiles/README.md`、`docs/BACKLOG.md`、完成索引与本追踪文档；不改代码、不改 profiles、不同步真实 profile、不重启宿主、不 commit（待用户确认）。**

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务                 | 做法                                                                                                                                                                                                                  | 涉及文件                                                                                                                          | 验收                                                |
| ---- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| 1    | 更新 HOST-UPGRADE    | 头部注记补 2026-12-20；§5.1 D3 与 §5.3 第 13 行补 `/fork` 切换补丁；第 11 行改已同步；§5.2 第 6/7 行改完成；§5.3 新增第 17 行记录 08:32 同步并重启 / 08:35 新会话 / `/tools` 通过 / `/fork` 问题与修复 / `fff` 待同步 | `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`                                                                                            | 现行表述与 08:44 现场一致，无「c-spawn 未同步」旧句 |
| 2    | 更新 HOST-PACKAGES   | 1124 行 rc.4 现状补 2026-12-20 同步/重启与 `/fork` 切换修复待同步状态                                                                                                                                                 | `docs/host/HOST-PACKAGES.md`                                                                                                      | 不再写 c-spawn `fff` 未同步                         |
| 3    | 更新 profiles 与基线 | `profiles/README.md:54` 同步状态；`docs/BACKLOG.md` 基线补 08:32 同步并重启 / 08:35 新会话 / 当前待同步项                                                                                                             | `profiles/README.md`、`docs/BACKLOG.md`                                                                                           | 不再停在 23:16；待同步项明确                        |
| 4    | 收尾与验证           | 清理 BACKLOG 条目、完成索引登记、追踪文档归档；`format`、`check:docs:strict`、`git diff --check` 与过时句 grep                                                                                                        | 本文件、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`、`docs/archived/2026-12-20-profile-sync-fork-switch-doc.md` | 文档检查通过；过时句清零（历史归档除外）            |

### 计划改动文件清单

1. `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`
2. `docs/host/HOST-PACKAGES.md`
3. `profiles/README.md`
4. `docs/BACKLOG.md`
5. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`
6. `docs/archived/2026-12-20-profile-sync-fork-switch-doc.md`（本文件；关闭时由 `docs/implementation/` 移入）

### 明确不做

1. 不改任何代码、测试、`TUI/README.md` / `DESIGN.md`（已在 `04c5971a` 回写）。
2. 不改历史归档追踪文档的关闭时点记录。
3. 不执行 `install.sh --sync`、不改 `~/.dsh/profiles/fff` / `fff-test`、不重启宿主、不 commit（待用户确认）。
4. 不处理 `docs/BACKLOG.md` §1 的 `Session.events` 读取面条目与 `HOST-UPGRADE` 既有待真机验证项（`/config` 文案、`time-context`、pi-ai 模型目录等）。

## 实现记录

1. 2026-12-20：登记条目为〔进行中〕，建本追踪文档并完成调研 / 决策 / 规划；复核仓库 HEAD、profile 文件时间、逐包 dist 哈希与会话目录时间线。
2. `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`：头部实装注记补 2026-12-20 同步并重启 / 08:35 新会话 / `/tools` 验收 / `/fork` 切换修复待同步；§5.1 D3 与 §5.3 第 13 行补 `/fork` 切换补丁；§5.3 第 11 行改「✓ 完成」并写明 2026-12-19 关闭时快照旧构建、2026-12-20 08:32 已同步生效；§5.2 状态补第 17 行指针；§5.2 第 6/7 行由「部分 / 未做」改为完成并接 §5.3 第 12–17 行；§5.3 新增第 17 行（08:32 同步 21 包至 `d3d8fc44` 构建并重启、08:35 新会话、`/tools` 通过、`/fork` 问题与 `04c5971a` 修复、`fff` 快照仅 TUI 待同步）。
3. `docs/host/HOST-PACKAGES.md:1124`：标题补「2026-12-20 更新」；`c-spawn` 句由「仅重建仓库 dist / `fff` 快照未同步」改为已随 08:32 同步并重启；补 `/tools` 验收与 `/fork` 切换修复待同步说明。
4. `profiles/README.md:54`：删「`c-spawn` 仅重建仓库 dist / 真实 `fff` 未同步」旧句，补 08:32 同步 21 包并重启、08:35 新会话、`/tools` 通过、`04c5971a` 修复与 `fff` 快照 TUI 待同步。
5. `docs/BACKLOG.md`：基线补 2026-12-20 08:32 同步并重启 / 08:35 新会话与 `04c5971a` 待同步状态；清理本任务条目并更新完成历史（第 61–114 行）。
6. 完成索引补第 95 条；历史归档追踪文档按决策 2 未改写。

## 偏差

1. 无计划外文件改动；实际改动文件与计划清单一致（6 个文件 + 本追踪文档）。
2. `HOST-UPGRADE` 第 11 行保留 2026-12-19 关闭时「快照仍为旧构建」的历史事实，但已明确限定时间并接 2026-12-20 同步结果，避免与现行状态混淆。
3. 未做（范围外）：未同步 `fff` 快照的 `04c5971a` TUI 构建、未重启宿主、未做 `/fork` 切换真机复验、未改代码 / 测试。

## 测试与证据

1. 仓库现场：`git log --oneline -3` → `04c5971a`、`d3d8fc44`、`b8a02744`；`git status --short` 干净（本轮开始前）；`04c5971a` 提交时间 2026-12-20 08:43:46；仓库 `TUI/dist` 等构建时间 08:42:38。
2. 逐包 dist 哈希比对（21 包，仓库 vs `fff` 快照）：20 包一致；`TUI` 差异 19 个文件：`src/app/controller/{panels,session-switch}.*`、`src/app/index.js*`、`src/app/runtime/history-panel.*`、`tests/{app-fork-lifecycle,app-history-panel,session-switch-guard,settings-fork}.test.js*`；`fff-test` 21 包均为指向仓库的符号链接，目标已是 08:42 新构建。
3. 时间线证据：`fff` / `fff-test` profile 与 `node_modules` 更新 08:32；新会话 `tui-mxv47brq-2d90xz5q` 目录 08:35:39 创建；`fff/tui-width-symbols.json` 08:41:30 更新。
4. 文档验证：`format` 作用于 6 个改动文件与本追踪文档；`pnpm run check:docs:strict` → `✓ check:docs 通过: 97 篇现行 Markdown / 712 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`git diff --check` 退出码 0；现行文档 grep「c-spawn 真实 `fff` 未同步」「快照未同步」无未限定旧句（仅本追踪文档与归档文档保留当时记录）。

## 收尾

1. 文档回写：`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/host/HOST-PACKAGES.md`、`profiles/README.md`、`docs/BACKLOG.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 95 条；本追踪文档归档至 `docs/archived/2026-12-20-profile-sync-fork-switch-doc.md`。
2. 遗留：
   - 真实 `fff` 快照 TUI 仍为 08:32 构建；需 `sh scripts/install.sh --profile fff --sync`（或等价同步）并重启后，`/fork` → `/session` 切换修复才在 `fff` 生效并可真机复验；`fff-test` link 已指向新构建。
   - 真机复验清单仍未完成：`/fork` 子会话切换、c-flow 等 post-execute 门禁真实行为、c-spawn 真会话用例、`/config` 文案与热更新等。
   - `docs/archived/2026-12-19-*` 与 `2026-12-20-tui-fork-live-switch.md` 保留关闭时点「未同步 / 待验证」记录；后续同步完成后由现行文档记录最新状态。
