# 新代实现 批次 4: 流程（接取条目：docs/BACKLOG.md「新代实现 批次 4: 流程」）

状态：完成　　开启：2026-12-06　　关闭：2026-12-06

本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。关闭后归档于 `docs/archived/`，只作批次 4 的过程记录与验收依据。
工作树：`.worktree/new-gen`（分支 `next`）。方案依据：`docs/new-generation/IMPLEMENTATION.md` 第 3 节层表、第 4 节批次表第 4 行、第 4.1 节批次内流程、第 5.0 节公共接口契约、5.15 包要点；包边界见 `docs/new-generation/PACKAGES.md` 第 15 节。

## 目标

按层建流程包 `c-flow`：任务树（目标 / 执行规划 / 验收命令 / 验收标准 / 执行后端）+ 自动验收 + 变更日志 + 回滚 + 固定模式注册面 + 四个服务方法 + 三个模型工具 + 五个 slash 命令。批次 1–3 已交付它依赖的 `c-push` / `c-guide` / `c-run` / `c-memory` / `c-boundary` 与登记面 `c-tool` / `c-command`，本批直接用真实实现，不交桩。

## 计划改动文件清单

1. 新增包目录 `c-flow/`：`package.json`、`tsconfig.json`、`cordis.patch.yml`、`LICENSE`、`src/index.ts`、`tests/`、`README.md`（骨架已落）。
1. 包内文档：`c-flow/PLAN.md`、`c-flow/TASKS.md`、`c-flow/DESIGN.md`（按 `docs/PACKAGES.md` 口径，`c-flow` 为重包）。
1. 包依赖安装产物：`c-flow/node_modules/`（忽略）与 `c-flow/pnpm-lock.yaml`。
1. 受影响包回改（用户 2026-12-06 口径，批次 3 的 `c-push` 改为心跳语义）：`c-push/src/cycle.ts`（新增 `HEARTBEAT_TEXT`、`none` 分支注入）、`c-push/tests/heartbeat.test.ts`（新增）、`c-push/tests/integration.test.ts`（抛错口径改为按心跳注入）、`c-push/PLAN.md`（第 2 节第 5 条与第 7.6 节）。
1. 文档：`docs/BACKLOG.md`（本批次条目与批次完成登记）、`docs/new-generation/IMPLEMENTATION.md`（本批口径回写：c-push 心跳、c-flow 依赖增 c-cascade、5.15 与 5.0.1 / 5.13）、`docs/new-generation/PACKAGES.md`（第 13、15 节回写）、本文件。
1. 测试用临时 profile：`profiles/new-gen-batch4/`（`package.json` / `cordis.patch.yml` / `pnpm-workspace.yaml` / `README.md`），停挂宿主的 `goal` / `goal-round-driver` / `tool-goal` / `command-goal` / `tool-todo` 五个条目（决策 17 取 b）；在用 profile 与 `profiles/example` 不动。
1. 不动：批次 1–3 其余 13 个包（接口不变）、根脚本与根清单、`docs/host/`、`docs/STATUS.md`、`docs/ROADMAP.md`、在用 profile。

## 调研

来源：旧代五包实现（`main` 分支只读核对）+ 新代已建成 14 包的公开类型与服务面（`next` 分支只读核对）+ `docs/host/`。未改任何文件。

### 旧代事实（`main`）

