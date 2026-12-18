# 可用官方包清单（DSH 0.2.2-rc.5 安装树口径；2026-11-19 实装升级，rc.4 / rc.5 包零增删、计数沿用 rc.3 实测；2026-12-18 已实装 0.3.0-rc.4，见下「0.3.0-rc.4 实装注记」；§1/§2 行清单以 rc.1 批次为主体、新增包待按 §6 全量重排）

> 职责：宿主官方包与服务字典（由已安装 dsh 生成）
> 不负责：接口怎么用（见 `docs/host/DSH-CTX-API.md`）
> 过期条件：**升宿主后必须重新生成**

> **0.3.0-rc.4 实装注记（2026-12-18）**：本机已装 `dsh 0.3.0-rc.4`（Node `v26.15.1`）；安装树 `$(npm root -g)/@deepseek-ai/dsh/node_modules/@deepseek-ai` 下共 **388** 个包（其中 `dsh-*` **377** 个；源码 tag 包目录 443）。真实 `fff` / `fff-test` 已同步新包并在 15:54 重启验收（工具面 39 工具接管正常）。本文 §1 / §2 的行清单与计数仍为 `0.2.2-rc.5` / rc.1 口径，**全量重生成待办**；请不要把旧计数当作 rc.4 实测。

> 来源：本地安装的官方 deepseek-harness（全局 dsh `0.2.1-rc.2`（2026-10-21 升级），`$(npm root -g)/@deepseek-ai/dsh/node_modules/@deepseek-ai/`，下文称**安装树口径**）；源码 clone（`~/GithubRepos/deepseek-harness`）已 checkout 到 tag `dsh-v0.2.1-rc.3`。**0.2.1-rc.3 增量**（2026-10-27 复核）：
> 包目录 342 → 343，仅新增 web 专用 `@deepseek-ai/dsh-client-ui-entry-customization`；其余包只有版本号变化，接口面与 `dsh-base` patch 无变更（详见 `HOST-UPGRADE-0.2.1-rc.3.md`）。本文件的包计数仍为 rc.2 安装树实测，升级本机后重生成。
> **0.2.1-rc.5 增量**（2026-11-04 复核）：包目录 **343 → 343**（无增删），非 manifest 变更只落在 web 客户端与 ACP / MCP 的 stdout 纪律；工具面 / 事件 / 服务面 / `dsh-base` patch 与官方配置 schema **零变更**，本文件的行清单与分类无需改动（详见 `HOST-UPGRADE-0.2.1-rc.5.md`）。
> **0.2.2-rc.1 增量**（2026-11-07 复核，源码口径）：源码 tag `dsh-v0.2.2-rc.1`，包目录 **343 → 372**（+30 / −1，清单见 `HOST-UPGRADE-0.2.2-rc.1.md` §10）。接口面**有实质变更**：工具执行器拆成 `tool-executor-native` / `tool-executor-ptc`（`tools` 行删除 `mode` / `maxParallelSubCalls`）、`agent/request` 弃用且新增 `Agent.model`、`sessionProjections.stateOf` / `cachedSnapshot` 弃用、`fs-observation-policy` 在 base 改 `disabled: true` 并新增 `apply_patch`。（2026-11-08 本机安装树已升到 rc.1，计数与行清单已重生成；服务字典与复现命令见 §3 / §6。逐项见 `HOST-UPGRADE-0.2.2-rc.1.md`）。
> **0.2.2-rc.3 增量**（2026-11-15 复核，源码口径）：源码 tag `dsh-v0.2.2-rc.3`，包目录 **372 → 374**（+11 / −9；新增 `client/ui-account-notifications`、`client/ui-agent-team`、`document/office-kit`、`document/tool-office`、`experimental/deepseek-chat-import`、`experimental/terminal-panel`、`mcp/mcp-manager`、`team/agent-team`、`team/tool-agent-team`、`util/error`、`util/ripgrep`；移除 `api/account-controller`、`credentials/deepseek-account-platform`、`document/office-to-pdf`、`experimental/agent-team`、`experimental/agent-team-profile`、`experimental/client-ui-agent-team`、`experimental/tool-agent-team`、`web/web-search-exa`、`web/web-search-perplexity`）。接口面变更：事件 +11 无删除、工具面新增 `wait_agent` / `office_*` / `user_terminal_*`、`dsh-base` 出厂 `interrupt_agent` 关闭、`ToolGuard` 可带 `info` 身份、`Session.append` 增数组重载、`subagents` 服务再删 `waitForChildren` / `listChildren` / `drainChildren` / `interruptByParent` / `list`。**2026-11-16 已实装 rc.3**（用户执行 install.sh；宿主 `dsh --version` = `0.2.2-rc.3`）：本节计数按 rc.3 安装树与 dump 刷新（安装树 337 / 326、dump 883 行 / 152 个 `- id:` / 官方 110 / 本仓 42、官方活跃 **102**，见「rc.3 挂载复测」）；§1/§2 行清单仍以 rc.1 批为主体（2026-11-08 重生成，330 行），新增包已补行，全量重排按 §6。逐项见 `HOST-UPGRADE-0.2.2-rc.3.md`。
> **0.2.2-rc.5 增量**（2026-11-19 复核，源码口径）：源码 tag `dsh-v0.2.2-rc.4` / `rc.5`，包目录 **374 → 374（零增删）**（含 package.json 的目录全量对比一致）；接口面**无结构性变更**——事件面无新增词汇、工具面无新增 / 删除 / 改名、服务面仅 `ctx.web` 选择语义变更（`WebSearchRequest` 新增可选 `llmProvider`，未配置时按模型请求路由选 provider）、`llm-deepseek` 内容安全审查 `safetyCheck` 开关 + refusal 处理。本仓 41 包无代码改动需求（详见 `HOST-UPGRADE-0.2.2-rc.5.md`）。**2026-11-19 抬版并实装 rc.5**（用户执行 install.sh；`dsh --version` = `0.2.2-rc.5`，实测见 `HOST-UPGRADE-0.2.2-rc.5.md` §5）：rc.5 安装树 337 包与 rc.3 相同（零增删），本文件计数沿用 rc.3 实测；§1/§2 行清单全量重排仍待 §6。
> 用途：与 `docs/host/DSH-CTX-API.md` 配套——该文件记「接口怎么用」，本文件记「有哪些包、每个包提供什么服务」；供 dsh-toolset 各插件选型与集成对齐。
> 版本口径：**以 `0.2.2-rc.5` 实际随包分发的安装树为准（2026-11-19 实装；rc.3 → rc.5 包零增删）**——源码 tag 口径 **374** 个包目录（rc.1 → rc.3 新增 11 / 移除 9，清单见 `HOST-UPGRADE-0.2.2-rc.3.md` §2 与 §10）；安装树 `$(npm root -g)/@deepseek-ai/dsh/node_modules/@deepseek-ai` 下共 **337** 个包（其中 `dsh-*` **326** 个；2026-11-16 复测，rc.1 为 330 / 319）。描述取自各包 `package.json`，服务名可由安装树主入口复算，**挂载集合由 `dsh --profile fff --dump-config` 实测**（见文末复现命令）。**§1 计数已按 rc.3 dump 刷新**（rc.5 复核未变）；**§2 行清单以 rc.1 批次为主体**（2026-11-08 重生成 330 行），新增包已补行，全量重排待 §6。
> rc.1 挂载复测（2026-11-08，旧代 39 包时期，隔离 `DSH_HOME` 克隆 profile 后实测）：`dsh --profile fff --dump-config` 输出 **845** 行、**147** 个 `- id:` 行，其中无条件 `disabled: true` **8** 条、条件式 `disabled: !!js` **8** 条、`@dsh-toolset/*` 行 **39** 条 → 官方活跃项 **101** 条、覆盖 **100** 个包（rc.5 时为 100）；profile 的 `dsh.profile.bundles` 为 **39** 个（dsh-base + 38 个 `@dsh-toolset/*`）；`session-title-all-prompts-llm` 已随 rc.1 分发，仍 `disabled: true`。
>
> rc.3 挂载复测（2026-11-16，实机 fff profile，旧代 41 包时期）：`dsh --profile fff --dump-config` 输出 **883** 行、**152** 个 `- id:` 行——官方（`@deepseek-ai/*`）**110** 条、本仓（`@dsh-toolset/*`）**42** 条；无条件 `disabled: true` **8** 条（全为官方行：tool-plugin-manager / session-title-llm / deepseek-account / fs-observation-policy / plan-mode / tool-executor-ptc / llm-deepseek-account / session-title-all-prompts-llm）、条件式 `disabled: !!js` **8** 条 → 官方活跃项 **102** 条；profile `dsh.profile.bundles` = **42** 个（dsh-base + 41 个 `@dsh-toolset/*`）。另：dump 首行 `patch: entry "ponytail" not found`（fff patch 仍带指向已移除 `ponytail` 的条目，install.sh 保留既有 patch 所致，不致命）。
> 0.2.1-rc.5 挂载复测（2026-11-04，旧代 34 包时期）：`dsh --profile fff --dump-config` 输出 848 行、142 个 `- id:` 行，其中无条件 `disabled: true` 6 条、条件式 `disabled: !!js` 5 条、`@dsh-toolset/*` 行 34 条 → 官方活跃包 **100** 个，与 §1 的 100 项同量；`session-title-all-prompts-llm` 仍为树外加装（disabled）。
> 采集时间：**2026-10-21**（宿主 `dsh --version` = `0.2.1-rc.2`；随包分发 306 包、fff 活跃挂载 100 个名字项（`--dump-config` 排除无条件 `disabled: true` 后），另树外加装 `session-title-all-prompts-llm`（disabled），其中 92 个计入 §1、1 个是 TUI 自插的 `tool-ask-user`。△ 该名字项计数**含被 `disabled` 关掉的行**，按 §0 判定细则修正后见 §1 与 §6）。接口与包增删的逐项对照：本次见同目录 `docs/host/HOST-UPGRADE-0.2.0-rc.2.md`，上一次见 `docs/host/HOST-UPGRADE-0.1.7-rc.2.md`。
> 与上一版清单（`0.1.5-rc.3`）的差异（历史记录，0.1.5-rc.3 → 0.1.7-rc.2 当时）：随包分发包 240 → 283、fff 已挂载 82 → 91；分类结构沿用旧版，逐行按新数据重写。
> 与 `0.1.7-rc.2` 的差异（2026-10-02 实测）：源码包 321 → 325（public 312 → 316），新增 4 个——`otel`、`client-product-analytics`、`client-ui-settings-session-log`、`experimental-schedule-bundle`，无删除 / 改名 / 移目录；随包分发 283 → 288（多出的第 5 个是转为分发的 `host-product-telemetry-otel`）；fff 挂载 91 → 92（`dsh-base` 新增 `otel` 行）；服务面 +2、工具面与事件面零增删、会话格式仍 V4，**本仓 17 包无需改代码**。

