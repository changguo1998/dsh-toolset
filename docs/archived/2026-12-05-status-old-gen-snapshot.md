# 旧代插件开发状态追踪（归档）

> **已归档**（2026-12-05）：本文件是旧代（41 包 = TUI 与 40 个插件）的状态表快照，只作历史对照。
> 新代（21 包）按批次从空树重建，状态表待批次 8 收尾或用户择时重建；在此之前以 `docs/new-generation/IMPLEMENTATION.md` 的批次表与各包 `PLAN.md` / `TASKS.md` 为进度来源。
> 归档原因：旧代状态表留在 `docs/STATUS.md` 位置会误导读者以为 21 包已建成。

> 职责：模块与宿主基线的现状快照（状态的唯一来源）
> 不负责：细节与待办（见 `docs/BACKLOG.md` 与各包 `README.md`）
> 过期条件：无（状态变化即更新）

> 本表只记状态, 不记细节：功能与边界见各包 `README.md`, 未完成项见 `BACKLOG.md`；已完成的实施清单归档在 `archive/`（如 `TUI-REFACTOR-TASKS.md`）, 仅作历史记录。
> 状态取值：未开始 / 进行中 / 阻塞 / 完成 / 已取消 / 暂缓。
> 单测数为 `pnpm run test` 实测值（`node --test` 用例数, 2026-11-15 全绿: 41 包）。

## 总览

- TUI 侧现状见 `TUI/docs/STATUS.md`（完成情况、命令面、宿主升级适配）, 待办与开放项见 `TUI/docs/BACKLOG.md`——本文件不复述 TUI 细节。
- **40 个插件全部完成并合入 main**（清单见根 `README.md`「组成」）; TUI 单测 1894 例。
- 宿主基线：**`0.2.2-rc.3`**（2026-11-16 升级完成: 全局 `dsh` 与安装树升到 rc.3、`scripts/install.sh --profile fff --sync` 已重装、`install.sh` 默认版本 / 4 个包 smoke 门槛 / 各 README / 根 `devDependencies` 与 `pnpm-lock.yaml` 抬到 rc.3；代码面三处 `subagents.start` → `startActivation`；安装树随包 **337 / 326**, fff 组合树 883 行 / 152 个 `- id:` 行 / 官方活跃 **102** 个）。接口增量见 `docs/host/HOST-UPGRADE-0.2.2-rc.3.md`, 官方包清单与分类见 `docs/host/HOST-PACKAGES.md`, 上一版对照见 `docs/host/HOST-UPGRADE-0.2.2-rc.1.md`。
- 仓库现有 **41 个 `@dsh-toolset/*` 包**（TUI + 40 插件; `tool-surface` 只作库依赖, 未单列 bundle）; 主 profile（`~/.dsh/profiles/fff`）按 `canonical_pkgs` 41 包挂载（TUI + 40 插件, 含 `tool-surface` / `cache-hit-monitor` / `plan-mode` / `flow-arbiter`, 2026-11-15 核对）。
- 已取消 / 不再立项：`rate-guard`（pi 侧已移除, dsh 侧由官方 `llm-retry` 覆盖）、GitHub 仓库克隆、PDF 提取 / 视频理解、密文扫描、安全 issue 上报、近期改动代码审查、preset 机制迁移评估、`llm-router`（改用现成开源网关）；裁定记录见 `docs/BACKLOG.md` 第 1 节 与 `archive/PI-DSH-FEATURE-COMPARISON.md`。
- 未建插件与在办条目见 `docs/BACKLOG.md` 第 2 节（按标题引用; 2026-11-17 现 1 条待处理: plan 只读预设恢复未生效; 回合预算调整已于 2026-11-16 用户裁定删掉不立项; 第 4 节插件规划无未建包）; 真机验证欠账已清零（清单归档在 `docs/archived/2026-10-23-real-machine-verification.md`）。

## 状态表