1. 旧代没有统一流程包：流程定义（`flow-track` 八阶段 / `plan-mode` 三段）与引擎（`task-engine`）分开，定义方只给节点数组，推进 / 校验 / 验收全交引擎（`main:flow-track/src/stages.ts:45`、`main:plan-mode/src/stages.ts:44`）。
1. 节点字段 = `Frame`：id / 父 id / 同父顺序 / 标题 / 目标 / 验收数组 / 是否需再拆 / 状态 / 子 id / 产出 / 重试计数 / 打回反馈 / 执行后端 / 顺序强制；验收条目五字段 `id / check / level / command / outputSchema`；执行后端 `ExecutorSpec` 含 `kind / model / budget / prompt / script / command / cwd / isolate`（`main:task-engine/src/types.ts:10`、`:40`、`:105`）。
1. 存续：任务树是**内存事件流**（13 类 `PlanEvent`，每条带 `seq` / `time`，树由事件折叠物化），只有配置 `snapshotPath` 才落 JSON，`apply` 不自动读回（`main:task-engine/src/plugin.ts:378`、`main:task-engine/src/engine-store.ts:174`、`main:task-engine/src/engine.ts:697`）。
1. 推进由模型工具触发，引擎不自发（`nextReady()` 只在 demo / 测试用，`main:task-engine/src/engine-store.ts:72`）；硬约束两条：前序兄弟未 `done` 拒绝推进（`main:task-engine/src/order.ts:29`）、父帧全部子帧 `done` 才 join 复核（`main:task-engine/src/engine-flow.ts:269`）。
1. 验收在 `task_stop` 内自动跑：mechanical 由插件 `execFile("/bin/sh", ["-c", cmd], { timeout })` 起子进程（缺省 30 秒），human 走 `ctx.approval.request`、semantic 走裁决子代理；失败打回并累加 `retryCount`，达 `maxRetries`（缺省 8）置 `failed` 并向父链传播（`main:task-engine/src/engine-flow.ts:95`、`:156`、`main:task-engine/src/command.ts:9`、`main:task-engine/src/gate.ts:28`）。
1. 验收命令不经宿主审批链、不读 `/policy`，因此不弹审批面板；需要面板的只有 human 级验收（`main:task-engine/src/acceptance.ts:107`、`main:task-engine/src/plugin.ts:153`）。
1. 阶段记录（`flow-track`）落 memory-base `kind flow` / `tier project`，字段 `id / slug / stage / status / body / createdAt`，同阶段写是替换、下一阶段写是追加；无总量上限，列举缺省 50 条，注入摘要截 120 字（`main:flow-track/src/store.ts:77`、`:250`、`main:flow-track/src/tools.ts:143`、`main:flow-track/src/inject.ts:44`）。
1. 任务树本身无回滚；回滚只在记录层，语义是真删「目标阶段之后的记录」，不可逆（`main:flow-track/src/policy.ts:144`、`main:flow-track/src/tools.ts:313`）。
1. `plan-mode` 只读靠 `tools/pre-execute` 钩子：按会话映射推段（探索 / 计划只读），对写面工具与命令白名单分类拒绝，错误码 `plan_stage_readonly`，判定在 `main:plan-mode/src/guard.ts:139`、文案 `:160`。
1. `flow-arbiter` 是会话级单选 + 入口工具名唯一映射，冲突自动顶替、不重建树（`main:flow-arbiter/src/state.ts:137`、`:110`）；旧代没有独立 `switch` 机制。
1. `goal-contract` 把 Done-when 条款以 JSON 段嵌进 goal 的 `objective`，只做形状校验与写入回读比对，从不执行命令（`main:goal-contract/src/contract.ts:80`、`main:goal-contract/src/tool.ts:279`）。

### 新代已有接口（`next`）

1. `cPush`：`register(judge) => 注销` / `advance()` / `pause()` / `schedule(input) => 注销`；`PushJudge = (trigger: "turn-end" | "timer", sessionId) => { inject, text? } | Promise<...>`；判定链按注册序逐个 `await`，单次回调超时 5000 毫秒；三个方法都不收会话 id，只服务根会话（`c-push/src/types.ts:9-57`、`c-push/src/index.ts:106-135`、`c-push/src/judge.ts`）。
1. `cRun.exec({ script, language?, cwd?, approval?, env?, timeoutMs? })` → `{ stdout, stderr, code, truncated?, overflowPath?, timedOut? }`；`approval` 缺省 `never`，超时缺省 60 秒、上限 600 秒，超时 `code` 回 124（`c-run/src/index.ts:50-84`、`c-run/src/config.ts:12-21`）。
1. `cMemory`：`write({ level: "S", category, key, text, sessionId })` / `read(["S"], category, sessionId)` / `search` / `memorize(owner, text)`（写空即撤销 C 级保持位）；`(level, category, key)` 唯一，删 key 缺省删整分类（`c-memory/src/types.ts:10-113`）。
1. `cBoundary.register({ id: "<包名>:<用途>", use?: "judge" | "observe", stage: "pre-execute" | "approval" | "post-execute", callback })` → 注销；回调返回 `{ verdict: "allow" | "deny" | "review", reason? }` 或 `undefined` 弃权；`id` 的 `:` 前段取注册者，优先级表 `PRIORITY_OWNERS = ["c-tool", "c-constrain", "c-run", "c-flow"]` 已为 `c-flow` 预留末位（`c-boundary/src/types.ts:14-136`、`c-boundary/src/registry.ts:18-27`）。
1. `cTool.register({ name, description, parameters, execute(input, context?), shortDescription?, available?, initial?, source? })` → `{ name, dispose() }`；冻结后登记返空句柄并告警一次（`c-tool/src/types.ts:13-115`、`c-tool/src/index.ts:221`）。
1. `cCommand.register({ name, description, params?, subcommands?, execute?, validate?, definitionId?, attachments?, recordInput? })` → 注销；命令名 `^[a-z][a-z0-9-]*$`；`execute` 与子命令双空在注册期拒绝；枚举与同级子命令重名拒绝；`completions(prefix?)` 投影（`c-command/src/spec.ts:19-105`、`:120-239`）。
1. `cCascade.subscribe(event, "notify" | "hook", callback, { prepend? })` → 注销（`c-cascade/src/types.ts:9-58`）。
1. `cGuide.register({ id, match, nodes, text, delivery?, timesPerTurn? / turnsPerTime?, source? })` → `{ id, dispose() }`，`delivery` 缺省 `steer`（`c-guide/src/types.ts:11-105`）。
1. 宿主面：`ctx.subagents.startActivation(spec)`（现行面；`start` / `startContinuable` 自 0.2.1-rc.2 起不存在，`docs/host/HOST-PACKAGES.md:90` 记载过期）；`ctx.workflowEngine.start({ script, meta, parent, args?, signal? })` → `{ id, result, cancel, dispose }`，`parent: Agent` 必填；`ctx.approval.request({ agent, toolName, callId?, reason?, signal? })` → `"allowed-once" | "rejected" | "cancelled" | "unavailable"`；`ctx.sessions.get(id)` / `list()`；`agent.followup(message)` / `steer(message)`（`docs/host/HOST-PACKAGES.md:90`、`:108`、`docs/host/DSH-CTX-API.md:26-34`、`:89-106`、宿主 `subsystems/subagent.zh.md:445-618`、`workflow.zh.md:21-111`）。
1. 装配与测试惯例：`name` / `provide` / `apply(ctx, config)` + `ctx.effect` 卸载；只在调用期 `ctx.get` 加结构类型，缺面只告警；用例用 `node --test` + 各包 `tests/fake-*` 假宿主，无 vitest / jest（`c-push/tests/fake-host.ts:139-312`、`c-boundary/src/host.ts:132-150`）。

