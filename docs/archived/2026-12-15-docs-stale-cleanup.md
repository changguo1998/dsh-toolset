# 文档过时内容排查与清理（接取条目：`docs/BACKLOG.md`「文档：过时内容排查与清理（现行文档旧口径更新、未归档追踪文档归档）」）

状态：实现　　开启：2026-12-15　　关闭：-
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 排查现行文档（含 `docs/host/` 与各包 `README.md`）中与新代现状不符的过时内容，按现状更新。
2. 将 `docs/implementation/` 下已完成或过时的追踪文档补状态与收尾后归档，同步归档后的现行引用。
3. 仅改文档，不改代码、测试与配置；验证以 `pnpm run check:docs` 与 `git diff` 自查为准。

## 调研 （来源：现行文档逐一核对 + 代码/提交/完成索引对照，2026-12-15）

### 1. 未归档追踪文档（原 `docs/implementation/` 下 5 篇，2026-12-15 已归档）

| 编号 | 文件                                    | 现状                                                                                                                                     | 处置                         |
| ---- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| 1    | `2026-11-21-new-gen-tool-interfaces.md` | 状态仍「测试」、关闭「-」、收尾「待用户确认」；对应条目「新代规划同构」已于 2026-11-29 收敛轮关闭（完成索引第 26 行），四篇规划文档已删  | 补状态与归档补记后归档       |
| 2    | `2026-12-08-old-new-parity-audit.md`    | 状态「已完成审计，未开始修复」；修复已由旧代功能对齐等条目落地，余项挂起（`docs/BACKLOG.md` §5）                                         | 补状态说明后归档             |
| 3    | `2026-12-08-tui-parity-restore.md`      | 状态「实现」、关闭「未关」；测试与证据 / 收尾均「未开始」；偏差 6 条中多项已由后续条目落地或挂起                                         | 补关闭状态、证据与收尾后归档 |
| 4    | `2026-12-13-tui-controller-split.md`    | 四步完成（第四步提交 `43c96e42`），未归档、无收尾；遗留 1「可再拆命令动作与会话切换」已由后续条目与第四步覆盖                            | 补关闭状态与收尾后归档       |
| 5    | `2026-12-13-tui-status-column-fixes.md` | 状态「进行中」，遗留 1 仍说条目未关闭；对应条目 53 已由 `2026-12-14-audit-gap-fixes.md` 关闭并登记（完成索引第 72 行）；遗留 2、3 仍未改 | 更新状态与遗留 1 后归档      |

### 2. 现行文档过时口径