## 0. 怎么读这份清单

- 每行格式：`包名`（`ctx.<服务名>`，已挂载） — 官方一句话定位（中文改写）。
- **`（ctx.x）` 表示该包注册了这个 host 服务**，是我们插件 `inject` 的对象；没有的包是工具/后端/客户端资产，通过别的服务被消费。
- **`已挂载`** 指 `fff` profile 启动时会加载它（等价于 `dsh-base` bundle 行 + profile 用户 patch 行）；未标记的包虽已随 dsh 安装、但该 profile 不加载。
- **`已挂载` 的判定细则（2026-10-06 补）**：组合树里**行在位还不够**——该行必须**未被 `disabled` 关掉**才计入。无条件 `disabled: true` 的行（当前：`tool-ralph`、`skill-badge`）**不算已挂载**，§2 里以「（未启用：`dsh-base` 行 `disabled: true`）」标注；条件式 `disabled: !!js <表达式>` 按 profile 上下文求值（先例 `hmr`：`!ctx.get("profileContext")` → profile 运行下为**启用**，仍算已挂载）。修正依据：`dsh-base/cordis.patch.yml`（全局安装树 `0.2.0-rc.2`）逐行核对 + `--dump-config` 组合树，见 `docs/archived/2026-10-06-host-packages-disabled-rows.md`。
- **`树外加装`** 指该包未随 dsh 分发，由 `fff` profile 自行安装（`dsh plugin add` 或 profile 的 `package.json` + `pnpm install`，落到 profile 的 `node_modules`）并在 profile 的 `cordis.patch.yml` 挂载；**rc.1 起没有这类包**——旧的 `session-title-all-prompts-llm` 已随 dsh 分发（profile 里仍 `disabled: true`，其 provider 由本仓 `session-title-cutoff` 接管）。
- **挂载面扩张的排除口径（2026-10-02 用户裁定）**：客户端 UI（`dsh-client*`）、Web 类（`host-webserver` / `web-frontend` / `web-app`）、运维面（`plugin-manager` / `config-editor` / `hmr`）、实验编排（`experimental-*`）、preset 家族、会话格式迁移库（`session-format*`）、API 控制面（`api-*`）、`win32-process` / `schedule` / `time-context`；另本次补充排除替代 app 入口（`acp` / `acp-app` / `headless` / `sdk-*`）、Web/Desktop 面（`host-directory-picker-auto` / `host-open-in-app` / `host-plugin-inventory` / `host-product-telemetry-otel` / `session-log-export`）与 cordis 开发者面（`cordis-client-runner` / `cordis-host-runner` / `tool-cordis`）。**缝包（如 `fs` / `shell` / `subprocess` / `sandbox` / `spill` / `attachment` / `session-query` / `session-persistence`）不挂**：它们虽是合法插件，但任何官方组合都没把它们选作行，且会与已挂的持有行重复注册同名服务。候选池推导与第二批选题见 `docs/archived/2026-10-02-profile-mount-expansion.md`。
- **`agent-preset` 家族未挂载是设计结果，不是缺配置**：官方只让 Web 面（`web-app` bundle）禁用 base 的 agent 面行并挂 preset registry，TUI 这类单组合面保持 base 的进程级 agent 组合（`packages/bundle/web-app/cordis.patch.yml` 的 "for the TUI, which is single-session and composes its agent process-wide" 注释、`packages/client/ui-user-questions/README.md` 的 "the TUI composition, which has no presets"）。依据、验证与版本断层见 `docs/host/AGENT-COMPOSITION.md`；要改 agent 面请落 profile 用户 patch。
- **包名省略 `@deepseek-ai/dsh-` 前缀与作用域**。少数包本就不带该前缀：`cordis` / `cordis-plugin-*` / `cosmokit` / `schemastery` 来自 vendored cordis 生态，`libreoffice-kit*` / `node-addon-system*` 是预编译资产包——rc.1 安装树下共 **11** 个这类包（其余 319 个都是 `dsh-*`），`web-frontend` 已改以 `dsh-web-frontend` 分发（构建产物），行内已注明 vendor / 构建产物。
- **归类与计数口径**：分组沿用旧版 12 个分类，按宿主源码目录（`packages/` 下路径）归口，少数跨面包沿用旧版口径（`command-*` 归「技能 / 命令 / Web / 集成」；编排类 `tool-*`（goal / jobs / subagent / workflow / agent-team）归「agent 与编排」；`client-*` 全部归「客户端 UI」；`util-*` 与 vendor 归「插件 / 启动 / 基础设施」）；`experimental-` 前缀包剥掉前缀后按同一规则落位。
- **小计自洽性**：各分类包数之和 = **330**（= rc.1 安装树实测 330）；各分类「已挂载」之和 = **100**（2026-11-08 按 §0 判定细则逐行重算：147 个 `- id:` 行 − 本仓 `@dsh-toolset/*` 39 条 − 无条件 `disabled: true` 8 条 = 官方活跃项 101 条 / 100 个包；旧版 99 / 100 的差异来自历史修正与树外安装包，本轮全部按 dump 重算）。该包已随 rc.1 分发（旧版记为树外加装），仍 `disabled: true`，故不计入已挂载。

## 1. 现成可用（fff 已挂载，100 个，2026-11-08 rc.1 按 §0 判定细则实测）

```
agent agent-default-model agent-instructions agent-loop api-gateway api-remote-access attachment-local authorization bash-sandbox command-compact
command-feedback command-goal commands compaction-basic compaction-image-offload compaction-tool-result-pruner config-editor cordis-plugin-timer credentials-local deepseek-llm-api-extensions
file-reference-local fs-sandbox goal goal-round-driver hmr jobs-local llm llm-deepseek-api-key llm-pi-ai llm-retry
mcp-resources message-feedback otel permission-presets plan-mode plugin-manager plugin-package-inventory-deepseek ptc-runtime-node pwsh-sandbox repeat-tool-reminder
sandbox-local sandbox-policy session session-checkpoint-policy session-log-deepseek session-persistence-jsonl session-projection session-projection-cache session-query-sqlite session-reference
session-stats session-telemetry-otel session-title session-turn-outline settings shell-env skill skill-filesystem spill-local spill-policy
storage storage-domain storage-json subagent subagent-fork-in-process subagent-spawn-in-process subprocess-local system-prompt terminal terminal-bash
token-meter tool-ask-user tool-bash tool-call-timeout-policy tool-executor-native tool-fs tool-fs-search tool-goal tool-jobs tool-pwsh
tool-skill tool-subagent tool-subagent-control tool-todo tool-web tool-workflow tool-working-directory tools typert-loader typert-registry
user-approval user-questions web web-deepseek-api web-fetch-http web-search-deepseek workflow-ptc working-directory workspace workspace-changes
```

其中 **100 个**全部随 dsh 分发（在 §2 之内），没有树外加装在用：`session-title-all-prompts-llm` 已 `disabled: true`，其 provider 由本仓 `session-title-cutoff` 接管（包仍随 profile 安装，见 §2「会话 / 上下文 / 存储」）。上表不含本项目 38 个 `@dsh-toolset/*` 包与 TUI bundle 自行 `- insert:` 的 `tool-ask-user`（后者在 `--dump-config` 里也出现；口径见 §6）。2026-11-08 实测：147 个 `- id:` 行 = 官方 108 + 本仓 39，其中无条件 `disabled: true` 8 条不计入 → 官方活跃项 101 条、覆盖 **100** 个包（`tool-subagent-control` 一个包两行）。

> 2026-10-02 已升级到 `0.2.0-rc.2` 并实测：比 0.1.7 多出的正是 `otel`（`dsh-base` 新增 `- id: otel`，服务 `ctx.otel`），其余 91 个逐项不变。
> 同日挂载面扩张（`~/.dsh/profiles/fff/cordis.patch.yml` 追加一个 `- insert:` 块）再 +10 个：`session-stats` / `session-turn-outline` / `session-reference` / `message-feedback` / `workspace-changes` / `file-reference-local` / `terminal` / `terminal-bash` / `invariants` / `workspace`（全部为投影 / 服务 / 事件面扩展，不改模型工具面；健康检查：dump 124 行、0 条 `patch: entry` 告警）。**注（2026-10-04 更正）**：当时「PTY 真机启动无激活告警」是**假通过**——`message-feedback` 的 `Config.maxNoteBytes` 自 0.1.7-rc.2 起即 `.required()`，缺 `config` 必报 `1 entry did not activate`；该行现补 `config: maxNoteBytes: 8192`（对齐上游 `dsh-web-app` 同款行），隔离 `DSH_HOME` 克隆真机 A/B 已复现并确认修复（A：告警 1 条；B：0 条）。该服务当前无消费者（Web bundle 的浏览器对话框才用它），本仓 TUI-only 下按「尽量挂」保留。

## 2. 全部分组清单（330 个；rc.1 安装树实测）

### agent 与编排（28，已挂载 17）

- `experimental-ralph-bundle` — 用全新 agent 执行明确请求的重复工作（experimental）

- `experimental-session-search` — 给 agent 工具以搜索并读取工作区内早期会话（experimental）

- `agent`（`ctx.agents`，已挂载） — agent 接口与注册表：`ctx.agents`（create/resume/register/get/list/roots、initiator 作用域、agent/created 等事件词汇）；`CreateAgentOptions.meta.cwd` 是唯一能指定会话工作目录的公开参数

- `agent-default-model`（`ctx.agentDefaultModel`，已挂载） — `ctx.agentDefaultModel`：各 agent 入口共享的默认模型选择（currentSelection/saveSelection）

- `agent-instructions`（已挂载） — 工作区上下文加载器：读取 AGENTS.md / CLAUDE.md 指令文件注入提示

- `agent-loop`（`ctx.agentLoop`，已挂载） — `ctx.agentLoop`：具体的 agent 回合驱动（create/createAgent/resume），cwd 经 `meta` 直吃

- `agent-preset` — 声明式 preset 的声明侧：在 Cordis YAML 里描述一个 agent 能力组合（取代 0.1.5 的目录式 roster）

- `agent-preset-registry`（`ctx.agentPresets`） — `ctx.agentPresets`：声明式 agent preset 注册表 + 落当前 profile 用户 patch 的编辑面；服务名沿用旧 `agent-presets`，本 profile 不挂载（TUI 走 profile 全局组合，见 §0）

- `agent-tool-presentation` — agent 面工具呈现选择器：把一个 agent 的工具组合成 PTC / native / 两者（presentAs）

- `persona` — 组合声明的部署人格（persona）提示段

- `goal`（`ctx.goals`，已挂载） — `ctx.goals`：同会话目标状态与生命周期（create/edit/pause/resume/complete/block/clear/disarm），事件源

- `goal-round-driver`（已挂载） — 目标轮次驱动：带竞态护栏的自主续跑（一轮一拍）

