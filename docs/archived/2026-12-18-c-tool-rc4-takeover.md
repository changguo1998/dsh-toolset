# c-tool：适配宿主 0.3.0-rc.4 工具根注册表并恢复工具面接管（接取条目：`docs/BACKLOG.md`「c-tool：适配宿主 0.3.0-rc.4 工具根注册表并恢复工具面接管」）

状态：关闭　　开启：2026-12-18　　关闭：2026-12-18
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 按用户选定的整体路线 A，把 `c-tool` 的宿主工具面接管适配到 `dsh 0.3.0-rc.4` 的工具根注册表，恢复宿主工具收编、短说明/占位 schema、`c_tool_query` 揭示、未揭示门禁、cTool 登记短呈现与工具表冻结。
2. 按用户 2026-12-18 裁定，**仅适配 `dsh 0.3.0-rc.4`，不兼容 `dsh 0.2.2-rc.5`**：删除 rc.5 旧读面与旧 fake 路径；旧 rc.5 基线只作改动前对照。
3. 按用户 D2 选 c，使用显式条件工具名单，完全不使用宿主的 plan-mode 工具：`exit_plan_mode` 与 `document_*` 默认静态移出；本仓 profile 继续停挂 plan-mode。
4. 按用户 D3 选 a、D4 选 a、D5 保持现状：按 Agent 快照接管、根未就绪重试、不适配也不使用 PTC。
5. 按用户 D6、D7：使用 Node 26 + `dsh 0.3.0-rc.4`，以 `fnm use 26` 显式启用、临时目录安装测试；全部测试通过后将 fnm 默认环境切到 Node 26；完成后通知用户手动启动验收。临时 `DSH_HOME` 已安装于 `tmp/rc4-home`（含 `fff` 主 profile 与 `fff-test` 伴随 profile）并保留供用户启动；真实 `~/.dsh` profile 未修改（后续用户已同步并重启，见测试与证据第 12 条）。
6. 不在本任务范围：TUI `/tools`、`/fork`、`apply_patch` 出厂策略、根/子包 `engines` 与宿主版本引用抬版、全仓 Node 26 测试脚本兼容、PTC 支持、真实 profile 升级。

## 调研 （来源：官方源码 / 官方指南 / 本仓源码 / rc.4 临时安装真机探针）

### 1. 结论摘要

1. `c-tool` 原接管链路在 rc.4 必失败，根因是 `tools.definitions()` / `schemas()` / `executable()` 被删；失败被接线层捕获后只留一条 `takeover-failed` 告警，`c_tool_query`、短说明、占位 schema、未揭示门禁与条件工具静态移出全部失效。
2. 核心恢复面不依赖被删 API：收编/影子/短说明/严格校验在 `c-tool/src/host.ts`，揭示、门禁、catalog、冻结在 `gate.ts` / `tool.ts` / `reveal.ts` / `freeze.ts`；主要改造集中在宿主读面、条件工具显式名单、根就绪时序与 Agent 快照时序。
3. rc.4 起条件工具由 `AgentToolRegistry.set(agent, names)` 按 Agent 提供，不再有 `when`，公开 API 无法区分“条件工具”与普通工具；按用户 D2 选 c 改为 `conditionalTools` 显式名单 + `plainWhenTools` / `allowedWhenTools`，白名单外用 agent 作用域 `restrict({ deny })` 预先移出（rc.4 `deny` 接受尚未提供的名字）。
4. 宿主在 `ToolStep.capture()` 时快照 `getAll(agent)`，且该快照早于 `agent/pre-step`；影子必须在步骤快照前注册。`AgentToolRegistry.set()` 不发 `tools/change`；新 Agent 的影子由 `agent/created` 延后到当前宏任务末补做，并在 `agent/inbox/inserted` / `agent/inbox/claimed` 前兜底。
5. **真机修正**：rc.4 实测 `tool-agent-team` 的 `agent/created` 监听器晚于 `c-tool` 运行；立即 `admit` 会漏掉随后才开放的 `team_task_*`。延后到宏任务末后，`team_task_*` 进入同一快照并被收短；`web_*` 等初始工具保留完整定义。
6. 本机已有 Node `v26.15.1` 与 `dsh 0.3.0-rc.4`（非默认 fnm 环境），原默认 `v24.16.0` + `dsh 0.2.2-rc.5` 不满足 rc.4 的 Node 要求；测试使用 `tmp/rc4-home` 临时 `DSH_HOME`，不碰 `~/.dsh`。

