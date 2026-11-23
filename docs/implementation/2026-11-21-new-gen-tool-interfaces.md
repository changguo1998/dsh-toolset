# 新代规划: 模型面工具清单同构与逐包核定（接取条目：docs/BACKLOG.md「新代规划: 模型面工具清单同构与逐包核定」）

状态：测试　　开启：2026-11-21　　关闭：-
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

让 `docs/new-generation/TOOLS.md` 与 `docs/new-generation/SERVICES.md` 同构：`##` 按包分节、`###` 按读侧 / 写侧等分组、一行一个工具（`- \`名字\` 动作: 目的\`），并在「命名」节写清命名口径与「参数、回执与失败语义在 DESIGN 阶段定稿」。同时保留调研到的现状接口事实备查（不写进 TOOLS.md）。

第二阶段目标：逐包核对现状 41 个包的模型面工具（盘点得 57 个），判定每一项在新代的去向（迁移到哪个 `c_*` 工具 / 不迁移并写明由服务面或命令面承担），缺工具的补上，形成 TOOLS.md 的「逐包判定与不迁移项」一节。

## 调研

来源：现状实现源码（只读核对，未改代码）+ 既有规划文档。

- 注册面统一经 `tool-surface/src/definition.ts` 的 `wrapToolDefinition`：模型面只见短说明 + 宽松占位 schema，完整 schema 收 catalog，派发前严格校验、违规抛 `ToolArgsError`（`INVALID_ARGS`）。这条事实说明「参数与回执细节」属实现期（catalog）而非规划清单。
- 文件类（`fs-digest` / `md-logic` / `md-map` / `code-map` / `hash-edit` / `ast-tools`）：读侧现有 `fs_digest`（outline / signatures / pruned）、`md_logic`（structure / blocks / links / replace）、`md_map`（index / callers / impact / orphans / report / summary）、`code_map`（index / callers / callees / impact / cycles / report / summary）、`hash_read`、`ast_query`；写侧现有 `hash_edit`（四种锚点变体、整批原子、无 dry-run）、`ast_replace`（缺省 dry-run + `write:true`、版本守卫）、`md_logic replace`（按节整段替换 + `section_hash` 漂移锚点、空串删节）。新代读侧收成 6 个、写侧按改写方式收成 3 个。
- 流程类（`task-engine` / `flow-track` / `plan-mode` / `flow-arbiter`）：节点工具族 `task_decompose` / `task_implement` / `task_execute` / `task_stop` / `task_status`；流程记录 `flow_start` / `flow_record` / `flow_status` / `flow_remove` / `flow_rollback`；入口 `plan_start`；仲裁 `flow_select`。回执形态实测为 `{ok, accepted, next, feedback}` 与流程记录 `{ok, id|removed, error, message}`；门禁分 mechanical / human / semantic 三级；顺序强制由流程定义声明；`flow_enable` 已迁出（2026-11-15）。
- 编排类（`agent-group`）：`agent_group` 一个工具 12 个 action，参数 `group` / `name` / `target` / `from` / `to` / `text` / `timeoutMs`，失败信封 `{ok:false, error, reason, next}`，错误码 30 余项。
- 偏好与回读（`preference-analysis` / `TUI`）：`preference_list`（status + limit，只读）、`preference_add`（恒落 candidate）、`preference_remove`（置 retired + 抑制键）；`tui_local_log` / `notice_history`（均只读，`kind` / `limit` / `session_id`）。
- 咨询与揭示（`tool-consult`）：`consult_tools` 参数 `query` / `names` / `limit` / `reveal`，揭示即授权、只增不减、无 TTL；未揭示调用由 `tools/pre-execute` 拒绝并带 `TOOL_NOT_REVEALED`。
- 上述参数 / 回执 / 失败语义的逐项事实（含现状偏差三项：`agent_group` 的 `create_group` 只读 `name`、`task_implement` 回执不带 `accepted` / `next`、`preference_list` 的 `limit` 钳到 100 且账簿上限 500）留在本文件备查，供 DESIGN 阶段取用；TOOLS.md 不展开。
- 逐包盘点（2026-11-21，三个只读代理，41 包全量）：模型面工具共 57 个，分布在 11 个包 —— 文件与文本类 10 个（`fs_digest` / `hash_read` / `hash_edit` / `ast_query` / `ast_replace` / `code_map` / `md_logic` / `md_map` / `script_run` / 另 `md-table-check` 等仅消费者无工具）；任务与运维类 24 个（`task_*` 5 / `flow_*` 6 / `plan_start` / `goal_contract_draft` / `metric_loop` / `daemon_task` / `context_report` / `rule_*` 5 / `pin_note` 等 3）；会话与协作类 23 个（`session_channel` 系列 4 / `agent_group` / `coagent` / `herdr_*` 10 / `memory_query` / `consult_tools` / `preference_*` 3 / TUI 2）。提供服务的包 10 个，注册 slash 命令的包仅 `auto-approve` / `flow-track` / `flow-arbiter` / `background-daemon` / `command-template`。
- 判定口径：一个动作只留一个入口。现状工具若无新家且属核心能力（AST 模式搜索、记忆读与保持、脚本执行、指标循环），补新工具；若已由新代服务面 / 引擎 / 命令面承担，列为不迁移并写明去向。

## 决策

1. ~~接口详细度~~
   - (a) 逐字段写 JSON Schema
   - (b) 每个工具写「一句话目的 + 参数 + 回执 + 约束」四段
   - (c) 与 SERVICES.md 同构：一行一个工具 + 目的，参数与回执留到 DESIGN 阶段定稿
   - ~~选定 (b)~~ → **由用户 2026-11-21 裁定改为 (c)**：SERVICES.md 本身也只写接口名与目的、参数留到 DESIGN；两侧口径应一致，参数细节放实现期 catalog 与 DESIGN，不进规划清单。
1. ~~参数命名风格~~（随决策 1 改为 (c) 后不再需要：参数不在本文件出现；命名风格留到 DESIGN 定稿）
   - (a) 全 snake_case
   - (b) 全 camelCase
   - (c) 现状沿用
   - 选定 ~~(c)~~ → **撤销**。
1. ~~回执信封~~（同上，留到 DESIGN）
   - (a) 各工具自定形态
   - (b) 统一 `{ok, ...}` / `{ok:false, code, error, next?}`
   - 选定 ~~(b)~~ → **撤销**（现状事实仍记在「调研」）。
1. ~~文件类读侧写侧的工具数与划分~~（部分被决策 13 取代）
   - (a) 按语言 / 格式拆包
   - (b) 读侧 6 个、写侧按改写方式 3 个（TOOLS-PACKAGES.md 已定）
   - 选定 **(b)**，本任务不重新划分。
1. 流程类工具形态
   - (a) 保留现状多工具（节点族 5 + 记录族 5 + 入口 2）
   - (b) 收成 run / decompose / status 三个 + 固定模式各留一个入口（TOOLS.md 已定）
   - 选定 **(b)**，与 TOOLS.md 既有条目一致。
1. 固定模式工具名
   - (a) 现在就定死 `c_flow_plan` / `c_flow_pipeline`
   - (b) 保持「拟定名」标注
   - 选定 **(b)**：命名随模式包落地时定。
1. 文件形态的收口动作
   - (a) 只改正文，不动「命名」节
   - (b) 「命名与取向」拆成「命名」（对齐 SERVICES.md 的命名节）+ 顶部引言的划分原则；新增「参数、回执与失败语义在 DESIGN 阶段定稿」一条；固定模式节补一条「模式包只做注册 + 入口工具」
   - 选定 **(b)**：命名节是对齐点，缺它两侧仍不同构。
1. 审阅意见（2026-11-21，逐条采纳）
   - (a) 不采纳，维持现状
   - (b) 采纳下方六条
   - 选定 **(b)**：
     1. 「目的」补总数（共 21 个）与「两侧同构」的定位，便于对外引用与计数核对。
     1. 各包小节标题补工具数（c-file 9 / c-flow 3 / 固定模式各 1 / c-group 1 / preference-analysis 3 / TUI 2 / c-tool 1），合计 21 与「目的」一致。
     1. 底座说明从文末移到顶部引言：它约束全文范围，压尾容易被漏读。
     1. 每节补一条「注」写非模型面能力的分工（c-file：文件级增删移动归 bash；c-flow：阶段记录由引擎自动写入、回滚与清理经命令面；c-group：通信与拉起走底座；TUI：只读；c-tool：投递与可见性机制），避免读者以为漏了工具。
     1. `c_flow_plan` 补「对应现状 plan-mode 的 探索 / 计划 / 实施」，消除与现状三段的命名差。
     1. 固定模式注里「不逐条给子任务」改为「不要求模型逐条列出子任务」，去掉歧义（原句可读成模式包不给子任务）。
   - 未采纳：给每个工具补参数与回执（已由用户 2026-11-21 裁定留到 DESIGN，见决策 1）。
1. 逐包核定与补工具（2026-11-21）（部分被决策 13 / 14 取代）
   - (a) 只判定不补，缺口留到实现期再定
   - (b) 判定 + 补 5 个工具（`c_file_search` / `c_memory_query` / `c_memory_retain` / `c_run_script` / `c_flow_metric`）+ 不迁移清单写进 TOOLS.md 第十节
   - 选定 **(b)**，理由逐项：
     1. `c_file_search`：`ast_query` 的 search / rules 是「不知道符号名也能按结构找代码」，新代读侧 6 个工具（structure / links / refs / impact / report / read）都要求已知目标，宿主 `grep` 只做文本；不补就丢一整类动作。归 c-file 读侧，读侧由 6 个变 7 个。
     1. `c_memory_query`：现状 `memory_query` 是模型唯一的跨会话记忆读取入口；新代 cMemory 只有服务面，不补则模型无法读 G / P / S。
     1. `c_memory_retain`：现状 `pin_note` / `note_list` / `note_remove` 管 C 级保持项；新代服务面有 `cMemory.retain` / `snapshot`，模型面须留薄壳，否则「跨压缩保持」只有 c-tool 自己用得上。
     1. `c_run_script`：现状 `script_run` 是模型执行脚本的唯一通道，新代文件包只做读写、c-flow 只做流程，不补则能力灭失。
     1. `c_flow_metric`：现状 `metric_loop` 是「测指标 → 收敛」的循环，正好落在新代「固定模式」机制上，做模式包而不是散装工具。
   - 不补（写入不迁移清单，逐条给去向）：`task_implement` / `task_execute` / `task_stop`（引擎推进 + 验收）、`flow_remove` / `flow_rollback`（命令面）、`flow_select`（`c_flow_run{flow}` 隐式选择）、`session_channel` 系列 4 个（cChannel 服务面 + c-group）、`coagent`（cSpawn 服务面）、`herdr_*` 10 个（只作 cSpawn 底座，绕过命令审查不可开放）、`rule_*` 5 个（规则属用户策略，经 cGuide / cConstrain 与配置面）、`daemon_task`（cPush.schedule + 命令面）、`context_report`（TUI 状态行 + cMemory.snapshot）、`goal_contract_draft`（c_flow_run{goal} 覆盖）。
   - 连带更新：`TOOLS-PACKAGES.md` 的 c-file 工具数 9 → 10、新增 `c-memory` 与 `c-run` 两个工具包小节、固定模式补指标循环包（包分层与工具清单必须一致，否则两文档计数互斥）。
1. 功能满足度审阅（2026-11-21，对照 `SERVICES.md` / `SERVICES-PACKAGES.md` 的 13 个服务包与 `TOOLS-PACKAGES.md` 的工具包功能，检查 26 个工具够不够用）（部分被决策 13 / 14 取代）
   - (a) 只记录问题，文档不动
   - (b) 就地补齐：补 1 个工具 + 补写 6 处目的与去向
   - 选定 **(b)**，逐项：
     1. 编排缺成员来源：`coagent` 不再开放给模型、`session_channel` 的 peers / alias 归服务面，而 `agent_group` 的 `add_member` 要求目标在线（`agent-group/src/index.ts:202-205`）。补写为「已在线会话，或经 cSpawn 拉起新常驻会话」，并把 `c_group` 目的行补全 12 个动作（含广播 / 移除 / 关闭）。
     1. c-file 缺正向依赖：读侧只有入边（`c_file_refs` / `c_file_impact`），现状 `code_map {action:"callees"}`（`code-map/src/index.ts:381-393`）查 import 目标无处可去。新增 `c_file_deps`（出边），读侧 7 → 8、c-file 10 → 11、合计 26 → 27。
     1. `ast_query {action:"rules"}`（YAML 规则扫描，`ast-tools/src/tools.ts:186`）原记成 structure / search，实为规则校验动作；改记 → `c_file_report`，该工具目的补「断链、YAML 规则扫描」（断链来自 `md_map` report）。
     1. 流程缺验收口径与执行后端入口：现状 `task_decompose` 子任务带 acceptance / executor（`task-engine/src/tools.ts:113-155`）；写进 `c_flow_decompose` 目的，并在 c-flow 注里说明叶子产出由推进回合直接完成、引擎收集证据，不设回填工具。
     1. 指标循环缺执行底座：`metric_loop` 自跑测量命令（`metric-loop/src/measure.ts:9-11`），而 `SERVICES.md` 无执行服务面、`c_run_script` 只有模型面；定为测量命令由指标循环模式包自己执行（现状即如此），不经模型工具。
     1. C 级保持项只能写不能列：`note_list` 的列举能力并入 `c_memory_query`（目的补「与 C 级保持项」）。
     1. `context_report` 不迁移的理由补「模型不自查用量（压缩由宿主自动触发）」，避免读成遗漏。
   - 未采纳：新增 `cRun` 服务面（测量与验收共用 c-flow 执行后端，不必加第 10 个底层包）；恢复 `coagent` 模型工具（改由 `c_group` 间接拉起，模型面仍只有管理入口）。
1. 工具间功能重复审阅（2026-11-21，27 个工具两两比对）（部分被决策 13 / 15 取代）
   - (a) 只记录重复，文档不动
   - (b) 按「一个动作只有一个入口」就地消除重复
   - 选定 **(b)**，逐项：
     1. 模式入口三处：`c_flow_run` 建根指定模式、`c_flow_decompose` 套用模式、三个模式入口工具都在建 / 套同一模式。定为「模式只经入口建根」——`c_flow_run` 只建自由根节点、不接模式参数（`goal` 参数一并取消，`goal_contract_draft` 去向改为八段模式的目标阶段），`c_flow_decompose` 只自由分解、不套模式；§十的 `flow_select` 与 `flow_start` 模式参数去向改为固定模式入口。
     1. 文件出边两处：`c_file_links` 对 Markdown 已是出链，`c_file_deps` 又写「向外 import 与调用目标」。限定 `c_file_deps` 只做代码依赖（import / 调用目标），文档出链归 `c_file_links`。
     1. 规则扫描归属错位：上一轮把 `ast_query {action:"rules"}` 放进 `c_file_report`，与 `c_file_search` 的「按模式找命中」重复（现状 `ast_query` 也把 search / rules 放同一工具）。改归 `c_file_search`，`c_file_report` 只留统计与孤儿 / 环 / 断链。
     1. 文本检索与宿主重复：`c_file_search` 的文本模式与宿主 grep 同功能（现状 `ast_query` 边界即「文本 / 正则检索用 grep」）。`c_file_search` 只留语法模式与 YAML 规则，文本 / 正则检索与按名找文件归宿主 grep / glob。
     1. 脚本执行与 bash 重复：`c_run_script` 保留（语言选择、结构化回执、超限落盘是 bash 没有的），补分工——一条 shell 命令能跑完的事用 bash，多行逻辑与需要解释器时用本工具。
     1. 偏好与记忆可能读到同一批内容：明确偏好账簿是独立存储（现状 `<dshHome>/preference-analysis/ledger.json`），不进 cMemory 的 G / P / S 分级记忆，与 `c_memory_query` 不重叠。
     1. `c_group` 内部与流程侧重叠：广播 / 汇总不新增工具，作为 `c_group` 的动作保留；组内派活与流程节点的执行后端分工写明。论证只留本文件，文档里只留动作清单。
   - 未采纳：删除三个模式入口工具（与决策 5「固定模式各留一个入口」冲突，且与现状 `plan_start` / `metric_loop` 的专用入口形态不符）；合并 `c_file_refs` / `c_file_impact`（直接入边与传递闭包是两种深度语义，目的行已区分）。
1. 超出计划 / 冗余复查与文档精简（2026-11-21）（部分被决策 13 / 14 取代）
   - (a) 保留现状，只做记录
   - (b) 修正冗余 + 删掉文档里的解释性文字
   - 选定 **(b)**，逐项：
     1. 无包外工具：27 个工具全部落在 `TOOLS-PACKAGES.md` 的 8 个包内（c-file 11 / c-flow 3 / 模式 3 / c-group 1 / c-memory 2 / c-run 1 / c-tool 1 / preference-analysis 3 / TUI 2），无计划外工具。
     1. 断链清单重复：`c_file_report` 与 `c_file_links` 都能出断链。断链归 `c_file_links`，`c_file_report` 只留统计与孤儿 / 环；§十 的 `md_map` 断链去向同步到 `c_file_links`。
     1. 提示行重复：`tui_local_log` 原写「命令结果与提示行」，与 `notice_history` 的 notice 重复。`tui_local_log` 只读命令结果与工具调用记录，提示行归 `notice_history`。
     1. 删解释性文字：`c_file_replace` / `c_file_patch` 的版本校验与漂移锚点、`c_memory_retain` 的「写空 = 撤销」属参数与失败语义（决策 1 已留到 DESIGN）；`c_flow_metric` 的引擎执行后端改为模式包自己执行；§五 的「不重叠」论证、§四 的便利动作说明、§三 / §四 的现状对照括注移出文档，论证只留本文件。
     1. 注只留能力归属（谁承担 / 不做什么）：§一 分工、§二 记录归引擎、§四 底座与发现去向、§八 存取经服务面。
   - 未采纳：删 `c_flow_plan`（三段与八段是两种固定模式，入口各 1 个属决策 5 的形态）；删 `c_run_script`（现状能力，语言选择与结构化回执无替代）；合并 `c_file_edit` / `c_file_patch`（写侧按改写方式分是既有口径）。
1. 按三项能力收敛 c-file（2026-11-21，用户裁定）
   - (a) 维持 11 个工具
   - (b) 只保留三项能力：给定文件理解语义、给定语义搜索文件、给定语义编辑文件
   - 选定 **(b)**，逐项：
     1. c-file 收成 3 个工具：`c_file_structure`（理解语义）、`c_file_search`（搜索语义）、`c_file_refs`（已知目标的引用查询，含传递闭包，原 `c_file_impact` 合入）。
     1. 删除 `c_file_links`（链接在正文里，断链归 `check:docs`）、`c_file_deps`（import 在文件头部，读文件与 `grep` 可替）、`c_file_report`（会话内低频，统计与孤儿可脚本化）、`c_file_replace`（低频，ast-grep CLI 可替）、`c_file_patch`（低频，按节替换脚本或宿主 `edit` 可替）。
     1. 读原文与改写文件改为包装宿主 `read` / `edit`：包装层补行锚点与整批原子，沿用宿主原名，不占本仓工具名与计数。
     1. 计数：c-file 11 → 3，模型面工具 27 → 19。
     1. 连带改动：`TOOLS.md` 命名节加「宿主工具经包装沿用原名、包装层归 c-file 包、不计入本文件工具数」；`TOOLS-PACKAGES.md` 的分层口径改为「按动作或输入输出方向切分」，c-file 规划改按三项能力并写明 `read` / `edit` 包装层归本包，c-run 的「不替代 c-file 读写工具」改为「不替代宿主 `read` / `edit` 与 c-file 分析工具」；`SERVICES.md` 与 `SERVICES-PACKAGES.md` 的 `cParse.extractTargets` 标注消费方为 `c_file_refs`；`SERVICES-PACKAGES.md` 的 cSync 文件归属改为「读写走 c-file 包装的宿主 `read` / `edit`，分析归 c-file」；`docs/BACKLOG.md` 条目期望删 `c_file_deps`。
   - 取代：决策 4（读写侧划分）、决策 9 第 1 项（读侧 7）、决策 10 第 2 项（补 `c_file_deps`）、决策 11 第 2 / 4 项（links / deps 分家、文本模式归宿主）、决策 12 第 2 项（断链归 `c_file_links`）。
1. 去掉固定模式 `c_flow_metric`（2026-11-21，用户裁定）
   - (a) 保留指标循环模式入口
   - (b) 去掉：操作-检查循环是每个节点的核心流程，不在固定模式里定义
   - 选定 **(b)**，逐项：
     1. `TOOLS.md` 固定模式从 3 个减到 2 个（`c_flow_plan` / `c_flow_pipeline`），总数 19 → 18；§二 注补「节点的操作-检查循环归节点流程」，§三 注删「测量命令由模式包自己执行」。
     1. `TOOLS-PACKAGES.md` 的固定模式包列表去掉指标循环包，c-flow 规划补「每个节点的操作-检查循环由引擎承担，不属固定模式」。
     1. §十：`metric_loop` 从迁移改为不迁移，去向写「操作-检查循环归节点流程」。
     1. 包名定为 `c-flow-plan` / `c-flow-pipeline8`（八段的段数写进包名）。
     1. `docs/BACKLOG.md` 条目期望删 `c_flow_metric`。
   - 取代：决策 9 第 1 项（补 `c_flow_metric`）、决策 10 第 5 项（测量命令由模式包执行）、决策 12 第 4 项（`c_flow_metric` 执行面）。
1. 偏好存储改为 cMemory 分级、生命周期永久（2026-11-21，用户裁定）
   - (a) 保留独立账簿与候选 → 生效 → 休眠 → 退休状态机
   - (b) 偏好按 cMemory 的等级分层存放，生命周期永久；自动归纳只产出候选，是否接入由用户确认；撤销即删
   - 选定 **(b)**，逐项：
     1. `TOOLS.md` §五：`preference_list` 目的改为「按 cMemory 等级列出候选与已接入的偏好」；注改为「偏好按 cMemory 的等级分层存放，生命周期永久；自动归纳只产出候选，是否接入由用户确认」。
     1. `TOOLS-PACKAGES.md` 内容分析节：规划补「自动提议 → 候选 → 用户确认后接入 cMemory」；存储条目改为 cMemory 分级 + 永久 + 撤销即删；「不做什么」的账簿表述改为 cMemory。
     1. 去掉老化 / 退休 / 自动应用门槛等现状机制在新代的对应，改为永久保留。
   - 取代：决策 11 第 6 项（偏好账簿独立存储、不进 cMemory 的分级记忆）。
1. c-run 定位收敛为「bash 之外的解释器 + 目录环境解析」（2026-11-21，用户裁定）
   - (a) 保持「通用脚本执行」口径
   - (b) 写明两点：提供 bash 之外的解释器；对按目录分环境的语言负责选对解释器（项目 `.venv` / `uv` / 版本管理器）
   - 选定 **(b)**，逐项：
     1. `TOOLS.md` §九 的 `c_run_script` 目的改为「用 bash 之外的解释器跑一段脚本；按工作目录解析解释器与环境（如项目 `.venv` / `uv`）」。
     1. `TOOLS-PACKAGES.md` c-run 规划补「多语言解释器 + 目录环境解析」；「不做什么」补「不创建虚拟环境、不改动项目环境」。
     1. 现状依据：`script-interpreter` 的主功能即「按语言自动探测并切换执行环境」，python 已按工作区探 `.venv` / `uv`，node 的项目级环境探测（`.nvmrc` / fnm / nvm）属新代范围。
   - 补强：决策 9 第 4 项（补 `c_run_script` 的理由）、决策 12 第 5 项（与 bash 的分工）。
1. 现状 13 个未覆盖包的去向（2026-11-21，用户裁定）
   - (a) 全部保留，各自找新家
   - (b) 按功能归属分四类：吸收进服务包 / 吸收进 c-flow 与 TUI / 保持独立包 / 弃用
   - 选定 **(b)**，逐项：
     1. `auto-approve`：保留功能，不提供模型面工具，只提供服务面开关。
     1. `cache-hit-monitor` / `session-title-cutoff` / `symbol-normalizer`：吸收进 TUI。
     1. `flow-arbiter`：吸收进 c-flow。
     1. `herdr-integration`：吸收进 cSpawn，作为底层。
     1. `clock-base`：吸收进 cSync。
     1. `term-check` / `behavior-correction` / `escalation-hint`：保持独立包，调新的基础服务。
     1. `md-table-check`：弃用。
     1. 待定：`output-compress` / `command-template`。
   - 落点：`TOOLS.md` §十 的「无模型工具的包」改为按去向分类；`TOOLS-PACKAGES.md` 的 c-flow 与 TUI 节补吸收关系；`SERVICES-PACKAGES.md` 的 cSync 与 cSpawn 补吸收关系。

## 规划

计划改动文件清单：

- `docs/BACKLOG.md`（登记、状态与收尾清理）
- `docs/implementation/2026-11-21-new-gen-tool-interfaces.md`（本文件）
- `docs/new-generation/TOOLS.md`（清单形态、命名口径、逐包判定与补工具）
- `docs/new-generation/TOOLS-PACKAGES.md`（工具数与新增工具包小节，随决策 9 / 10 / 13 更新）
- `docs/new-generation/SERVICES.md`（`cParse.extractTargets` 提取口径，随决策 13）
- `docs/new-generation/SERVICES-PACKAGES.md`（cSync 文件归属与 cParse 提取口径，随决策 13）

明确不做：不改任何包源码与测试；不动 `docs/STATUS.md`。

## 实现记录

- 2026-11-21：在 `docs/BACKLOG.md` §2 登记条目并标「进行中」；建本追踪文档。
- 2026-11-21：三个只读调研代理并行提取现状工具的参数与回执（文件类 / 流程类 / 编排与咨询类），结论见「调研」。
- 2026-11-21（第一版，已被取代）：按决策 1(b) 重写 TOOLS.md，给 21 个工具逐个补「参数 / 回执 / 约束」，并加「通用约定」一节。
- 2026-11-21（收口版）：按用户裁定改为与 SERVICES.md 同构——TOOLS.md 删除「通用约定」与全部参数 / 回执 / 约束子项，「命名与取向」拆为顶部引言（划分原则）+「命名」节（命名口径 + 参数留到 DESIGN），固定模式节补一条注册边界注；`mdformat` 通过，`check:docs` 通过。
- 2026-11-21：BACKLOG 条目改写为「模型面工具清单口径与 SERVICES.md 同构」，追踪文档同步。
- 2026-11-21（审阅轮）：按决策 8 改 TOOLS.md——「目的」补总数 21 与两侧同构定位；各节标题补工具数；底座说明移到顶部引言；五处补「注」写非模型面能力分工（c-file / c-flow / 固定模式 / c-group / TUI / c-tool）；`c_flow_plan` 补现状三段对照；固定模式注去歧义。`mdformat` 与 `check:docs` 通过。
- 2026-11-21（逐包核定轮）：三个只读代理盘点 41 包（57 个模型面工具）；按决策 9 改 TOOLS.md——总数 21 → 26，c-file 读侧 6 → 7（新增 `c_file_search`），固定模式加 `c_flow_metric`，新增 §八 `c-memory`（2 个）与 §九 `c-run`（1 个），新增 §十「现状工具的逐包判定与不迁移项」（迁移 / 不迁移 / 无需补三类，逐条给去向）；BACKLOG 条目改名并补期望；TOOLS-PACKAGES.md 同步 c-file 计数、新增两包小节、固定模式补指标循环包。
- 2026-11-21（功能满足度轮）：按决策 10 改 TOOLS.md——总数 26 → 27；c-file 10 → 11、读侧 8（新增 `c_file_deps`）；`c_file_report` 补断链与 YAML 规则扫描；§二 分解补验收口径与执行后端、注补产出不设回填工具；§三 注补指标循环执行面；§四 成员来源与 12 个动作；§八 补 C 级保持项列举；§九 注补引擎执行面；§十 计数、`rules` / `callees` 去向、`coagent` / `session_channel` / `context_report` 去向。TOOLS-PACKAGES.md 同步 c-file 计数、c-flow 分解口径与模式执行面、c-group 成员来源、c-memory 的 C 级。
- 2026-11-21（去重轮）：按决策 11 改 TOOLS.md——模式入口唯一化（`c_flow_run` 只建自由根、`c_flow_decompose` 不套模式、模式只经入口建根）；`c_file_deps` 限定代码依赖、文档出链归 `c_file_links`；规则扫描从 `c_file_report` 改归 `c_file_search`，文本模式移出 `c_file_search`（归宿主 grep / glob）；`c_run_script` 补与 bash 的分工；§五 补偏好账簿独立存储注；§四 标注广播 / 汇总为便利动作并划清派活边界；§十 `flow_select` 与 `flow_start` 模式参数去向改为模式入口。TOOLS-PACKAGES.md 同步 c-file 读侧分工、c-flow 三工具口径、固定模式入口唯一、c-group 动作取舍、c-run 分工、preference 存储。
- 2026-11-21（精简轮）：按决策 12 重写 TOOLS.md 与 TOOLS-PACKAGES.md——断链归 `c_file_links`（`c_file_report` 去断链）、`tui_local_log` 去掉提示行；删除写侧版本校验 / 漂移锚点、`c_memory_retain` 的「写空 = 撤销」等参数语义；`c_flow_metric` 改为模式包自己执行测量命令；注只留能力归属，现状对照括注与论证移出文档。工具总数不变（27）。
- 2026-11-21（能力收敛轮）：按决策 13 改六篇文档——`TOOLS.md`（c-file 3 工具 / 总数 19 / 命名加宿主包装例外 / §一 注与 §十 迁移映射重写）、`TOOLS-PACKAGES.md`（分层口径、命名、c-file 规划含包装层归属、c-run 表述）、`SERVICES.md` 与 `SERVICES-PACKAGES.md`（`cParse.extractTargets` 消费方、cSync 文件归属）、`docs/BACKLOG.md`（条目期望删 `c_file_deps`）。
- 2026-11-21（固定模式收敛轮）：按决策 14 改四篇文档——`TOOLS.md`（固定模式 3 → 2、总数 18、§二 注补节点循环、§三 注删测量面、§十 `metric_loop` 改不迁移）、`TOOLS-PACKAGES.md`（固定模式包列表、c-flow 规划补节点循环归属、包名定为 `c-flow-plan` / `c-flow-pipeline8`）、`docs/BACKLOG.md`（条目期望删 `c_flow_metric`）、本文件（决策 14 与取代标注）。
- 2026-11-21（偏好存储轮）：按决策 15 改 `TOOLS.md`（§五 注与 `preference_list` 目的）、`TOOLS-PACKAGES.md`（内容分析节规划 / 存储 / 不做什么），本文件补决策 15 与取代标注。
- 2026-11-21（c-run 定位轮）：按决策 16 改 `TOOLS.md`（§九 目的）、`TOOLS-PACKAGES.md`（c-run 规划与不做什么），本文件补决策 16。
- 2026-11-21（现状包去向轮）：按决策 17 改 `TOOLS.md`（§十「无模型工具的包」按去向分类）、`TOOLS-PACKAGES.md`（c-flow 补吸收 `flow-arbiter`，TUI 补吸收三包）、`SERVICES-PACKAGES.md`（cSync 吸收 `clock-base`，cSpawn 吸收 `herdr-integration`），本文件补决策 17。

## 偏差

- 第一版把参数 / 回执写进 TOOLS.md，与 SERVICES.md 不同构；已按用户裁定撤回为同构形态（2026-11-21）。参数细节保留在本文件「调研」节，不丢信息。
- 正文只保留工具名与目的，参数表 / 回执字段 / 失败码 / 约束（dry-run、版本守卫、漂移锚点、门禁级别等）不在 TOOLS.md 出现；迁移去向为 DESIGN 阶段与实现期 catalog 全文。
- 计划外未改文件：符合。
- 2026-11-21：决策 12 刚把断链归 `c_file_links`，决策 13 按能力收敛删掉该工具，断链改归 `check:docs`；旧决策原文保留，标注取代关系。
- 2026-11-21：决策 11 第 6 项（偏好账簿独立存储）被决策 15 取代；现状包的老化 / 退休 / 自动应用门槛在新代不保留。

## 测试与证据

- `mdformat docs/new-generation/TOOLS.md` → 施加成功；`mdformat --check docs/new-generation/TOOLS.md` → 通过。
- 2026-11-21（功能满足度轮）：`mdformat` 施加于 `TOOLS.md` / `TOOLS-PACKAGES.md` / 本文件后 `--check` 全部通过（`docs/BACKLOG.md` 按既有风格手工编辑，未格式化——既有缩进与列表编号会被 mdformat 重排）。
- `pnpm run check:docs` → `✓ check:docs 通过: 128 篇现行 Markdown / 1004 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
- 形态自查：`docs/new-generation/TOOLS.md` 与 `SERVICES.md` 同为「目的 + 命名 + 按包分节 + 一行一条目」；工具数与 `TOOLS-PACKAGES.md` 一致（c-file 3 / c-flow 3 / 模式入口 2 / c-group 1 / preference 3 / TUI 2 / c-tool 1 / c-memory 2 / c-run 1，合计 18）。
- 功能满足度自查：13 个服务包逐个有去向（cMemory / cTool 有模型面工具，cSpawn 经 `c_group` 间接拉起，其余 10 个无模型面需求）；5 处不足（成员来源 / 正向依赖 / 规则扫描 / 执行底座 / C 级列举）按决策 10 就地补齐，无遗漏项。
- 去重自查：27 个工具两两比对，9 处重叠逐项处理——模式入口唯一化、文档出链与代码依赖分家、规则扫描归搜索、文本模式归宿主、脚本执行写分工、偏好账簿独立、广播 / 汇总标便利动作、派活边界划清；`c_file_refs` / `c_file_impact` 保留两个（深度语义不同）。工具总数不变（27）。
- 精简自查：TOOLS.md 每个工具只有「名字 + 动作 + 目的」；解释性文字（版本校验、漂移锚点、写空撤销、便利动作、不重叠论证、现状对照括注、引擎执行面）已移出文档，论证留本文件；包外工具 0 个，断链清单与提示行各只有一个入口。
- 逐包自查：41 个包全部落到「迁移 / 不迁移 / 无需补」三类；现状模型面工具逐项有去向（含 `flow_status` → `c_flow_status`、`flow_select` → `c_flow_run{flow}` 隐式选择、`herdr_*` 10 个不开放），无遗漏项。
- 能力收敛自查：c-file 3 个（structure / search / refs）+ 其余 15 个 = 18；`read` / `edit` 在宿主名下、包装层归 c-file，不计入工具数；links / deps / report / replace / patch 的去向逐条写在 §十；六篇文档的计数、命名与包装层归属口径一致。
- 固定模式自查：固定模式 2 个（plan / pipeline），包名为 `c-flow-plan` / `c-flow-pipeline8`；`c_flow_metric` 已去掉；`metric_loop` 在 §十 落「不迁移 — 操作-检查循环归节点流程」；总数 18 与 `TOOLS-PACKAGES.md` 的 c-flow 小节一致。
- 偏好自查：三个工具仍在（`preference_list` / `preference_add` / `preference_remove`）；存储改 cMemory 分级、生命周期永久，新代不再有老化 / 退休 / 自动应用门槛；两篇文档的 §五 与内容分析节口径一致。
- c-run 自查：定位写明「bash 之外的解释器 + 按目录解析解释器与环境」，与宿主 `bash` 的分工仍在注里；「不做什么」补「不创建虚拟环境、不改动项目环境」；与现状 `script-interpreter` 的主功能一致。
- 现状包自查：13 个原未覆盖包逐个有去向（吸收 6 / 独立保留 4 / 弃用 1 / 待定 2），`TOOLS.md` §十 与新代三篇文档的吸收关系一致。
- `git diff --stat`：`docs/BACKLOG.md` 加四篇 `docs/new-generation/` 文档（TOOLS / TOOLS-PACKAGES / SERVICES / SERVICES-PACKAGES），无源码与测试改动；本文件为新增未跟踪。

## 收尾

待用户确认内容与是否提交后处理：

- 回写：无需改 `DESIGN.md` / `README.md` / `ROADMAP.md`（本任务只收敛规划文档形态）。
- 归档：本文件移入 `docs/archived/`。
- BACKLOG 已完成条目清理：删除 §2 该条目。