- `jobs`（`ctx.jobs`） — `ctx.jobs`：后台作业注册表（start/list/get/read/kill/wait、`jobs.events.subscribe`），跨 agent 共享 id、owner 隔离；0.1.7 起 caller 是会话 id 字符串

- `jobs-local`（已挂载） — jobs 缝的进程内实现（作业留在宿主进程）

- `plan-mode`（`ctx.planMode`，已挂载） — `ctx.planMode`：按 agent 记录的 plan 模式（get/set）+ 用户复核的退出流程，落会话日志

- `subagent`（`ctx.subagents`，已挂载） — `ctx.subagents`：命名 provider 注册表与委派编排（registerProvider/getProvider/start/startContinuable/sendMessage/interrupt/listChildren）——扩展点

- `subagent-fork-in-process`（已挂载） — 同进程 fork 后端：子 agent 以父会话日志前缀为 seed（继承对话上下文）

- `subagent-spawn-in-process`（已挂载） — 同进程 spawn 后端：全新子 agent，不带父上下文

- `tool-goal`（已挂载） — 模型面同会话目标工具（带执行期权限校验）

- `tool-jobs`（已挂载） — 模型面后台作业工具：job_output / job_list / job_kill（走 ctx.jobs）

- `tool-ralph`（**未启用**：`dsh-base` 行 `disabled: true`） — 模型面 fresh-agent Ralph 循环（基于 workflow + subagent 缝）；要启用需在 profile 用户 patch 写 `- id: tool-ralph` + `disabled: false`

- `tool-subagent`（已挂载） — 模型面子代理委派工具 `subagent` / `subagent_fork`（走 ctx.subagents）

- `tool-subagent-control`（已挂载） — 全局命名工具：send_message / interrupt_agent / list_agents（走 continuable 子代理）

- `tool-workflow`（已挂载） — 模型面 workflow 工具：跑 JavaScript 编排脚本（走 ctx.workflowEngine）

- `workflow`（`ctx.workflowEngine`） — `ctx.workflowEngine`：workflow 运行缝（start）、运行词汇与 workflow/\* 事件

- `workflow-ptc`（已挂载） — workflow 引擎（旧 `workflow-worker-thread` 改名）：脚本跑在共享的沙箱 Node PTC 运行时里

- `experimental-agent-team`（`ctx.agentTeams`） — 实验包：单会话内的 Agent Teams 花名册、持久 peer mailbox 与共享任务 DAG（需持久会话存储；不提供 worktree / 跨进程）

- `experimental-tool-agent-team` — 实验包：模型面 Agent Teams 工具（建 teammate / 发消息 / 任务板，走 ctx.agentTeams）

### 会话 / 上下文 / 存储（44，已挂载 25）

- `experimental-session-titles-bundle` — 随新人类提示到达而刷新会话标题（experimental）

- `working-directory`（`ctx.workingDirectory`，已挂载） — 会话工作目录：持久化变更 + 模型上下文（0.2.1 新增，与 `session-paths` 概念观察项）

- `attachment`（`ctx.attachments`） — `ctx.attachments`：不可变附件存储缝

- `attachment-local`（已挂载） — 附件存储的本机实现（DSH_HOME 下内容寻址）

- `chunked-list` — 持久化的 append-only 分块列表（有界复制 + JSON checkpoint 校验）

- `compaction`（`ctx.compaction`） — `ctx.compaction`：上下文压缩缝（compactIfNeeded/compactNow/compactRegion）

- `compaction-basic`（已挂载） — token-meter 驱动的压缩策略 + LLM 摘要后端；fff 把 thresholdRatio 覆盖为 0.5

- `compaction-image-offload`（已挂载） — 图片卸载：超预算的请求图片换成占位并重试（面向支持图片的路由）

- `compaction-tool-result-pruner`（`ctx.toolResultPruner`，已挂载） — `ctx.toolResultPruner`：工具结果 surface 节点的 head/middle/tail 裁剪（免模型、可重放安全）

- `message-feedback`（`ctx.messageFeedback`，已挂载） — `ctx.messageFeedback`：对已定稿 assistant 消息的会话日志评分/备注

- `session`（`ctx.sessions`，已挂载） — `ctx.sessions`：事件源会话仓库（create/prepare/enter/announce/flush/get/list/fork）；`Session.append(type,data)` + `header`（含 cwd）

- `session-checkpoint-policy`（已挂载） — 会话持久化检查点策略：在模型请求与工具有副作用前打语义检查点

- `session-format` — 会话日志格式迁移机制

- `session-format-catalog` — 构建期固定的首方会话格式 codec 与迁移目录

- `session-format-v0-to-v1` — 已发布 v0 会话 codec 与身份迁移到 v1

- `session-format-v1-to-v2` — 已发布 v1 会话 codec 与 assistant-stream 迁移到 v2

- `session-format-v2-to-v3` — 流式 system-prompt、规范 envelope 与 PTC 迁移到 v3

- `session-format-v3-to-v4` — 流式 tool-role 消息与投递校验：会话格式 V3 → V4（0.1.7 现行格式）

- `session-log-deepseek`（已挂载） — 官方 DeepSeek LLM API 的增量无损会话日志请求扩展

- `session-log-export` — Web 侧会话日志导出命令与共享下载对话框

- `session-persistence`（`ctx.sessionPersistence`） — `ctx.sessionPersistence`：持久化会话缝

- `session-persistence-jsonl`（已挂载） — 会话持久化的 JSONL 后端

- `session-projection`（`ctx.sessionProjections`，已挂载） — `ctx.sessionProjections`：会话状态投影注册表（register/onChanged/stateOf/snapshot/checkpoint/restore）；本项目 context-report 的接入面

- `session-projection-cache`（`ctx.sessionProjectionCache`，已挂载） — `ctx.sessionProjectionCache`：投影落盘缓存（session_projcache 存储域、节流写回与缓存列表读）

- `session-query`（`ctx.sessionQuery`） — `ctx.sessionQuery`：会话查询服务（searchSessions/searchEvents/listEvents/traceSession/readSession/readSurface）

- `session-query-sqlite`（已挂载） — 会话查询的 SQLite FTS5 后端

- `session-reference`（`ctx.sessionReferenceResolver`，已挂载） — `ctx.sessionReferenceResolver`：跨会话快照引用与持久化的不可信模型上下文（只读）

- `session-stats`（已挂载） — 整日志统计投影 `sessionStats`：对话轮次与墙钟时间

- `session-telemetry`（`ctx.sessionTelemetry`） — `ctx.sessionTelemetry`：会话事件采集/投影/脱敏与上报缝

- `session-telemetry-otel`（已挂载） — 遥测的 OpenTelemetry 后端（交给 OTel JS SDK 日志管道）

- `session-title`（`ctx.sessionTitle`，已挂载） — `ctx.sessionTitle`：基于日志的会话标题服务与 provider 注册（get/rename/refresh/register）

- `session-title-all-prompts-llm`（未启用：`disabled: true`） — 标题 provider：聚合**全部**符合条件的用户消息经 LLM 生成/更新标题（每条用户消息触发一次修订）；fff 以 `provider: ustc` / `model: deepseek-v4-flash` / `maxInputBytes: 32768` 覆盖——聚合输入超 `maxInputBytes` 即请求失败并**保留旧标题**（不截断历史），`ctx.sessionTitle.refresh()` 为显式重试；rc.1 起随 dsh 分发（此前为树外加装），profile 里仍关闭

- `session-title-first-prompt-llm`（已挂载，fff 禁用） — 标题 provider：用首条消息经 LLM 生成标题（只在首条人类消息时触发一次）；因 `ctx.sessionTitle` 只允许注册一个 provider（二次注册抛错），fff 在 patch 层置 `disabled: true` 后改挂 all-prompts 变体

- `session-title-llm` — 标题 provider 共享的 LLM 生成策略

- `session-turn-outline`（已挂载） — 整日志投影 `turnOutline`：回合大纲

- `spill`（`ctx.spillStore`） — `ctx.spillStore`：超大输出的落盘存储缝（saveText → 取回定位符）

- `spill-local`（已挂载） — spill 缝的本机实现（会话私有文件）

- `spill-policy`（已挂载） — 工具结果保留策略：超 token 预算的文本/图片结果转为可恢复路径（带预览）

- `storage`（`ctx.storage`，已挂载） — `ctx.storage`：命名后端注册表 + 挂载的数据形式（mount/form/domain）

- `storage-domain`（已挂载） — `ctx.storage.domain`：schema 校验、可发事件的 KV 数据域

- `storage-json`（已挂载） — 存储 hub 的 JSON 文件 KV 后端

- `token-meter`（`ctx.tokenMeter`，已挂载） — `ctx.tokenMeter`：可重放的 token/上下文计量（measure/estimateMessage，返回 surface/pressure/nodes）

- `workspace-changes`（已挂载） — 每轮工作区文件变更（从 git 工作树快照 + 整文件捕获记录，带逐文件对比）——deliverables 的数据面

- `message-quotes` — 选中文本引用与 Markdown 引用块呈现

### 工具与工具基建（25，已挂载 12）

- `experimental-tool-worktree` — 模型工具：创建并进入新的 Git worktree（experimental）

- `harness-dev-context` — 模型上下文：命名 DeepSeek Harness 检出与 Web GUI 地址（不暴露任一凭据）

- `tool-schedule` — 模型侧提醒管理工具（schedule_create 等四件；preset-owned，fff 未挂，#12 复核项）

- `tool-session-query` — 工作区授权的模型侧会话历史搜索 / 追踪 / 事件读取工具

- `tool-terminal` — 六个模型侧常驻 PTY 工具（owner 隔离 + 通用后台作业接口）

- `tool-working-directory`（`ctx.workingDirectory`，已挂载） — 读取 / 更改当前会话工作目录的模型侧工具

- `tool-ask-user` — 模型面提问工具（ask_user_question），走 ctx.userQuestions

- `tool-bash`（已挂载） — 模型面 bash 工具（bash -c，每次新壳）；可选通用后台作业与沙箱升级支持

- `tool-bash-persistent` — 模型面持久 bash 工具：owner 作用域的 PTY 会话（走 ctx.terminals）

- `tool-call-timeout-policy`（已挂载） — 工具调用超时策略：`tools/execute` 包装器，按工具给 exec.signal 装截止时间并返回 TOOL_TIMEOUT

- `tool-cordis` — 模型面 cordis 运行时只读自省工具（插件开发用）

- `tool-fs`（已挂载） — 模型面文件工具 read/write/edit；写入经 fs-sandbox 校验，相对路径基准为会话 cwd

- `tool-fs-search`（已挂载） — 模型面文件搜索工具（glob / grep，底层是随包的 ripgrep 二进制）

- `tool-present` — 模型面交付声明工具：把工作区文件登记为交付物（只记路径、不拷内容）

- `tool-pwsh`（已挂载） — 模型面 pwsh 工具（走 bash 执行器缝）