### 2. rc.4 工具面事实与官方迁移口径

1. 官方指南 `docs/upgrade-guide/v0.2.3-alpha.2/tool-registry-roots/guide.zh.md`：`setExecutor()` → `setRoot(registry)`；`register(tool,{when})`、`resolve()`、`executable()`、`definitions()`、`schemas()`、`ResolvedToolSet`、`ToolActivationContext`、`ToolActivationError` 均移除；条件工具改由引入 `AgentToolRegistry` 的提供方在 `agent/created`、条件输入事件、`agent-preset/selected`、加载时调 `set(agent, names)`。
2. `packages/core/tools/src/index.ts:373-397`：`ctx.tools.get/getAll(scope)` 转发到所选根；PTC 根下只有 `run_code`；无根时抛 `ToolRegistryUnavailableError`（`TOOL_REGISTRY_UNAVAILABLE`）。`:435` 起 `setRoot()` 并发出 `tools/change`；`:145-158` 系统提示工具 schema 取 `toolStep.declarations` 或 `this.getAll(scope)`。
3. `packages/core/tools/src/index.ts:168-178`：`register(tool)` 在调用作用域登记，近作用域遮蔽远作用域；同作用域同名、作用域自身 `include` 已提供同名、保留名 `run_code` 会失败；`:224-271` `include()` 引入注册表；`:273-311` `restrict()` 仅限制继承面，`allow` 只认继承名、`deny` 接受任意名。
4. `packages/core/tools/src/agent-tools.ts:10-50`：`AgentToolRegistry` 的 unscoped 视图列出全部注册工具，带 scope 的视图只列 `set(agent, names)` 加入的名字；`set()` 不触发 `tools/change`。
5. `packages/core/tools/src/step.ts:15-47` 与 `packages/core/agent-loop/src/agent.ts:295-299`：`ToolStep.capture(tools, agent)` 在 `agent/pre-step` 之前调用 `getAll(agent)` 并固化为 `Map`；`declares(definition)` 按对象身份比较。
6. `packages/core/tools/src/events.ts:49-56`：`tools/result` 为 emit；`tools/change` 只覆盖 `ctx.tools` 的注册、include、restrict、根选择/卸载，**已 include 的注册表后续新增/移除条目不触发**。
7. `packages/core/agent/src/index.ts:629-637`：`agent/created` 为 serial，按监听器注册顺序 await；`packages/core/agent-loop/src/inbox.ts:205,314`：认领/插入收件时 emit `agent/inbox/claimed` / `agent/inbox/inserted`，`claim` 在 `ToolStep.capture` 之前执行。
8. base 的 `tools` / `tool-registry-native` 在 `packages/bundle/base/cordis.patch.yml:541-549`；本仓 `profiles/new-gen-batch7/package.json:38` 把 `c-tool` 排在 `dsh-base` 之后；但 rc.4 实测部分提供方监听器仍在 c-tool 之后才注册（见 §5）。

### 3. 条件工具提供方与触发时机（rc.4 全部 `AgentToolRegistry` 提供方）