### 与新代规划的两处事实偏差（本批按现行面写）

1. `docs/host/HOST-PACKAGES.md:90` 仍写 `ctx.subagents` 有 `start` / `startContinuable`，与 `docs/host/HOST-UPGRADE-0.2.2-rc.3.md:93-102` 及本机 0.2.2-rc.5 宿主文档冲突；`c-flow` 按 `startActivation` 写。
1. `docs/host/DSH-CTX-API.md` 无 `subagents` / `workflowEngine` / `commands` 正文小节，相关事实只能引 `HOST-PACKAGES.md`、升级文档与宿主导包文档。

## 决策

用户 2026-12-06 逐项裁定：第 1、2、6、7、17 项有单独指示，第 3、11、12、13、16、18 项按推荐，第 4、5、8、9、10、14、15 项继续讨论。决策项按主题分组：存续（1–3）、推进与验收（4–7）、执行后端（8–9）、阶段门禁（10–11）、模式与仲裁（12–13）、注入与依赖（14）、命令面与回执（15–16）、profile 与收尾（17–18）。

1. 任务树的作用会话范围
   - (a) 只根会话一棵树（与 c-push 的单份推进状态一致），存储按根会话 id 落 S 级
   - (b) 每个会话各一棵，按 sessionId 隔离
   - 选定 **(b)**：树按 `sessionId` 各存一份，`cMemory` 的 S 级库本身按会话分开，隔离由存储层直接给出。落实口径：推进循环仍只服务根会话（`cPush` 只有一份推进状态、三个方法都不收会话 id），子会话的树由 `c_flow_*` 工具与命令按其会话 id 建、查、回滚，但不由 c-push 自动推进；子会话推进留给批次 8 或后续条目。
1. 存续介质与键结构（S 级，细分到每条一条）
   - (a) 三条目 `tree` / `stages` / `log`，各自独立写
   - (b) 单条目 `state`，整棵 + 记录 + 日志一起写
   - (c) 每节点一条 + 每记录一条
   - 选定 **(c)**，并按「尽量细分」落实到键：树元数据 `flow-meta` / 键 `meta`（根节点 id、当前节点 id、模式、建树时间）；每个节点 `flow-node` / 键 `node/<节点 id>`（父 id、顺序、目标、执行规划、验收命令、验收标准、执行后端、状态）；每条阶段记录 `flow-stage` / 键 `stage/<序号>`；每条变更日志 `flow-log` / 键 `log/<序号>`。理由：决策 7 取「不设上限」后，记录与日志的追加写必须是常数代价，细分到每条才不重写历史；`cMemory.read` 按分类整批返回，读树时只读 `flow-node` 与 `flow-meta`，不会把记录一起读回。一致性：一次推进先写记录、再写日志、最后写节点与元数据；崩在中间时节点仍是旧状态但记录已留证据，下次启动可按记录重算。