| 编号 | 文件                                                            | 过时点                                                                                                                                                                                                                                                                              |
| ---- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `AGENTS.md:56`                                                  | 写「渲染规格篇待补，见 `docs/BACKLOG.md`」；`TUI/docs/SPEC.md` 已于 2026-12-12 新增，BACKLOG 无此条目                                                                                                                                                                               |
| 2    | `docs/ROADMAP.md:4`                                             | 节号仍指「§2 与 §3 里程碑」，现为 §1 未完成项、§2 里程碑、§3 插件规划                                                                                                                                                                                                               |
| 3    | `docs/BACKLOG.md:9` / `:19`                                     | 宿主「实装待用户执行」已实装（本机 `dsh --version` = `0.2.2-rc.5`，`HOST-UPGRADE-0.2.2-rc.5.md:53`）；完成登记行号「第 42–86 行」与 12-14 条目实际行号（61–86）不符                                                                                                                 |
| 4    | `docs/archived/2026-12-13-backlog-new-gen-completed-index.md:4` | 写「未完成项见 `docs/BACKLOG.md` §2」，现为 §1                                                                                                                                                                                                                                      |
| 5    | `docs/PACKAGES.md`                                              | 构建进度仍写「批次 8 做收尾」（已完成）；TUI 控制件三件已变五件、`TUI/demo/` 不存在；重包清单漏 `c-file` / `c-group`（两包均有 `DESIGN.md`）；「本分支」措辞过时                                                                                                                    |
| 6    | `docs/DEVELOPMENT.md:17`                                        | `test:e2e` 注「新代用例随批次补齐」；`e2e/README.md` 已有 4 条子进程用例                                                                                                                                                                                                            |
| 7    | `README.md` / `README.zh.md`                                    | 顶部「当前分支是新代」、进度「批次 0 至 7 已完成，批次 8 做收尾」与现状不符；目录结构与文档索引的 `e2e`、`docs/`、`docs/implementation/` 描述过时；preference-analysis「本分支」措辞                                                                                                |
| 8    | `TUI/README.md`                                                 | 状态列写「共五块」，漏 Memory 块（2026-12-14 条目 45 新增）；`/task` 仍写「未完成节点」，已改为全部树；事件列表漏 `subagent/start` / `subagent/end`；目录段控制件漏两件；「未做（后续段）」与挂起裁定不符                                                                           |
| 9    | `TUI/docs/DESIGN.md`                                            | 5.1 控制件只列三件；事件接入漏 `subagent/start` / `subagent/end`；§7 第 1 条行数 1723 与描述过时（现 1786 行、五件已搬出、会话切换已搬出）；§7 第 3 条漏 Memory 块；头部「旧代设计见 `main` 分支」已不成立（旧代在 `tmp/old-tui/`）                                                 |
| 10   | `TUI/docs/SPEC.md:5,95,175`                                     | 旧代规格路径写 `tmp/oldgen/...`（不存在，实为 `tmp/old-tui/...`）；状态列「五块」漏 Memory 块                                                                                                                                                                                       |
| 11   | `c-flow/README.md`                                              | 状态「批次 4 已实现」；`status` 回执仍写旧字段（`rootId` / `tree` / `allDone`），实为 `trees`；slash 命令漏 `flow set`；`task` 描述过时；配置表缺 `subagentProvider` / `readonlyShellAllow` / `stagesKeep` / `logsKeep`；缺多树规则、进入提示、只读白名单；tests 数写 15（实为 21） |
| 12   | `c-path/README.md`                                              | 服务面写「三条方法」，漏 2026-12-14 新增的 `listSessions`                                                                                                                                                                                                                           |
| 13   | `c-parse/README.md`                                             | 命令行结构仍写词法版；现走 tree-sitter 语法树并带 `hint` 与回落口径                                                                                                                                                                                                                 |
| 14   | `c-tool/README.md`                                              | 配置项 `scope` 写「`all` 尚未实现」，已实现；`c_tool_query` 缺「首次揭示即落 S 级、首见会话读回」口径                                                                                                                                                                               |
| 15   | `c-group/README.md`                                             | 写「不代拉起会话」；`add-member` 已支持 `spawn` 等参数经 cSpawn 拉起后入组                                                                                                                                                                                                          |
| 16   | `c-sync/README.md`                                              | `lived-sessions` 未写按显示宽度对齐三列与 `{ kind: "success", text }` 回执                                                                                                                                                                                                          |
| 17   | `c-command/README.md`                                           | `register(spec)` 漏可选 `options.ctx`（注销挂调用方 ctx）                                                                                                                                                                                                                           |
| 18   | `c-cascade/README.md`                                           | `subscribe` 漏可选 `options.ctx`（注销挂调用方 ctx）                                                                                                                                                                                                                                |
| 19   | `c-flow-plan/README.md` / `c-flow-pipeline8/README.md`          | 阶段声明形状漏 `note`（阶段文案，进入节点时随提示下发）                                                                                                                                                                                                                             |
| 20   | `c-push/README.md`                                              | 服务面表只有 4 个方法，漏只读 `status()`（`{ scheduled, armed, mode }`，2026-12-12 新增）                                                                                                                                                                                           |
| 21   | `docs/host/HOST-PACKAGES.md`                                    | 标题与版本口径仍写 `0.2.2-rc.3`（已实装 rc.5，零增删）；「rc.5 挂载复测（2026-11-04）」实为 0.2.1-rc.5 旧代口径；旧代挂载复测未注旧代口径；失效的 BACKLOG 条目指向                                                                                                                  |
| 22   | `docs/host/HOST-UPGRADE-0.2.2-rc.5.md`                          | 本机状态、锁文件、HOST-PACKAGES 刷新、smoke 确认仍写待办；实装已于 2026-11-19 完成，且旧代 smoke 已随新代删除                                                                                                                                                                       |
| 23   | `docs/host/DSH-CTX-API.md`                                      | 用途行仍写旧包名（herdr-integration / knowledge-base / task-engine）；复核记录未补 rc.3 / rc.5                                                                                                                                                                                      |
| 24   | `docs/host/AGENT-COMPOSITION.md`                                | 核对时间与基线为 2026-09-25 / 0.1.7-rc.2；引用已归档的 `BACKLOG.md #37`；`../TUI/docs/DESIGN.md` 相对路径错误                                                                                                                                                                       |
| 25   | `docs/host/AGENT-ARCHITECTURE-ANALOGY.md`                       | 全篇为旧代 41 包时期架构讨论（task-engine / memory-base / glla / `docs/STATUS.md`），已过时                                                                                                                                                                                         |
| 26   | `docs/new-generation/IMPLEMENTATION.md`                         | 规划期方案文档（工作树 / 分支 / 主分支保持原样等为当时约定），无落地状态注记                                                                                                                                                                                                        |
| 27   | `c-flow/PLAN.md:7`                                              | 引用 `docs/implementation/2026-12-06-new-gen-batch4.md`，该文件已归档到 `docs/archived/`                                                                                                                                                                                            |