| 编号 | 提供方                                                       | 工具                       | rc.4 可见性触发                                                                                                                                          | 本仓默认 profile 状态                                                                                                                                |
| ---- | ------------------------------------------------------------ | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `packages/team/tool-agent-team/src/index.ts:119-129,259-261` | `team_task_*` 四件         | `agent/created`、`subagent/start`、`session/event` 的 `team/mode`、`agent/disposed`、加载时 `syncAll()`                                                  | **默认开启**（`agent-team.defaultEnabled: true`）；rc.4 实测 `agent/created` 监听器晚于 c-tool，需延后 admit 才可见                                  |
| 2    | `packages/web/tool-web/src/readiness.ts:24-75`               | `web_search` / `web_fetch` | `agent/created` 异步探测、`model/selection` / `request/header` / `agent-preset/selected`、credentials 事件、`web/providers-changed`、加载时 `checkAll()` | 两者都是 c-tool 初始工具；按旧口径保留完整定义，不需要影子或门禁；异步到达不影响呈现                                                                 |
| 3    | `packages/plan/plan-mode/src/index.ts:235-261,312-427`       | `exit_plan_mode`           | `agent/created`、`agent-preset/selected`、`agent/pre-step` 内 `offerExit`（在步骤快照之后才设置）；命令/审批切换路径直接调 `offerExit`                   | **停挂**（`profiles/example/cordis.patch.yml:208-212`、`profiles/new-gen-batch7/cordis.patch.yml:65-67`）；D2 选 c 后即使挂载也默认 deny，完全不使用 |
| 4    | `packages/document/tool-document/src/index.ts:160-180`       | `document_*` 三件          | `tools/result`（`skill` 成功）、`session/event`（`user/message` 且来源为对应 skill invocation）、`agent/created` 按请求头恢复                            | **未挂载**（base 无 `tool-document` 行，本仓 profile 未插入）                                                                                        |

补充：rc.4 全仓 `new AgentToolRegistry` 的生产代码只出现在上述四个包；旧 c-tool 默认 `allowedWhenTools` 为空、`plainWhenTools` 为 `web_*` 与 `team_task_*`；因此旧静态移出实际只影响 `exit_plan_mode` 与已删除的 `propose_action`。

### 4. 默认 profile 与 TUI/PTC 调研

1. 默认 profile 下需要影子的宿主工具：始终可见的非初始工具（如 `bash`、`apply_patch`、`list_agents` / `wait_agent` / `send_message` / `subagent` / `subagent_fork` / `workflow` 等），以及 team 开启时可见的 `team_task_*`；`read` / `write` / `edit` / `glob` / `grep` / `ask_user_question` / `skill` / `read_image` / `job_*` / `web_*` 为初始完整定义。
2. `apply_patch` 在 rc.4 默认开启；接管恢复后作为非初始宿主工具被收编（短说明 + 占位 + 揭示）；`apply_patch` 是否保留在模型面属于另一项 profile/裁定，不在本任务决定。
3. TUI 与 PTC：base 默认 native（`ptc-runtime` 启用、`tool-registry-native` 启用、`tool-registry-ptc disabled: true`）；本仓 profile 均未启用 PTC，TUI 无内置 PTC 开关；`apps/cli/config/examples/ptc.yml` 的 overlay 可手动切 PTC，TUI 已有 `tool/ptc-dispatch*` 渲染，但 c-tool 逐工具接管在 PTC 根（仅 `run_code`）下没有作用对象；按 D5 保持现状，不接管 PTC、不加 PTC 配置/验收。

### 5. rc.4 临时安装真机探针发现（时序）

1. 探针在临时 profile 注入只读插件（`tmp/rc4-home`，后已清理），记录 `tools.getAll(agent)` 与 c-tool 接管结果。
2. 修复前：c-tool 立即 `admit` 时 `team_task_*` 未开放（agent 视图 33 个工具）；`setImmediate` 后才出现（37 个，含 `team_task_*`）；最终 `team_task_*` 以宿主完整定义出现，未被收短。计时探针：`agent/created` 监听器内 `count=33 team=[]`；`microtask` / `queueMicrotask` 仍为 33；`setImmediate` / `setTimeout(0)` 为 37 且含 `team_task_*`；100ms 后为 38。
3. 修复：`agent/created` 只排宏任务定时器；`setTimeout(0)` 后 `admit`；并在 `agent/inbox/inserted` / `agent/inbox/claimed` 前同步兜底 `admit`（`ToolStep.capture` 之前）。
4. 修复后探针：agent 视图 38 个工具；`bash` / `apply_patch` / `team_task_*` 为占位 schema（已收短并纳管）；`read` / `write` / `edit` / `web_fetch` / `c_run` / `c_tool_query` 为完整定义；`exit_plan_mode` 不存在；`c_tool_query` 查 `bash` 返回 `{ ok: true, state: "revealed", delivered: true }`；`cTool.register` 的 `probe_extra` 以短定义出现、注销后移除；无 `[c-tool]` 告警。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd）

### 已定（用户 2026-12-18 裁定）