1. 节点 id 方案
   - (a) 递增短 id（`root` / `n1` / `n2`…），命令面回滚直接写 id
   - (b) 层级路径（`1.2.3`）
   - (c) uuid
   - 选定 **(a)**：`flow rollback <nodeId>` 与 `c_flow_*` 的参数都要手写，短 id 最省事；旧代帧 id 也是「前缀 + 序号」形态（`main:task-engine/src/engine.ts:246`）。
1. 验收的执行归属与收尾（cPush 单次判定回调有 5 秒超时；`cRun.exec` 缺省 60 秒、上限 600 秒）。按第 19 项，c-push 只负责防停、不承载任务内容，故本项只问「长任务由谁持有、结果由谁写回并推进」，与内容投递通道无关
   - (a) 判定回调里同步 `await` 验收，超时就下一轮再验
   - (b) 判定回调里异步启动验收（不 `await`），结果写树，下一轮据结果推进
   - (c) 只在显式入口（`c_flow_run` 的 continue、`c_flow_status`）跑验收，判定回调只返回防停提示
   - (d) 引擎侧「推进任务」串行执行：回调只查有无进行中的任务（有则不启动），没有就启动任务并立即返回「需要继续 + 一行防停提示」（节点正文经 c-guide / c-memory 投递，不在回调里）；任务本体依次做执行后端 → 验收命令 → 写阶段记录与日志 → 更新节点状态 → 通过则前移一步 → 任务结束
   - 选定 **(d)**（2026-12-06 定稿，触发源按第 21 项）：执行与验收收进 c-flow 自己的推进任务，串行执行且同一会话同时只跑一个；推进任务由 c-flow 订阅的 `turn/end` 启动，不经 c-push 判定回调，因此不再受 5 秒限制。每次推进一个节点（4.1）、失败打回下一轮重试（4.3）、卸载与回滚时中止（4.4）、内容投递归 c-guide 与 c-memory（第 19、22 项）。理由：(a) 撞 5 秒超时，(b) 把生命周期塞进回调且一个节点要等两轮，(c) 把自动验收退化成人按一下；本方案回调恒快、验收可跑任意长，用例注假 `cRun` 后可直接 `await` 任务结束，机械可判。
1. 验收口径的分级
   - (a) 只做 mechanical（`cRun.exec` 退出码 0 即通过）
   - (b) mechanical + human 门禁（`ctx.approval.request`，`allowed-once` 才算过）
   - (c) mechanical + human + semantic（semantic 起一次性子代理裁决）
   - (d) mechanical + 门禁 = 阶段末需显式 `c_flow_run continue` 才推进（不弹面板）
   - 选定 **(c)**（2026-12-06 定稿，只取 mechanical 与子代理两项）：验收先跑节点的机械命令（`cRun.exec` 退出码 0），需要语义判断的节点用一次性子代理验收（`ctx.subagents.startActivation`，由子代理回结论）；human 门禁（审批面板）不在本批，留到批次 5 的模式阶段声明。无验收命令的节点视为通过并记一条 `skipped`。
1. 验收失败的推进语义
   - (a) 打回当前节点并继续注入（带重试计数与上限）
   - (b) 停在当前节点、不推进、把失败原因写阶段记录并注入提示（不设重试计数）
   - 选定 **(a)**：打回并累计重试次数，达上限后置 `failed` 并停住；上限本方案取 8（对齐旧代 `maxRetries`，`main:task-engine/src/gate.ts:28`），做成配置键。
1. 验收命令与阶段记录的上限
   - (a) 阶段记录留最近 N 条（本方案取 N = 200），超出丢最早
   - (b) 不设上限，全部保留
   - 选定 **(b)**：阶段记录与变更日志全部保留；代价是条数随时间增长、`read` 全量返回变慢，记为风险并在 BACKLOG 登记「记录与日志的归档或清理」新条目交后续批次。
1. 执行后端（command / subagent / workflow）由谁触发与实现范围
   - (a) 三类全实现
   - (b) 本批只实现 command，另两类回明确失败并记 BACKLOG 条目
   - (c) 三类全实现，subagent / workflow 只到「拉起并等结束」，不做预算与模型参数
   - 选定 **(c)**：command 走 `cRun.exec(approval: "never")`，机械可判；`ctx.subagents.startActivation`（现行面，`start` 已不存在）与 `ctx.workflowEngine.start({ script, meta, parent })`（`parent: Agent` 必填，须等 `result` 再 `dispose`）都是可选面、真机联调成本高，故本批只做到「拉起并等结束」，不做预算与模型参数；用例用假面覆盖，真机联调留批次 8。