- `tool-pwsh-persistent` — 模型面持久 PowerShell 工具：owner 作用域的 PTY 会话

- `tool-skill`（已挂载） — 模型面技能工具（加载并执行 skill）

- `tool-str-replace-editor` — 模型面字面替换编辑器：查看 / 创建 / 字面替换 / 行插入

- `tool-todo`（已挂载） — 模型面 todo 列表工具（todo_write，落事件源会话日志）

- `tool-web`（已挂载） — 模型面 web 工具（web_search / web_fetch，走 ctx.web）

- `tool-workspace-dependencies` — 模型面 load_workspace_dependencies 工具：给出随包 Python / Node.js / pnpm 载荷的绝对路径

- `tools`（`ctx.tools`，已挂载） — `ctx.tools`：工具注册表与执行管道（register/restrict/guard/get/schemas/execute/presentAs）；本工具集所有工具都经它注册

- `action-cards` — 答案下方的可选行动卡：共享的提议工具 + 卡片状态 + 用户动作 + 状态通知

- `tool-executor-native`（已挂载） — 原生工具执行器（rc.1 起工具执行从 `tools` 行拆出；`tools` 行不再带 `mode` / `maxParallelSubCalls`）

- `tool-executor-ptc` — PTC 程序执行、工具绑定与生成的 SDK 提示

### 文件 / 进程 / 沙箱（22，已挂载 8）

- `experimental-terminal-bundle` — 跨工具调用保活 shell 进程（experimental）

- `experimental-worktree` — 创建命名 Git worktree 并把调用方会话工作目录切到其上（experimental）

- `bash-local` — bash 执行器的本机实现（spawn bash -c，可交给沙箱包装）

- `bash-sandbox`（已挂载） — 受沙箱约束的 shell 执行器：每条命令经 ctx.sandbox，回报拒绝/生效事实

- `fs`（`ctx.fs`） — `ctx.fs`：文件系统缝（文本 IO + 可选版本守卫的原子改动 + fs/\* 策略事件词汇）

- `fs-local` — 文件系统缝的本机实现

- `fs-observation-policy`（已挂载） — 读前/写前的观察策略（已观察状态、读后编辑、版本守卫写），本工具集 obs policy 的基础

- `fs-sandbox`（已挂载） — 文件沙箱：按每次调用的沙箱模式围住 write/edit（read-only 拒绝改动、workspace-write 限定工作区 + 临时根），读取放行

- `ptc-runtime`（`ctx.ptcRuntime`） — PTC 代码执行运行时缝（0.1.5 的 `code-runtime` 改名）

- `ptc-runtime-node`（已挂载） — PTC 运行时的沙箱 Node 进程实现（旧 `code-runtime-worker-thread` 的去向）

- `pwsh-local` — PowerShell 执行器的本机实现

- `pwsh-sandbox`（已挂载） — 受沙箱约束的 PowerShell 执行器

- `sandbox`（`ctx.sandbox`） — `ctx.sandbox`：子进程文件效果限制缝（同世界 confinement 词汇 + SandboxProvider 契约）

- `sandbox-local`（已挂载） — 本地沙箱后端：bwrap、npm 分发的 landlock-run、macOS Seatbelt、Windows ACL 受限令牌，功能探测后 fail-closed

- `sandbox-policy`（`ctx.sandboxPolicy`，已挂载） — `ctx.sandboxPolicy`：沙箱策略唯一所有者（resolve/overrideOf/defaultMode）；`resolve()` 以 `session.header.cwd` 为写入根

- `sandbox-windows-acl` — Windows ACL 写限制沙箱后端（受限令牌 + capability-SID 写白名单）

- `shell`（`ctx.shell`） — `ctx.shell`：shell 能力缝（run/start/resolve）

- `shell-env`（`ctx.shellEnv`，已挂载） — `ctx.shellEnv`：DSH\_\* shell 环境变量注册表（register/collect/list）

- `subprocess`（`ctx.subprocess`） — `ctx.subprocess`：子进程能力缝（进程组托管、有界 spill 输出、升级 kill）

- `subprocess-local`（已挂载） — 子进程缝的本机实现（本机进程 + 沙箱包装）

- `win32-process` — Windows 低层进程 / stdio / Job Object 原语

- `fs-patch` — Codex 风格补丁解析与 LF 文本更新的纯函数实现（带结构化匹配失败）

### LLM 与模型（9，已挂载 7）

- `deepseek-llm-api-extensions`（`ctx.deepseekLlmApiExtensions`，已挂载） — 官方 DeepSeek LLM API 适配器的附加请求字段注册表

- `llm`（`ctx.llm`，已挂载） — `ctx.llm`：provider 无关的模型服务（registerAdapter/stream/listProviders/discoverModels/resolveModelInfo/prepareCall）

- `llm-deepseek` — DeepSeek Messages 适配器

- `llm-deepseek-account`（已挂载） — DeepSeek 账号 provider 的认证与发现（走账号凭据）

- `llm-deepseek-api-key`（已挂载） — DeepSeek api-key provider 的认证与发现

- `llm-pi-ai`（已挂载） — pi-ai provider（兼容多家 OpenAI 式路由；fff 的 ustc 路由走它）

- `llm-retry`（已挂载） — 按 provider 路由的模型调用重试策略

- `plugin-package-inventory-deepseek`（已挂载） — 官方 DeepSeek LLM API 请求携带「当前 Loader 已装插件清单」的库存数据

- `repeat-tool-reminder`（`ctx.llm`，已挂载） — 同工具重复调用提醒（防打转）

### 技能 / 命令 / Web / 集成（23，已挂载 11）

- `experimental-badge-skill-bundle` — 让 agent 给文档 / PR 等产物加「powered by dsh」徽标（experimental）

- `web-deepseek-api` — DeepSeek Search / Fetch API 提供方（web 能力缝；已挂载，但以 provider 形式提供、不注册 `ctx` 服务，故不进 §3 服务索引）

- `command-compact`（已挂载） — slash 命令：手动触发压缩

- `command-feedback`（`ctx.sessionFeedback`，已挂载） — slash 命令：消息反馈（评分/备注）+ sessionFeedback Host Remote

- `command-goal`（已挂载） — slash 命令：目标的创建/查看/控制

- `commands`（`ctx.commands`，已挂载） — `ctx.commands`：slash 命令注册与执行（register/list/find/execute）

- `mcp-client` — MCP 客户端桥：连 MCP server 并把其工具注册到 ctx.tools

- `mcp-resources`（`ctx.mcpResources`，已挂载） — 作用域化的 MCP 资源发现与读取（经共享模型工具）

- `office-to-pdf`（`ctx.officeToPdf`） — Office → PDF 共享转换（有界队列 + 缓存）

- `schedule`（`ctx.schedule`） — 宿主级持久提醒：统一管理 + 回到原会话投递

- `skill`（`ctx.skills`，已挂载） — `ctx.skills`：技能注册表（registerProvider/register/list/get/snapshot）

- `skill-badge`（**未启用**：`dsh-base` 行 `disabled: true`） — 内置 badge 技能 provider

- `skill-filesystem`（已挂载） — 从文件系统加载技能（SKILL.md）

- `skill-office` — 内置 Word / PowerPoint / Excel 工作流与结构检查技能

- `time-context` — 每步的持久上下文：当前时间与已耗时

- `timeout` — 零依赖超时/截止原语（clampTimeout/deadline/timeoutOf，只做计时与分类）

- `web`（`ctx.web`，已挂载） — `ctx.web`：搜索/抓取 provider 注册表与执行（registerSearchProvider/registerFetchProvider/search/fetch）

- `web-app` — `@deepseek-ai/dsh-web-app` bundle：dsh-base 之上的浏览器面 patch 层 + 运行时胶水（前端 dist 服务、web-surface 提示、bash 运行时变量）

- `web-fetch-http`（已挂载） — 匿名公开 HTTP(S) 抓取 provider

- `web-search-deepseek`（已挂载） — DeepSeek 搜索 provider（经 Anthropic 兼容 API 的原生 web_search）

- `libreoffice-kit` — 预编译 LibreOffice：Office 文档转换、重算与渲染——vendor 资产，无 `packages/` 源码

- `libreoffice-kit-wasm` — Linux Node WebAssembly OOXML→PDF 引擎资产——vendor 资产，无 `packages/` 源码

- `deliverable-file-references` — 跨 DSH 宿主共用的文件链接与交付物模型提示

### 权限 / 安全 / 设置（11，已挂载 6）

- `anonymous-user-id` — 遥测与反馈关联用的匿名用户标识

- `authorization`（`ctx.authorization`，已挂载） — `ctx.authorization`：授权流程注册与执行（registerFlow/begin/describe/cancel）——经与人的对话取得凭据；`DECLINED` 是流程拒绝码而非服务名（见 §6）

- `credentials`（`ctx.credentials`） — `ctx.credentials`：凭据 provider 缝（settings 持引用、provider 持值）

- `credentials-local`（已挂载） — 凭据的本机实现（`$DSH_HOME/.env` + 活着的进程环境）

- `deepseek-account`（`ctx.deepseekAccount`） — 读取账号状态并解析官方 API 凭据

- `deepseek-account-platform`（已挂载） — 经浏览器 PKCE 授权 DeepSeek 账号

- `permission-presets`（`ctx.permissionPresets`，已挂载） — `ctx.permissionPresets`：权限预设（read-only / workspace-write / danger-full-access）；0.1.7 删 `selectFor`、新增 `catalog()` / `registerAuto()`

- `settings`（`ctx.settings`，已挂载） — `ctx.settings`：设置读写缝；0.1.7 起命名空间 = profile 插件条目 id，旧的 `settings-file` 文件后端已并入本包

- `user-approval`（`ctx.approval`，已挂载） — `ctx.approval`：审批服务（request/setPolicy/overrideOf）——沙箱升级必经此门，默认 fail-closed

- `user-questions`（`ctx.userQuestions`，已挂载） — `ctx.userQuestions`：向用户提问（ask）；TUI/客户端渲染选项

- `experimental-auto-review` — 实验包：Auto 权限预设下的逐工具 LLM 授权审查

### API 控制面（11，已挂载 2）

- `api-remote-access`（`ctx.remoteAccess`，已挂载） — 非 owner Peer 的方法级远程访问控制与按 Peer 的访问快照

- `api-gateway`（`ctx.typertGateway`，已挂载） — `ctx.typertGateway`：remote/typert 网关（客户端↔宿主能力调用）

- `api-account-controller`（`ctx.accountController`） — 客户端侧账号安全操作（经认证 Remote）

- `api-job-controller`（`ctx.jobController`） — 作业 Remote 观察流 + 引用计数的客户端作业输出服务

- `api-remotes` — 远端能力（remote export）装配与调用

- `api-session-controller`（`ctx.sessionFileReferences/sessionSkillCatalog/sessionController`） — 会话控制器：客户端侧会话命令、冷读与实时控制传输