1. **整体路线 A**：适配 rc.4 根注册表并恢复 `c-tool` 接管；不走整体 B（接受回退降级），不改为整体 C（宿主 guidance/registry 重构）。
2. **D1 兼容策略：选定 b**——仅适配 `dsh 0.3.0-rc.4`，不兼容 `dsh 0.2.2-rc.5`；删除 rc.5 旧读面与旧 fake 路径，旧 rc.5 基线 94 例只作改动前对照。
3. **D2 条件工具策略：选定 c**——使用显式条件工具名单；用户要求完全不使用宿主的 plan-mode 工具。实现口径：新增 `conditionalTools`（缺省为 rc.4 已知条件工具 10 个，含 `exit_plan_mode` 与 `document_*`）；`exit_plan_mode` 与 `document_*` 不在 `plainWhenTools` / `allowedWhenTools` 中，默认经 `restrict({ deny })` 预先移出（即使未挂载/未提供也接受）；本仓 profile 继续停挂官方 plan-mode，不调用其工具。`web_*`、`team_task_*` 仍在 `plainWhenTools` 按普通工具处理；未列入名单的可见工具按普通工具收短。
4. **D3 动态工具与同步范围：选定 a**——快照式接管：接管时与根 Agent 出现时读取 `getAll(agent)` 的快照并收编；不追运行期动态新增/撤回。rc.4 实测 `tool-agent-team` 监听器晚于 c-tool，故新 Agent 的接管延后到当前宏任务末（并在 inbox 前兜底），以确保创建期提供的 `team_task_*` 进入同一快照。
5. **D4 根就绪与接管时序：选定 a**——立即尝试 + 容错重试：`TOOL_REGISTRY_UNAVAILABLE` 时只告警 `root-pending` 一次并监听 `tools/change` 重试，监听器不抛错；等待期间 `cTool.register` 的工具先按完整定义登记，接管成功后重呈现为短定义。
6. **D5 PTC 根与任务边界：保持现状**——不适配 PTC、不使用 PTC；本仓 profile 保持 native 根。实现只在检测到 PTC 根（`getAll()` 仅 `run_code`）时告警 `ptc-unsupported` 一次并保持宿主原样，不接管 PTC 工具面；不新增 PTC 配置/验收。
7. **D6 验收环境：用户选定**——用户自行安装 Node 26 等并手动启动；本任务完成变更后通知用户；本机自动测试由本任务执行，rc.4 真机验收由用户完成。
8. **D7 测试与切换口径：已执行（临时 DSH_HOME 已就绪）**——Node 26.15.1 与 `dsh 0.3.0-rc.4` 已安装在非 fnm 默认环境，测试与临时安装均用 `fnm use 26` 显式启用；临时目录安装测试通过后，`fnm default 26` 已执行，默认环境为 `v26.15.1`；最终临时 `DSH_HOME` 为 `tmp/rc4-home`（`fff` 与 `fff-test` 均已安装、`--dump-config` 自检通过、无探针残留），保留供用户启动；真实 `~/.dsh/profiles/fff` 与 `fff-test` 未修改。用户 2026-12-18 后续明确“用临时目录作为 DSH_HOME 安装和测试，安装好后用户来启动”，故不再执行真实 profile 同步。另按用户 2026-12-18 后续要求，从真实 `~/.dsh/profiles/fff` 与 `fff-test` 只读复制模型配置到临时对应 profile 以便测试；真实文件未改。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