1. 缺面与运行失败的姿态
   - (a) 一律 fail-closed，不区分缺面与失败
   - (b) 缺面时跳过该后端并按通过处理
   - (c) 分两类：面缺失 → 节点标 `blocked` 并回明确错误（不推进）；运行失败 → 记 `failed` 并停住
   - 选定 **(c)**：5.15 已排除 (b)（会把未执行记成通过）；(a) 把「没装面」与「跑失败」混成一个结果、排查困难，故分两类并各自给状态值。
1. 阶段门禁（只读阶段）的范围
   - (a) 内置写类工具名单 + bash 命令白名单判（对齐旧代 `plan-mode` 的力度）
   - (b) 只拦内置写类工具名单，不解析 bash 命令
   - (c) 本批不实现只读，只做阶段完成门禁
   - (d) 写类工具名单 + 只读阶段整体拦 `bash` 与 `c_run`（不做命令解析）
   - 暂定 **(d)**：写盘要么经写类工具、要么经 `bash` / `c_run`，整体拦这两条通道即可无漏，代价是只读阶段连只读 shell 也不能用，记为风险。后续逐步放开只读类命令：先在 BACKLOG 登记条目「只读阶段逐步放开只读类命令」，落点是把 `bash` / `c_run` 的整体拦收窄成可配置的只读命令白名单（由配置追加，不改接口）。
1. 门禁判定的返回词
   - (a) `deny`（硬拦，原因写当前阶段与下一步）
   - (b) `review`（送审，交宿主审批面板）
   - 选定 **(a)**：只读阶段是硬约束；`c-boundary` 5.3 第 6 条已定「执行前送审只由判别链末位使用」，`c-flow` 是末位但仍按直判处理，不再追加送审语义。
1. `switch <mode>` 的语义
   - (a) 只记「下次起根用哪个模式」，不动当前树
   - (b) 立即用新模式重建根，旧树进终态保留
   - (c) 立即重建根并丢弃旧树
   - 选定 **(a)**：不毁树、不改已在推进的节点的取舍；批次 5 的判据「`switch` 后按新模式推进」由「下次 `c_flow_decompose` 起根缺省用选中模式」满足。
1. `cFlow.select` / 多候选仲裁
   - (a) 无参数时返回候选清单，由模型选（不自动顶替）
   - (b) 自动按任务描述关键词匹配并顶替（对齐旧代 `flow-arbiter`）
   - 选定 **(a)**：自动顶替要入口工具名映射表与拦截链（旧代 `flow-arbiter` 全套，`main:flow-arbiter/src/state.ts:137`），本批只有 `c-flow` 一个包且没有内置候选，等批次 5 两个模式包落地后再看是否需要。
1. `c-guide` 是否留在依赖里
   - (a) 去掉依赖：当前节点目标经 `cMemory.memorize("c-flow", 目标)` 写保持位，回写 `IMPLEMENTATION.md` 5.15 与 `PACKAGES.md` 第 15 节
   - (b) 保留：用 `cGuide.register` 的阶段提示规则做注入
   - (c) 保留声明但本批不用（空依赖）
   - 选定 **(b)**（2026-12-06 用户口径改定，原推荐 (a) 撤销）：c-flow 负责组织任务内容，并配合 c-guide 的投递（`followup` / `steer`）与 c-memory 的 C 级保持位把内容交给模型，故 c-guide 留在依赖里；`IMPLEMENTATION.md` 5.15 的依赖行无需改动，`c-flow/package.json` 保留 `@dsh-toolset/c-guide`。
1. 命令面 `task` / `goal` / `loop` 的输出形态
   - (a) 纯文本缩进树 + 状态行（同旧代 `task_status` 风格）
   - (b) JSON 文本
   - (c) 默认文本 + `--json` 标志
   - 选定 **(c)**：`c-command` 的回执只有 `{ kind, text }`，结构化数据必须自己序列化进 `text`；默认文本供人读，`--json` 供模型与脚本取字段，成本只是每个命令多一个 `flag: true` 的参数分支；TUI 仍走服务面 `status` 取结构化数据，不依赖命令输出。
1. 三个模型工具的回执信封
   - (a) 直接返回数据对象，错误抛异常交宿主工具层
   - (b) 统一 `{ ok, ... }` / `{ ok: false, error, next? }`
   - 选定 **(a)**：与 `c_run` 的 `{ stdout, stderr, code }` 与 `c_memory` 的条目数组口径一致，错误由 `c-tool` 与宿主工具层转成工具错误，不再自造信封。
1. 宿主 goal / todo 的停挂是否本批处理
   - (a) 本批不动 `profiles/`，留到批次 8 或切换时
   - (b) 本批在测试 profile 里停挂
   - 选定 **(b)**：本批在测试用临时 profile 里停挂宿主的 goal 与 todo 插件，避免与 `c-flow` 抢同一份能力；在用 profile 的停挂仍留到切换时。改动范围只限 `profiles/` 下本批新建的临时 profile 目录，不回写在用 profile。