## 决策

| 编号 | 决策项                                                                          | 选项                                                                                                                                                  | 选定                                                                                      |
| ---- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1    | 处理范围                                                                        | a 只改上一轮列出的流程残留；b 同时更新包 README 与 host 文档中的确定过时契约；c 连代码注释与遗留一起改                                                | b：用户要求检查并更新过时内容；c 属代码改动与未决遗留，超出文档清理范围                   |
| 2    | 未归档追踪文档                                                                  | a 原样移动；b 补状态 / 收尾与归档补记后移动；c 留在原处                                                                                               | b：归档文档状态须与条目关闭事实一致；历史正文不改写，仅在文末补记                         |
| 3    | 已完成条目对照（`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`） | a 不改（归档不改）；b 仅修现行引用的 § 号并追加本次条目                                                                                               | b：该文件被 BACKLOG 与 ROADMAP 引为完成登记，§ 号错误会误导；其余历史条目内容不改         |
| 4    | `docs/host/AGENT-ARCHITECTURE-ANALOGY.md`                                       | a 保留并加历史注记；b 归档到 `docs/archived/`；c 删除                                                                                                 | b：全篇为旧代 41 包时期设计依据且引用已删包与已归档 STATUS；归档保存历史，README 索引同步 |
| 5    | `docs/host/HOST-PACKAGES.md`                                                    | a 全量重生成；b 只更新版本口径与失实注记，保留行清单重排待办；c 不动                                                                                  | b：rc.3 → rc.5 包零增删，计数沿用 rc.3 实测即可消除矛盾；§1 / §2 行清单全量重排仍留待办   |
| 6    | 历史归档正文与旧升级记录                                                        | a 一并改写路径与旧代口径；b 保持原样                                                                                                                  | b：归档不改写是既有口径；旧升级记录保留当时事实，仅当前最新一份（rc.5）补实装状态         |
| 7    | 不纳入本次的遗留                                                                | 代码注释旧口径、`plan/mode` 布尔折叠、`clearedAt` 透传、`turn/end` 归零兜底、live 占用提示、真机验证缺口、STATUS.md 重建、`tmp/` 与 `.worktree/` 清理 | 均不改，记入「偏差 / 遗留」交用户决定                                                     |

## 规划

按批执行：批 1 流程文件（BACKLOG 条目、本追踪文档）；批 2 归档 5 篇并同步引用；批 3 项目级与 TUI 现行文档；批 4 包 README；批 5 host 文档与规划方案注记；批 6 验证（`format`、`check:docs`、`git diff` 自查）与关闭。

### 计划改动文件清单