1. 任务拆分（已完成部分）：
   1. 配置与类型：新增 `conditionalTools` 显式条件名单；初始工具支持精确名恒为初始、通配按已知名展开；保留 `allowedWhenTools` / `plainWhenTools` 语义。
   2. 宿主读面：`c-tool/src/host.ts` 改为 rc.4 `getAll(scope)` / `register` / `restrict` 读面；移除 `definitions` / `schemas` / `executable`；按 Agent 快照收编、显式条件移出、预 deny（接受未知名）、`getAll(agent)` 残留与影子自检；根探测区分 root 未就绪与 PTC 根。
   3. 接线：`c-tool/src/index.ts` 增加 `tools/change` 重试、等待期 cTool 登记记录与接管后重呈现、新 Agent 延后 admit 与 inbox 兜底、PTC 跳过告警；原门禁、冻结、揭示、拒绝登记口径保留。
   4. 测试：`c-tool/tests/fake-ctx.ts` 改为 rc.4 根注册表语义（unscoped/Agent 可见、条件 offer/withdraw、agent 影子、restrict 预 deny、rootReady/ptcRoot）；迁移旧用例并新增条件名单、延迟根重试、重呈现、PTC 跳过、team 晚提供方、inbox 兜底等用例；旧 rc.5 路径与测试删除。
   5. 文档：`c-tool/README.md`、`c-tool/DESIGN.md`、`c-tool/cordis.patch.yml` 注释与配置清单更新。
   6. 验证：c-tool 单测（Node 26 与 Node 24）、全仓 check / build / test / check:docs、临时目录 rc.4 安装与真机探针；默认 fnm 切换；真实 profile 同步审批未通过后停止该动作。
2. 计划改动文件清单（实际改动）：
   1. `docs/BACKLOG.md`（已改：本条目〔进行中〕）、`docs/implementation/2026-12-18-c-tool-rc4-takeover.md`（已建并更新）；
   2. `c-tool/src/types.ts`（新增 `conditionalTools` 配置类型）、`c-tool/src/config.ts`、`c-tool/src/host.ts`、`c-tool/src/index.ts`；
   3. `c-tool/cordis.patch.yml`（手工改注释与 `conditionalTools` 列表，不跑 yq）；
   4. `c-tool/tests/fake-ctx.ts`、`c-tool/tests/host.test.ts`、`c-tool/tests/apply.test.ts`、`c-tool/tests/scope-all.test.ts`、`c-tool/tests/config.test.ts`；
   5. `c-tool/README.md`、`c-tool/DESIGN.md`。
3. 未改动/明确不做：
   1. 未改 `TUI/src/app/adapter/host-panels.ts` 等 TUI `/tools`、`/fork` 代码；未改 `e2e/new-gen.test.ts`；未跑 `test:e2e` / smoke；
   2. 未改根 `package.json`、`scripts/install.sh`、`scripts/test-install.sh`、README 宿主版本引用、各包 `engines`（宿主抬版属另一任务）；
   3. 未改 `c-tool/src/present.ts` / `gate.ts` / `tool.ts` / `reveal.ts` / `freeze.ts`、`c-tool/PLAN.md` / `TASKS.md`、`docs/host/DSH-CTX-API.md`；
   4. 未升级真实 `~/.dsh/profiles/fff`（审批未通过）与 `fff-test`；未在真实 profile 启动验收；
   5. 未提交、未推送；未归档追踪文档、未清理 BACKLOG 条目。

## 实现记录

1. 2026-12-18：登记 BACKLOG 条目〔进行中〕、建追踪文档；完成 rc.4 工具根注册表、条件提供方、`ToolStep.capture` 时序与 c-tool 现状调研；给出 D1–D6 决策与方案。
2. 2026-12-18：用户回复 D1 b（仅 `0.3.0-rc.4`，不兼容 `0.2.2-rc.5`）、D3 a、D4 a、D6 用户安装 Node 26/手动启动；D2 要求详解；D5 询问 TUI PTC；要求测试通过后升级 profile。更新调研/决策，补充 TUI/PTC 调研（§4）。
3. 2026-12-18：用户最终裁定 D2 c（完全不使用宿主 plan-mode 工具）、D5 保持现状（不适配/不使用 PTC）、D7 已装 Node 26 + rc.4（非默认 fnm 环境，需 `fnm use`；临时目录测试；全测试通过后切换默认环境到 Node 26）。
4. 2026-12-18：实现配置/类型、`host.ts` rc.4 读面、`index.ts` 重试/重呈现/延后 admit/PTC 跳过；把 fake 改为 rc.4 语义并迁移测试；首次 rc.4 真机探针发现 `team_task_*` 晚于 c-tool 提供导致未收短，按 §5 修正为延后 admit + inbox 兜底后探针通过。
5. 2026-12-18：更新 c-tool README/DESIGN/cordis.patch.yml；`format`、全仓 check/build、c-tool Node 26 单测、全仓 Node 24 干净环境测试、Node 24/26 探查、临时 rc.4 profile 安装/同步/探针；执行 `fnm default 26`；真实 profile 同步命令审批未通过后停止，未改 `~/.dsh`；清理本次 `tmp/` 探针、日志与临时 `DSH_HOME`。

