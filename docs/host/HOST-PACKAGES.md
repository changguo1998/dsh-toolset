# 可用官方包清单（DSH 0.3.0-rc.4 安装树口径；2026-12-18 实装并全量重生成）

> 职责：宿主官方包与服务字典（由已安装 dsh 与 fff profile dump 生成）
> 不负责：接口怎么用（见 `docs/host/DSH-CTX-API.md`）；升级逐项对照（见 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`）
> 过期条件：**升宿主后必须重新生成**（方法见 §6）

> 来源与版本口径：本机 `dsh --version` = `0.3.0-rc.4`（2026-12-18 实装，Node `v26.15.1`）；安装树 `$(npm root -g)/@deepseek-ai/dsh/node_modules/@deepseek-ai` 下共 **388** 个包（其中 `dsh-*` **377** 个，另有 11 个不带该前缀的 vendor / 构建产物 / 预编译资产包，见 §0）；源码 tag `dsh-v0.3.0-rc.4` 的 `packages/` 下 **443** 个包目录（含 1 个私有 `ssh-helper-runtime`；2 个 `@local/*` 模板包在 `preset/agent-preset/skills/dsh-doc/templates/` 内不计），其中 **67** 个未随 dsh 分发。描述取自安装树各包 `package.json`，中文改写；服务名由安装树主入口复算；**挂载集合由 `dsh --profile fff --dump-config` 实测**（2026-12-18，克隆 fff profile 到临时 `DSH_HOME`，见 §6）。与上一份有效清单（2026-11-19 rc.5；安装树 337 包、行清单为 rc.1 批）相比，安装树 337 → 388、源码 374 → 443；包增删与接口面变化见 `HOST-UPGRADE-0.3.0-rc.4.md`。

> 2026-12-18 rc.4 挂载实测（真实 fff profile，新代 21 包）：`dsh --profile fff --dump-config` 输出 **613** 行、**136** 个顶层 `- id:` 行——官方（`@deepseek-ai/*`）**115** 条、本仓（`@dsh-toolset/*`）**21** 条；其中 `dsh-base` 104 行（12 行经 profile / TUI patch 改写）、profile 新增 10 行、TUI bundle 新增 2 行（官方 `tool-ask-user` 与 `tui` 行）。带 `disabled` 字段的官方行 **18** 条；按 Linux + profile 运行上下文求值后实际禁用 **12** 条（base 无条件 `true` 4 条：`tool-plugin-manager` 的 `/tools` 子路径、`agent-preset-registry`、`fs-observation-policy`、`tool-registry-ptc`；profile / TUI 无条件 `true` 6 条：`session-title-llm`（`session-title-first-prompt-llm`）、`deepseek-account`、`plan-mode`、`tool-todo`、`tool-goal`、`llm-deepseek-account`；仅 Windows 启用、Linux 下禁用的 2 条：`pwsh-sandbox`、`tool-pwsh`）。另有 6 条条件行在 Linux 下启用（`plugin-manager` / `hmr` / `config-editor` / `settings` 按 `profileContext`；`bash-sandbox` / `tool-bash` 按非 win32）→ 官方活跃行 **103** 条、覆盖 **101** 个包（`tool-subagent` 一包三行：base 的 `tool-subagent` 与 `tool-subagent-fork`、profile 的 `subagent-model-selection-settings`；`tool-ask-user` 由 TUI bundle 插入）；其中 91 个来自 base 活跃行、9 个由 profile 补充、1 个（`tool-ask-user`）由 TUI 插入。`dsh.profile.bundles` = **22** 个（dsh-base + 21 个 `@dsh-toolset/*`）。

> 用途：与 `docs/host/DSH-CTX-API.md` 配套——该文件记「接口怎么用」，本文件记「有哪些包、每个包提供什么服务」；供 dsh-toolset 各插件选型与集成对齐。

## 0. 怎么读这份清单

- 每行格式：`包名`（`ctx.<服务名>`，已挂载） — 官方一句话定位（中文改写）。
- **`（ctx.x）` 表示该包注册了（或定义）这个 host 服务**，是我们插件 `inject` / `ctx.get` 的对象；没有的包是工具 / 后端 / 客户端资产，通过别的服务被消费。**实际挂载与否看「已挂载」标记**：未标记的包虽随 dsh 安装，但该 profile 不加载。§2 中缝合包（如 `jobs`、`fs`、`workflow`）标 `（ctx.x）` 且未挂载，表示它定义该服务契约；本 profile 实际生效的 provider 实现包（如 `jobs-local`、`fs-sandbox`、`workflow-ptc`）另行标注，§3 的归属列按生效 provider 列出。
- **`已挂载`** 指 `fff` profile 启动时会加载它（等价于 `dsh-base` bundle 行 + profile 用户 patch 行 + TUI bundle 行，且该行未被 `disabled` 关掉）。**`已挂载` 的判定细则**：组合树里行在位还不够，必须按运行上下文求值 `disabled`——rc.4 下实际禁用的 12 条见上；条件式 `disabled: !!js <表达式>` 按 Linux + profile 上下文求值（`!ctx.get('profileContext')` 为 false → 启用；`process.platform === 'win32'` 为 false → 启用；`process.platform !== 'win32'` 为 true → 禁用）。§2 对实际禁用的行标注 `（**未启用**：…）` 并写明来源（`dsh-base` 行、profile 行或 TUI patch 行）。
- **`树外加装`** 指该包未随 dsh 分发，由 profile 自行安装并在 `cordis.patch.yml` 挂载；**rc.4 起没有这类包**——旧代 `session-title-all-prompts-llm` 已随 dsh 分发（本 profile 未挂载，标题由本仓 `session-title-cutoff` 接管）。
- **挂载面扩张的排除口径（2026-10-02 用户裁定）**：客户端 UI（`dsh-client*`）、Web 类（`host-webserver` / `web-frontend` / `web-app`）、运维面（`plugin-manager` / `config-editor` / `hmr`，后三者随 base 行按 `profileContext` 自动启用）、实验编排（`experimental-*`）、preset 家族、会话格式迁移库（`session-format*`）、API 控制面（`api-*`）、`win32-process` / `schedule` / `time-context`；另排除替代 app 入口（`acp` / `acp-app` / `headless` / `sdk-*`）、Web / Desktop 面与 cordis 开发者面。**缝包（如 `fs` / `shell` / `subprocess` / `sandbox` / `spill` / `attachment` / `session-query` / `session-persistence` / `jobs` / `ptc-runtime` / `workflow`）不挂**：base 改为直接挂具体 provider 行（如 `fs-sandbox`、`subprocess-local`、`jobs-local`、`ptc-runtime-node`、`workflow-ptc`），避免同名服务重复注册。候选池推导与第二批选题见 `docs/archived/2026-10-02-profile-mount-expansion.md`。
- **`agent-preset` 家族在 TUI 不挂载是设计结果**：rc.4 起 `dsh-base` 含 `agent-preset-registry` 行但 `disabled: true`，由 web-app / headless / `sdk-preset` 组合各自启用；TUI 这类单组合 profile 仍走 base 的进程级 agent 组合（仍见 `packages/bundle/web-app/cordis.patch.yml` 的 "for the TUI, which is single-session and composes its agent process-wide" 口径与 `packages/client/ui-user-questions/README.md`）。TUI 新代命令表无 `/preset`，只被动消费 `agent-preset/selected`。依据、验证与版本断层见 `docs/host/AGENT-COMPOSITION.md`；要改 agent 面请落 profile 用户 patch。
- **包名省略 `@deepseek-ai/dsh-` 前缀与作用域**。rc.4 安装树下共 **11** 个不带该前缀的包：vendor 的 `cordis` / `cordis-plugin-group` / `cordis-plugin-include` / `cordis-plugin-loader` / `cordis-plugin-timer` / `cosmokit` / `schemastery`，构建产物 `web-frontend`，预编译资产 `libreoffice-kit` / `libreoffice-kit-linux-x64-glibc` / `node-addon-system` / `node-addon-system-linux-x64`（其中 12 个不在 `packages/` 源码树内）。其余 **377** 个为 `dsh-*`。
- **归类与计数口径**：分组沿用旧版 12 个分类，按宿主源码目录（`packages/` 下路径）归口，少数跨面包沿用旧版口径（`command-*` 归「技能 / 命令 / Web / 集成」；编排类 `tool-*`（goal / jobs / subagent / workflow / agent-team）归「agent 与编排」；`client-*` 全部归「客户端 UI」；`util-*` 与 vendor 归「插件 / 启动 / 基础设施」；`terminal-panel` 归「技能 / 命令 / Web / 集成」；`experimental-` 前缀包剥掉前缀后按同一规则落位，计算机使用 / forge / liveshare / 语音 / 朗读 / 共享纹理等归「其他」）。与 rc.1 批 330 行相比：新增 **72** 个、移除 **14** 个（`api-account-controller`、`client-ui-settings-plugin-inventory`、`client-ui-settings-plugins`、`deepseek-account-platform`、`experimental-agent-team`、`experimental-agent-team-profile`、`experimental-client-ui-agent-team`、`experimental-tool-agent-team`、`libreoffice-kit-wasm`、`office-to-pdf`、`personalized-recommendations`、`tool-executor-native`、`tool-executor-ptc`、`tool-working-directory`）。
- **小计自洽性**：各分类包数之和 = **388**（= 安装树实测 388）；各分类「已挂载」之和 = **101**（= 官方活跃行 103 条覆盖的 101 个包；旧版 330 行中已移除的包不再计入，新增 72 行按 rc.4 挂载实测重算）。各小节标题的「（总数，已挂载 N）」与 §1、§3 同源。

## 1. 现成可用（fff 已挂载，101 个，2026-12-18 rc.4 按 §0 判定细则实测）

```
agent agent-default-model agent-instructions agent-loop agent-team api-gateway api-remote-access attachment-local authorization bash-sandbox
cli-account command-compact command-feedback command-goal commands compaction-basic compaction-image-offload compaction-tool-result-pruner
config-editor cordis-plugin-timer credentials-local deepseek-auth deepseek-llm-api-extensions file-reference-local fs-sandbox goal
goal-round-driver hmr jobs-local llm llm-deepseek-api-key llm-pi-ai llm-retry mcp-resources message-feedback otel permission-presets
plugin-manager plugin-package-inventory-deepseek ptc-runtime-node repeat-tool-reminder sandbox-local sandbox-policy session-checkpoint-policy
session-data-persisted session-log-deepseek session-persistence-jsonl session-projection session-projection-cache session-query-sqlite
session-reference session-stats session-store session-telemetry-otel session-title session-turn-outline settings shell-env skill skill-filesystem
spill-local spill-policy storage storage-domain storage-json subagent subagent-fork-in-process subagent-spawn-in-process subprocess-local
system-prompt terminal terminal-bash token-meter tool-agent-team tool-ask-user tool-bash tool-call-timeout-policy tool-fs tool-fs-search
tool-jobs tool-registry-native tool-skill tool-subagent tool-subagent-control tool-web tool-workflow tools typert-loader typert-registry
upstream-skills user-approval user-questions web web-deepseek-api web-fetch-http web-search-deepseek workflow-ptc working-directory
working-directory-context workspace workspace-changes
```

其中 **101 个**全部随 dsh 分发（在 §2 之内），没有树外加装在用。上表不含本项目 21 个 `@dsh-toolset/*` 包；`tool-ask-user` 由 TUI bundle 自行 `- insert:` 挂载，已计入 101。来源拆分：base 活跃行覆盖 91 个包；profile patch 额外挂载 9 个包（`session-stats` / `session-turn-outline` / `session-reference` / `message-feedback` / `workspace-changes` / `file-reference-local` / `terminal` / `terminal-bash` / `workspace`，另有 `subagent-model-selection-settings` 是 `tool-subagent` 的子路径行）；TUI bundle 插入 `tool-ask-user` 1 个包。2026-12-18 实测：136 个 `- id:` 行 = 官方 115 + 本仓 21；官方 115 行中实际禁用 12 行 → 官方活跃项 103 条、覆盖 101 个包（`tool-subagent` 一包三行）。

> 历史（rc.1 批，2026-11-08）：当时安装树 330 包、fff 官方活跃 100 包；后经 rc.3（337 包 / 102 包）与 rc.5（337 包，零增删）保持同一行清单，rc.4 全量重生成后替换。挂载面扩张（2026-10-02 追加 `session-stats` 等 10 个包）的逐项记录见 `docs/archived/2026-10-02-profile-mount-expansion.md`。

## 2. 全部分组清单（388 个；2026-12-18 rc.4 安装树实测）

### agent 与编排（28，已挂载 17）

- `agent`（`ctx.agents`，已挂载） — agent 接口与注册表：`ctx.agents`（create / resume / createFromData / get / list / register / roots、initiator 作用域、agent/created 等事件词汇）；`CreateAgentOptions.meta.cwd` 指定会话工作目录，rc.4 起 `meta` 支持 `origin` / `delegationDepth` / `agentPreset` 等

- `agent-default-model`（`ctx.agentDefaultModel`，已挂载） — `ctx.agentDefaultModel`：各 agent 入口共享的默认模型选择（currentSelection/saveSelection）

- `agent-instructions`（已挂载） — 工作区上下文加载器：读取 AGENTS.md / CLAUDE.md 指令文件注入提示

- `agent-loop`（`ctx.agentLoop`，已挂载） — `ctx.agentLoop`：具体 agent 回合驱动（create / createAgent / resume / createFromData），cwd 经 `meta` 直吃；rc.4 起 `agents:` 配置废弃并忽略（非空仅告警一次），工具可见性改由提供方经 `AgentToolRegistry.set(agent, names)` 声明

- `agent-preset` — 声明式 preset 的声明侧：在 Cordis YAML 里描述一个 agent 能力组合（取代 0.1.5 的目录式 roster）；rc.4 增 `sdk-preset` 组合

- `agent-preset-registry`（`ctx.agentPresets`；**未启用**：`dsh-base` 行 `disabled: true`） — `ctx.agentPresets`：声明式 agent preset 注册表 + 落当前 profile 用户 patch 的编辑面；rc.4 起 `default` 可选（`defaultId: string | undefined`）、新增 `agentPresetSelectable` / `composed` 投影；`dsh-base` 行 `disabled: true`，web-app / headless / sdk-preset 组合启用；TUI 单组合不挂载（见 §0）

- `agent-team`（`ctx.agentTeams`，已挂载） — 子代理树共享任务板（持久任务 DAG、比较并交换认领与变更等待）；原 experimental-agent-team 转正，rc.4 由 dsh-base 挂载；Team 模式新会话默认关闭

- `agent-tool-presentation` — agent 面工具呈现选择器：把一个 agent 的工具组合成 PTC / native / 两者（presentAs）

- `experimental-ralph-bundle` — 用全新 agent 执行明确请求的重复工作（experimental）

- `experimental-session-search` — 给 agent 工具以搜索并读取工作区内早期会话（experimental）

- `goal`（`ctx.goals`，已挂载） — `ctx.goals`：同会话目标状态与生命周期（create/edit/pause/resume/complete/block/clear/disarm），事件源

- `goal-round-driver`（已挂载） — 目标轮次驱动：带竞态护栏的自主续跑（一轮一拍）

- `jobs`（`ctx.jobs`） — `ctx.jobs`：后台作业注册表（start/list/get/read/kill/wait、`jobs.events.subscribe`），跨 agent 共享 id、owner 隔离；0.1.7 起 caller 是会话 id 字符串

- `jobs-local`（已挂载） — jobs 缝的进程内实现（作业留在宿主进程）

- `persona` — 组合声明的部署人格（persona）提示段

- `plan-mode`（`ctx.planMode`；**未启用**：profile 行 `disabled: true`） — `ctx.planMode`：按 agent 记录的 plan 模式（get/set）+ 用户复核的退出流程，落会话日志；rc.4 fff profile 置 `disabled: true`

- `subagent`（`ctx.subagents`，已挂载） — `ctx.subagents`：命名 provider 注册表与委派编排（registerProvider/getProvider/start/startContinuable/sendMessage/interrupt/listDescendants 等）；rc.4 `SubagentStartRequest` 增 `cwd?` / `agentPreset?`（provider 需 `capabilities.agentPreset`），`subagent/descriptor` 写方收窄

- `subagent-fork-in-process`（已挂载） — 同进程 fork 后端：子 agent 以父会话日志前缀为 seed（继承对话上下文）

- `subagent-spawn-in-process`（已挂载） — 同进程 spawn 后端：全新子 agent，不带父上下文

- `tool-agent-team`（已挂载） — 模型面 Agent Teams 任务板工具：建任务 / 认领 / 完成与共享任务指引（走 `ctx.agentTeams`；原 experimental-tool-agent-team）

- `tool-goal`（**未启用**：profile 行 `disabled: true`） — 模型面同会话目标工具（带执行期权限校验）；rc.4 fff profile 置 `disabled: true`

- `tool-jobs`（已挂载） — 模型面后台作业工具：job_output / job_list / job_kill（走 `ctx.jobs`）

- `tool-ralph` — 模型面 fresh-agent Ralph 循环（基于 workflow + subagent 缝）；rc.4 起 dsh-base 不再挂载，需在 profile 用户 patch 显式启用

- `tool-subagent`（已挂载） — 模型面子代理委派工具 `subagent` / `subagent_fork`（走 `ctx.subagents`；rc.4 `subagent` 工具删模型侧 `cwd` 参数）

- `tool-subagent-control`（已挂载） — 全局命名工具：send_message / interrupt_agent / list_agents（走 continuable 子代理）

- `tool-workflow`（已挂载） — 模型面 workflow 工具：跑 JavaScript 编排脚本（走 `ctx.workflowEngine`）

- `workflow`（`ctx.workflowEngine`） — `ctx.workflowEngine`：workflow 运行缝（start）、运行词汇与 workflow/\* 事件

- `workflow-ptc`（已挂载） — workflow 引擎（旧 `workflow-worker-thread` 改名）：脚本跑在共享的沙箱 Node PTC 运行时里

### 会话 / 上下文 / 存储（51，已挂载 27）

- `attachment`（`ctx.attachments`） — `ctx.attachments`：不可变附件存储缝

- `attachment-local`（已挂载） — 附件存储的本机实现（DSH_HOME 下内容寻址）

- `chunked-list` — 持久化的 append-only 分块列表（有界复制 + JSON checkpoint 校验）

- `compaction`（`ctx.compaction`） — `ctx.compaction`：上下文压缩缝（compactIfNeeded/compactNow/compactRegion）

- `compaction-basic`（已挂载） — token-meter 驱动的压缩策略 + LLM 摘要后端；fff 把 thresholdRatio 覆盖为 0.5

- `compaction-image-offload`（已挂载） — 图片卸载：超预算的请求图片换成占位并重试（面向支持图片的路由）

- `compaction-tool-result-pruner`（`ctx.toolResultPruner`，已挂载） — `ctx.toolResultPruner`：工具结果 surface 节点的 head/middle/tail 裁剪（免模型、可重放安全）

- `experimental-session-titles-bundle` — 随新人类提示到达而刷新会话标题（experimental）

- `latest-reminder` — DeepSeek 聊天应用 reminder 格式的持久每轮用户元数据（rc.4 新增）

- `message-feedback`（`ctx.messageFeedback`，已挂载） — `ctx.messageFeedback`：对已定稿 assistant 消息的会话日志评分/备注

- `message-quotes` — 选中文本引用与 Markdown 引用块呈现

- `session`（`ctx.sessions` 契约） — 会话核心库：类型、校验、`Session` / `SessionStore` 接口与事件常量（rc.4 起不注册服务；`ctx.sessions` 由 `session-store` 提供）

- `session-auto-resume`（`ctx.sessionAutoResume`） — 恢复 Host 重启打断的会话；上一 Host 进程启动后很快停止时先询问（rc.4 新增，实验包）

- `session-checkpoint-policy`（已挂载） — 会话持久化检查点策略：在模型请求与工具有副作用前打语义检查点

- `session-data`（`ctx.sessionData`） — 会话数据层：`ctx.sessions` 背后的数据视图与抽象 `ctx.sessionData` 服务（create/open/register/getState；分叉 SessionData.fork）；本 profile 由 session-data-persisted 实现

- `session-data-persisted`（已挂载） — 持久化 `ctx.sessionData` 实现：内存会话日志经已挂载会话持久化后端落盘

- `session-format` — 会话日志格式迁移机制

- `session-format-catalog` — 构建期固定的首方会话格式 codec 与迁移目录

- `session-format-v0-to-v1` — 已发布 v0 会话 codec 与身份迁移到 v1

- `session-format-v1-to-v2` — 已发布 v1 会话 codec 与 assistant-stream 迁移到 v2

- `session-format-v2-to-v3` — 流式 system-prompt、规范 envelope 与 PTC 迁移到 v3

- `session-format-v3-to-v4` — 流式 tool-role 消息与投递校验：会话格式 V3 → V4（rc.2 起现行格式；rc.4 仍为 V4）

- `session-log-deepseek`（已挂载） — 官方 DeepSeek LLM API 的增量无损会话日志请求扩展

- `session-log-export` — Web 侧会话日志导出命令与共享下载对话框

- `session-persistence`（`ctx.sessionPersistence`） — `ctx.sessionPersistence`：持久化会话缝

- `session-persistence-jsonl`（已挂载） — 会话持久化的 JSONL 后端

- `session-persistence-sqlite` — 会话事件的 SQLite 存储后端（rc.4 新增，base 未挂载，默认仍 JSONL）

- `session-projection`（`ctx.sessionProjections`，已挂载） — `ctx.sessionProjections`：会话状态投影注册表（register/onChanged/stateOf/snapshot/checkpoint/restore）；本项目 context-report 的接入面

- `session-projection-cache`（`ctx.sessionProjectionCache`，已挂载） — `ctx.sessionProjectionCache`：投影落盘缓存（session_projcache 存储域、节流写回与缓存列表读）

- `session-query`（`ctx.sessionQuery`） — `ctx.sessionQuery`：会话查询服务（searchSessions/searchEvents/listEvents/traceSession/readSession/readSurface）

- `session-query-sqlite`（已挂载） — 会话查询的 SQLite FTS5 后端

- `session-reference`（`ctx.sessionReferenceResolver`，已挂载） — `ctx.sessionReferenceResolver`：跨会话快照引用与持久化的不可信模型上下文（只读）

- `session-stats`（已挂载） — 整日志统计投影 `sessionStats`：对话轮次与墙钟时间

- `session-store`（`ctx.sessions`，已挂载） — 事件源会话仓库：提供 `ctx.sessions`（prepare/enter/announce/flush/get/list/registerMessageProjection）；rc.4 起无 create / fork，分叉改走 `ctx.sessionData` 与 agents.createFromData

- `session-telemetry`（`ctx.sessionTelemetry`） — `ctx.sessionTelemetry`：会话事件采集/投影/脱敏与上报缝

- `session-telemetry-otel`（已挂载） — 遥测的 OpenTelemetry 后端（交给 OTel JS SDK 日志管道）

- `session-title`（`ctx.sessionTitle`，已挂载） — `ctx.sessionTitle`：基于日志的会话标题服务与 provider 注册（get/rename/refresh/register）

- `session-title-all-prompts-llm` — 标题 provider：聚合全部符合条件的用户消息经 LLM 生成 / 更新标题；rc.4 fff 不挂载（标题由本仓 `session-title-cutoff` 接管）

- `session-title-first-prompt-llm`（**未启用**：TUI patch 行 `disabled: true`） — 标题 provider：用首条消息经 LLM 生成标题（只在首条人类消息时触发一次）；rc.4 由 TUI patch 置 `disabled: true`（本仓 `session-title-cutoff` 接管）

- `session-title-llm` — 标题 provider 共享的 LLM 生成策略（rc.4 fff 未挂载）

- `session-turn-outline`（已挂载） — 整日志投影 `turnOutline`：回合大纲

- `spill`（`ctx.spillStore`） — `ctx.spillStore`：超大输出的落盘存储缝（saveText → 取回定位符）

- `spill-local`（已挂载） — spill 缝的本机实现（会话私有文件）

- `spill-policy`（已挂载） — 工具结果保留策略：超 token 预算的文本/图片结果转为可恢复路径（带预览）

- `storage`（`ctx.storage`，已挂载） — `ctx.storage`：命名后端注册表 + 挂载的数据形式（mount/form/domain）

- `storage-domain`（已挂载） — `ctx.storage`.domain`：schema 校验、可发事件的 KV 数据域

- `storage-json`（已挂载） — 存储 hub 的 JSON 文件 KV 后端

- `token-meter`（`ctx.tokenMeter`，已挂载） — `ctx.tokenMeter`：可重放的 token/上下文计量（measure/estimateMessage，返回 surface/pressure/nodes）

- `working-directory`（`ctx.workingDirectory`，已挂载） — 会话工作目录：持久化变更 + 模型上下文（0.2.1 新增，与 `session-paths` 概念观察项）

- `working-directory-context`（已挂载） — 会话工作目录校验与运行时上下文（rc.4 新增，base 已挂载；接管原 working-directory/change 的运行时上下文职责）

- `workspace-changes`（已挂载） — 每轮工作区文件变更（从 git 工作树快照 + 整文件捕获记录，带逐文件对比）——deliverables 的数据面

### 工具与工具基建（26，已挂载 9）

- `action-cards` — 答案下方的可选行动卡：共享的提议工具 + 卡片状态 + 用户动作 + 状态通知

- `experimental-tool-worktree` — 模型工具：创建并进入新的 Git worktree（experimental）

- `harness-dev-context` — 模型上下文：命名 DeepSeek Harness 检出与 Web GUI 地址（不暴露任一凭据）

- `tool-ask-user`（已挂载，TUI bundle 插入） — 模型面提问工具（ask_user_question），走 `ctx.userQuestions`；本 profile 由 TUI bundle 自行 `- insert:` 挂载，不在 dsh-base 组合内

- `tool-bash`（已挂载） — 模型面 bash 工具（bash -c，每次新壳）；可选通用后台作业与沙箱升级支持

- `tool-bash-persistent` — 模型面持久 bash 工具：owner 作用域的 PTY 会话（走 `ctx.terminals`）

- `tool-call-timeout-policy`（已挂载） — 工具调用超时策略：`tools/execute` 包装器，按工具给 exec.signal 装截止时间并返回 TOOL_TIMEOUT

- `tool-cordis` — 模型面 cordis 运行时只读自省工具（插件开发用）

- `tool-exec-host`（`ctx.toolExecHosts`） — 模型工具 list_host / change_host：在已注册执行主机间切换工具调用主机（rc.4 新增，实验包）

- `tool-fs`（已挂载） — 模型面文件工具 read/write/edit；写入经 fs-sandbox 校验，相对路径基准为会话 cwd

- `tool-fs-search`（已挂载） — 模型面文件搜索工具（glob / grep，底层是随包的 ripgrep 二进制）

- `tool-present` — 模型面交付声明工具：把工作区文件登记为交付物（只记路径、不拷内容）

- `tool-pwsh`（**未启用**：仅 Windows（`disabled: !!js process.platform !== 'win32'`）） — 模型面 pwsh 工具（走 bash 执行器缝）；base 行仅在 Windows 启用，Linux 下未启用

- `tool-pwsh-persistent` — 模型面持久 PowerShell 工具：owner 作用域的 PTY 会话

- `tool-registry-native`（已挂载） — 原生工具根注册表插件：模型直接调用可见工具，支持作用域工具与有界批量并行（替代旧 tool-executor-native）

- `tool-registry-ptc`（**未启用**：`dsh-base` 行 `disabled: true`） — PTC 根注册表插件：PTC 程序执行、工具绑定与生成的 SDK 提示；base 行 `disabled: true`

- `tool-schedule` — 模型侧提醒管理工具（schedule_create 等四件；preset-owned，fff 未挂，#12 复核项）

- `tool-session-control` — 模型工具 session_send_message：向普通 Web 会话发送模型撰写消息并拿接受回执（rc.4 新增，base 未挂载）

- `tool-session-query` — 工作区授权的模型侧会话历史搜索 / 追踪 / 事件读取工具

- `tool-skill`（已挂载） — 模型面技能工具（加载并执行 skill）

- `tool-str-replace-editor` — 模型面字面替换编辑器：查看 / 创建 / 字面替换 / 行插入

- `tool-terminal` — 六个模型侧常驻 PTY 工具（owner 隔离 + 通用后台作业接口）

- `tool-todo`（**未启用**：profile 行 `disabled: true`） — 模型面 todo 列表工具（todo_write，落事件源会话日志）；rc.4 fff profile 置 `disabled: true`

- `tool-web`（已挂载） — 模型面 web 工具（web_search / web_fetch，走 `ctx.web`）

- `tool-workspace-dependencies` — 模型面 load_workspace_dependencies 工具：给出随包 Python / Node.js / pnpm 载荷的绝对路径

- `tools`（`ctx.tools`，已挂载） — `ctx.tools`：工具根注册表与执行管线（rc.4 起 `setRoot` / `include` / `setHosts`、`get` / `getAll` / `execute`；删 `definitions` / `schemas` / `executable` / `resolve` / `setExecutor` / `register(tool,{when})`）；本工具集所有工具都经它注册

### 文件 / 进程 / 沙箱（28，已挂载 7）

- `bash-local` — bash 执行器的本机实现（spawn bash -c，可交给沙箱包装）

- `bash-sandbox`（已挂载） — 受沙箱约束的 shell 执行器：每条命令经 `ctx.sandbox`，回报拒绝/生效事实

- `exec-host`（`ctx.execHosts`） — 在 provider 管理的执行进程中运行工具自有函数并回调 Host handler（rc.4 新增，实验包）

- `exec-host-ssh` — exec-host 的 OpenSSH 传输，带严格主机密钥校验（rc.4 新增）

- `exec-host-ssh-config` — 从 OpenSSH 配置别名贡献执行主机（rc.4 新增）

- `experimental-terminal-bundle` — 跨工具调用保活 shell 进程（experimental）

- `experimental-worktree` — 创建命名 Git worktree 并把调用方会话工作目录切到其上（experimental）

- `fs`（`ctx.fs`） — `ctx.fs`：文件系统缝（文本 IO + 可选版本守卫的原子改动 + fs/\* 策略事件词汇）

- `fs-exec-host` — 已注册执行主机的文件系统操作：把 `ctx.fs` 规则应用到文件所在主机（rc.4 新增）

- `fs-local` — 文件系统缝的本机实现

- `fs-observation-policy`（**未启用**：`dsh-base` 行 `disabled: true`） — 读前 / 写前的观察策略（已观察状态、读后编辑、版本守卫写）；rc.1 起 `dsh-base` 置 `disabled: true`，本 profile 未启用

- `fs-patch` — Codex 风格补丁解析与 LF 文本更新的纯函数实现（带结构化匹配失败）

- `fs-sandbox`（已挂载） — 文件沙箱：按每次调用的沙箱模式围住 write/edit（read-only 拒绝改动、workspace-write 限定工作区 + 临时根），读取放行

- `ptc-runtime`（`ctx.ptcRuntime`） — PTC 代码执行运行时缝（0.1.5 的 `code-runtime` 改名）

- `ptc-runtime-node`（已挂载） — PTC 运行时的沙箱 Node 进程实现（旧 `code-runtime-worker-thread` 的去向）

- `pwsh-local` — PowerShell 执行器的本机实现

- `pwsh-sandbox`（**未启用**：仅 Windows（`disabled: !!js process.platform !== 'win32'`）） — 受沙箱约束的 PowerShell 执行器（经 `ctx.sandbox`）；base 行仅在 Windows 启用，Linux 下由 `bash-sandbox` 提供 `ctx.shell`

- `sandbox`（`ctx.sandbox`） — `ctx.sandbox`：子进程文件效果限制缝（同世界 confinement 词汇 + SandboxProvider 契约）

- `sandbox-local`（已挂载） — 本地沙箱后端：bwrap、npm 分发的 landlock-run、macOS Seatbelt、Windows ACL 受限令牌，功能探测后 fail-closed

- `sandbox-policy`（`ctx.sandboxPolicy`，已挂载） — `ctx.sandboxPolicy`：沙箱策略唯一所有者（resolve/overrideOf/defaultMode）；`resolve()` 以 `session.header.cwd` 为写入根

- `sandbox-policy-git` — 给在 linked Git worktree 中工作的会话授予其仓库 Git 目录写权限（rc.4 新增，实验包）

- `sandbox-windows-acl` — Windows ACL 写限制沙箱后端（受限令牌 + capability-SID 写白名单）

- `shell`（`ctx.shell`） — `ctx.shell`：shell 能力缝（run/start/resolve）

- `shell-env`（`ctx.shellEnv`，已挂载） — `ctx.shellEnv`：DSH\_\* shell 环境变量注册表（register/collect/list）

- `subprocess`（`ctx.subprocess`） — `ctx.subprocess`：子进程能力缝（进程组托管、有界 spill 输出、升级 kill）

- `subprocess-local`（已挂载） — 子进程缝的本机实现（本机进程 + 沙箱包装）

- `util-bwrap` — 文件效果沙箱策略下约束命令的 bubblewrap 参数构造器与诊断常量

- `win32-process` — Windows 低层进程 / stdio / Job Object 原语

### LLM 与模型（9，已挂载 7）

- `deepseek-llm-api-extensions`（`ctx.deepseekLlmApiExtensions`，已挂载） — 官方 DeepSeek LLM API 适配器的附加请求字段注册表

- `llm`（`ctx.llm`，已挂载） — `ctx.llm`：provider 无关的模型服务（registerAdapter/stream/listProviders/discoverModels/resolveModelInfo/prepareCall）

- `llm-deepseek` — DeepSeek Messages 适配器（rc.4 目录模型名 `DeepSeek-V4.1-Flash` / `DeepSeek-V4-Pro`）

- `llm-deepseek-account`（**未启用**：profile 行 `disabled: true`） — DeepSeek 账号 provider 的认证与发现（走账号凭据）；rc.4 fff profile 置 `disabled: true`，由 `llm-deepseek-api-key` 提供服务

- `llm-deepseek-api-key`（已挂载） — DeepSeek api-key provider 的认证与发现

- `llm-pi-ai`（`ctx.piAiProviders`，已挂载） — pi-ai provider（兼容多家 OpenAI 式路由；fff 的 ustc 路由走它）；rc.4 另注册 `ctx.piAiProviders` 目录面

- `llm-retry`（已挂载） — 按 provider 路由的模型调用重试策略

- `plugin-package-inventory-deepseek`（已挂载） — 官方 DeepSeek LLM API 请求携带「当前 Loader 已装插件清单」的库存数据

- `repeat-tool-reminder`（`ctx.llm`，已挂载） — 同工具重复调用提醒（防打转）

### 技能 / 命令 / Web / 集成（29，已挂载 13）

- `cli-account`（`ctx.cliAccounts`，已挂载） — CLI 应用插件的主机服务：注册第三方 CLI 与账号，向模型给出 CLI 绝对路径、串行执行账号操作并在 Plugins 页展示（rc.4 新增，base 已挂载）

- `command-compact`（已挂载） — slash 命令：手动触发压缩

- `command-feedback`（`ctx.sessionFeedback`，已挂载） — slash 命令：消息反馈（评分/备注）+ sessionFeedback Host Remote

- `command-goal`（已挂载） — slash 命令：目标的创建/查看/控制

- `commands`（`ctx.commands`，已挂载） — `ctx.commands`：slash 命令注册与执行（register/list/find/execute）

- `deliverable-file-references` — 跨 DSH 宿主共用的文件链接与交付物模型提示

- `experimental-badge-skill-bundle` — 让 agent 给文档 / PR 等产物加「powered by dsh」徽标（experimental）

- `libreoffice-kit` — 预编译 LibreOffice：Office 文档转换、重算与渲染——vendor 资产，无 `packages/` 源码

- `libreoffice-kit-linux-x64-glibc` — 预编译 LibreOfficeKit 引擎（linux-x64-glibc）——vendor 资产，无 packages/ 源码

- `mcp-account`（`ctx.mcpAccounts`） — Plugins 页的 MCP connector 账号：各 connector 的 OAuth server 挂入 connector 账号注册表，经 MCP manager 授权（rc.4 新增）

- `mcp-client`（`ctx.mcpClientHost` 契约） — MCP 客户端桥：连 MCP server 并把其工具注册到 `ctx.tools`；rc.4 起注册 `ctx.mcpClientHost` 契约服务（本 profile 未挂载，由 `mcp-manager` 管理实例）

- `mcp-manager`（`ctx.mcpManager`） — MCP server 管理器：settings 驱动的 mcp-client 实例群，带运行状态、重启与探测（rc.4 新增）

- `mcp-resources`（`ctx.mcpResources`，已挂载） — 作用域化的 MCP 资源发现与读取（经共享模型工具）

- `office-kit`（`ctx.officeKit`） — 共享 Office 渲染、转换与重算（有界队列 + 缓存；rc.4 新增，未挂载）

- `schedule`（`ctx.schedule`） — 宿主级持久提醒：统一管理 + 回到原会话投递

- `skill`（`ctx.skills`，已挂载） — `ctx.skills`：技能注册表（registerProvider/register/list/get/snapshot）

- `skill-badge` — 内置 badge 技能 provider；rc.4 起 dsh-base 不再挂载

- `skill-filesystem`（已挂载） — 从文件系统加载技能（SKILL.md）

- `skill-office` — 内置 Word / PowerPoint / Excel 工作流与结构检查技能

- `terminal-panel` — Web 侧栏的持久 agent 终端，以及用户终端的只读访问（rc.4 新增）

- `time-context` — 每步的持久上下文：当前时间与已耗时

- `timeout` — 零依赖超时/截止原语（clampTimeout/deadline/timeoutOf，只做计时与分类）

- `tool-document` — 模型面 Office 工具 document_render / document_convert / document_recalculate（原 office_* 改名，rc.4 新增）

- `upstream-skills`（`ctx.upstreamSkills`，已挂载） — CLI 应用插件的主机服务：注册入口技能与厂商 GitHub 仓库固定目录，服务下载到 DSH 缓存并列出入口技能（rc.4 新增，base 已挂载）

- `web`（`ctx.web`，已挂载） — `ctx.web`：搜索/抓取 provider 注册表与执行（registerSearchProvider/registerFetchProvider/search/fetch）

- `web-app` — `@deepseek-ai/dsh-web-app` bundle：dsh-base 之上的浏览器面 patch 层 + 运行时胶水（前端 dist 服务、web-surface 提示、bash 运行时变量）

- `web-deepseek-api`（已挂载） — DeepSeek Search / Fetch API 提供方（web 能力缝；以 provider 形式提供、不注册 `ctx` 服务，故不进 §3 服务索引）

- `web-fetch-http`（已挂载） — 匿名公开 HTTP(S) 抓取 provider

- `web-search-deepseek`（已挂载） — DeepSeek 搜索 provider（经 Anthropic 兼容 API 的原生 web_search）

### 权限 / 安全 / 设置（11，已挂载 7）

- `anonymous-user-id` — 遥测与反馈关联用的匿名用户标识

- `authorization`（`ctx.authorization`，已挂载） — `ctx.authorization`：授权流程注册与执行（registerFlow/begin/describe/cancel）——经与人的对话取得凭据；`DECLINED` 是流程拒绝码而非服务名（见 §6）

- `credentials`（`ctx.credentials`） — `ctx.credentials`：凭据 provider 缝（settings 持引用、provider 持值）

- `credentials-local`（已挂载） — 凭据的本机实现（`$DSH_HOME/.env` + 活着的进程环境）

- `deepseek-account`（`ctx.deepseekAccount`；**未启用**：profile 行 `disabled: true`） — 读取账号状态并解析官方 API 凭据；rc.4 fff profile 置 `disabled: true`

- `deepseek-auth`（`ctx.deepseekAuth`，已挂载） — DeepSeek 请求认证：为单个 DeepSeek API 请求在 API key 与账号登录之间选择并释放其请求头（rc.4 新增，base 已挂载）

- `experimental-auto-review` — 实验包：Auto 权限预设下的逐工具 LLM 授权审查

- `permission-presets`（`ctx.permissionPresets`，已挂载） — `ctx.permissionPresets`：权限预设（read-only / workspace-write / danger-full-access）；rc.4 新增 `@Remote set` 与 `setPreset`，`PresetSpec` 的 `label?` 改 `name?` / `description?`

- `settings`（`ctx.settings`，已挂载） — `ctx.settings`：设置读写缝；0.1.7 起命名空间 = profile 插件条目 id，旧的 `settings-file` 文件后端已并入本包

- `user-approval`（`ctx.approval`，已挂载） — `ctx.approval`：审批服务（request/setPolicy/overrideOf）——沙箱升级必经此门，默认 fail-closed

- `user-questions`（`ctx.userQuestions`，已挂载） — `ctx.userQuestions`：向用户提问（ask）；rc.4 请求增 `timeout:{id}` 分支与 `watchTimeout` / `holdTimeout`，审批意图 `always` 改 `remember:{approve,reject}`；TUI / 客户端渲染选项

### API 控制面（10，已挂载 2）

- `api-gateway`（`ctx.typertGateway`，已挂载） — `ctx.typertGateway`：remote/typert 网关（客户端↔宿主能力调用）

- `api-job-controller`（`ctx.jobController`） — 作业 Remote 观察流 + 引用计数的客户端作业输出服务

- `api-remote-access`（`ctx.remoteAccess`，已挂载） — 非 owner Peer 的方法级远程访问控制与按 Peer 的访问快照

- `api-remotes` — 远端能力（remote export）装配与调用

- `api-session-controller`（`ctx.sessionSkillCatalog`/sessionController`） — 会话控制器：客户端侧会话命令、冷读与实时控制传输；rc.4 删 `sessionFileReferences` 服务

- `api-settings-controller`（`ctx.credentialsController`/settingsController/modelController`） — 设置控制器：配置面的 Remote 归属（挂在设置域缝之上）；rc.4 增 `ctx.modelController`

- `api-terminal-controller`（`ctx.terminalController`） — 会话私有交互终端：shell 发现、屏幕恢复与类型化 Remote 控制

- `api-workspace-controller`（`ctx.directoryPickerController`） — 工作区控制器：工作区 Remote 命令与可重连状态传输

- `api-workspace-files`（`ctx.workspaceFiles`/desktopFiles`） — 客户端侧工作区文件读取与变更（有界读、目录列举、活跃元数据）；rc.4 另注册 `ctx.desktopFiles`

- `experimental-api-speech-to-text`（`ctx.speechController`） — 实验包：浏览器客户端的认证语音转写

### 客户端 UI（91，已挂载 0）

- `client-connection`（`ctx.connection`） — 客户端连接管理：认证 RPC 传输与世代生命周期

- `client-file-upload`（`ctx.fileUploads`） — agent 作用域的浏览器文件上传、流式接收与暂存回执

- `client-hmr`（`ctx.pluginEvents` 契约） — 客户端插件图同步与重建 bundle 的重载传输；rc.4 起注册 `ctx.pluginEvents`（未挂载）

- `client-locale` — 客户端语言/本地化：宿主侧偏好、可扩展语言目录、浏览器回落与内置词典

- `client-modules`（`ctx.clientModules`） — 客户端模块系统双面：宿主半组 `__DSH_BOOT__` 入口图，浏览器半是懒加载 CJS 模块表

- `client-product-analytics`（`ctx.productAnalytics`） — 客户端产品分析：接收选定的 Desktop 交互事件、补全登录身份，并在实时宿主采集策略下观察 compaction

- `client-remote-connection`（`ctx.remoteConnection`） — QR 登录、私有登录链接与 owner 批准的浏览器配对（rc.4 新增）

- `client-resources` — 统一客户端资源模型：协议注册的 provider 把 URL 变成活值，经 useResource 消费

- `client-script-realm` — 直接引用脚本环境与 Cordis 持有的 provider 注册（rc.4 新增）

- `client-script-realm-iframe` — 可选 iframe ScriptRealm provider（rc.4 新增）

- `client-shortcuts` — 应用键盘命令注册表与物理键路由

- `client-ui-account-notifications` — 账号通知展示与本地化内容刷新（rc.4 新增）

- `client-ui-action-cards` — 已完成答案下方的行动卡：共享卡框、按 kind 的正文与紧凑工具行

- `client-ui-agent-preset` — Web UI：agent 预设面（后续会话默认、本会话席位、组合编辑器）

- `client-ui-agent-team` — 子代理树的 Web 共享任务板（rc.4 新增）

- `client-ui-approval` — Web UI：审批请求接管（经作用域化 Remote 事件瀑布）

- `client-ui-attachment` — Web UI：附件动态呈现（输入区、消息图片、轨迹图片 slot）

- `client-ui-brand-official` — Web UI：侧栏 slot 的官方品牌资源

- `client-ui-chat` — Web UI：聊天主视图（会话目标、节点定义、渲染器与详情面）

- `client-ui-commands` — Web UI：slash 命令面（全局目录缓存、"/" 来源、三种命令 UI 与 popupSelect 注册表）

- `client-ui-connector-account`（`ctx.connectorAccounts`） — connector 账号面：CLI 应用插件与 MCP connector 注册账号的 Host 注册表、Plugins 页区块、标题标签、激活提示与通知（rc.4 新增）

- `client-ui-connectors`（`ctx.connectors`） — Plugins 页签：列出、安装并打开官方 connector，管理自定义 MCP server（rc.4 新增）

- `client-ui-context-menu` — 类型化、可插件扩展的上下文菜单（捕获目标 + 共享 Web 呈现）

- `client-ui-conversation` — Web UI：与目标无关的会话装配（外壳、composer、队列与视图导航）

- `client-ui-cordis` — Web UI：cordis 动态插件定义卡（cordis_define 工具行 + 启停开关）

- `client-ui-creation-recommendations` — 个性化页卡片正文：位置选择、创建进度、保留 / 撤销 / 恢复

- `client-ui-deliverables` — Web UI：变更文件卡与逐文件对比 tab、交付卡、终答里的可点文件引用

- `client-ui-device-info` — 按需取浏览器设备信息（User-Agent 与浏览器 API；rc.4 新增）

- `client-ui-directory-picker-browse` — Web UI：应用内目录浏览面（渲染宿主的列举/创建原语）

- `client-ui-directory-picker-native` — Web UI：原生目录选择面（驱动 Desktop 或宿主 OS 选择器）

- `client-ui-dockkit` — 停靠布局套件：可逆分割树引擎与渲染 / 驱动它的 React 组件（零 cordis；rc.4 新增）

- `client-ui-entry-customization` — 自定义左侧栏 / 会话视图 / 右侧栏的插件入口，并快速创建新插件

- `client-ui-exec-host`（`ctx.execHostOption`） — 新会话选项：选择会话工具调用所用执行主机与目录（rc.4 新增）

- `client-ui-file-actions` — Web 与桌面的原文件保存与图片剪贴板动作

- `client-ui-file-drag` — 应用自有的文件拖放传输与本地化失败提示

- `client-ui-goal` — Web UI：目标面（composer 上方的 GoalBar，读 goal 会话投影）

- `client-ui-input-trigger` — Web UI：输入触发管线（"/" 与 "@" 检测、候选菜单、路由到已注册来源）

- `client-ui-jobs` — Web UI：会话头后台作业列表与按需流式记录面板

- `client-ui-layout` — Web UI：三栏 AppFrame 外壳 + `ctx.layout` 视图状态服务（导航与面板）

- `client-ui-message-feedback` — Web UI：逐消息 Like/Dislike、反馈对话框（/feedback），背后是 messageFeedback 与 sessionFeedback Remote

- `client-ui-model-selection` — Web UI：模型选择（共享模型目录 + 会话投影 + session.selectModel）

- `client-ui-office-frame-forwarding`（`ctx.officePreview`） — 实验性 Desktop Office 原生只读预览（rc.4 新增）

- `client-ui-open-in-app` — Web UI：「在外部应用打开」控件（会话头打开工作区目录、预览打开单文件）

- `client-ui-permission-presets` — Web UI：权限面（通用设置里的新会话默认 + 当前会话 /permission 弹层）

- `client-ui-plan` — Web UI：plan 模式控件、持久 plan 卡与侧栏 Markdown 预览

- `client-ui-plugin-manager`（`ctx.pluginRegistryProbe`） — Web UI：侧栏插件面板（装/启/停/重试/组合已装插件包）

- `client-ui-plugin-market` — Web 插件页 Discover 页签：浏览配置的插件市场索引并安装

- `client-ui-plugin-recommendations` — 官方插件卡正文（目录文案 + 启用）

- `client-ui-primitives` — dsh Web UI 的纯 React 原子件：控件、图标、Markdown 与 JSON 检视器（零 cordis；rc.4 新增）

- `client-ui-react` — 以一行可替换 entry 向浏览器模块表提供 React、React DOM 与 TanStack Virtual（rc.4 新增）

- `client-ui-read-aloud` — 从消息操作行朗读助手回复（rc.4 新增）

- `client-ui-reference` — Web UI：统一的 @文件 与 @会话 引用来源

- `client-ui-renderer` — 浏览器 UI 渲染器：React slot 绑定、`ctx.uiRenderer` 与应用装配根

- `client-ui-responsive` — 面向所有 Web Client Slot 组件的窗口媒体查询答案与移动设备检测（rc.4 新增）

- `client-ui-schedule` — Web UI：宿主任务管理页与会话提醒目录

- `client-ui-secret-mask` — 已识别凭据在发送用户文本中的 Web 展示侧遮罩

- `client-ui-session` — Web UI：会话控制器适配器与按会话的 slot

- `client-ui-session-panel` — 从会话标题打开的浮动 Session 面板，由插件注册的分节组成（rc.4 新增）

- `client-ui-session-status`（`ctx.sessionStatus`） — 客户端会话状态表：基于 Host 读取记录的运行状态、待处理交互与已读 / 未读提醒（rc.4 新增）

- `client-ui-settings` — Web UI：设置域基础插件（共享配置表单与 settings slot 类型契约）

- `client-ui-settings-account` — Web UI：DeepSeek 登录管理与 Platform 账单页

- `client-ui-settings-agent-loop` — Web UI：agent-loop 命名空间设置页（并行工具调用上限）

- `client-ui-settings-general` — Web UI：通用设置段与产品引导（含版本化欢迎提示）

- `client-ui-settings-models` — Web UI：模型设置页与共享引导对话框

- `client-ui-settings-session-log` — Web UI：通用设置里的 Session Log 上传偏好

- `client-ui-settings-shell` — Web UI：shell 命名空间设置页（命令超时、单流输出上限）

- `client-ui-settings-subagent` — Web UI：Subagent 委派设置页（递归深度、并行容量、可选模型）

- `client-ui-settings-web-search` — Web UI：DeepSeek web 搜索 provider 设置页（API key、endpoint、单次搜索预算）

- `client-ui-shortcuts` — Web UI：快捷键速查、录制与本地偏好编辑

- `client-ui-sidebar` — Web UI：侧栏（会话多级树、搜索、分组、状态点）

- `client-ui-sidebar-browser` — Web UI：右侧栏的沙箱浏览器标签

- `client-ui-sidebar-documentpreview` — Web UI：侧栏文档预览（Office、表格、Markdown、代码、图片、PDF、HTML、纯文本）

- `client-ui-sidebar-files` — Web UI：右侧栏工作区文件树（经 workspaceFiles Remote 懒加载目录）

- `client-ui-sidebar-right` — Web UI：右侧栏停靠面（会话绑定状态、面板与展开控件）

- `client-ui-sidebar-terminal` — Web UI：右侧栏的交互 shell 标签

- `client-ui-skill` — Web UI：技能引用与专用技能工具行

- `client-ui-slot-inspector` — 实验性开发者工具底部面板的 Slot 与 Factory 树检视页签（rc.4 新增）

- `client-ui-slots` — Slot 注册表纯核心：类型化普通 Slot、可复用 Component Factory、派生 props、Store seat 与渲染器安装（rc.4 新增）

- `client-ui-subagent` — Web UI：子代理会话目录、续聊路由与 "@" 引用来源

- `client-ui-theme` — Web UI：主题（pre-plugin 调色板引导 + 免 DOM 的 ThemeRuntime + `--dsw-*` token）

- `client-ui-tool` — 客户端工具调用树渲染与逐工具呈现 slot

- `client-ui-trajectory` — Web UI：轨迹事件账本 + 交互式时序总览

- `client-ui-user-questions` — Web UI：ask_user_question 接管与 plan 复核呈现

- `client-ui-workflow-run` — Web UI：持久 workflow 运行会话节点与嵌套成员展开

- `client-ui-workspace` — Web UI：工作区选择器（注册进侧栏与空态 workspace slot）

- `experimental-client-ui-cot-translation` — 展开推理的可选机器翻译（保持原始会话文本；experimental）

- `experimental-client-ui-forge` — 会话变更请求侧栏面板：新会话的 worktree 选项与其 Host Remote

- `experimental-client-ui-stats` — 按回合 / 按步的上下文、耗时、缓存与工具成本表（实验性会话视图）

- `experimental-client-ui-voice-input` — 实验 Web UI：录音并把可编辑文本插入对话草稿

- `experimental-session-inspector` — 虚拟化会话日志与实时 Chat 分组 / 节点检查器（experimental）

- `web-frontend` — Web 应用入口构建（vite 构建 `@deepseek-ai/dsh-web-frontend`，dist 由 `dsh web` 提供）——构建产物，无 `packages/` 源码 — 官方 DeepSeek Flash 模型标签的 1017 临时徽标

### 插件 / 启动 / 基础设施（73，已挂载 9）

- `acp` — ACP（Agent Client Protocol）服务端：经 JSON-RPC stdio 驱动宿主 agent（进程外对接面）

- `acp-app` — `@deepseek-ai/dsh-acp-app` bundle：dsh-base 之上的 ACP profile 层（JSON-RPC stdio + 进程生命周期）

- `app-boot`（`ctx.pluginPackages`） — profile 组合与启动胶水：.env 加载、fail-loud Loader 守卫、快照感知的配置解析与启动序列

- `atomic-write` — 零依赖原子文件替换（独占创建随机后缀临时文件 + rename，带调用方声明的权限）

- `base` — `@deepseek-ai/dsh-base` bundle：base-backed profile 的第一层 patch（fff 唯一的官方 bundle）

- `brand` — 品牌化标量类型原语（无状态）

- `cmdline` — 不可变命令行交接（launcher → 任何 inject cmdlineArgs 的 app 插件）

- `config-editor`（`ctx.configEditor`，已挂载） — 经 profile patch 与 Loader 对账持久化插件配置

- `cordis` — vendored `@deepseek-ai/cordis`：Context / Service / Fiber / inject 容器本体（vendor，无 `packages/` 源码）

- `cordis-client-runner` — 双半插件包的浏览器半：事件订阅、闭包求值、guard 门面与 loader 条目

- `cordis-host-runner`（`ctx.cordisInspect`） — 双半插件包的宿主半：动态包定义注册、沙箱生命周期与调用处理器表

- `cordis-plugin-group` — cordis 分组插件（vendor）

- `cordis-plugin-include` — cordis include 插件（引入外部配置，`- id:` / `- insert:` patch DSL 的实现侧）（vendor）

- `cordis-plugin-loader` — cordis 加载器（按配置装配插件树）（vendor）

- `cordis-plugin-timer`（`ctx.timer`，已挂载） — cordis 定时器插件（vendor）

- `cosmokit` — 通用工具集合（cordis 依赖，vendor）

- `creation-recommendations` — 按会话里的明确需求创建可持久、可移除的界面插件

- `deque` — 零依赖环形双端队列（均摊常数时间端操作、有界空闲空间）

- `device-hub`（`ctx.deviceHub`） — Host 设备身份、认证在线状态与设备目录（rc.4 新增）

- `error` — 无依赖的 HarnessError 基类：稳定、可机器路由的错误码

- `experimental-cot-translation-bundle` — 展开推理的机器翻译（experimental）

- `experimental-inspector` — 跨域 CDP 集线器：宿主调试与客户端运行时检查（experimental）

- `experimental-inspector-profile` — Web bundle：原始会话日志与 Chat 节点检查（experimental）

- `experimental-plugin-market-bundle` — 实验性自定义插件市场：Discover 页浏览并安装 bundle（experimental）

- `experimental-translator` — 带可复用会话结果的机器翻译（experimental）

- `headless` — `@deepseek-ai/dsh-headless` bundle：一次性任务执行（`dsh --profile headless "任务"`）

- `hmr`（`ctx.hmr`，已挂载） — 模块与 profile 配置的协调热重载（旧 `cordis-plugin-hmr` 改名）

- `home-paths` — DSH_HOME 路径解析（dshHomePath 等）

- `host-authentication-token` — 默认 token 认证 provider 与 HTTP cookie 交换

- `host-directory-picker`（`ctx.directoryPicker`） — `ctx.directoryPicker`：目录选择宿主能力缝

- `host-directory-picker-auto` — 目录选择：启动时按宿主情形选原生或浏览后端并挂载

- `host-directory-picker-browse` — 目录选择：应用内浏览后端（宿主文件系统的列举/创建原语）

- `host-directory-picker-native` — 目录选择：原生对话框后端

- `host-environment` — 遥测上报通道共享的静态主机信息（OS 版本、架构、CPU、内存）

- `host-frontend-static` — Web 外壳的 SPA dist 服务（占用 webserver 回落席位，拒绝路径穿越）

- `host-open-in-app` — open-in-app 宿主半：解析出的应用目录、图标与三个 webServer 路由

- `host-plugin-inventory`（`ctx.pluginInventory`） — 只读的当前 Cordis Loader 插件状态 Remote 投影

- `host-product-telemetry-otel`（`ctx.productTelemetry`） — `ctx.productTelemetry`：把显式提交的产品分析事件经 OTLP/HTTP 导出（仅挂载不采集；本 profile 未挂载）

- `host-webserver`（`ctx.webServer`） — `ctx.webServer`：宿主内嵌 web 服务器（HTTP/upgrade 路由、index 变换、静态回落）

- `http-proxy` — 进程级出站 HTTP 代理策略（从启动环境解析并装为 undici 全局 dispatcher）

- `launch-environment` — 不可变的启动环境快照（记录每个值由哪一层提供）

- `lazy-require` — 调用方相对、成功缓存的懒加载（面向 CJS 兼容的宿主依赖）

- `native-command` — 宿主原生命令与路径打开（免 shell 执行、取消、桌面探测、WSL 交接）

- `node-addon-system` — Node 原生插件系统入口（预编译系统原语：Linux Landlock launcher 与异步 POSIX flock）——vendor 预编译产物，无 `packages/` 源码

- `node-addon-system-linux-x64` — 同上 linux-x64 二进制（静态 Landlock launcher + glibc/musl flock addon）——vendor 预编译产物，无 `packages/` 源码

- `official-bundles` — 官方 bundle 的安装侧清单（随包 profile 模板 / 可选 / 按需 / 已退役）与插件管理器的受保护与展示清单

- `otel`（`ctx.otel`，已挂载） — `ctx.otel`：产品遥测与会话遥测适配器共享的 OTel 上报通道（`dsh-base` 新增该行）

- `package-manifest` — package.json 的 `dsh` 配置字段共享类型声明

- `plugin-detail` — 插件详情文档：`meta.detail` 或 README 选取、图片路径、本地与 npm CDN 文件来源

- `plugin-manager`（`ctx.pluginManager`，已挂载） — 当前 profile 的插件与 bundle 管理（CLI / Web / agent 工具共用）

- `plugin-market`（`ctx.pluginMarket`） — 已配置插件市场索引（供 Web Discover 页与 plugin_market agent 消费）

- `plugin-market-index` — 插件市场索引格式 1：JSON 校验、相对图标解析与钉安装

- `plugin-recommendations` — 官方插件建议：显式用户启用 + 持久化的会话决定

- `schemastery` — 类型驱动的 schema 校验库（cordis 生态，vendor）

- `scope` — 作用域注册原语（scope 标签、按作用域过滤的事件派发）

- `sdk-app` — `@deepseek-ai/dsh-sdk-app` bundle：stdio JSON-RPC 服务与进程生命周期

- `sdk-jsonrpc-server` — 进程外 SDK 客户端的 stdio JSON-RPC 服务端

- `sdk-minimal` — `@deepseek-ai/dsh-sdk-minimal` bundle：JSON-RPC + 一个 DeepSeek 适配器 + 持久 shell + JSONL 会话

- `sdk-preset` — SDK 应用上的 Web agent preset profile bundle（启用 agent-preset-registry 的 SDK 组合）

- `sdk-protocol` — SDK 线协议（换行分隔 JSON-RPC stdio 传输与请求/结果/通知类型）

- `system-prompt`（`ctx.systemPrompt`，已挂载） — `ctx.systemPrompt`：系统提示与运行时上下文贡献面（section/context/variable/tools/assemble）

- `typert-loader`（已挂载） — 生成的 Typert 包贡献物的 Loader 集成

- `typert-protocol` — 与编译器无关的 Remote 元数据与 Typert provider 协议

- `typert-registry`（`ctx.typert`，已挂载） — `ctx.typert`：生成的包反射与 Zod schema 的运行时注册表（register/get/resolve/list/getPackage）

- `util-code-language` — 文件扩展名 → 语法高亮语言的单表（客户端代码面与宿主 read 卡共用）

- `util-crypto` — 浏览器安全的 UUID 与字节编码助手（零依赖）

- `util-file-operations` — FileSystem 文件操作规则：自包含函数（node:fs）与建在其上的 FileSystem 方法

- `util-ripgrep` — 打包 ripgrep 的解析与子进程流式辅助

- `util-text-search` — 内存搜索列表的多语言模糊过滤

- `util-time` — 线边界共用的时间词汇（IANA 时区校验与规范化）

- `util-values` — 防重复安装的值原语

- `util-workspace-path` — 浏览器安全的工作区路径与展示助手

- `workspace`（`ctx.workspaceRegistry`，已挂载） — `ctx.workspaceRegistry`：工作区实体注册表与归档（create/list/archive/resolveByPath）

### 终端（2，已挂载 2）

- `terminal`（`ctx.terminals`，已挂载） — `ctx.terminals`：持久 PTY 会话缝（owner 作用域 id、后端注册、交互发送/读/信号/等待清理）

- `terminal-bash`（已挂载） — 基于 subprocess 终端原语的持久 shell PTY 后端

### 其他（30，已挂载 1）

- `app-cast`（`ctx.appCast`） — Agent 应用投放：经 Desktop 共享纹理（computer use；rc.4 新增）

- `computer-use`（`ctx.computerUse`） — 独占命名 computer-use provider 注册（rc.4 随包分发）

- `cua`（`ctx.cuaAccess`） — 共享 Computer Use 应用对象、授权与带日志的工具执行（rc.4 随包分发）

- `cua-animations` — Computer Use 操作窗口的边框与指针动画（rc.4 新增）

- `cua-mcp` — 把 Computer Use 暴露为 MCP stdio server 的 dsh profile bundle（对外部 agent harness 提供 cua_run_code）

- `cua-windows` — Windows C# computer use，经共享应用与窗口对象（rc.4 新增）

- `deepseek-chat-import`（`ctx.deepseekChatImport`） — 把 DeepSeek 聊天导出导入为所选工作区内的持久会话（rc.4 新增）

- `experimental-forge` — 供应商中立的变更请求登记表 + 共享状态轮询

- `experimental-forge-bundle` — Git 仓库会话的实验性变更请求面板与 worktree 选项

- `experimental-forge-github` — forge 登记表的 GitHub provider（在宿主侧经 GitHub CLI 读取）

- `experimental-forge-session` — 把变更请求绑定到创建 / 推送 / 跟踪它的会话

- `experimental-liveshare` — 可选 LiveShare 宿主 bundle：经独立 Relay 以只读或受限写档共享会话（forking 与附件上传各自独立开关）

- `experimental-liveshare-protocol` — LiveShare 线帧与身份契约（owner bundle 与 Relay 共用）

- `experimental-speech-to-text`（`ctx.speechToText`） — 实验包：语音识别（provider 可独立选择）

- `experimental-speech-to-text-sensevoice` — 实验包：本地 SenseVoice ONNX 转写（托管 sherpa-onnx 进程）

- `experimental-voice-input-bundle` — 实验 bundle：本地 SenseVoice 语音输入（首次使用下载运行时）

- `file-reference`（`ctx.fileReferences`） — 文件引用发现契约与共享 @file 语法

- `file-reference-local`（已挂载） — 本机文件系统的 `ctx.fileReferences` provider（有界模糊索引）

- `forge-gitlab` — 实验性 forge 注册表的 GitLab provider：经 Host 的 GitLab CLI 读写（rc.4 新增）

- `frame-forwarding`（`ctx.frameForwarding`） — 原生帧转发：可转移通道，producer 进程经 Desktop 共享纹理呈现帧（rc.4 新增）

- `office-frame-forwarding-bundle` — 实验性原生只读 Office 预览；默认关闭，仅 Desktop 渲染（rc.4 新增）

- `output-retention` — 零依赖有界保留原语（ItemRetainer/TextRetainer + 中性提示：留了什么、略了什么）

- `read-aloud`（`ctx.readAloud`） — 浏览器客户端的实验性助手回复朗读（rc.4 新增）

- `read-aloud-bundle` — 实验性助手回复朗读 bundle：DeepSeek 云端语音合成（rc.4 新增）

- `shared-texture`（`ctx.sharedTexture`） — Host 与 Client 共享纹理 Cordis 服务及渲染桥类型（rc.4 新增）

- `speech-to-text-deepseek` — DeepSeek 语音识别：经 /v1/tools/asr，账号或 API key 认证（rc.4 新增）

- `text-to-speech`（`ctx.textToSpeech`） — 实验性语音合成：provider 独立注册（rc.4 新增）

- `text-to-speech-deepseek` — DeepSeek 语音合成：经 /v1/tools/tts，账号或 API key 认证（rc.4 新增）

- `timeline`（`ctx.timeline`） — 长会话中用任务树、实时进度条与定时报告替代 Todo（rc.4 新增）

- `tmux-context`（`ctx.llm`） — 每步注入本 agent 的 tmux pane/window 位置（需显式开启）

## 3. 服务索引（`ctx.<服务名>` → 归属包）

共 **127** 个服务名（`super(<ctx>, "name")` 口径；2026-12-18 按 rc.4 安装树主入口复算：136 个候选中剔除 9 个错误码，见 §6）。多归属的按「包名，挂载状态」逐项列出；同一个包注册多个服务时不重复列包。**归属列按本 profile 实际生效的 provider 填**：抽象缝包（`jobs` / `ptc-runtime` / `workflow` / `session-persistence` / `session-query` / `sandbox` / `subprocess` / `spill` / `attachment` / `credentials` / `file-reference` / `compaction` / `fs` / `shell` / `session-telemetry` / `session-data`）本身未挂载，由具体实现包继承基类注册同名服务，故归到实现包；未挂载的缝包名在括号内同时写出。与 rc.1 的 99 个相比：消失 3 个（`accountController`、`officeToPdf`、`sessionFileReferences`）、新增 31 个（`appCast`、`cliAccounts`、`computerUse`、`connectorAccounts`、`connectors`、`cuaAccess`、`deepseekAuth`、`deepseekChatImport`、`desktopFiles`、`deviceHub`、`execHostOption`、`execHosts`、`frameForwarding`、`mcpAccounts`、`mcpClientHost`、`mcpManager`、`modelController`、`officeKit`、`officePreview`、`piAiProviders`、`pluginEvents`、`readAloud`、`remoteConnection`、`sessionAutoResume`、`sessionData`、`sessionStatus`、`sharedTexture`、`textToSpeech`、`timeline`、`toolExecHosts`、`upstreamSkills`）。rc.4 工具执行面改根注册表后，`tools` 仍是唯一工具服务（`tool-registry-native` / `tool-registry-ptc` 不注册 `ctx` 服务，故 §3 无对应行），拆分口径见 `tools` 行与 §6。

- `actionCards`（action-cards，未挂载） — 答案下方的可选行动卡：共享提议工具、卡片状态与用户动作

- `agentDefaultModel`（agent-default-model，已挂载） — 各 agent 入口共享的默认模型选择

- `agentLoop`（agent-loop，已挂载） — 具体 agent 回合驱动

- `agentPresets`（agent-preset-registry，未挂载） — 声明式 agent preset 注册表与编辑面（rc.4 `default` 可选，增 `agentPresetSelectable` / `composed` 投影）

- `agentTeams`（agent-team，已挂载） — 子代理树共享任务板：持久任务 DAG、比较并交换认领与变更等待（原 experimental-agent-team）

- `agents`（agent，已挂载） — agent 接口与注册表

- `appCast`（app-cast，未挂载） — Agent 应用投放：经 Desktop 共享纹理（rc.4 新增）

- `approval`（user-approval，已挂载） — 审批服务（沙箱升级必经）；rc.4 `ApprovalRequest` 增可选 `displayReason?`

- `attachments`（attachment-local，已挂载） — 不可变附件存储缝

- `authorization`（authorization，已挂载） — 授权流程注册与执行

- `cliAccounts`（cli-account，已挂载） — CLI 应用插件的账号主机服务：注册第三方 CLI 与账号，提供 CLI 路径、串行账号操作与 Plugins 页展示（rc.4 新增）

- `clientModules`（client-modules，未挂载） — 客户端模块加载（浏览器端插件）

- `commands`（commands，已挂载） — slash 命令注册与执行

- `compaction`（compaction-basic，已挂载） — token-meter 驱动的上下文压缩策略与 LLM 摘要后端（本 profile 的 ctx.compaction 实现）

- `computerUse`（computer-use，未挂载） — 独占命名 computer-use provider 注册（rc.4 随包分发）

- `configEditor`（config-editor，已挂载） — 经 profile patch 持久化插件配置

- `connection`（client-connection，未挂载） — 客户端连接（传输/会话订阅）

- `connectorAccounts`（client-ui-connector-account，未挂载） — connector 账号注册表：CLI 应用插件与 MCP connector 注册账号的 Host 侧（rc.4 新增）

- `connectors`（client-ui-connectors，未挂载） — Plugins 页官方 connector 列表、安装与自定义 MCP server 管理（rc.4 新增）

- `cordisInspect`（cordis-host-runner，未挂载） — cordis 运行时自省

- `cotTranslation`（experimental-client-ui-cot-translation，未挂载） — 展开推理的可选机器翻译服务（实验性）

- `credentials`（credentials-local，已挂载） — 文件型凭据 provider（$DSH_HOME/.env + 活跃进程环境；本 profile 的 ctx.credentials 实现）

- `credentialsController`（api-settings-controller，未挂载） — 客户端侧凭据管理

- `cuaAccess`（cua，未挂载） — Computer Use 共享应用对象、授权与带日志的工具执行（rc.4 随包分发）

- `deepseekAccount`（deepseek-account，未挂载） — DeepSeek 账号状态与官方凭据解析；rc.4 fff profile 置 `disabled: true`

- `deepseekAuth`（deepseek-auth，已挂载） — DeepSeek 请求认证：在 API key 与账号登录间选择并释放请求头（rc.4 新增）

- `deepseekChatImport`（deepseek-chat-import，未挂载） — DeepSeek 聊天导出导入为所选工作区内的持久会话（rc.4 新增）

- `deepseekLlmApiExtensions`（deepseek-llm-api-extensions，已挂载） — 官方 DeepSeek API 的附加请求字段

- `desktopFiles`（api-workspace-files，未挂载） — Desktop 侧工作区文件读取与变更（rc.4 新增，与 `workspaceFiles` 同包）

- `deviceHub`（device-hub，未挂载） — Host 设备身份、认证在线状态与设备目录（rc.4 新增）

- `directoryPicker`（host-directory-picker，未挂载） — 目录选择宿主能力缝

- `directoryPickerController`（api-workspace-controller，未挂载） — 客户端侧目录选择控制

- `dynamicCordisRunner`（cordis-host-runner，未挂载） — 动态 cordis 包加载

- `execHostOption`（client-ui-exec-host，未挂载） — 新会话执行主机与目录选项（rc.4 新增）

- `execHosts`（exec-host，未挂载） — provider 管理的执行主机注册与工具函数执行（rc.4 新增）

- `fileReferences`（file-reference，未挂载；file-reference-local，已挂载） — 文件引用解析（@文件提及；本机 provider 带界模糊索引）

- `fileUploads`（client-file-upload，未挂载） — 客户端文件上传

- `forge`（experimental-forge，未挂载） — 供应商中立的变更请求登记表 + 共享状态轮询

- `forgePanel`（experimental-client-ui-forge，未挂载） — 会话变更请求侧栏面板（含新会话的 worktree 选项）与其 Host Remote

- `forgeSession`（experimental-forge-session，未挂载） — 把变更请求绑定到创建 / 推送 / 跟踪它的会话

- `frameForwarding`（frame-forwarding，未挂载） — 原生帧转发：可转移通道经 Desktop 共享纹理呈现（rc.4 新增）

- `fs`（fs-sandbox，已挂载） — 按沙箱模式约束 write/edit 的文件系统实现（读直通；本 profile 的 ctx.fs 实现）

- `goals`（goal，已挂载） — 同会话目标状态与生命周期

- `hmr`（hmr，已挂载） — 模块与 profile 配置热重载

- `jobController`（api-job-controller，未挂载） — 作业 Remote 观察流与客户端输出服务

- `jobs`（jobs-local，已挂载） — 进程内后台作业注册表（本 profile 的 ctx.jobs 实现）

- `liveshareShares`（experimental-liveshare，未挂载） — 经独立 Relay 的会话共享（只读 / 受限写两档，forking 与附件上传各自独立开关）

- `llm`（llm，已挂载；repeat-tool-reminder，已挂载；tmux-context，未挂载） — 模型运行时；`repeat-tool-reminder` 在其上挂 hook，`tmux-context` 改写 `ctx.llm` 的 hook 面（本 profile 未挂载）

- `mcpAccounts`（mcp-account，未挂载） — MCP connector 账号：OAuth server 挂入 connector 账号注册表并经 MCP manager 授权（rc.4 新增）

- `mcpClientHost`（mcp-client，未挂载） — MCP 客户端主机桥（rc.4 新增）

- `mcpManager`（mcp-manager，未挂载） — MCP server 管理器：settings 驱动的 mcp-client 实例群，带状态、重启与探测（rc.4 新增）

- `mcpResources`（mcp-resources，已挂载） — MCP 资源发现与读取

- `messageFeedback`（message-feedback，已挂载） — 已定稿消息的评分/备注

- `modelController`（api-settings-controller，未挂载） — 客户端侧模型目录与选择控制（rc.4 新增，与 `credentialsController` / `settingsController` 同包）

- `officeKit`（office-kit，未挂载） — 共享 Office 渲染、转换与重算（有界队列 + 缓存；rc.4 新增）

- `officePreview`（client-ui-office-frame-forwarding，未挂载） — 实验性 Desktop Office 原生只读预览（rc.4 新增）

- `otel`（otel，已挂载） — 共享 OTel 上报通道（独立普通事件与字节有界会话日志 OTLP 通道）

- `permissionPresets`（permission-presets，已挂载） — 权限预设（read-only / workspace-write / danger-full-access）；rc.4 增 `@Remote set` 与 `setPreset`，`PresetSpec` 改 `name?` / `description?`

- `piAiProviders`（llm-pi-ai，已挂载） — pi-ai 后端的 provider 目录 / 适配注册（rc.4 新增）

- `planMode`（plan-mode，未挂载） — 按 agent 记录的 plan 模式；rc.4 fff profile 置 `disabled: true`

- `pluginEvents`（client-hmr，未挂载） — 客户端插件图同步与重建 bundle 的事件面（rc.4 新增）

- `pluginInventory`（host-plugin-inventory，未挂载） — 已装插件清单查询

- `pluginManager`（plugin-manager，已挂载） — 当前 profile 的插件/bundle 管理

- `pluginMarket`（plugin-market，未挂载） — 已配置插件市场索引（Web Discover 页与 agent 消费）

- `pluginPackages`（app-boot，未挂载） — 启动期的包清单解析面

- `pluginRecommendations`（plugin-recommendations，未挂载） — 官方插件建议：显式用户启用 + 持久化的会话决定

- `pluginRegistryProbe`（client-ui-plugin-manager，未挂载） — 客户端插件管理所需的注册表探针

- `productAnalytics`（client-product-analytics，未挂载） — Desktop 交互采集

- `productTelemetry`（host-product-telemetry-otel，未挂载） — 显式产品使用事件经 OpenTelemetry HTTP 日志导出（与 `productAnalytics` 的桌面交互采集不是一件事）

- `ptcRuntime`（ptc-runtime-node，已挂载） — Node PTC 执行实现：async function / REPL / 作用域 REPL / VM Script 评估器（本 profile 的 ctx.ptcRuntime 实现）

- `readAloud`（read-aloud，未挂载） — 浏览器客户端助手回复朗读控制器（rc.4 新增）

- `remoteAccess`（api-remote-access，已挂载） — 非 owner Peer 的方法级远程访问控制与访问快照

- `remoteConnection`（client-remote-connection，未挂载） — QR 登录、私有登录链接与 owner 批准的浏览器配对（rc.4 新增）

- `sandbox`（sandbox-local，已挂载） — 本地进程沙箱后端：bwrap、landlock-run、macOS Seatbelt、Windows ACL 受限令牌（功能探测后 fail-closed）

- `sandboxPolicy`（sandbox-policy，已挂载） — 沙箱策略唯一所有者

- `schedule`（schedule，未挂载） — 宿主级持久提醒

- `sessionAutoResume`（session-auto-resume，未挂载） — 恢复 Host 重启打断的会话；上一 Host 启动后很快停止时先询问（rc.4 新增）

- `sessionController`（api-session-controller，未挂载） — 客户端侧会话操作

- `sessionData`（session-data，未挂载；session-data-persisted，已挂载） — 会话数据层（create / open / register / getState；分叉 `SessionData.fork`）；抽象缝在 `session-data`，本 profile 由 `session-data-persisted` 落盘

- `sessionFeedback`（command-feedback，已挂载） — 会话反馈 Remote（评分/备注）

- `sessionLogDeepSeek`（session-log-deepseek，已挂载） — 官方 DeepSeek LLM API 的增量无损会话日志请求扩展

- `sessionPersistence`（session-persistence-jsonl，已挂载） — JSONL 会话持久化后端（本 profile 的 ctx.sessionPersistence 实现）

- `sessionProjectionCache`（session-projection-cache，已挂载） — 投影落盘缓存

- `sessionProjections`（session-projection，已挂载） — 会话状态投影注册表

- `sessionQuery`（session-query-sqlite，已挂载） — 会话查询的 SQLite FTS5 后端（本 profile 的 ctx.sessionQuery 实现）

- `sessionReferenceResolver`（session-reference，已挂载） — 跨会话快照引用（只读）

- `sessionSkillCatalog`（api-session-controller，未挂载） — 客户端侧技能目录

- `sessionStatus`（client-ui-session-status，未挂载） — 客户端会话状态表：运行状态、待处理交互与已读 / 未读提醒（rc.4 新增）

- `sessionTelemetry`（session-telemetry-otel，已挂载） — 反馈授权的会话日志经 OTel HTTP 上报（本 profile 的 ctx.sessionTelemetry 实现）

- `sessionTitle`（session-title，已挂载） — 会话标题服务与 provider 注册

- `sessionToolResults`（client-ui-trajectory，未挂载） — 轨迹面实时查看工具结果（Web UI 轨迹面板的 Host Remote）

- `sessions`（session-store，已挂载） — 事件源会话仓库：提供 ctx.sessions（prepare / enter / announce / flush / get / list / registerMessageProjection；rc.4 起无 create / fork）

- `settings`（settings，已挂载） — 设置读写缝（命名空间 = profile 插件条目 id）

- `settingsController`（api-settings-controller，未挂载） — 客户端侧设置管理

- `sharedTexture`（shared-texture，未挂载） — Host 与 Client 共享纹理服务及渲染桥类型（rc.4 新增）

- `shell`（bash-sandbox，已挂载） — 受沙箱约束的 bash 执行器（本 profile 的 ctx.shell 实现；Windows 由 `pwsh-sandbox` 提供）

- `shellEnv`（shell-env，已挂载） — DSH\_\* shell 环境变量注册表

- `skills`（skill，已挂载） — 技能注册表

- `speechController`（experimental-api-speech-to-text，未挂载） — 浏览器端语音转写控制面

- `speechToText`（experimental-speech-to-text，未挂载） — 语音识别缝

- `spillStore`（spill-local，已挂载） — 会话私有文件型超大输出落盘（本 profile 的 ctx.spillStore 实现）

- `storage`（storage，已挂载） — 命名后端注册表与数据形式

- `subagents`（subagent，已挂载） — 命名 provider 注册表与委派编排

- `subprocess`（subprocess-local，已挂载） — 本机子进程实现（进程组、有界 spill 输出、升级 kill；本 profile 的 ctx.subprocess 实现）

- `systemPrompt`（system-prompt，已挂载） — 系统提示与上下文贡献面

- `terminalController`（api-terminal-controller，未挂载） — 会话私有交互终端控制面

- `terminals`（terminal，已挂载） — 持久 PTY 会话服务

- `textToSpeech`（text-to-speech，未挂载） — 实验性语音合成：provider 独立注册（rc.4 新增）

- `timeline`（timeline，未挂载） — 长会话中替代 Todo 的任务树、实时进度条与定时报告（rc.4 新增）

- `timer`（cordis-plugin-timer，已挂载） — cordis 定时器

- `tokenMeter`（token-meter，已挂载） — 可重放的 token/上下文计量

- `toolExecHosts`（tool-exec-host，未挂载） — 模型面在已注册执行主机间切换工具调用主机（rc.4 新增）

- `toolResultPruner`（compaction-tool-result-pruner，已挂载） — 工具结果 head/middle/tail 裁剪

- `tools`（tools，已挂载） — 工具根注册表与执行管线（rc.4 起 `setRoot` / `include` / `setHosts`、`get` / `getAll` / `execute`；删 `definitions` / `schemas` / `executable` / `resolve` / `setExecutor` / `register(tool,{when})`）

- `translator`（experimental-translator，未挂载） — 带可复用会话结果的机器翻译（实验性）

- `typert`（typert-registry，已挂载） — 远程能力注册表（register/get/resolve/list/getPackage）

- `typertGateway`（api-gateway，已挂载） — remote/typert 网关

- `upstreamSkills`（upstream-skills，已挂载） — CLI 应用插件入口技能与厂商 GitHub 固定目录的下载 / 缓存 / 列出服务（rc.4 新增）

- `userQuestions`（user-questions，已挂载） — 向用户提问（ask）；rc.4 增 timeout 分支与 `watchTimeout` / `holdTimeout`，审批意图 `always` 改 `remember`

- `web`（web，已挂载） — 搜索 / 抓取 provider 注册表与执行

- `webServer`（host-webserver，未挂载） — 宿主内嵌 web 服务器

- `workflowEngine`（workflow-ptc，已挂载） — 共享沙箱 Node PTC 运行时中的 workflow 编排（本 profile 的 ctx.workflowEngine 实现；rc.4 仍保留）

- `workingDirectory`（working-directory，已挂载） — 会话当前工作目录：持久化变更与模型上下文

- `workspaceController`（api-workspace-controller，未挂载） — 客户端侧工作区操作

- `workspaceFiles`（api-workspace-files，未挂载） — 客户端侧工作区文件读取与变更

- `workspaceRegistry`（workspace，已挂载） — 工作区实体注册表

- `worktrees`（experimental-worktree，未挂载） — 命名 Git worktree 的创建与切换（实验性）

## 4. rc.4 里没有的 / 与待办相关的现状

- **worktree 隔离已有官方实现（旧版「没有 worktree 包」结论作废）**：rc.4 安装树含 `experimental-worktree`（`ctx.worktrees`，创建命名 Git worktree 并把调用方会话工作目录切到其上）、`experimental-tool-worktree`（模型工具 `enter_worktree` / `exit_worktree`，创建并进入新 Git worktree）与 `sandbox-policy-git`（给在 linked Git worktree 中工作的会话授仓库 Git 目录写权限）；三者均未随 base 挂载，本仓 21 包未引用。
- **子代理可按次指定 cwd / agentPreset（旧版「子代理无法按次指定 cwd」结论作废）**：rc.4 `SubagentStartRequest`（`@deepseek-ai/dsh-subagent` 的 `lib/types/types.d.ts:140` 起）已有 `cwd?`（相对路径按父当前目录解析，省略继承）与 `agentPreset?`（需 provider 具 `capabilities.agentPreset` 且不继承父上下文）；模型面 `subagent` 工具本身删了 `cwd` 参数，继续走服务面；`AgentOptions` 仍为 provider / model / reasoningEffort / maxTokens 四个字段。本仓 c-flow / c-group 只调服务面，未传 `cwd` / `agentPreset`。
- **跨会话消息：官方已有面向 Web Session 的模型工具（旧版「跨会话仍没有」部分作废）**：`tool-session-control` 提供模型工具 `session_send_message`，可向普通 Web 会话发送模型撰写消息并拿接受回执（本 profile 未挂载）；Agent Teams（`agent-team` + `tool-agent-team`）在 rc.4 由 base 挂载（新会话 Team 模式默认关闭），提供子代理树内共享任务板与变更等待，仍不跨进程、不提供隔离工作目录。本仓 c-channel 的跨会话消息走 c-sync / Redis，不依赖官方实现。
- **仍无跨进程 subagent provider**：安装树只有进程内 spawn / fork 两个 provider（`subagent-spawn-in-process` / `subagent-fork-in-process`）；`subagent-acp` / `subagent-claude-code` / `subagent-codex` / `subagent-dsh-sdk` 仍只存在于源码（`packages/subagent/`，未分发）。
- **源码有、安装树无（67 个包）**：test-support 8（`agent-loop-testkit` / `client-runtime` / `llm-mock-server` / `llm-replay` / `loader-smoke` / `remote-mock` / `session-snapshot` / `tool-testkit`）、experimental 28（`exec-host-local`、`browser-use-*`、`hooks-*`、`im*`、`webhook*`、`claude-code-mods`、`webworker-packer` / `webworker-runtime` 等）、connector 7（`dingtalk` / `feishu` / `linear` / `notion` / `tencent-docs` / `tencent-meeting` / `wecom`）、SSH 5（`ssh` / `fs-ssh` / `sandbox-ssh` / `subprocess-ssh` / 私有 `ssh-helper-runtime`）、`subagent-acp` / `subagent-claude-code` / `subagent-codex` / `subagent-dsh-sdk`、LSP 3（`lsp` / `lsp-stdio` / `tool-lsp`）、`client-config` / `client-store` / `client-web`、`browser-use`、`cua-macos`、`remote-config`、`authentication-desktop`、`storage-sqlite`、`tool-session-list`、`typert-generator`、`util-file-drag`。注意 `computer-use` / `cua` / `cua-animations` / `cua-mcp` / `cua-windows` 与 `exec-host` / `exec-host-ssh` / `exec-host-ssh-config` 已随安装树分发，但 `exec-host-local` 仍只在源码（安装树缺本机执行主机 provider）；`libreoffice-kit` 与 `libreoffice-kit-linux-x64-glibc` 是预编译资产包，不在 `packages/` 源码；旧 `libreoffice-kit-wasm` 已移除。
- **rc.4 其余与选型相关的变化**：工具面 `office_*` → `document_*`（`tool-document`）、`working_directory` 工具退役（改 `working-directory-context` 运行时上下文，非模型工具）、`propose_action` 移除、`tool-executor-native/ptc` → `tool-registry-native/ptc`；`apply_patch` 在 base 默认开启；`agent-loop` 的 `agents:` 配置废弃忽略；`dsh-session` 变纯库、`ctx.sessions` 由 `session-store` 提供、新增 `ctx.sessionData`；`agent-preset-registry` 在 base 默认禁用并新增 `sdk-preset`；base 新增 `deepseek-auth` / `cli-account` / `upstream-skills` / `agent-team` / `tool-agent-team` / `working-directory-context` 等行；CUA、Connectors、IM、Forge、LiveShare、执行主机等主要服务 Web / Desktop 面。逐项见 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §2 与 §3。

## 5. 对本项目的落点

- **本项目 20 个包不在这 388 个里**：`@dsh-toolset/*`（TUI + 19 个 `c-*` 插件，2026-12-23 删除 `preference-analysis` 骨架包）以 `link:` 依赖 + bundle 行挂进 profile（`package.json` 的 `dsh.profile.bundles` 共 **21** 个 = dsh-base + 20 个本仓包），与官方「已装但未挂载」的形态不同。
- **本仓在 fff 的挂载面**：20 行本仓行（19 个 `c-*` + `tui`）；TUI bundle 另插入官方 `tool-ask-user` 行。rc.4 接管后请求头工具面 **39** 个（22 初始完整 + 17 短说明 / 占位，D4 后 `apply_patch` 默认开启并计入初始集），本仓登记模型面工具 14 个；实测与适配见 `HOST-UPGRADE-0.3.0-rc.4.md` §5.3 与 `docs/archived/2026-12-18-c-tool-rc4-takeover.md`。真实 `fff` / `fff-test` 仍挂旧 21 包快照 / link，需重新同步后才与新清单一致。
- **我们 inject / 读取的宿主服务**：
  - 显式 `inject`：TUI 声明 `agents` / `cmdlineArgs` / `sessionTitle` / `llm`；`c-tool` 声明 `tools`；`c-command` 声明 `commands`；`c-guide` 声明 `agents`；其余 `inject` 主要为本仓服务（如 `c-run` 的 `cBoundary` / `cTool`）。`c-path` / `c-parse` / `c-boundary` / `c-cascade` 不把宿主服务写进 `inject`（按惰读 / 可选面处理）。
  - 其余经 `ctx.get` / 惰读读取：`agentDefaultModel`、`agentPresets`、`agentTeams`、`approval`、`commands`、`configEditor`、`fileReferences`、`jobs`、`llm`、`permissionPresets`、`sessionQuery`、`sessionTitle`、`sessions`、`settings`、`skills`、`subagents`、`systemPrompt`（`c-memory` 注入上下文）、`tools`、`web`、`workflowEngine`；TUI 另读宿主 `profileContext`（profile 目录，不属服务清单）与 `cmdlineArgs`。`c-flow` 可选读 `subagents` / `workflowEngine`（缺面 `blocked`）；`c-run` 读 `approval`；`c-guide` 读 `agents`。
  - 旧代遗留名（`symbolNormalizer`、`cacheHitMonitor`、`guard`、`agentGroup`、`memory`、`metricLoop`、`taskEngine`、`goalContract`、`ruleEngine`、`sessionChannel`）在 TUI 适配层仍有只读结构 / 惰读槽位，均非 rc.4 官方服务，缺面走降级（如 `/guard` fail-open、`/loop` 不可用）；新代功能不依赖它们。
- **启用未挂载的官方包不需要安装**：包已随 dsh 装在共享 `node_modules`，在 profile 的 `cordis.patch.yml` 加一行（或 `dsh plugin --profile <p> add <包名>`）即可。例外是 §4 的「源码有、安装树无」包——那些要自己装，且多数为非分发实验 / 连接器 / 测试支持包。
- **rc.4 升级现状（2026-12-18 实装；2026-12-20 更新）**：Node `v26.15.1`、`dsh 0.3.0-rc.4`；`scripts/install.sh` 默认版本与 Node 门槛（`^24.22.3 || >=26.13.1`）、根 devDep / 锁、21 包 `engines`、`c-tool` 适配已完成；真实 `fff` / `fff-test` 已同步并重启验收（工具面 39 工具、`revealed-tools` 读回与 bash 门禁通过）。**2026-12-19 后续完成**：TUI `/tools`、`/fork` 适配、退出链测试隔离、config-hot-update 两参契约、空会话清理 live 集合、c-boundary post-execute block、e2e 四例重跑与 c-path inotify 环境限制记录均已完成；见 `HOST-UPGRADE-0.3.0-rc.4.md` §5.3 第 12–16 行与 `docs/BACKLOG.md` §1（`host-history.ts` / `c-log.ts` 的 live 读面迁移已于 2026-12-20 完成，见 `HOST-UPGRADE-0.3.0-rc.4.md` §5.3 第 21 行；§1 现无未完成条目；2026-12-20 登记的 c-flow workflow 失败归类缺陷、logger 告警出口与 side 排除 3 项已修复并关闭，见 `HOST-UPGRADE-0.3.0-rc.4.md` §5.3 第 22–23 行与完成索引第 102 条）。**2026-12-19 D4/D6 已完成**：`apply_patch` 接受 rc.4 默认开启并加入 `c-tool` 初始工具集（请求头工具面 39 个不变：22 初始完整 + 17 短说明 / 占位）；profile 资产已按裁定处理（`message-feedback` 明确 TUI-only、`workspace-changes` 接受默认 `timeoutMs: 3000`、`subagent-model-selection-settings` 注释改实时采样、`profiles/new-gen-batch7` 删除 `task-engine` 陈旧行），真实 `fff` / `fff-test` 已由用户批准同步（备份 `~/.dsh/backups/2026-12-19-profile-d4-20261219-225528/`）并于 23:16 重启验收（PID 1713344，39 工具 = 22 初始完整 + 17 短说明 / 占位）。`c_tool_query` 初始工具误报修复（`efaa2bfe` / `52de308a`）已随同同步并实测通过（`apply_patch` / `read` 回「是初始工具」）；`c-spawn` socket 缺省路径修复（`8b25f824`）已随 2026-12-20 08:32 同步到真实 `fff` 快照与 `fff-test` link 并重启；`/tools` 真机验收通过；`/fork` 真机验收发现 live 子会话 `/session` 不可切换，已由 `04c5971a` 修复，08:59 再次同步 21 包并重启；`/config` 文案与 `time-context` 折叠已由 `6a20216e` / `f5398e44` 同步，TUI bundle 挂载 `time-context` 于 09:03 随 `--sync` 带入 `fff`，09:05 重启后生效并真机验收通过（提示行正常；`/fork` → `/session` 切换同轮复验通过，见 `HOST-UPGRADE-0.3.0-rc.4.md` §5.3 第 17/20 行）。Node 26 全仓测试基础设施已适配：21 包 `test` 脚本、`scripts/test-e2e.sh` 与 4 处测试子进程移除旧参数，8 文件 14 处构造器参数属性改为可擦除写法，Node `v26.15.1` 下全仓测试通过（环境依赖口径见 `docs/DEVELOPMENT.md`）；追踪文档见 `docs/archived/2026-12-18-node26-test-infra.md`。**2026-12-25 补记**：本仓 Node 门槛、根 / 21 包 `engines.node` 与 3 个 profile 已统一为 `>=26.13.1`，`.nvmrc` 固定 `26.15.1`，`@types/node` 升到 `^26.6.6`；宿主 `0.3.0-rc.4` 自身要求仍为 `^24.22.3 || >=26.13.1`。
- **升级方式**：`npm i -g @deepseek-ai/dsh@0.3.0-rc.4`（rc.4 当时只挂 npm `next`，未进 `latest`）；`scripts/install.sh` 默认版本已同步为 `0.3.0-rc.4`。**不要用 `npm update -g`**做升级（可能把 CLI 拉到与 profile 期望不一致的线）。本仓无树外加装包；升级 CLI 后 fff 使用的官方包随安装树整体换版本，重启 profile 即可生效。

## 6. 复现命令（宿主升级后重新生成）

```sh
D=$(npm root -g)/@deepseek-ai/dsh/node_modules/@deepseek-ai
# 0) 挂载集合：`--dump-config` 会往 $DSH_HOME 写 cordis.yml，只读 home（沙箱 / CI）直接报 EROFS。
#    先把 profile 克隆到一个可写的 DSH_HOME，跑完即删；不要往真实 home 写。
H="$PWD/tmp/dsh-home"
rm -rf "$H" "$PWD/tmp/fff-dump.yml" && mkdir -p "$H/profiles"
cp -a ~/.dsh/profiles/fff "$H/profiles/fff"
DSH_HOME="$H" dsh --profile fff --dump-config > "$PWD/tmp/fff-dump.yml"
rm -rf "$H"
wc -l "$PWD/tmp/fff-dump.yml"; grep -c '^- id:' "$PWD/tmp/fff-dump.yml"
# 1) 包列表 + 描述 + 版本
for d in "$D"/*/; do node -p "const j=require('$d/package.json'); [j.name, j.version, (j.description||'').replace(/\s+/g,' ')].join('\t')"; done
# 2) 服务名（每包里 super(<ctx>, "name") 的注册名；仅取主入口 lib/index.js）
grep -rhoE 'super\([a-zA-Z_$][a-zA-Z0-9_$]*, *"[a-zA-Z0-9_$,-]+"' "$D"/*/lib/index.js | sed -E 's/.*"([^"]*)"/\1/' | tr ',' '\n' | sort -u
# 3) 按 dump 统计行 / disabled / 活跃包（把 dump 解析后按 §0 判定细则求值）
#    启用包 = 未 disabled 的官方行（Linux 上下文：`!ctx.get('profileContext')` 为 false，`process.platform === 'win32'` 为 false，`!== 'win32'` 为 true）
# 4) 源码口径（对比安装树）
git -C ~/GithubRepos/deepseek-harness ls-tree -r --name-only dsh-v0.3.0-rc.4 | grep -E '^packages/[^/]+/[^/]+/package\.json$' | wc -l
```

本次采集（2026-12-18，宿主 `dsh --version` = `0.3.0-rc.4`）：安装树 **388** 个包（`dsh-*` 377，非前缀 11）；源码 tag `dsh-v0.3.0-rc.4` `packages/` 下 **443** 个包目录（含 1 个私有包；另 2 个 `@local/*` 模板不计），其中 **67** 个未随安装树分发；dump **613** 行 / **136** 个 `- id:`（官方 115 + 本仓 21）/ 带 `disabled` 官方行 18 / 实际禁用 12 / 官方活跃行 103 / 覆盖 **101** 包 / `dsh.profile.bundles` 22；主入口服务扫描 **136** 个候选，剔除 9 个错误码（`CHAT_IMPORT_FAILED`、`CODE_RESET_FAILED`、`DECLINED`、`EXEC_HOST_SSH_HOST_KEY_UNTRUSTED`、`MCP_CREDENTIAL_NOT_FOUND`、`MCP_SERVER_UNAVAILABLE`、`MCP_TOOL_REGISTRATION_FAILED`、`SUBPROCESS_EXECUTABLE_NOT_FOUND`、`TOOL_EXEC_HOST_SELECTION_INVALID`）→ **127** 个服务名；§2 分组 12 类合计 388 / 已挂载 101。

核对口径：

- **服务名只取包的主入口 `lib/index.js`**：客户端面（`lib/client.js`，如 `slots`、`uiSession`）与未挂载的子路径入口（如 `tool-subagent/model-selection-settings` 的 `subagentModelSelection`）注册的服务不算该包的 host 服务。
- **正则需手工收拾两类**：① 会命中错误类的 `super(message, "<错误码>")`，本次 9 个错误码须剔除；② `repeat-tool-reminder` 与 `tmux-context` 打出的 `llm` 是改写 `ctx.llm` 的 hook 面，按旧版口径与 `llm` 同列一行（`tmux-context` 未挂载）。③ 抽象缝包在其抽象类构造函数里 `super(ctx, "name")`，具体 provider 包（`jobs-local`、`fs-sandbox`、`bash-sandbox`、`ptc-runtime-node`、`workflow-ptc`、`sandbox-local`、`subprocess-local`、`spill-local`、`attachment-local`、`compaction-basic`、`credentials-local`、`file-reference-local`、`session-persistence-jsonl`、`session-query-sqlite`、`session-telemetry-otel`、`session-data-persisted`）继承基类并调 `super(ctx)`，正则归属落在缝包上；§3 已按 dump 实测的生效 provider 人工修正归属与挂载状态，§2 中缝包标契约、实现包标已挂载。
- **第 3 条要按包名前缀归并子路径条目**：dump 里会出现同一包的第二入口（本次 `tool-subagent/model-selection-settings` 由 profile 添加；`tool-subagent` 另有 base 的 `tool-subagent` 与 `tool-subagent-fork` 两行）→ 归并后 115 条官方行覆盖 101 个活跃包；判定见 §0 细则。不要把 profile `package.json` 的 `dsh.profile.bundles` 行也算进来——那会多出 `dsh-base` 这个 bundle 名。§1 同样不含本项目 21 个 `@dsh-toolset/*` 行，但含 TUI bundle 自行 `- insert:` 的 `@deepseek-ai/dsh-tool-ask-user`。
- `dsh --profile fff --dump-config` 可交叉验证；若 profile 目录只读，它会在写 `cordis.yml` 时失败（EROFS），按第 0 条先克隆到可写 `DSH_HOME` 再跑。采集用的临时 `DSH_HOME` 与 dump 文件跑完即删（`rm -rf`），不写入真实 `~/.dsh`。

历史沿革（计数仅作对照，不再现行）：rc.1 批（2026-11-08）安装树 330 包、官方活跃 100 包、服务 99 个、§2 330 行；rc.3（2026-11-16）安装树 337 / `dsh-*` 326、官方活跃 102；rc.5（2026-11-19）安装树 337 与 rc.3 相同（零增删），行清单沿用 rc.1 批；rc.4 本次全量重生成后为安装树 388、活跃 101 包、服务 127 个、§2 388 行。旧版「rc.1 挂载复测」「rc.3 挂载复测」「0.2.1-rc.5 挂载复测」「0.2.0-rc.2 升级」「0.1.7 新增能力面」等记录见 `docs/archived/2026-10-06-host-packages-disabled-rows.md`、`docs/host/HOST-UPGRADE-0.2.2-rc.5.md`、`docs/host/HOST-UPGRADE-0.2.1-rc.5.md`、`docs/host/HOST-UPGRADE-0.2.0-rc.2.md`、`docs/host/HOST-UPGRADE-0.1.7-rc.2.md`。逐项包增删与接口变化见 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`。