- `api-settings-controller`（`ctx.credentialsController/settingsController`） — 设置控制器：配置面的 Remote 归属（挂在设置域缝之上）

- `api-terminal-controller`（`ctx.terminalController`） — 会话私有交互终端：shell 发现、屏幕恢复与类型化 Remote 控制

- `api-workspace-controller`（`ctx.directoryPickerController/workspaceController`） — 工作区控制器：工作区 Remote 命令与可重连状态传输

- `api-workspace-files`（`ctx.workspaceFiles`） — 客户端侧工作区文件读取与变更（有界读、目录列举、活跃元数据）

- `experimental-api-speech-to-text`（`ctx.speechController`） — 实验包：浏览器客户端的认证语音转写

### 客户端 UI（76，已挂载 0）

- `web-frontend` — Web 应用入口构建（vite 构建 `@deepseek-ai/dsh-web-frontend`，dist 由 `dsh web` 提供）——构建产物，无 `packages/` 源码 — 官方 DeepSeek Flash 模型标签的 1017 临时徽标

- `client-ui-plugin-market` — Web 插件页 Discover 页签：浏览配置的插件市场索引并安装

- `client-ui-secret-mask` — 已识别凭据在发送用户文本中的 Web 展示侧遮罩

- `experimental-client-ui-cot-translation` — 展开推理的可选机器翻译（保持原始会话文本；experimental）

- `experimental-session-inspector` — 虚拟化会话日志与实时 Chat 分组 / 节点检查器（experimental）

- `client-connection`（`ctx.connection`） — 客户端连接管理：认证 RPC 传输与世代生命周期

- `client-file-upload`（`ctx.fileUploads`） — agent 作用域的浏览器文件上传、流式接收与暂存回执

- `client-hmr` — 客户端插件图同步与重建 bundle 的重载传输

- `client-locale` — 客户端语言/本地化：宿主侧偏好、可扩展语言目录、浏览器回落与内置词典

- `client-modules`（`ctx.clientModules`） — 客户端模块系统双面：宿主半组 `__DSH_BOOT__` 入口图，浏览器半是懒加载 CJS 模块表

- `client-product-analytics`（`ctx.productAnalytics`，0.2.0 新增） — 客户端产品分析：接收选定的 Desktop 交互事件、补全登录身份，并在实时宿主采集策略下观察 compaction

- `client-resources` — 统一客户端资源模型：协议注册的 provider 把 URL 变成活值，经 useResource 消费

- `client-shortcuts` — 应用键盘命令注册表与物理键路由

- `client-ui-agent-preset` — Web UI：agent 预设面（后续会话默认、本会话席位、组合编辑器）

- `client-ui-approval` — Web UI：审批请求接管（经作用域化 Remote 事件瀑布）

- `client-ui-attachment` — Web UI：附件动态呈现（输入区、消息图片、轨迹图片 slot）

- `client-ui-brand-official` — Web UI：侧栏 slot 的官方品牌资源

- `client-ui-chat` — Web UI：聊天主视图（会话目标、节点定义、渲染器与详情面）

- `client-ui-commands` — Web UI：slash 命令面（全局目录缓存、"/" 来源、三种命令 UI 与 popupSelect 注册表）

- `client-ui-conversation` — Web UI：与目标无关的会话装配（外壳、composer、队列与视图导航）

- `client-ui-cordis` — Web UI：cordis 动态插件定义卡（cordis_define 工具行 + 启停开关）

- `client-ui-deliverables` — Web UI：变更文件卡与逐文件对比 tab、交付卡、终答里的可点文件引用

- `client-ui-directory-picker-browse` — Web UI：应用内目录浏览面（渲染宿主的列举/创建原语）

- `client-ui-directory-picker-native` — Web UI：原生目录选择面（驱动 Desktop 或宿主 OS 选择器）

- `client-ui-goal` — Web UI：目标面（composer 上方的 GoalBar，读 goal 会话投影）

- `client-ui-input-trigger` — Web UI：输入触发管线（"/" 与 "@" 检测、候选菜单、路由到已注册来源）

- `client-ui-jobs` — Web UI：会话头后台作业列表与按需流式记录面板

- `client-ui-layout` — Web UI：三栏 AppFrame 外壳 + `ctx.layout` 视图状态服务（导航与面板）

- `client-ui-message-feedback` — Web UI：逐消息 Like/Dislike、反馈对话框（/feedback），背后是 messageFeedback 与 sessionFeedback Remote

- `client-ui-model-selection` — Web UI：模型选择（共享模型目录 + 会话投影 + session.selectModel）

- `client-ui-open-in-app` — Web UI：「在外部应用打开」控件（会话头打开工作区目录、预览打开单文件）

- `client-ui-permission-presets` — Web UI：权限面（通用设置里的新会话默认 + 当前会话 /permission 弹层）

- `client-ui-plan` — Web UI：plan 模式控件、持久 plan 卡与侧栏 Markdown 预览

- `client-ui-plugin-manager`（`ctx.pluginRegistryProbe`） — Web UI：侧栏插件面板（装/启/停/重试/组合已装插件包）

- `client-ui-reference` — Web UI：统一的 @文件 与 @会话 引用来源

- `client-ui-renderer` — 浏览器 UI 渲染器：React slot 绑定、ctx.uiRenderer 与应用装配根

- `client-ui-schedule` — Web UI：宿主任务管理页与会话提醒目录

- `client-ui-session` — Web UI：会话控制器适配器与按会话的 slot

- `client-ui-settings` — Web UI：设置域基础插件（共享配置表单与 settings slot 类型契约）

- `client-ui-settings-account` — Web UI：DeepSeek 登录管理与 Platform 账单页

- `client-ui-settings-agent-loop` — Web UI：agent-loop 命名空间设置页（并行工具调用上限）

- `client-ui-settings-general` — Web UI：通用设置段与产品引导（含版本化欢迎提示）

- `client-ui-settings-models` — Web UI：模型设置页与共享引导对话框

- `client-ui-settings-plugin-inventory` — Web UI：只读的 Cordis Loader 清单页（Web 插件设置里）

- `client-ui-settings-plugins` — Web UI：内置插件设置段（设置导航入口与 tab 外壳）

- `client-ui-settings-session-log`（0.2.0 新增） — Web UI：通用设置里的 Session Log 上传偏好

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

- `client-ui-subagent` — Web UI：子代理会话目录、续聊路由与 "@" 引用来源

- `client-ui-theme` — Web UI：主题（pre-plugin 调色板引导 + 免 DOM 的 ThemeRuntime + `--dsw-*` token）

- `client-ui-tool` — 客户端工具调用树渲染与逐工具呈现 slot

- `client-ui-trajectory` — Web UI：轨迹事件账本 + 交互式时序总览

- `client-ui-user-questions` — Web UI：ask_user_question 接管与 plan 复核呈现

- `client-ui-workflow-run` — Web UI：持久 workflow 运行会话节点与嵌套成员展开

- `client-ui-workspace` — Web UI：工作区选择器（注册进侧栏与空态 workspace slot）

- `experimental-client-ui-agent-team` — 实验 Web UI：Agent Teams 花名册、任务板与队友导航

- `experimental-client-ui-voice-input` — 实验 Web UI：录音并把可编辑文本插入对话草稿

- `client-ui-action-cards` — 已完成答案下方的行动卡：共享卡框、按 kind 的正文与紧凑工具行

- `client-ui-context-menu` — 类型化、可插件扩展的上下文菜单（捕获目标 + 共享 Web 呈现）

- `client-ui-creation-recommendations` — 个性化页卡片正文：位置选择、创建进度、保留 / 撤销 / 恢复

- `client-ui-entry-customization` — 自定义左侧栏 / 会话视图 / 右侧栏的插件入口，并快速创建新插件

- `client-ui-file-actions` — Web 与桌面的原文件保存与图片剪贴板动作

- `client-ui-file-drag` — 应用自有的文件拖放传输与本地化失败提示

- `client-ui-plugin-recommendations` — 官方插件卡正文（目录文案 + 启用）

- `experimental-client-ui-forge` — 会话变更请求侧栏面板：新会话的 worktree 选项与其 Host Remote

- `experimental-client-ui-stats` — 按回合 / 按步的上下文、耗时、缓存与工具成本表（实验性会话视图）

- `personalized-recommendations` — 个性化页面与内置插件推荐，以答案下方卡片形式给出

### 插件 / 启动 / 基础设施（66，已挂载 9）

- `experimental-cot-translation-bundle` — 展开推理的机器翻译（experimental）

- `experimental-inspector` — 跨域 CDP 集线器：宿主调试与客户端运行时检查（experimental）

- `experimental-inspector-profile` — Web bundle：原始会话日志与 Chat 节点检查（experimental）

- `experimental-plugin-market-bundle` — 实验性自定义插件市场：Discover 页浏览并安装 bundle（experimental）

- `experimental-translator` — 带可复用会话结果的机器翻译（experimental）

- `plugin-market`（`ctx.pluginMarket`） — 已配置插件市场索引（供 Web Discover 页与 plugin_market agent 消费）

- `plugin-market-index` — 插件市场索引格式 1：JSON 校验、相对图标解析与钉安装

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

- `cordis-host-runner`（`ctx.cordisInspect/dynamicCordisRunner`） — 双半插件包的宿主半：动态包定义注册、沙箱生命周期与调用处理器表

- `cordis-plugin-group` — cordis 分组插件（vendor）

- `cordis-plugin-include` — cordis include 插件（引入外部配置，`- id:` / `- insert:` patch DSL 的实现侧）（vendor）

- `cordis-plugin-loader` — cordis 加载器（按配置装配插件树）（vendor）

- `cordis-plugin-timer`（`ctx.timer`，已挂载） — cordis 定时器插件（vendor）

- `cosmokit` — 通用工具集合（cordis 依赖，vendor）

- `deque` — 零依赖环形双端队列（均摊常数时间端操作、有界空闲空间）

- `headless` — `@deepseek-ai/dsh-headless` bundle：一次性任务执行（`dsh --profile headless "任务"`）

- `hmr`（`ctx.hmr`，已挂载） — 模块与 profile 配置的协调热重载（旧 `cordis-plugin-hmr` 改名）

- `home-paths` — DSH_HOME 路径解析（dshHomePath 等）

- `host-directory-picker`（`ctx.directoryPicker`） — `ctx.directoryPicker`：目录选择宿主能力缝

- `host-directory-picker-auto` — 目录选择：启动时按宿主情形选原生或浏览后端并挂载

- `host-directory-picker-browse` — 目录选择：应用内浏览后端（宿主文件系统的列举/创建原语）

- `host-directory-picker-native` — 目录选择：原生对话框后端

- `host-frontend-static` — Web 外壳的 SPA dist 服务（占用 webserver 回落席位，拒绝路径穿越）

