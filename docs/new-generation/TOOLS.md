# 模型面工具详细规划(新代)

## 目的

各模型面包的工具清单(细化): 共 18 个模型面工具; 包结构与职责见 TOOLS-PACKAGES.md。

> 本文件只记录模型面工具(模型直接调用); 服务面接口见 SERVICES.md, 两侧同构(一行一个接口)。
> 划分原则: 工具小而专, 「小」按动作或输入输出方向切分; 语言与格式由工具内部按扩展名与内容自动识别, 不按语言拆工具、不按格式分包。
> 语言支持渐进扩充, 通用骨架起步(先覆盖 ts / js / py / md / json / yaml / shell)。
> 底座(cBoundary / cSync / cChannel / cSpawn / cTool)只提供服务面, 无模型面工具, 不进本文件。

## 命名

- 模型面工具 = `c_<对象>_<动作>`: 对象与动作各用一个单词(如 `c_file_structure` / `c_flow_run`), 下划线分词, 与宿主工具名及其它插件错开。
- 保留现状实现的 TUI / preference-analysis 工具沿用现名(`preference_list` / `tui_local_log` 等), 不按新命名改写。
- 宿主工具经包装后沿用原名(`read` / `edit`), 包装层归 c-file 包, 不按本口径改名, 也不计入本文件的工具数。
- 服务面接口 = `<服务>.<方法>`(如 `cSync.register`), 与模型面工具区分; 清单见 SERVICES.md。
- 参数、回执与失败语义在 DESIGN 阶段定稿。
- 现状工具的逐包判定与不迁移项见 §十。

## 一、c-file(文件交互, 3 个)

- `c_file_structure` 理解语义: 代码符号树 / md 节树 / 泛语言大纲
- `c_file_search` 搜索语义: 按语法模式或 YAML 规则找代码位置
- `c_file_refs` 引用查询: 给定符号 / 文档 / 锚点找引用位置(入边), 含传递闭包

注: 读原文与改写文件由本包包装宿主 `read` / `edit` 承担(补行锚点与整批原子); 文件级操作(新建 / 移动 / 删除 / 重命名)由 bash 承担; 文本 / 正则检索与按名找文件用宿主 grep / glob; 链接与断链归 `check:docs`。

## 二、c-flow(流程控制, 3 个)

- `c_flow_run` 运行: new / continue / pause 合一, 只作用于根节点
- `c_flow_decompose` 展开: 自由分解任务节点, 子任务可带验收口径与执行后端
- `c_flow_status` 状态: 只读查任务树与推进状态

注: 阶段记录由引擎按推进自动写入, 查询并入 `c_flow_status`; 节点的操作-检查循环归节点流程; 回滚与清理经命令面; 组内派活经 `c_group`。

## 三、固定模式(经 c-flow 注册, 各 1 个入口, 2 个)

- `c_flow_plan`(拟定名) 三段模式: 规划-执行-审计
- `c_flow_pipeline`(拟定名) 八段模式: 目标-调研-决策-规划-任务-执行-审计-收尾

注: 模式包只做注册与入口; 模式的根只经入口创建(`c_flow_run` / `c_flow_decompose` 不接模式)。

## 四、c-group(编排合作, 1 个)

- `c_group` 群组编排(单工具, action 分派): 建组 / 加成员 / 建主从或平等连接 / 发指令与等待回报 / 广播 / 结算查询 / 移除成员与关闭组

注: 通信与拉起经底座 cChannel / cSpawn, 不设模型工具; 会话发现与别名归 cSync 与用户命令。

## 五、preference-analysis(内容分析, 3 个)

- `preference_list` 偏好列表: 按 cMemory 等级列出候选与已接入的偏好
- `preference_add` 登记偏好建议(落候选待审)
- `preference_remove` 撤销偏好

注: 偏好按 cMemory 的等级分层存放, 生命周期永久; 自动归纳只产出候选, 是否接入由用户确认。

## 六、TUI(终端界面, 2 个)

- `tui_local_log` 读 TUI 本地输出旁路日志(命令结果与工具调用记录)
- `notice_history` 读宿主 notice 历史原文