1. 变更日志与回滚的语义
   - (a) 日志记「改动的节点与字段」追加式，回滚 = 删目标节点之后的节点并把目标节点置回未验收，追加一条 `rollback` 记录，不可逆
   - (b) 回滚 = 从日志反演回目标快照（可逆）
   - (c) 回滚 = 只读视图，不改树
   - 选定 **(a)**：可机械判定、与旧代记录层回滚同向（`main:flow-track/src/policy.ts:144`）；反演快照要另存历史树副本，成本与收益不成比例。
1. 任务内容的交付通道，以及 c-push 在其中的角色（2026-12-06 用户口径）
   - (a) c-push 的判定回调携带当前节点目标与验收摘要，由 c-push 注入正文
   - (b) c-push 只负责推进与防停，不承载任务内容；具体任务内容由 c-flow 组织，并配合 c-guide 的投递与 c-memory 的 C 级保持位交给模型
   - 选定 **(b)**：c-push 的职责是让循环不停，不承载任务内容；内容归 c-flow（组织）、c-guide（一次性投递与去重）、c-memory（跨步与跨压缩保持）。连带：第 14 项由原推荐 (a) 改为 (b)，`c-guide` 留在依赖里。
1. c-push 的心跳语义与实现改动（2026-12-06 用户口径）
   - (a) 保持批次 3 现状：无登记方时判定链返 `none`，本轮不注入
   - (b) 改成心跳：只要不是 `pause`，回合末与定时到期就注入一条固定推进消息；登记方存在时仍可用其正文覆盖
   - 选定 **(b)**：c-push 只负责不让会话停下来，不管任务状态。改动落点为 `c-push/src/cycle.ts`（`no-decision` 分支改为按固定推进消息注入）、`c-push` 的固定消息常量与 `c-push/tests`；批次 3 已验收，改动后回退批次 3 的 `c-push` 用例与本批联调用例重验，并回写 `IMPLEMENTATION.md` 5.0.1（`cPush.register` 降级为可选的自定义正文）与 5.13。
1. c-flow 的推进时机（2026-12-06 用户口径）
   - (a) 注册 c-push 判定回调拿时机
   - (b) 自己经 c-cascade 订阅 `turn/end` 拿时机
   - 选定 **(b)**：c-flow 不注册判定回调；心跳注入推进消息后产生新回合，回合末由 c-flow 收到并推进。依赖增 `c-cascade`（`IMPLEMENTATION.md` 第 3 节层表与 5.15 依赖行回写）。
1. 任务清单的生成与投递（2026-12-06 用户口径）
   - 选定：清单由任务树机械生成，不经模型——当前节点的目标、执行规划条目与未完成节点列表拼成一份清单文本，每次推进后写 `cMemory.memorize("c-flow", 清单)` 动态保持位（每步在场、压缩后重注）；进入节点与打回原因这类一次性提示经 `cGuide.register` 投递。
1. 推进循环的每一步（2026-12-06 用户口径）
   - 选定：回合末（c-cascade 的 `turn/end`）→ 按树机械刷新清单写保持位 → 对当前节点执行验收：机械命令经 `cRun.exec({ approval: "never" })`，子代理验收经 `ctx.subagents.startActivation`，workflow 验收经 `ctx.workflowEngine.start`（决策 8 取 c 的范围）→ 通过：写阶段记录与变更日志、当前节点前移、刷新清单；不通过：打回（重试计数 +1、写阶段记录、经 c-guide 投递失败原因），清单保持原样让模型重做；重试达上限（缺省 8）置 `failed` 并停住（再调 `cPush.pause()`）。节点未声明验收命令时视为通过并记一条 `skipped`（决策 5 的默认）。
1. 文档子代理报回的六个待决点（2026-12-06 主线裁定）
   - 决策 15 回写为定稿 **(c)**：命令默认文本缩进树，另提供 `--json` 标志输出 JSON 文本（与 `PLAN.md` 第 7.12 节一致）。
   - 节点增补 `acceptKind` 字段（`mechanical` / `semantic` / `skipped`）：否则「无验收命令即 skipped」与「语义验收」分不开，采纳。
   - 元数据增补三个序号游标，并把 `switch` 的目标单独存 `flow-meta` / `pending-mode`，不动 `meta`：采纳，与决策 12「只记下次起根用哪个模式」一致。
   - 配置键取三个：`maxRetries`（缺省 8）、`commandTimeoutMs`（缺省 60000、上限 600000）、`pushMessage`（一次性提示规则的匹配文本，缺省与 c-push 的固定推进消息同文）；`readonlyStages` 不保留（阶段只读属性只来自模式阶段声明）。
   - 清单超长：本批不做截断策略，由 c-memory 的 `injectMaxChars` 截断，拼装顺序按「当前节点目标在前、未完成节点标题在后」保证被截断的是尾部；另登记 BACKLOG 条目「c-flow 清单超长截断」。
   - 命令面拿不到会话 id（`c-command` 的 `RouteInput` 无 `sessionId`）：本批按「最近一次认到的会话」定位，不改 `c-command`；另登记 BACKLOG 条目「c-command 的 RouteInput 补会话 id」。