- `host-open-in-app` — open-in-app 宿主半：解析出的应用目录、图标与三个 webServer 路由

- `host-plugin-inventory`（`ctx.pluginInventory`） — 只读的当前 Cordis Loader 插件状态 Remote 投影

- `host-product-telemetry-otel`（`ctx.productTelemetry`，0.2.0 起随包分发） — `ctx.productTelemetry`：把显式提交的产品分析事件经 OTLP/HTTP 导出（仅挂载不采集；本 profile 未挂载）

- `host-webserver`（`ctx.webServer`） — `ctx.webServer`：宿主内嵌 web 服务器（HTTP/upgrade 路由、index 变换、静态回落）

- `http-proxy` — 进程级出站 HTTP 代理策略（从启动环境解析并装为 undici 全局 dispatcher）

- `launch-environment` — 不可变的启动环境快照（记录每个值由哪一层提供）

- `lazy-require` — 调用方相对、成功缓存的懒加载（面向 CJS 兼容的宿主依赖）

- `native-command` — 宿主原生命令与路径打开（免 shell 执行、取消、桌面探测、WSL 交接）

- `node-addon-system` — Node 原生插件系统入口（预编译系统原语：Linux Landlock launcher 与异步 POSIX flock）——vendor 预编译产物，无 `packages/` 源码

- `node-addon-system-linux-x64` — 同上 linux-x64 二进制（静态 Landlock launcher + glibc/musl flock addon）——vendor 预编译产物，无 `packages/` 源码

- `otel`（`ctx.otel`，0.2.0 新增，已挂载） — `ctx.otel`：产品遥测与会话遥测适配器共享的 OTel 上报通道（`dsh-base` 新增该行）

- `package-manifest` — package.json 的 `dsh` 配置字段共享类型声明

- `plugin-manager`（`ctx.pluginManager`，已挂载） — 当前 profile 的插件与 bundle 管理（CLI / Web / agent 工具共用）

- `schemastery` — 类型驱动的 schema 校验库（cordis 生态，vendor）

- `scope` — 作用域注册原语（scope 标签、按作用域过滤的事件派发）

- `sdk-app` — `@deepseek-ai/dsh-sdk-app` bundle：stdio JSON-RPC 服务与进程生命周期

- `sdk-jsonrpc-server` — 进程外 SDK 客户端的 stdio JSON-RPC 服务端

- `sdk-minimal` — `@deepseek-ai/dsh-sdk-minimal` bundle：JSON-RPC + 一个 DeepSeek 适配器 + 持久 shell + JSONL 会话

- `sdk-protocol` — SDK 线协议（换行分隔 JSON-RPC stdio 传输与请求/结果/通知类型）

- `system-prompt`（`ctx.systemPrompt`，已挂载） — `ctx.systemPrompt`：系统提示与运行时上下文贡献面（section/context/variable/tools/assemble）

- `typert-loader`（已挂载） — 生成的 Typert 包贡献物的 Loader 集成

- `typert-protocol` — 与编译器无关的 Remote 元数据与 Typert provider 协议

- `typert-registry`（`ctx.typert`，已挂载） — `ctx.typert`：生成的包反射与 Zod schema 的运行时注册表（register/get/resolve/list/getPackage）

- `util-code-language` — 文件扩展名 → 语法高亮语言的单表（客户端代码面与宿主 read 卡共用）

- `util-crypto` — 浏览器安全的 UUID 与字节编码助手（零依赖）

- `util-time` — 线边界共用的时间词汇（IANA 时区校验与规范化）

- `util-values` — 防重复安装的值原语

- `util-workspace-path` — 浏览器安全的工作区路径与展示助手

- `workspace`（`ctx.workspaceRegistry`，已挂载） — `ctx.workspaceRegistry`：工作区实体注册表与归档（create/list/archive/resolveByPath）

- `experimental-agent-team-profile` — 实验 bundle：Agent Teams 协作、工具与 Web UI 打包一处（默认关闭，仅显式启用）

- `creation-recommendations` — 按会话里的明确需求创建可持久、可移除的界面插件

- `official-bundles` — 官方 bundle 的安装侧清单（随包 profile 模板 / 可选 / 按需 / 已退役）与插件管理器的受保护与展示清单

- `plugin-detail` — 插件详情文档：`meta.detail` 或 README 选取、图片路径、本地与 npm CDN 文件来源

- `plugin-recommendations` — 官方插件建议：显式用户启用 + 持久化的会话决定

### 终端（2，已挂载 2）

- `terminal`（`ctx.terminals`，已挂载） — `ctx.terminals`：持久 PTY 会话缝（owner 作用域 id、后端注册、交互发送/读/信号/等待清理）

- `terminal-bash`（已挂载） — 基于 subprocess 终端原语的持久 shell PTY 后端

### 其他（13，已挂载 1）

- `file-reference`（`ctx.fileReferences`） — 文件引用发现契约与共享 @file 语法

- `file-reference-local`（已挂载） — 本机文件系统的 ctx.fileReferences provider（有界模糊索引）

- `output-retention` — 零依赖有界保留原语（ItemRetainer/TextRetainer + 中性提示：留了什么、略了什么）

- `tmux-context`（`ctx.llm`） — 每步注入本 agent 的 tmux pane/window 位置（需显式开启）

- `experimental-speech-to-text`（`ctx.speechToText`） — 实验包：语音识别（provider 可独立选择）

- `experimental-speech-to-text-sensevoice` — 实验包：本地 SenseVoice ONNX 转写（托管 sherpa-onnx 进程）

- `experimental-voice-input-bundle` — 实验 bundle：本地 SenseVoice 语音输入（首次使用下载运行时）

- `experimental-forge` — 供应商中立的变更请求登记表 + 共享状态轮询

- `experimental-forge-bundle` — Git 仓库会话的实验性变更请求面板与 worktree 选项

- `experimental-forge-github` — forge 登记表的 GitHub provider（在宿主侧经 GitHub CLI 读取）

- `experimental-forge-session` — 把变更请求绑定到创建 / 推送 / 跟踪它的会话

- `experimental-liveshare` — 可选 LiveShare 宿主 bundle：经独立 Relay 以只读或受限写档共享会话（forking 与附件上传各自独立开关）

- `experimental-liveshare-protocol` — LiveShare 线帧与身份契约（owner bundle 与 Relay 共用）

## 3. 服务索引（`ctx.<服务名>` → 归属包）

共 **99** 个服务名（`super(<ctx>, "name")` 口径；2026-11-09 按 rc.1 安装树主入口复算，102 个候选里剔除 3 个错误码，见 §6）。多归属的按「包名，挂载状态」逐项列出；同一个包注册多个服务时不重复列包。**rc.1 的工具执行拆分不是服务面变化**：`tool-executor-native` / `tool-executor-ptc` 都不注册 host 服务（`tools` 行删除 `mode` / `maxParallelSubCalls`），故 §3 无对应行，拆分口径见 `tools` 行与 §6。0.2.0 新增的 `otel` / `productAnalytics` 与 rc.1 新增的 9 个服务已并入下表。

- `accountController`（`api-account-controller`，未挂载） — 客户端侧账号安全操作

- `actionCards`（`action-cards`，未挂载） — 答案下方的可选行动卡：共享提议工具、卡片状态与用户动作

- `agentDefaultModel`（`agent-default-model`，已挂载） — 各 agent 入口共享的默认模型选择

- `agentLoop`（`agent-loop`，已挂载） — 具体 agent 回合驱动

- `agentPresets`（`agent-preset-registry`，未挂载） — 声明式 agent preset 注册表与编辑面

- `agentTeams`（`experimental-agent-team`，未挂载） — 单会话 Agent Teams 花名册、持久信箱与任务板

- `agents`（`agent`，已挂载） — agent 接口与注册表

- `approval`（`user-approval`，已挂载） — 审批服务（沙箱升级必经）

- `attachments`（`attachment`，未挂载） — 不可变附件存储缝

- `authorization`（`authorization`，已挂载） — 授权流程注册与执行

- `clientModules`（`client-modules`，未挂载） — 客户端模块加载（浏览器端插件）

- `commands`（`commands`，已挂载） — slash 命令注册与执行

- `compaction`（`compaction`，未挂载） — 上下文压缩缝

- `configEditor`（`config-editor`，已挂载） — 经 profile patch 持久化插件配置

- `connection`（`client-connection`，未挂载） — 客户端连接（传输/会话订阅）

- `cordisInspect`（`cordis-host-runner`，未挂载） — cordis 运行时自省

- `cotTranslation`（`experimental-client-ui-cot-translation`，未挂载） — 展开推理的可选机器翻译服务（实验性）

- `credentials`（`credentials`，未挂载） — 凭据 provider 缝

- `credentialsController`（`api-settings-controller`，未挂载） — 客户端侧凭据管理

- `deepseekAccount`（`deepseek-account`，未挂载） — DeepSeek 账号状态与官方凭据解析

- `deepseekLlmApiExtensions`（`deepseek-llm-api-extensions`，已挂载） — 官方 DeepSeek API 的附加请求字段

- `directoryPicker`（`host-directory-picker`，未挂载） — 目录选择宿主能力缝

- `directoryPickerController`（`api-workspace-controller`，未挂载） — 客户端侧目录选择控制

- `dynamicCordisRunner`（`cordis-host-runner`，未挂载） — 动态 cordis 包加载

- `fileReferences`（`file-reference` / `file-reference-local`，已挂载） — 文件引用解析（@文件提及）

- `fileUploads`（`client-file-upload`，未挂载） — 客户端文件上传

- `forge`（`experimental-forge`，未挂载） — 供应商中立的变更请求登记表 + 共享状态轮询

- `forgePanel`（`experimental-client-ui-forge`，未挂载） — 会话变更请求侧栏面板（含新会话的 worktree 选项）与其 Host Remote

- `forgeSession`（`experimental-forge-session`，未挂载） — 把变更请求绑定到创建 / 推送 / 跟踪它的会话

- `fs`（`fs`，未挂载） — 文件系统缝

- `goals`（`goal`，已挂载） — 同会话目标状态与生命周期

- `hmr`（`hmr`，已挂载） — 模块与 profile 配置热重载

- `jobController`（`api-job-controller`，未挂载） — 作业 Remote 观察流与客户端输出服务

- `jobs`（`jobs`，未挂载） — 后台作业注册表

- `liveshareShares`（`experimental-liveshare`，未挂载） — 经独立 Relay 的会话共享（只读 / 受限写两档，forking 与附件上传各自独立开关）

- `llm`（`llm`，已挂载；`repeat-tool-reminder`，已挂载；`tmux-context`，未挂载） — 模型运行时；后两者在其上挂 hook/上下文

- `mcpResources`（`mcp-resources`，已挂载） — MCP 资源发现与读取

- `messageFeedback`（`message-feedback`，已挂载） — 已定稿消息的评分/备注

