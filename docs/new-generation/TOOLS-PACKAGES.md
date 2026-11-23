# 模型面工具包规划(新代)

## 目的

本文档梳理模型面工具包的包结构与分层, 及各工具包的职责与边界; 各工具包的模型面工具清单见 TOOLS.md。

## 分层口径

- 工具面取向: 工具小而专, 「小」按动作或输入输出方向切分; 语言与格式(代码 / Markdown / 通用文本)由工具内部按扩展名与内容自动识别, 不按语言拆工具, 不按格式分包。
- 命名: 服务面 `c` + 单词 camelCase(如 cParse); 工具包 `c-` + 短名(如 c-file); 模型面工具 `c_<对象>_<动作>`(如 c_file_structure)。保留现状实现的 TUI / preference-analysis 工具沿用现名(见各节); 宿主工具经包装后沿用宿主原名(`read` / `edit` 等), 包装层归对应的工具包。
- 分层: 有模型面工具的包在此列; 服务面由底座承担, 包与服务面不是一一对应关系, 服务面维度见 SERVICES-PACKAGES.md。
- 假设所需新服务面(如 cParse 统一解析底座)均已就绪, 不以建成与否调整方案。
- 语言支持渐进扩充, 通用骨架起步(先覆盖 ts / js / py / md / json / yaml / shell)。

## 一、工具包设计

### 文件交互(c-file)

- 规划: 单包 `c-file`, 3 个工具, 按能力划分: 理解语义(`c_file_structure`)、搜索语义(`c_file_search` / `c_file_refs`, 后者含引用闭包); 编辑语义与读原文由本包包装宿主 `read` / `edit` 承担(补行锚点与整批原子), 沿用宿主原名, 不新增工具名; 文本检索与按名找文件用宿主 grep / glob; 文件级操作(新建 / 移动 / 删除 / 重命名)由 bash 承担; 链接与断链归 `check:docs`。工具逐项明细见 TOOLS.md。
- 不做什么: 不做文件级增删移动(归 bash), 不按语言拆包(语言由内部识别)。

### 流程控制(c-flow)

- 规划: 分两层 — `c-flow` 是基础包, 提供流程抽象(核心模型 + 推进 + 验收 + 审计 + 事件溯源)与其服务面; 固定分解模式做成独立插件包, 经 c-flow 的服务面注册。c-flow 建在 SERVICES-PACKAGES.md 的基础能力之上, 底层用 cPush / cGuide / cConstrain; 宿主的 goal 与 todo 也由 c-flow 覆盖; 每个节点的操作-检查循环由引擎承担, 不属固定模式; 吸收现状 `flow-arbiter` 的流程选择。
- 模型面: 三个工具 — `c_flow_run`(new / continue / pause 合一, 只作用于根节点)、`c_flow_decompose`(自由分解任务节点, 子任务可带验收口径与执行后端)、`c_flow_status`(只读查任务树与推进状态)。工具明细见 TOOLS.md。
- 固定模式包(c-flow-plan / c-flow-pipeline8): 各留一个建根入口; 模式只经入口使用; 模式本体在配置 / 声明里, 不逐条给子任务。
- 不做什么: 不替模型判断活干得对不对(验收在流程服务面), 不做多 agent 的分派。

### 编排合作(c-group)

- 规划: 分层 — 底座(cSync / cChannel / cSpawn)只提供服务面, 无模型面工具; 模型面以管理控制工具 `c_group` 为主入口(action 分派: 组 / 成员 / 连接 / 指令与回报 / 广播 / 结算 / 移除与关闭)。
- 成员来源: 已在线会话, 或经 cSpawn 拉起新常驻会话; 会话发现与别名登记归 cSync 服务面与用户命令。
- 通信与拉起: 经底座承担(cSync 同步 / cChannel 消息 / cSpawn 拉起), 不单独设模型面工具; 流程节点的执行后端在 `c_flow_decompose` 声明。
- 不做什么: 不做任务分派与协作编排的细节(留流程层), 不重复底座能力。

### 记忆(c-memory, 模型面包)

- 规划: 两个工具 — `c_memory_query`(只读查 G / P / S 三级记忆与 C 级保持项)与 `c_memory_retain`(登记 / 撤销 C 级保持项)。本包只做模型面薄壳, 存取全部经 cMemory 服务面; 对应现状 `memory_query`(memory-base)与 `pin_note` / `note_list` / `note_remove`(pin-note)。
- 不做什么: 不自行注入内容(注入时机归 cGuide 与上层), 不做多 agent 一致视图(归 cSync), 不改会话日志。

### 脚本执行(c-run, 模型面包)

- 规划: 单工具 `c_run_script`: 提供 bash 之外的解释器(python / node / sh 等)执行脚本; 对按目录分环境的语言负责选对解释器(项目 `.venv` / `uv` / 版本管理器); 单次执行不保状态。对应现状 `script_run`(script-interpreter)。
- 围栏: 沙箱与审批走宿主面, 超限只留尾部并落盘; 一条 shell 命令速办的事用宿主 bash; 需要状态或长驻的场景不归本包(走 c-group 成员或用户命令)。
- 不做什么: 不保会话状态, 不创建虚拟环境、不改动项目环境, 不替代宿主 `read` / `edit` 与 c-file 的分析工具, 不开后台常驻进程。

### 内容分析(preference-analysis)

- 规划: 保留现状包与三工具(`preference_list` / `preference_add` / `preference_remove`), 沿用现名。从会话行为自动提议偏好, 提议一律落候选待审; 用户确认后接入 cMemory。
- 存储: 偏好按 cMemory 的等级分层存放, 生命周期永久, 无老化与退休; 撤销即删。
- 不做什么: 不直接改模型行为(建议经 cMemory 与注入通道生效), 不跨文档定义规则来源。

### 工具咨询与揭示(c-tool, 模型面包)

- 规划: 单工具 `c_tool_query`: 查询工具完整说明与完整参数 schema, 查询命中即写会话授权并投递全文。
- 功能与对应基础服务:
  - 查询工具完整说明与完整参数 schema — cTool(catalog 全文来源)
  - 揭示写会话授权 — cMemory(授权状态经 C 级保持)
  - 揭示后保持工具说明全文(跨压缩、跨轮在场, 可撤销) — cMemory
  - 拦未揭示工具的调用 — cBoundary(工具执行前判别)
  - 揭示后放行 — cBoundary(同一判别位的放行分支)
  - 会话期工具列表冻结(仅首条消息发出前可注册, 变化破坏缓存命中) — cTool(登记层保障)
  - 白名单与门禁口径 — 本包定义(非基础包)
- 不做什么: 不改工具执行管道, 不代做审批(放行 / 拦截由 cBoundary 判别转交)。

### TUI

- 规划: TUI 是纯消费方, 不对外提供服务面; 模型面保留只读回读工具(`tui_local_log` / `notice_history`), 其余能力全部消费各插件与服务面。
- 吸收: 现状 `cache-hit-monitor`(缓存命中展示) / `session-title-cutoff`(会话标题) / `symbol-normalizer`(符号展示与回合审查)。
- 不做什么: 不复制服务面能力(状态、记忆、消息均消费底层), 只读回读不进写路径。