## 执行记录

1. 2026-12-06: 接取条目并建本追踪文档；`docs/BACKLOG.md` §2 登记批次 4 条目为「进行中」。
1. 2026-12-06: 建 `c-flow` 最小骨架（`package.json` / `tsconfig.json` / `cordis.patch.yml` / `LICENSE` / `src/index.ts` 占位入口 / `tests/skeleton.test.ts` / `README.md`），`pnpm install --ignore-workspace --store-dir ../.pnpm-store` 通过；`check` / `build` / `test` 三项全绿（3 项用例）。
1. 2026-12-06: 两个只读子代理并行调研旧代五包与已建成 14 包的服务面事实，结论写入上节「调研」；据此汇总 18 条决策项待用户裁定。
1. 2026-12-06: 用户第一轮裁定（1 b、2 c 且尽量细分、6 a、7 b、17 b，3 / 11 / 12 / 13 / 16 / 18 按推荐），已逐项写入「决策」节并附理由；第二轮裁定 8 c、9 c、10 暂定 d、14 按推荐，第三轮按用户口径改写：c-push 改为心跳（第 20 项）、c-flow 自订阅 `turn/end`（第 21 项）、任务清单机械生成并经保持位投递（第 22 项）、推进循环每一步（第 23 项）、内容交付通道（第 19 项），第 4、5 项随之定稿为 (d) 与 (c)。
1. 2026-12-06: 按第 20 项改 `c-push`：`c-push/src/cycle.ts` 新增 `HEARTBEAT_TEXT`，判定链无人给出正文时注入固定推进消息；新增 `c-push/tests/heartbeat.test.ts` 四条用例，`c-push/tests/integration.test.ts` 的抛错口径改为按心跳注入；`c-push/PLAN.md` 第 2 节第 5 条与新增 7.6 节同步。`pnpm -C c-push run check` 通过，`test` 67 项全过。
1. 2026-12-06: 回写规划文档：`IMPLEMENTATION.md` 5.0.1 的 `cPush.register` 段、5.13（心跳语义与完成判据）、第 3 节层表第 4 行（c-flow 增 c-cascade）、5.15（推进时机 / 任务清单 / 验收循环 / 存续细分键 / 阶段拦截 / 依赖 / 完成判据）；`PACKAGES.md` 第 13、15 节同步。`c-flow` 依赖增 `@dsh-toolset/c-cascade`，重装后 check 通过。
1. 2026-12-06: 派文档子代理按上述口径写 `c-flow/PLAN.md`（290 行）/ `c-flow/DESIGN.md`（201 行）/ `c-flow/TASKS.md`（15 项任务）；子代理报回六个待决点，主线按第 24 项逐条裁定并补决策；`mdformat --check` 与 `pnpm run check:docs`（78 篇 Markdown / 277 个 `.ts`，0 错误 0 警告）通过。
1. 2026-12-06: 建临时测试 profile `profiles/new-gen-batch4/`（停挂 `goal` / `goal-round-driver` / `tool-goal` / `command-goal` / `tool-todo` 五项），带 README 说明复制与启动步骤；在用 profile 与 `profiles/example` 未动。
1. 2026-12-06: 派实现子代理按 `TASKS.md` 任务 2 至 14 实现 `c-flow`（`src/` 16 文件、`tests/` 13 用例文件、`PLAN.md` 偏差表 9 条、`TASKS.md` 执行结论、`README.md`）；任务 15 真机联调记「未执行（前置不满足）」。
1. 2026-12-06: 主线复核 `c-flow/PLAN.md` 第 7.14 节：按决策 24 把 `readonlyStages` 的待决改为「不保留」，并把 `pushMessage` 写进三键口径。
1. 2026-12-06: 批次验收实测（见下节）与全量复跑：15 个包 `test` 合计 1207 项、`fail 0`；根 `check` / `build` / `check:docs` 全通过。

## 验收

按 `IMPLEMENTATION.md` 第 4 节批次表第 4 行与第 9 节「验收口径」执行，实测结果如下（全部通过）。