| 插件 | 状态 | 说明 | 单测 |
| --- | --- | --- | --- |
| herdr-integration | 完成 | herdr 面板桥：agent 状态上报 + ask-user / approval / turn 三类 blocked 事件桥接; seq 闸门 + 周期重发 | 60 |
| herdr-use | 完成 | 把 herdr 终端当可控伪终端层：10 个模型侧工具（`herdr_create` / `close` / `label` / `text` / `key` / `run` / `read` / `list` / `info` / `wait`）; 前台 lane 继承父会话, 后台 lane 落 `dshbg`（缺会话自动拉起 headless server; 只拉起不关闭）; 与进程内 `herdrUse` 服务面共用 registry 与写锁 | 143 |
| clock-base | 完成 | 定时器统一面：服务 `clock`（`now()` + `schedule` / `interval`, 随调用方 fiber 释放, 默认 `unref`）; 另导出 `ManualClock` 供测试 | 35 |
| task-engine | 完成 | Frame 状态机、`decompose` / `implement` / `execute` / `stop` / `status` 工具族、双重门禁、RET 三级路由、fan-out 就绪池、叶子执行后端; 编排支持（2026-11-15）: 流程定义级顺序强制（`enforceOrder`）、编程服务面建树（`composeFromNodes`）、当前节点推送（`pinNotes.hold("task")`） | 203 |
| session-paths | 完成 | 复刻宿主会话目录编码（`encodeSegment` / `projectKey` / `projectDir` / `sessionDir`）, 以 `sessionPaths` 服务供各包共用 | 34 |
| memory-base | 完成 | 分层记忆存储：S / P / U 每层一个 SQLite 库 + 每分类双 FTS5 索引; 存储面（作用域句柄）与只读工具 `memory_query` | 90 |
| goal-contract | 完成 | interview 式 Done-when 契约起草, 落 dsh-goal 事件源并回读比对 | 55 |
| metric-loop | 完成 | 指标循环引擎与计划续排（plateau / 轮数 / 时间 / token 边界、cadence 唤醒） | 57 |
| output-compress | 完成 | 大输出确定性摘要 + 切片索引写自持的每会话 `digest.db`; `is_error` 摘要经句柄推 memory-base | 78 |
| fs-digest | 完成 | 上下文感知文件读取：`outline` / `signatures` / `pruned` 三模式 + Markdown 结构视图 | 75 |
| hash-edit | 完成 | LINE:HASH 锚定编辑（逐锚点校验, stale 整批拒绝） | 66 |
| ast-tools | 完成 | ast-grep 的 AST 搜索 / 结构化替换 / 大纲 / 规则执行; 模型工具 `ast_query` / `ast_replace` | 90 |
| md-logic | 完成 | Markdown 逻辑结构：节树（带行范围与内容 hash）+ 块清单 + 链接清单; 工具 `md_logic`（含 `replace` 按节改写） | 84 |
| md-map | 完成 | 文档版 `code-map`：锚点 / 跨文档链接 / wiki / 行内代码路径引用 / 断链 / 影响面; 工具 `md_map` | 65 |
| md-table-check | 完成 | 回复正文表格列数检查（`assistant-text` 上的 rule-engine 消费者）; 只报不改; bundle 默认 `enabled: false`（已停用） | 74 |
| security-guard | 完成 | 危险命令黑名单 + 敏感文件保护; 挂在单调守卫 `ctx.tools.guard`, 无该面时回退 `tools/pre-execute` | 166 |
| code-map | 完成 | 结构索引（符号表 + import 图）+ `callers` / `callees` / `cycles` / `impact` + 报告; LSP 语义层缺省不可达 | 37 |
| context-report | 完成 | 会话上下文与用量报告：host-only 投影 `sessionContext`（token 分桶）+ 官方 `sessionStats` 读数 + `context_report` 工具 | 53 |
| cache-hit-monitor | 完成 | 缓存命中率监控：请求前按上次 / 本次上下文前缀重叠度预估可命中率, 收到 `usage` 后对比实际（`cacheRead / (input + cacheRead)`）, 偏差超容差（缺省 0.3）判缓存失效; 三态 normal / stale / first 经服务面 `cacheHitMonitor.summary` 供 TUI 状态行 cache 段着色 | 25 |
| rule-engine | 完成 | 规则触发的自动注入 + 按节点消费者注册面（`registerConsumer` / `evaluate`） | 177 |
| behavior-correction | 完成 | 行为纠正：`tools/pre-execute` 上的 rule-engine guard 消费者, 缺省拦 `bash` 里的 herdr 命令并指向专用工具（服务缺席降级不拦） | 52 |
| symbol-normalizer | 完成 | 符号规范的展示归一 + 回合审查（rule-engine 消费者）; provide `symbolNormalizer` | 47 |
| auto-approve | 完成 | 审批链自动裁定（拒绝名单 → 指纹 → 形态层 → 只读类 → 白名单 → 沙箱升级白名单 → LLM 灰区）; 人工放行学习（形态表 / 最小泛化 / LLM 准入 / 回填 / `learn` 命令面）; 未命中交 TUI 面板 | 184 |
| background-daemon | 完成 | 面向会话投递的进程内调度（`/daemon` + `daemon_task`）; 记录落 memory-base 或本地 JSON | 190 |
| session-channel | 完成 | 跨会话消息通道（专用 Redis + unix socket）：消息 / 别名 / 共享 KV / 委托与任务表 | 78 |
| session-title-cutoff | 完成 | 会话标题 provider：all-prompts 触发不变, 参考窗口 = 最近一次 `git commit` 之后; 0.2.1 helper 按 execute 形态适配、配置按执行控制 / 措辞拆分 | 21 |
| preference-analysis | 完成 | 偏好分析：三条结构化信号 → 跨会话账簿 → 高置信写 memory-base 并经 rule-engine 注入 | 98 |
| command-template | 完成 | 模板体系：`/playbook` 统一入口 + 双源模板目录 + 两步类型 + `bestOf` / `judge` | 48 |
| script-interpreter | 完成 | 模型侧脚本解释器 `script_run`（Python 首期; 经 stdin 送脚本, 沙箱围栏 fail-closed） | 117 |
| agent-group | 完成 | 群组编排：组 / 成员 / 主从连接 / 指令与回报; 懒判定结算 | 111 |
| coagent | 完成 | 长驻 agent 拉起与收尾：经 `herdrUse` 建终端、交互 shell 发 `fffdsh`、用 session-channel `peers` 认领新会话; 只管拉起与收尾 | 77 |
| escalation-hint | 完成 | 沙箱升级提示补齐：订阅 `tools/post-execute`, 在调用被沙箱拒绝且宿主未给升级提示时追加带 `sandbox_permissions` 的重试指引; 只提示不拦截 | 51 |
| tool-consult | 完成 | 工具咨询与按需揭示：关键词索引 + `consult_tools`, 咨询即授权; 双轨（接入 `tool-surface` 的包声明常驻 + 派发拒绝, 未接入包走 `tools.restrict` 遮罩）; 揭示经 `pinNotes.hold` 投递全文 | 100 |
| shell-parse | 完成 | shell 命令词法：切段（引号内不切）/ 分词 / 剥离包装器 / 命令位解析（含 `sh -c` / `eval` / `$()` 递归）; 纯函数导出 + 服务 `shellParse` | 24 |
| tool-surface | 完成 | 工具说明注册表：注册定义换成短说明 + 宽松占位, 完整说明与 schema 收进 catalog, 派发前按全文严格校验（`ToolArgsError`）; 只读服务 `toolSurface`（`lookup` / `list`） | 14 |
| flow-track | 完成 | 标准流程**流程定义方**：八阶段节点数组经 `flow_start` 一次建树（内部调 task-engine `composeFromNodes`）, 树级注入已退役; `flow_record` / `flow_status` / `flow_remove` / `flow_rollback` 记推进（memory-base 项目层）; 非树级注入 = 合规提示 + 最近记录 | 85 |
| plan-mode | 完成 | plan 三段流程定义（探索 / 计划 / 实施, 各可再拆 + 顺序强制, 计划段 human 门禁）与入口 `plan_start`; 探索 / 计划段写面拦截 + `read-only` 预设切换与恢复, 子代理沿 `parentSession` 链继承只读段; 插件 id `plan-mode-track`（官方 plan-mode 占 id） | 64 |
| flow-arbiter | 完成 | 流程选择仲裁：会话级选中（内存）+ `flow_select` / `/flow-arbiter` 入口 + `tools/pre-execute` 只拦流程入口（未选中或选别的即拒）; 工具恒注册, 切换流程不破坏缓存 | 12 |
| pin-note | 完成 | 跨压缩上下文保持：`pin_note` / `note_list` / `note_remove`, 按当前上下文比对后折叠进本步消息 | 40 |
| term-check | 完成 | 回复正文术语检查（`assistant-text` 上的 rule-engine 消费者）：按随包术语表快照比对旧称并注入更正提示; 只报不改 | 29 |