- `officeToPdf`（`office-to-pdf`，未挂载） — Office → PDF 转换

- `otel`（`otel`，0.2.0 新增；升级后自动挂载） — 共享 OTel 上报通道

- `permissionPresets`（`permission-presets`，已挂载） — 权限预设（含 0.1.7 的 `catalog()`/`registerAuto()`）

- `planMode`（`plan-mode`，已挂载） — 按 agent 记录的 plan 模式

- `pluginInventory`（`host-plugin-inventory`，未挂载） — 已装插件清单查询

- `pluginManager`（`plugin-manager`，已挂载） — 当前 profile 的插件/bundle 管理

- `pluginMarket`（`plugin-market`，未挂载） — 已配置插件市场索引（Web Discover 页与 agent 消费）

- `pluginPackages`（`app-boot`，未挂载） — 启动期的包清单解析面

- `pluginRecommendations`（`plugin-recommendations`，未挂载） — 官方插件建议：显式用户启用 + 持久化的会话决定

- `productAnalytics`（`client-product-analytics`，0.2.0 新增） — Desktop 交互采集

- `pluginRegistryProbe`（`client-ui-plugin-manager`，未挂载） — 客户端插件管理所需的注册表探针

- `productTelemetry`（`host-product-telemetry-otel`，未挂载） — 显式产品使用事件经 OpenTelemetry HTTP 日志导出（与 `productAnalytics` 的桌面交互采集不是一件事）

- `ptcRuntime`（`ptc-runtime`，未挂载） — PTC 代码执行运行时缝（旧 `codeRuntime`）

- `remoteAccess`（`api-remote-access`，已挂载） — 非 owner Peer 的方法级远程访问控制与访问快照

- `sandbox`（`sandbox`，未挂载） — 子进程文件效果限制缝

- `sandboxPolicy`（`sandbox-policy`，已挂载） — 沙箱策略唯一所有者

- `schedule`（`schedule`，未挂载） — 宿主级持久提醒

- `sessionController`（`api-session-controller`，未挂载） — 客户端侧会话操作

- `sessionFeedback`（`command-feedback`，已挂载） — 会话反馈 Remote（评分/备注）

- `sessionFileReferences`（`api-session-controller`，未挂载） — 会话文件引用

- `sessionLogDeepSeek`（`session-log-deepseek`，已挂载） — 官方 DeepSeek LLM API 的增量无损会话日志请求扩展

- `sessionPersistence`（`session-persistence`，未挂载） — 持久化会话缝

- `sessionProjectionCache`（`session-projection-cache`，已挂载） — 投影落盘缓存

- `sessionProjections`（`session-projection`，已挂载） — 会话状态投影注册表

- `sessionQuery`（`session-query`，未挂载） — 会话查询服务

- `sessionReferenceResolver`（`session-reference`，已挂载） — 跨会话快照引用（只读）

- `sessionSkillCatalog`（`api-session-controller`，未挂载） — 客户端侧技能目录

- `sessionTelemetry`（`session-telemetry`，未挂载） — 会话事件采集/脱敏/上报缝

- `sessionTitle`（`session-title`，已挂载） — 会话标题服务与 provider 注册

- `sessionToolResults`（`client-ui-trajectory`，未挂载） — 轨迹面实时查看工具结果（Web UI 轨迹面板的 Host Remote）

- `sessions`（`session`，已挂载） — 事件源会话仓库

- `settings`（`settings`，已挂载） — 设置读写缝（命名空间 = profile 插件条目 id）

- `settingsController`（`api-settings-controller`，未挂载） — 客户端侧设置管理

- `shell`（`shell`，未挂载） — shell 能力缝

- `shellEnv`（`shell-env`，已挂载） — DSH\_\* shell 环境变量注册表

- `skills`（`skill`，已挂载） — 技能注册表

- `speechController`（`experimental-api-speech-to-text`，未挂载） — 浏览器端语音转写控制面

- `speechToText`（`experimental-speech-to-text`，未挂载） — 语音识别缝

- `spillStore`（`spill`，未挂载） — 超大输出落盘缝

- `storage`（`storage`，已挂载） — 命名后端注册表与数据形式

- `subagents`（`subagent`，已挂载） — 命名 provider 注册表与委派编排

- `subprocess`（`subprocess`，未挂载） — 子进程能力缝

- `systemPrompt`（`system-prompt`，已挂载） — 系统提示与上下文贡献面

- `terminalController`（`api-terminal-controller`，未挂载） — 会话私有交互终端控制面

- `terminals`（`terminal`，已挂载） — 持久 PTY 会话服务

- `timer`（`cordis-plugin-timer`，已挂载） — cordis 定时器

- `tokenMeter`（`token-meter`，已挂载） — 可重放的 token/上下文计量

- `toolResultPruner`（`compaction-tool-result-pruner`，已挂载） — 工具结果 head/middle/tail 裁剪

- `tools`（`tools`，已挂载） — 工具注册表与执行管道（rc.1 起执行拆到 `tool-executor-native`（已挂载）/ `tool-executor-ptc`（未挂载）两个包，两者都不注册 host 服务；`tools` 行的 `mode` / `maxParallelSubCalls` 已迁到 PTC 执行器配置）

- `translator`（`experimental-translator`，未挂载） — 带可复用会话结果的机器翻译（实验性）

- `typert`（`typert-registry`，已挂载） — 远程能力注册表（register/get/resolve/list/getPackage）

- `typertGateway`（`api-gateway`，已挂载） — remote/typert 网关

- `userQuestions`（`user-questions`，已挂载） — 向用户提问

- `web`（`web`，已挂载） — 搜索/抓取 provider 注册表与执行

- `webServer`（`host-webserver`，未挂载） — 宿主内嵌 web 服务器

- `workflowEngine`（`workflow`，未挂载） — workflow 运行缝

- `workingDirectory`（`working-directory`，已挂载） — 会话当前工作目录：持久化变更与模型上下文

- `workspaceController`（`api-workspace-controller`，未挂载） — 客户端侧工作区操作

- `workspaceFiles`（`api-workspace-files`，未挂载） — 客户端侧工作区文件读取与变更

- `workspaceRegistry`（`workspace`，已挂载） — 工作区实体注册表

- `worktrees`（`experimental-worktree`，未挂载） — 命名 Git worktree 的创建与切换（实验性）

## 4. 0.2.0-rc.2 里没有的（与我们的待办相关）

- **仍然没有 git worktree 隔离包（成立）**：0.2.0-rc.2 的 316 个 public 包里没有按 agent 隔离工作目录的实现（对应待办 #15），官方源码树里也没有 worktree 类包。0.1.7 新增的 `experimental-agent-team` 明确不做：其 README 写「成员共享 cwd，修改立即可见」「本包不提供 worktree、远端成员、merge 或文件锁」，并把「通过 worktree 实现文件系统隔离」列进**未承诺**的未来方向。
- **子代理后端无法按次指定 cwd（2026-10-02 实测，用于 worktree 隔离设计）**：`@deepseek-ai/dsh-subagent` 的 `SubagentStartRequest`（`lib/types/types.d.ts:136-192`）**没有 cwd 字段**（只有 label/prompt/parent/signal/agentOptions/outputSchema/maxDepth/toolFilter/persona）；in-process provider 走 `resolveChildCwd(configured, parentCwd)`（`lib/index.js:2580`）——**部署级覆盖 > 父会话 cwd**，per-leaf 覆盖无处落地；`AgentOptions`（`@deepseek-ai/dsh-agent` 的 `lib/types/runtime-types.d.ts:21-30`）只有 provider/model/reasoningEffort/maxTokens 四个字段。**结论**：想给单个叶子子代理换工作目录，当前宿主面**做不到**；本仓 task-engine 的 `isolate:"worktree"` 因此**只对 `command` 后端生效**（`subagent` 后端在声明期被 gate 拒绝）。
- **跨会话消息：跨会话仍没有，但同会话内的 agent 间持久信箱有了（旧结论需改写）**：旧版三条之一的「不存在 broker / intercom / socket / IPC 类的 agent 间通道」，对「跨会话」这半仍成立——跨会话依旧只有只读的 `session-query` / `session-reference`。但 0.1.7 新增 `experimental-agent-team`（`ctx.agentTeams`）+ `experimental-tool-agent-team`：在一个会话内提供 Lead/teammate 花名册、**持久 peer mailbox**（成员离线时消息排队、恢复后投递）与共享任务 DAG，需持久会话存储才能激活。它明确不跨进程（「跨进程 mailbox 事务」列为未来方向），也不给成员独立工作目录。故：待办 #30 若指「跨会话/跨进程」，结论不变；若指「同一会话里多 agent 互发持久消息」，已有官方实验实现可直接取用。
- **仍然没有跨进程 subagent provider（成立）**：283 个里 `packages/subagent/` 只分发 6 个包——`subagent`（缝）+ `subagent-fork-in-process` + `subagent-spawn-in-process` + `subagent-in-process-driver` + 2 个工具包；provider 仍只有 `spawn` / `fork` 两个**进程内**实现。`subagent-acp` / `subagent-dsh-sdk` / `subagent-claude-code` / `subagent-codex` 仍只存在于官方源码仓库（`packages/subagent/` 下共 10 个包），不在随包分发里。
- **0.2.0 新增能力面（4 个新包 + 2 个新服务）**：`otel`（共享 OTel 通道，base 已挂）、`client-product-analytics`、`client-ui-settings-session-log`、`experimental-schedule-bundle`（Automation tasks，缺省关闭）；另有官方 `tool-ask-user` 行的 config `mode: timed`（默认 `legacy`；打开后该工具多一个 `timeout` 参数并支持迟到回复）与会话日志新消息来源 `user-question-reply`，以及 `agent-loop` 失败步补写合成工具结果（活路径）。逐条说明与证据见 `docs/host/HOST-UPGRADE-0.2.0-rc.2.md`。
- **0.1.7 新增能力面（可选清单）**：deliverables（`tool-present` 交付声明 + `workspace-changes` 每轮变更记录，客户端有 `client-ui-deliverables` 变更卡）、PTC 运行时（`ptc-runtime` + `ptc-runtime-node`，取代 `code-runtime` 家族）、Agent Teams 与语音输入（均 experimental）、宿主运维面（`plugin-manager` / `config-editor` / `hmr`）、`compaction-image-offload`（图片卸载）、`session-format-v3-to-v4`（V3→V4 迁移库）、`mcp-resources`、`schedule`、`office-to-pdf` + `skill-office` + `libreoffice-kit*` 文档链、`deepseek-account-platform`（PKCE 登录）。逐条说明与证据见 `docs/host/HOST-UPGRADE-0.1.7-rc.2.md` §4。
- **官方源码有、随包分发没有的（想要得自己找）**：SSH 家族（`ssh` / `fs-ssh` / `sandbox-ssh` / `subprocess-ssh`）、`browser-use` / `computer-use` 及 6 个实验 provider、LSP 三件套（`lsp` / `lsp-stdio` / `tool-lsp`）、`subagent-acp` / `subagent-claude-code` / `subagent-codex` / `subagent-dsh-sdk`、`storage-sqlite`、`tool-terminal`、`tool-session-query`、`web-search-exa` / `web-search-perplexity`、`session-snapshot`、`experimental-ptc-runtime-python` 等（官方源码 316 个 public `@deepseek-ai/dsh-*` 包 vs 随包分发 277 个（2026-10-02 实测）；0.1.7 时该数为 272）。`session-title-all-prompts-llm` 同属这一类，但它是 fff 自己装进 profile 的——本清单 §1 的 91 个里唯一一个不随 dsh 分发。