注: 两个均为只读回读工具。

## 七、工具咨询与揭示(c-tool, 1 个)

- `c_tool_query` 查询并揭示: 按名取工具完整说明与完整参数 schema, 命中即写会话授权并投递全文

注: 揭示后的全文经 cMemory C 级保持; 未揭示调用经 cBoundary 判别拦截。

## 八、c-memory(记忆, 2 个)

- `c_memory_query` 记忆检索: 只读查 G / P / S 三级记忆与 C 级保持项
- `c_memory_retain` 上下文保持: 登记 / 撤销 C 级保持项

注: 存取经 cMemory 服务面; 保持项展示由 TUI 消费 `cMemory.snapshot`。

## 九、c-run(脚本执行, 1 个)

- `c_run_script` 脚本执行: 用 bash 之外的解释器跑一段脚本; 按工作目录解析解释器与环境(如项目 `.venv` / `uv`), 单次执行不保状态, 回 stdout / stderr / 退出码

注: 一条 shell 命令能跑完的事用宿主 bash; 围栏走宿主沙箱与审批面, 需要状态或长驻的场景走 c-group 成员或用户命令。

## 十、现状工具的逐包判定与不迁移项

判定依据: 41 个包全量盘点(模型面工具 57 个), 逐项对到新代的 18 个工具; 一个能力只有一个入口。

- 迁移(c-file): `fs_digest` → `c_file_structure`; `ast_query` 的 outline / search / rules → `c_file_structure` / `c_file_search`; `md_logic` 的 structure / blocks → `c_file_structure`; `code_map` 与 `md_map` 的 callers / impact → `c_file_refs`; `hash_read` / `hash_edit` → 宿主 `read` / `edit` 经包装(补行锚点与整批原子); `ast_replace` → bash + ast-grep CLI; `md_logic` 的 replace → 宿主 `edit`; `md_logic` links 与 `md_map` 断链 → `check:docs`; `code_map` 的 callees 与两包的 orphans / report / cycles → 读源码与 bash 脚本。
- 迁移(流程与编排): `task_decompose` / `task_status` → `c_flow_decompose` / `c_flow_status`; `flow_start` / `flow_record` / `flow_status` → `c_flow_run` / 引擎自动写入 / `c_flow_status`, 模式参数 → 固定模式入口; `plan_start` → `c_flow_plan`; `goal_contract_draft` → `c_flow_pipeline` 的目标阶段; `agent_group` → `c_group`; `consult_tools` → `c_tool_query`; `memory_query` → `c_memory_query`; `pin_note` / `note_list` / `note_remove` → `c_memory_retain`; `script_run` → `c_run_script`; `preference_*` / `tui_local_log` / `notice_history` 沿用。
- 不迁移(无模型工具): `task_implement` / `task_execute` / `task_stop` — 叶子推进与验收归 c-flow 引擎; `flow_select` — 固定模式入口; `metric_loop` — 操作-检查循环归节点流程; `flow_remove` / `flow_rollback` — 命令面; `session_channel` / `channel_delegate` / `channel_task` / `channel_task_result` — cChannel 服务面, 模型面走 `c_group`; `coagent` — cSpawn 服务面; `herdr_*`(10 个) — cSpawn 底座, 不开放给模型; `rule_add` / `rule_list` / `rule_update` / `rule_remove` / `rule_test` — cGuide / cConstrain 与配置面; `daemon_task` — cPush.schedule 与命令面; `context_report` — TUI 状态行与 cMemory.snapshot。
- 无模型工具的包: `security-guard` / `session-paths` / `shell-parse` / `tool-surface` 实现为对应服务包(cBoundary / cPath / cParse / cTool); `clock-base` → cSync, `herdr-integration` → cSpawn, `flow-arbiter` → c-flow, `cache-hit-monitor` / `session-title-cutoff` / `symbol-normalizer` → TUI; `term-check` / `behavior-correction` / `escalation-hint` 保持独立包, 调新的基础服务; `auto-approve` 保持独立, 只提供服务面开关; `md-table-check` 弃用; `output-compress` / `command-template` 待定。