## 偏差

1. **D3 a 立即 admit 假设被真机修正**：原调研假设 event 监听顺序下 team 提供方先于 c-tool 完成；rc.4 实测 `tool-agent-team` 的 `agent/created` 监听器晚于 c-tool（探针 33 → 37 个工具），立即 admit 漏掉 `team_task_*`。已在 `agent/created` 延后到当前宏任务末并在 `agent/inbox/*` 前兜底；仍是创建期快照，不追运行期动态变化（符合 D3 a）。
2. **D1 b 测试替换**：rc.5 基线 94 例改为 rc.4 fake 下 101 例；删除旧读面/fake 兼容方法（`definitions` / `schemas` / `executable` 等），旧 rc.5 `e2e` / `E2E_TOOLS=1` 不再作为验收；未运行 `test:e2e` / smoke。
3. **D2 c 增加 `conditionalTools` 与类型文件**：原计划文件未列 `c-tool/src/types.ts`，因 D2 c 需在 `CToolConfig` 增配置键而修改；默认条件名单 10 个含 `document_*` 与 `exit_plan_mode`，比旧默认静态移出范围更显式；`document_*` 未挂载也预先 deny。
4. **D5 的 PTC 守卫**：为保持“不适配 PTC、保持现状”，在根探测增加仅 `run_code` 判定，PTC 根只告警 `ptc-unsupported` 并保持宿主原样；这是跳过接管的最小保护，不构成 PTC 支持。
5. **D7 真实 profile 曾未升级、临时 DSH_HOME 曾保留**：`fnm default 26` 已执行（默认 `v26.15.1`）；真实 `~/.dsh/profiles/fff` 的 `--sync` 命令需写工作区外，审批未通过（`c-run: 审批未通过(rejected)`），未重试、未改 `~/.dsh`。用户随后明确以临时目录作 `DSH_HOME` 安装后由用户启动，故最终安装保留在 `tmp/rc4-home`（`fff` / `fff-test`）；真实 profile 当时仍为旧插件快照，未升级（后续：用户已于 15:53 同步真实 `fff` / `fff-test` 并在 15:54 重启验收，临时物已清理，见测试与证据第 12 条与收尾）。
6. **Node 26 全仓测试不兼容**：24 个包 `test` 脚本含 Node 26 已移除的 `--experimental-transform-types`（`node: bad option`）；去掉该参数后 `c-parse` / `c-command` / `c-sync` / `c-channel` / `c-push` / TUI 因不可擦除 TS 语法（如构造器参数属性）失败。全仓测试改在 Node 24（干净环境）执行并通过；Node 26 仅跑 c-tool 单测与 rc.4 临时安装/探针。未修改测试脚本或源码（超出本任务范围）。
7. **TUI 环境变量导致的基线失败**：当前 DSH 会话环境带 `DSH_RESTART_FILE`，使 TUI 两个退出链用例失败（4 选项 / 退出 75）；`env -u DSH_RESTART_FILE -u DSH_TUI_RESTART_FILE` 后 TUI 1337 例全过；属环境因素，非本次代码回归。
8. **Node 26 安装目录无 pnpm**：`v26.15.1` 安装目录的 `bin` 无 `pnpm` / `corepack` shim；当前工具会话的 PATH 仍可能命中旧 multishell 的 pnpm，但新终端若找不到 pnpm，跑 `scripts/install.sh` 或 `pnpm` 前需先安装或启用 pnpm。临时安装/同步时用 PATH 前置 v24 的 corepack shim 执行。
9. **收尾与文档状态**：用户后续选择正式宿主抬版（b），另见追踪文档 `docs/archived/2026-12-18-host-upgrade-0.3.0-rc.4.md`；根 README/README.zh、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/BACKLOG.md` 基线与完成索引已由该任务回写。用户已同步真实 `fff` / `fff-test` 并重启验收（见测试与证据第 12 条）；本条目已关闭、本追踪文档移入 `docs/archived/`。
10. **pnpm 副作用已还原**：期间 pnpm 调用自动改写了根 `package.json`（新增 `packageManager`）与 `pnpm-lock.yaml`；已核对与本任务无关并用 `git checkout -- package.json pnpm-lock.yaml` 还原，最终 diff 不含这两个文件。

## 测试与证据

1. 语法/类型：`cd c-tool && node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` → 退出码 0。
2. c-tool 单测（Node 26.15.1）：`node --test 'tests/*.test.ts'` → `tests 101 / pass 101 / fail 0`；含新增条件名单、根未就绪重试与重呈现、PTC 根跳过、team 晚提供方延后 admit、inbox 兜底、配置校验用例。
3. 全仓静态检查（Node 26.15.1 + pnpm 12.30.1）：`pnpm run check` → 退出码 0，21 包全 `OK`；`pnpm run build` → 退出码 0，21 包全 `OK`。
4. 全仓测试（Node 24.16.0，`env -u DSH_RESTART_FILE -u DSH_TUI_RESTART_FILE`，`TEST_CACHE=0 pnpm run test`）→ 退出码 0，21 包全 `OK`：c-parse 93、c-command 84、c-path 50、c-cascade 60、c-boundary 63、c-sync 74、c-tool 101、c-memory 93、c-spawn 98、c-constrain 62、c-run 128、c-channel 95、c-guide 91、c-push 92、c-flow 219、c-flow-plan 13、c-flow-pipeline8 13、c-file 43、c-group 68、preference-analysis 2、TUI 1337，全部 `fail 0`。
5. 文档检查：`pnpm run check:docs` → `✓ check:docs 通过: 97 篇现行 Markdown / 710 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`format` 已应用于本次改动的 TS/MD（`cordis.patch.yml` 按原格式手改，未跑 yq）；`git diff --check` 退出码 0。
6. 临时 rc.4 安装（最终交付状态）：`fnm use 26`；`DSH_HOME=$PWD/tmp/rc4-home sh scripts/install.sh --skip-dsh --dsh-version 0.3.0-rc.4 --profile fff --skip-build` → 退出码 0；生成 `fff`（21 个插件 + dsh-base，file: 快照）与 `fff-test`（link: 开发 profile）；两者 `--dump-config` 自检均通过；安装后的 `c-tool` dist 含新读面（`conditionalTools` / `pendingAdmits` 等），无探针插件；临时 TUI 启动检查无 `[c-tool]` 告警（`PROVIDER/MODEL:none`，模板占位模型）。`tmp/rc4-home` 保留供用户启动。 随后按用户要求从 live profile（`~/.dsh/profiles/fff` 与 `fff-test`）复制模型配置（`agent-default-model`、`llm-pi-ai`、`subagent-model-selection-settings`）到临时 `fff` / `fff-test`；临时两 profile 的 `cordis.patch.yml` 与 live 对应文件逐字节一致，`--dump-config` 均退出码 0、无告警；临时 TUI 启动状态行显示 `tg/ds41f:low`（live 模型），无 `[c-tool]` 告警。
7. rc.4 真机探针（临时 profile + 只读探针插件，已清理）：
   1. 启动后无 `[c-tool]` 告警；`apply` 时 unscoped 15 个工具、无 Agent；`agent/created` 后 agent 视图 38 个工具。
   2. 初始工具完整：`read` / `write` / `edit` / `web_fetch` / `c_run` / `c_tool_query` 均为完整 schema；`exit_plan_mode` 不存在，`plan-mode` 未挂载。
   3. 非初始宿主工具收短：`bash` / `apply_patch` / `team_task_create` / `team_task_list` / `team_task_get` / `team_task_update` 的 `parameters` 为宽松占位（`description: 完整参数 schema 经 c_tool_query 查询`），说明等于短说明。
   4. `c_tool_query` 揭示：`query.execute({ name: "bash" }, { agent, callId: "probe-call" })` → `{"ok":true,"name":"bash","state":"revealed","delivered":true,"text":"已揭示工具 bash: 完整说明与参数 schema 已注入本会话, 可直接调用"}`。
   5. `cTool.register` 的 `probe_extra` 以短定义呈现，`dispose()` 后从 agent 视图移除。
   6. 修复前对比：同一探针曾见 `team_task_*` 为完整定义；计时探针确认 team 在 `setImmediate` 后才出现；修复后复测占位 schema 生效。