## 5. 对本项目的落点

- **本项目 29 个包不在这 287 个里**：`@dsh-toolset/*`（TUI + 28 个进程内插件）以 `link:` 依赖 + bundle 行挂进 profile（`package.json` 的 `dsh.profile.bundles` + 各自的 `cordis.patch.yml`），与官方包「已装但未挂载」的形态不同。
- **我们 inject / 读取的宿主服务**：`inject` 里显式声明 6 个——`tools`（全部工具注册）、`agents`、`sessions`、`sessionProjections`（context-report 的 `sessionContext` 投影）、`userQuestions`、`goals`；其余经 `ctx.get()` 读取——`jobs`、`commands`、`sessionQuery`、`sessionTitle`、`skills`、`subagents`、`llm`（含 `agentDefaultModel`）、`agentPresets`、`settings`、`permissionPresets`、`web`、`workflowEngine`、`lsp`；另有事件面消费（TUI 订 `approval/policy`、`skill/*` 等）。`slots` 零引用（客户端面）。接口怎么用见 `docs/host/DSH-CTX-API.md`；0.1.7 的逐项兼容判定见 `docs/host/HOST-UPGRADE-0.1.7-rc.2.md` §3.2。
- **启用未挂载的官方包不需要安装**：包已随 dsh 装在共享 `node_modules`，在 profile 的 `cordis.patch.yml` 加一行（或 `dsh plugin --profile <p> add <包名>`）即可。例外是 §4 的「源码有、不分发」包与树外加装包——那些要自己装。
- **升级注意（0.2.0 的事实，2026-10-02 核对）**：服务面 +2（`ctx.otel`、`ctx.productAnalytics`）、无删除改名；模型可见工具零增删（默认组合下 `ask_user_question` 的 schema 未变——timed 是官方行 config，不是模型参数；`bash` / `pwsh` / `cordis_inspect_query` 仅描述变化）；事件面零增删；会话格式仍为 V4；`dsh-base` 新增 `otel` 行。本仓 28 个插件**不需要改代码**（消费的服务面实现零 diff），只需部署面动作。逐条对照见 `docs/host/HOST-UPGRADE-0.2.0-rc.2.md`。
- **升级注意（0.1.7 的事实）**：
  - `codeRuntime` → `ptcRuntime`：服务改名，且 `run(request)` 拆成 `resolve(request) → spec` + `run(spec)`（Node 提供方要求 spec 带 `cwd` / `sandboxPolicy`）。output-compress 已改为反射 `ptcRuntime` 并保留 `codeRuntime` 回退（双栈过渡）。
  - `dsh-settings-file` 删除：settings 命名空间改为 **profile 插件条目 id**，写入落 profile 的 `cordis.patch.yml`；旧 `~/.dsh/settings.yaml` 退化为一次性导入源（启动时改名 `.imported` 逐段导入，无对应条目的段 warning 后丢弃）。fff 首次启动已把 `agent-default-model` / `llm-pi-ai` 段落进 profile patch。
  - preset 机制改声明式：目录式 roster（`agent-presets` 包）删除，改为 profile YAML 的 `agent-preset-registry`（服务名 `agentPresets` 不变）+ `agent-preset` 声明行。「TUI 不用 preset、走 profile 全局组合」的结论不变（见 `docs/host/AGENT-COMPOSITION.md`）；两包在本 profile 均不挂载，属预期。
  - 启动失败语义反转：只有 7 个硬编码 id 是必需条目，其余 `inject` 未满足只打 stderr warning 后继续启动——升级后建议断言启动 stderr 无 `did not activate`（本次实测无）。
  - 会话格式 V3 → V4（读旧会话在内存转换、写入时才在旧文件旁发布 successor）；`Session.eventAt/snapshotEvents/ownEvents` 标 `@deprecated`（我方未使用）。
- **升级方式**：**已于 2026-10-02 升到 `0.2.0-rc.2`**（`npm i -g @deepseek-ai/dsh@0.2.0-rc.2`；`scripts/install.sh` 默认版本同步为 `0.2.0-rc.2`）。当时 npm dist-tags：`latest` = `next` = `0.2.0-rc.2`、`alpha` = `0.1.7-alpha.2`。**不要用 `npm update -g`**做升级（它按 semver 解析，可能把 CLI 拉到与 profile 期望不一致的线）。升级 CLI 后 fff 的官方包软链随安装树整体换版本，但**树外加装包（`session-title-all-prompts-llm`）要自己升版**（profile 目录里 `npm pkg set` 后 `pnpm install`；本次已升到 `0.2.0-rc.2`）。

## 6. 复现命令（宿主升级后重新生成）

```sh
D=$(npm root -g)/@deepseek-ai/dsh/node_modules/@deepseek-ai
# 0) 挂载集合：`--dump-config` 会往 $DSH_HOME 写 cordis.yml，只读 home（沙箱 / CI）直接报 EROFS。
#    先把 profile 克隆到一个可写的 DSH_HOME（约 43 MB），跑完即删；不要往真实 home 写。
H="$PWD/tmp/dsh-home"
rm -rf "$H" "$PWD/tmp/fff-dump.yml" && mkdir -p "$H/profiles"
cp -a ~/.dsh/profiles/fff "$H/profiles/fff"
DSH_HOME="$H" dsh --profile fff --dump-config > "$PWD/tmp/fff-dump.yml"
rm -rf "$H"
wc -l "$PWD/tmp/fff-dump.yml"; grep -c '^- id:' "$PWD/tmp/fff-dump.yml"
# 1) 包列表 + 描述 + 版本
for d in "$D"/*/; do node -p "const j=require('$d/package.json'); [j.name, j.version, (j.description||'').replace(/\s+/g,' ')].join('\t')"; done
# 2) 服务名（每包里 super(<ctx>, "name") 的注册名）
grep -rhoE 'super\([a-zA-Z_]+, *"[a-zA-Z,]+"' "$D"/*/lib/index.js | sed -E 's/.*"([^"]*)"/\1/' | tr ',' '\n' | sort -u
# 3) fff 挂载的包（解析 profile 用户 patch + dsh-base bundle patch 的 name 行）
{ grep -rhoE "name: '@deepseek-ai/[^']+'" ~/.dsh/profiles/fff/cordis.patch.yml "$D/dsh-base/cordis.patch.yml"; } | sed "s/name: '//;s/'$//" | sed -E 's#^(@deepseek-ai/[^/]+).*#\1#' | sort -u
```

本文件由 **2026-11-08** 的采集生成（宿主 `dsh --version` = `0.2.2-rc.1`）：安装树 330 个包（`dsh-*` 319）、§2 330 行；挂载集合用克隆到 `tmp/dsh-home` 的 profile 实测——`--dump-config` 输出 845 行、147 个顶层 `- id:` 行（108 条官方行 + 39 条本仓行），其中无条件 `disabled: true` 8 条、条件式 `disabled: !!js` 8 条 → 官方活跃项 101 条、覆盖 100 个包（§0 判定细则）。**2026-10-06 修正**：该实测口径把「行在位」当成「已启用」，其中 `tool-ralph` / `skill-badge` 两行被无条件 `disabled: true` 关掉、并不随 fff 启动加载，已按 §0 判定细则从 §1 摘除并重算计数（102 → 100、名字项 103 → 101）；改动依据与复核方式见 `docs/archived/2026-10-06-host-packages-disabled-rows.md`。逐行的挂载标记复核曾登记在旧代 BACKLOG「profile 挂载面扩张」条目（已随旧代归档，不再现行）。

**2026-11-16 rc.3 追加**（宿主 `dsh --version` = `0.2.2-rc.3`，install.sh 实装）：安装树 **337** / `dsh-*` **326**；dump 883 行 / **152** 个 `- id:` / 官方 110 / 本仓 42 / 无条件 `disabled` 8 / 条件 8 → 官方活跃项 **102**；bundles **42**。§1/§2 行清单仍为 rc.1 批，新增包已补行，全量重排待 §6 方法学专项。

**2026-12-15 复核**：宿主已实装 rc.5（2026-11-19，安装树 337 包与 rc.3 相同、零增删，见 `HOST-UPGRADE-0.2.2-rc.5.md` §5）；本文件头部版本口径已更新到 rc.5，计数沿用 rc.3 实测。上述挂载复测均为旧代 41 包时期实测，新代 21 包挂载面未重测。

核对口径：

- **服务名只取包的主入口 `lib/index.js`**：客户端面（`lib/client.js`，如 `slots`、`uiSession`）与未挂载的子路径入口（如 `tool-subagent/model-selection-settings` 的 `subagentModelSelection`）注册的服务不算该包的 host 服务。
- **第 2 条正则有三处需要手工收拾**：它会命中错误类的 `super(message, "DECLINED")`（授权流程拒绝码）、`super(message, "SANDBOX_UNSUPPORTED_POLICY")`（沙箱策略拒绝码）与 `super(message, "CODE_RUN_FAILED")`（PTC 执行失败码）——rc.1 的 102 个候选里 99 个是服务名，三个错误码须剔除；`repeat-tool-reminder` 与 `tmux-context` 打出的 `llm` 是改写 `ctx.llm` 的 hook 面，按旧版口径与 `llm` 同列一行。
- **第 3 条要按包名前缀归并子路径条目**（patch 里会出现同一包的第二入口，如 `@deepseek-ai/dsh-tool-subagent-control/list-agents`）→ rc.1 实测归并后 **105** 个包名，含 `disabled` 行（无条件 8 条 + 条件式 8 条）与已随 rc.1 分发的 `session-title-all-prompts-llm`（profile 里仍 `disabled: true`），故比 §1 的 100 偏大；判定见 §0 细则。不要把 profile `package.json` 的 `dsh.profile.bundles` 行也算进来——那会多出 `dsh-base` 这个 bundle 名。上表同样不含本项目 39 个 `@dsh-toolset/*` 行，也不含 TUI bundle 自行 `- insert:` 的 `@deepseek-ai/dsh-tool-ask-user`。
- `dsh --profile fff --dump-config` 可交叉验证；若 profile 目录只读，它会在写 `cordis.yml` 时失败（EROFS），按第 0 条先克隆到可写 `DSH_HOME` 再跑。