| 编号 | 判据 | 实测 |
| ---- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1 | `c-flow` 单包 `check` / `build` / `test` | `pnpm -C c-flow run check` 退出码 0；`build` 生成 `c-flow/dist/src/index.js`；`test` `pass 135 / fail 0` |
| 2 | 批次验收命令（`scripts/test-parallel.sh`） | `sh scripts/test-parallel.sh c-flow` → `OK c-flow pass 135 fail 0`；`TEST_SCRIPT=build` 同口径 → `OK c-flow 640 ms` |
| 3 | 各包 `TASKS.md` 命令逐项 | 15 项执行结论列已回填，任务 2 至 14 全部「通过」；任务 15 记「未执行（前置不满足）」 |
| 4 | 建树 → 推进 → 验收 → 打回 → 达上限 → 回滚全链路 | `c-flow/tests/integration.test.ts` 五条：全链路、心跳链路、一次回合末只推进一个节点、语义验收全链路、阶段门禁 |
| 5 | command 后端经 `cRun.exec` 且审批传 `never` | `c-flow/tests/executor.test.ts` 14 项含三类后端分派与 `approval: "never"` 断言 |
| 6 | 任务清单机械生成并写保持位 | `c-flow/tests/checklist.test.ts` 11 项含三段拼装、逐字同文本与六处刷新时机 |
| 7 | 阶段门禁只读拦截 | `c-flow/tests/gate.test.ts` 9 项含七类命中与三类弃权 |
| 8 | 批次 1–3 守成（`c-push` 改动后回退重验） | 15 个包全量 `pnpm run test` 全 `OK`，合计 1207 项、`fail 0`；`c-push` 67 项（含新增心跳 4 项） |
| 9 | 根 `check` / `build` / `check:docs` | 三条命令退出码 0；`check:docs` 输出「79 篇现行 Markdown / 305 个 `.ts, 规则 0 项, 错误 0 / 警告 0」                       | | 10   | 真机联调（宿主 `subagents`/`workflowEngine`）          | 未执行：本批未起真宿主，`workflowEngine`在`docs/host/HOST-PACKAGES.md\` 记为未挂载；按第 9 节第 3 条记「未执行」 |

## 偏差

1. `c-push` 心跳改动属批次 3 已验收包的语义变更，本批回退重验（67 项用例），并在 `c-push/PLAN.md` 第 7.6 节记口径与边界。
1. `c-flow` 实现期偏差 9 条见 `c-flow/PLAN.md` 第 8 节（配置键增 `pushMessage`、`c_flow_run` 增 `goal`、`switch` 不写日志、命令参数名 `node-id`、无树 `status` 抛错、重复起根 fail-closed、`switch` 后可省略模式、易失状态增根会话 id、摘要截取口径）。
1. 节点增补 `acceptKind` 字段、元数据增序号游标与 `pending-mode` 键、配置三键口径、清单超长不截断、命令面按「最近一次认到的会话」定位，均按决策 24 落地。
1. 任务 15 真机联调未执行（前置不满足），列为本批遗留项。
1. `e2e/` 用例仍只在 `e2e/README.md`，按方案留到最晚批次 7，不在本批。

## 收尾

1. 回写文档：`docs/new-generation/IMPLEMENTATION.md`（5.0.1 的 `cPush.register`、5.13 心跳语义与完成判据、第 3 节层表第 4 行、5.15 落地要点与完成判据、第 6 节存储行）、`docs/new-generation/PACKAGES.md`（第 13、15 节）、`c-push/PLAN.md`（第 2 节第 5 条与新增 7.6 节）、`c-flow/PLAN.md` / `DESIGN.md` / `TASKS.md` / `README.md`；`docs/STATUS.md` 未改（由用户择时更新）。
1. BACKLOG：本条目在 §1 登记为批次 4 完成，并从 §2 清理移除；途中产生的四个新条目留在 §2（`c-flow: 只读阶段逐步放开只读类命令`、`c-flow: 阶段记录与变更日志的归档或清理`、`c-flow: 清单超长截断`、`c-command: RouteInput 补会话 id`）。
1. 追踪文档：本文件移入 `docs/archived/2026-12-06-new-gen-batch4.md`，只作批次 4 的过程记录与验收依据。
1. 遗留项：任务 15 的真机联调（宿主 `subagents` / `workflowEngine`）未执行；`workflowEngine` 在 `docs/host/HOST-PACKAGES.md` 记为未挂载，需真宿主可用时补测。
1. 临时物：无新增临时脚本；`tmp/` 下批次 2 / 3 的旧临时物不在本次范围（此前用户指示暂不处理）。
1. 提交：待用户确认后按 `docs/WORKFLOW-STANDARD.md` §5 第 4 点提交，范围为本次全部改动。