1. 流程：`docs/BACKLOG.md`、本追踪文档（归档后为 `docs/archived/2026-12-15-docs-stale-cleanup.md`）、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`。
2. 归档（`docs/implementation/` → `docs/archived/`）：`2026-11-21-new-gen-tool-interfaces.md`、`2026-12-08-old-new-parity-audit.md`、`2026-12-08-tui-parity-restore.md`、`2026-12-13-tui-controller-split.md`、`2026-12-13-tui-status-column-fixes.md`。
3. 项目级文档：`AGENTS.md`、`docs/ROADMAP.md`、`docs/PACKAGES.md`、`docs/DEVELOPMENT.md`、`README.md`、`README.zh.md`、`docs/new-generation/IMPLEMENTATION.md`、`c-flow/PLAN.md`。
4. TUI：`TUI/README.md`、`TUI/docs/DESIGN.md`、`TUI/docs/SPEC.md`。
5. 包 README：`c-flow/README.md`、`c-path/README.md`、`c-parse/README.md`、`c-tool/README.md`、`c-group/README.md`、`c-sync/README.md`、`c-command/README.md`、`c-cascade/README.md`、`c-flow-plan/README.md`、`c-flow-pipeline8/README.md`、`c-push/README.md`。
6. host：`docs/host/HOST-PACKAGES.md`、`docs/host/HOST-UPGRADE-0.2.2-rc.5.md`、`docs/host/DSH-CTX-API.md`、`docs/host/AGENT-COMPOSITION.md`、`docs/host/AGENT-ARCHITECTURE-ANALOGY.md`（归档至 `docs/archived/2026-12-15-agent-architecture-analogy-old-gen-snapshot.md`）。

### 明确不做的部分

1. 不改代码、测试、配置与脚本；不改 `tmp/`、`.worktree/` 与 `profiles/`。
2. 不重建 `STATUS.md`（用户择时更新）。
3. 不改写历史归档文档正文与旧宿主升级记录（除上述完成索引的现行引用与本次 5 篇归档前补记）。
4. 不对 `HOST-PACKAGES.md` 的 §1 / §2 行清单做全量重排。
5. 不处理代码遗留（见决策 7），不改未决行为口径。

## 实现记录

1. **批 1 流程**：`docs/BACKLOG.md` §1 置顶登记本任务条目（进行中）；新建本追踪文档并写计划改动文件清单。
2. **批 2 归档与引用同步**：5 篇追踪文档补状态 / 归档说明 / 收尾与证据后 `git mv` 到 `docs/archived/`（`2026-11-21-new-gen-tool-interfaces.md`、`2026-12-08-old-new-parity-audit.md`、`2026-12-08-tui-parity-restore.md`、`2026-12-13-tui-controller-split.md`、`2026-12-13-tui-status-column-fixes.md`）；`docs/host/AGENT-ARCHITECTURE-ANALOGY.md` 补历史说明与失效指针后归档为 `docs/archived/2026-12-15-agent-architecture-analogy-old-gen-snapshot.md`；同步 `docs/BACKLOG.md` §5 引用路径、`docs/BACKLOG.md` 第 8 行参考指针、`c-flow/PLAN.md:7` 归档路径、完成索引第 4 行 § 号。
3. **批 3 项目级与 TUI**：`AGENTS.md`（渲染规格指针）、`docs/ROADMAP.md`（节号）、`docs/PACKAGES.md`（批次 8 完成、控制件五件、去 `TUI/demo/`、重包清单补 `c-file` / `c-group`）、`docs/DEVELOPMENT.md`（`test:e2e`）、`README.md` / `README.zh.md`（版本与进度、目录结构、文档索引、模块级路径）、`docs/new-generation/IMPLEMENTATION.md`（落地状态注记）、`TUI/README.md`（六块状态列、`/task` 整树、事件、目录、挂起措辞）、`TUI/docs/DESIGN.md`（五控制件、事件、行数与边界）、`TUI/docs/SPEC.md`（旧代路径、六块与 Memory 规格）。
4. **批 4 包 README**：`c-flow`（`status` 的 `trees`、多树、`flow set`、7 配置键、进入提示、只读白名单、归档、tests 数、`note`）、`c-path`（`listSessions`）、`c-parse`（tree-sitter 命令行与回落）、`c-tool`（`scope: all`、首次揭示落 S 级、首见会话读回）、`c-group`（`spawn` 拉起入组）、`c-sync`（三列对齐与回执）、`c-command` / `c-cascade`（可选 `ctx`）、`c-flow-plan` / `c-flow-pipeline8`（阶段 `note`）、`c-push`（`status()`）。
5. **批 5 host**：`HOST-PACKAGES.md`（版本口径到 rc.5、实装状态、旧代口径标注、失效 BACKLOG 指向）、`HOST-UPGRADE-0.2.2-rc.5.md`（实装状态与口径注记、失效追踪路径）、`DSH-CTX-API.md`（用途包名、rc.3 / rc.5 复核行、版本口径）、`AGENT-COMPOSITION.md`（复核注记、相对路径、旧 BACKLOG 引用）。
6. **批 6 验证与关闭**：对 21 个现行改动文档执行 `format`；`docs/BACKLOG.md`、体量大的历史风格文档（`HOST-PACKAGES`、`HOST-UPGRADE-*`、`IMPLEMENTATION`、`c-flow/PLAN`）与归档文档按原格式手工对齐（避免大片无关重排）；跑 `pnpm run check:docs` 与 diff 自查；关闭条目并把本文件移入 `docs/archived/`。

## 偏差

1. **计划外文件 3 处**（均为同一类失效路径或口径，未扩大范围）：
   - `docs/host/HOST-UPGRADE-0.2.1-rc.5.md:64` 与 `docs/host/HOST-UPGRADE-0.2.2-rc.1.md:147`：仅把指向已归档过程记录的 `docs/implementation/2026-...` 路径改为 `docs/archived/2026-...`，事实不变（原计划不改历史升级记录）。
   - `docs/BACKLOG.md` 第 43 行挂起项：状态列口径「五块」补为「五块与 Memory 块」（与本次更新的 TUI / SPEC 口径一致）。
2. **归档文档未整体 format**：只对现行改动文档执行 `format`；归档文档保留历史正文原格式，补记与邻行手工对齐（归档不按现行规范改写）。
3. **未做项（保留为遗留，未登记新 BACKLOG 条目）**：
   - 代码注释与遗留：`TUI/src/app/adapter/types/events.ts:76` 注释旧口径、`plan/mode` 布尔折叠、`goal/change` clear 丢 `clearedAt`、`StatusColumn.ts` 的 `diagnostic` 分支不可达、恢复重放把 `system-reminder` 上屏、`turn/end` 归零兜底待裁定、live 会话占用提示文案待裁定、真机验证缺口（`2026-12-14-audit-gap-fixes.md` 第 5 节）。
   - `STATUS.md` 未重建（流程约定由用户择时更新）；`tmp/` 与 `.worktree/` 未清理；`HOST-PACKAGES.md` §1 / §2 行清单未全量重排；旧代升级记录正文与历史归档正文未改写。
4. 追踪文档在 `docs/implementation/` 期间每次 `check:docs` 不纳入统计（规则跳过 implementation / archived），不影响门禁结果。

## 测试与证据

| 编号 | 检查           | 命令 / 方式                              | 结果                                                                                                                                                                                                                                                                                                                                             |
| ---- | -------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | 文档与注释标准 | `pnpm run check:docs`                    | ✓ 通过：96 篇现行 Markdown / 691 个 .ts，规则 0 项，错误 0 / 警告 0（较上次 97 篇少 1：ARCH 由 `docs/host/` 移入归档）                                                                                                                                                                                                                           |
| 2    | 格式化         | `format <21 个现行改动文件>`             | ✓ 已执行；8 个 unchanged，其余重排表格对齐；归档与历史风格大文档未整体 format（见偏差 2）                                                                                                                                                                                                                                                        |
| 3    | 改动范围       | `git status --short` / `git diff --stat` | ✓ 仅 Markdown 文档改动与归档移动；无代码、测试、配置、脚本改动；最终统计见收尾                                                                                                                                                                                                                                                                   |
| 4    | 归档落位与引用 | `ls docs/archived` + 路径检索            | ✓ 5 篇追踪文档与旧代架构文档已在 `docs/archived/`；`docs/BACKLOG.md`、`c-flow/PLAN.md`、`README*` 的引用均指向现存路径                                                                                                                                                                                                                           |
| 5    | 旧口径残留扫描 | `grep` 现行文档                          | ✓ 「渲染规格篇待补」「待用户执行 install.sh」「批次 8 做收尾」「本分支只建骨架」「TUI/demo」「tmp/oldgen」「五块」等已清除（控制器五块与状态列「五块与 Memory 块」为准确表述）                                                                                                                                                                   |
| 6    | 事实核对依据   | 源码 / 目录核对                          | ✓ TUI：36 命令（`commands.ts` 的 `LOCAL_COMMANDS`）、controller 5 件、`index.ts` 1786 行、状态列 6 块；c-flow：`FlowStatus.trees`、7 配置键、21 个测试文件；c-path `listSessions`；c-parse `commandlineWithFallback`；c-tool `scope: all` 与首次揭示落 S 级；c-group `spawn`；c-push `status()`；c-command / c-cascade 可选 `ctx`；模式包 `note` |

## 收尾

1. 条目：BACKLOG §1 本条目标「完成」并在收尾时从 §1 移除；`docs/BACKLOG.md` 第 19 行完成登记范围更新为「第 61–87 行」；完成索引追加第 68 条（`docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 87 行）。
2. 归档：本文件由 `docs/implementation/` 移入 `docs/archived/2026-12-15-docs-stale-cleanup.md`；`docs/implementation/` 已无未归档追踪文档。
3. 回写：随本次任务更新的现行文档见实现记录（AGENTS / README / PACKAGES / ROADMAP / DEVELOPMENT / TUI / 11 个包 README / host 文档）；`STATUS.md` 按流程不改。
4. 遗留：见偏差 3，交用户决定是否另立条目或后续处理。
5. 提交：关闭后收尾提交，本次全部相关改动一次落地（用户确认后执行；提交信息见 `git log`，不另开相关提交）。提交前 `git status --short`：36 个已跟踪文件改动（+308 / −239，含 6 次归档移动）与 1 个新增追踪文档（本文件）；无代码、测试、配置改动。