## 依赖关系（影响排期）

- `code-map` 经 `link:` 依赖 `@dsh-toolset/ast-tools`（profile 挂载 code-map 时必须同时挂载 ast-tools）。
- `md-map` 经 `link:` 依赖 `@dsh-toolset/md-logic`（单文件解析复用）。
- `preference-analysis` 依赖 memory-base（存储）与 rule-engine（注入通道）; `agent-group` 依赖 session-channel（传输）与 session-paths（状态落点）; `background-daemon` 的 memory-base 记录底座与 `security-guard` 命令复查均为可选面（缺失即降级）。
- `coagent` 依赖 `herdr-use` 的 `herdrUse` 服务面（建终端与读写）与 `session-channel` 的 `peers`（认领新会话）, 无 npm 依赖。
- `behavior-correction` / `md-table-check` / `symbol-normalizer` 依赖 rule-engine 的消费者通道, `tool-consult` 依赖宿主 `tools` 注册面; 服务缺席各自降级。
- `flow-track` / `plan-mode` 经 `taskEngine` 服务面的 `composeFromNodes` 建树（服务缺席时入口返回可读错误, 其余功能不受影响）; 两者向 `flow-arbiter` 登记自身, 由它在 `tools/pre-execute` 按会话选中状态拦截流程入口（仲裁缺席时各自入口照常放行, 仲裁侧另有内置默认登记兜住装配顺序）。`plan-mode` 写面拦截另经宿主 `tools` / `permissionPresets` 面与 `pinNotes`（后者缺席时降级为只剩会话结束与插件卸载两条恢复入口）。
- `clock-base` 无 npm 依赖; `session-paths` 为纯函数库。
- `output-compress` 与 `memory-base` 无 npm 依赖：本地 `digest.db` 自持, 只有 `is_error` 摘要经 `ctx.get('memory')` 句柄写入。
- 其余包彼此独立, 跨插件通信只经宿主 ctx 服务面。