8. 环境切换：`fnm default 26` 已执行；`readlink -f ~/.local/share/fnm/aliases/default` → `/home/guochang/.local/share/fnm/node-versions/v26.15.1/installation`；`fnm list` 显示 `v26.15.1 default`。
9. 真实 profile：`--sync --dry-run` 退出码 0（仅打印）；真实写入审批被拒（`c-run: 审批未通过(rejected)`），未执行、未重试；`~/.dsh/profiles/fff` 与 `fff-test` 未改。
10. 清理：删除探针插件与探针/测试/构建/同步日志（`tmp/probe-*`、`tmp/rc4-probe.yml`、`tmp/tui-run.log`、`tmp/tui-test.log`、`tmp/test-node24.log`、`tmp/test-full-node24.log`、`tmp/build-final.log`、`tmp/build-last.log`、`tmp/sync-final.log`、`tmp/sync-real-dry.log`、`tmp/rc4-install.log`、`tmp/rc4-start-check.log` 与检查产生的会话目录）；临时 `DSH_HOME` 重新安装为干净的 `tmp/rc4-home` 并保留（用户将启动）；原有 `tmp/` 文件未动；tmux 检查会话已关闭。
11. 用户验收：2026-12-18 用户运行 `./tmp/run-rc4.sh` 启动临时 profile（模型配置已从 live profile 复制），反馈“可以正常启动”。

12. 真实 profile 安装与重启验收（2026-12-18 15:53–15:58）：
    1. 用户同步 `~/.dsh/profiles/fff` 与 `fff-test`（15:53）：21 个包 `dist` 下 `.js` 与仓库逐字节一致；c-tool 的 `cordis.patch.yml` 哈希一致；21 包 `engines.node` 均为 `^24.22.3` 或 `>=26.13.1`；`fff` 的 `package.json`（12-11）、`pnpm-lock.yaml`（07:56）、`cordis.patch.yml`（12-17）mtime 未变、无备份，`cordis.yml` 于 15:54 重生成。
    2. 当前进程 PID 3288605 于 15:54:08 启动，命令 `dsh --profile fff -c`，Node `v26.15.1`、`dsh 0.3.0-rc.4`，cwd 为仓库。
    3. 重启前 15:29–15:48 请求头为 38 工具、无 `c_tool_query`、全量 schema（旧快照回退）；重启后 15:54:28 与 15:58:04 请求头为 39 工具：21 个初始工具完整 schema + 18 个非初始工具短说明与宽松占位，`c_tool_query` 在位，`exit_plan_mode` / `document_*` 已静态移出；宿主初始工具定义与回退前原定义逐字段一致。
    4. S 级 `revealed-tools` 为 `["bash","subagent"]`，重启后自动读回；`bash` 调用通过门禁并按完整 schema 校验（缺 `description` 时报 `参数不符合完整 schema: 参数 description 是必填项, 未给`，补齐后 `echo c-tool-bash-ok` 成功）；`c_tool_query` 以完整初始工具呈现。

## 收尾

1. 用户 2026-12-18 确认临时 profile 可正常启动，随后选择正式宿主抬版（b），同步真实 `fff` / `fff-test` 并重启；验收与清理记录见测试与证据第 12 条。
2. 清理：关闭 tmux 测试会话 `rc4test` / `rc4run` / `rc4live`（PID 3025408 / 3122085 / 3139740）；清空仓库 `tmp/`（约 825M，含 `rc4-home`、`run-rc4.sh` 与历史测试备份）；保留 tmux `dsh`（web profile）与当前 kitty DSH 会话；`/tmp/dsh-*` 运行目录未动。
3. 文档：本文移入 `docs/archived/`；`docs/BACKLOG.md` 移除本条目并更新基线/完成说明；完成索引补第 82 条；宿主抬版追踪文档见 `docs/archived/2026-12-18-host-upgrade-0.3.0-rc.4.md`。
4. 提交：`feat(c-tool)`；关闭收尾随 `chore(host)` 提交，为最后一次相关提交；未推送。
