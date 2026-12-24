# c-flow 实现计划

> 职责：任务树与四条存续键、推进任务状态机与验收链、任务清单的机械生成、阶段门禁与回滚、内部文件划分、实现步骤、同批接口与桩、风险与降级、验收口径与定稿口径。
> 不负责：服务接口与参数的定稿（见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 c-flow 段、5.0.2 第 9 至 11 条、5.0.3 第 5 至 8 条与 5.15）、重包机制叙述（见 `c-flow/DESIGN.md`）、逐项验证命令（见 `c-flow/TASKS.md`）。
> 口径：本包属重包，机制文档另见 `c-flow/DESIGN.md`；本文件只定计划，实现偏差在实现期回写第 8 节。
> 追记（2026-12-13）：用户裁定完成口径迁移 —— 建根只经 `c_flow_run new`、删除节点 `container` 字段、当前任务改为后序第一个未完成且子节点全部 `done` 的节点、回合末推进受 `cPush.status` 门控。第 8 节第 7、12、13、14、15 条与正文第 1.1 至 1.3、7.10 节中关于起根、容器节点与推进门控的旧叙述保留作历史并已标注作废，现行口径以第 9 节追记为准。
> 依据：功能边界与技术方案见 `docs/new-generation/PACKAGES.md` 第 15 节；批次与验收见 `docs/new-generation/IMPLEMENTATION.md` 第 3 节层表第 4 行、第 4 节批次表第 4 行、4.1 与 4.3；用户口径见 `docs/archived/2026-12-06-new-gen-batch4.md`「决策」（第 1 至 23 项）与本文件第 7 节。宿主可选取用面见 `docs/host/DSH-CTX-API.md` 与 `docs/host/HOST-PACKAGES.md`。

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

## 1. 目标与接口引用

一句话目标：把「任务是什么」做成可存续、可推进、可自动验收、可回滚的一棵树 —— 结构归本包（c-flow），推进节奏归 c-push（心跳），验收命令归 c-run，任务内容经 c-guide 与 c-memory 交给模型。

### 1.1 服务面（四个方法）

服务面名 `cFlow`，其他包经 `ctx.get("cFlow")` 取用；签名见 5.0.1 c-flow 段，类型由 `c-flow/src/types.ts` 导出（消费方只 `import type`）。

1. `cFlow.register`：注册固定模式。入参为模式名（`plan` / `pipeline8`，批次 5 的两个模式包各登记一条）、说明（可选）、阶段列表（每项含阶段名、顺序、只读或门禁的属性、验收口径）与构建回调（收任务与阶段声明，返回根节点）。返回注销函数。批次 4 本包自带一条内置模式 `free`（自由分解，无阶段声明），供 `c_flow_run new` 与无模式参数的自由分解使用。
1. `cFlow.decompose`：展开任务节点。入参为父节点 id（可选）、模式（可选）、节点列表（可选，每项含目标、执行规划、验收命令、验收标准、执行后端、验收方式）。〔2026-12-13 部分作废：原文的「模式起根时必填」与「父节点与模式至少给一个」不再成立 —— 本方法永不建根，只能分解当前任务（`parentId` 缺省取当前任务，指向别的节点即拒绝），`mode` 与 `nodes` 二选一；见第 9.1、9.2、9.5 节。〕返回新建的节点树（节点数组加父节点 id）。
1. `cFlow.status`：查任务树与推进状态。入参为根节点 id（可选，缺省取当前会话的当前树）。返回根节点、当前节点、当前节点目标、循环状态（`idle` / `running` / `paused`）、阶段记录列表、变更日志列表与暂停状态。只读，不改任何存续键。
1. `cFlow.select`：选择流程。入参为任务描述（可选）与流程类型（可选，限定候选）。给了任务描述时返回选定的模式与可选理由（本批没有内置候选打分表，只按流程类型过滤后取唯一候选，多于一个即回候选清单与「需显式指定」的理由，不自动顶替）；不给任务描述时返回已登记模式的候选清单。

### 1.2 模型工具（三个，经 `cTool.register` 登记）

1. `c_flow_run`：运行流程。入参 `action` 必填，取 `new` / `continue` / `pause`。`new` 只建自由根（`PACKAGES.md` 第 15 节「new 单独建根」），〔2026-12-13 修正：固定模式改为先 `new` 再 `c_flow_decompose({ mode })` 两步，见第 9.2 节。〕；`continue` 调 `cPush.advance` 并回当前推进状态；`pause` 调 `cPush.pause`。回执直接返回数据对象 `{ root, currentNode, loop }`，不套 `{ ok }` 信封，错误抛异常。
1. `c_flow_decompose`：展开任务节点。入参同 `cFlow.decompose`（父节点 id / 模式 / 节点列表）。回执直接返回新建的节点数组与父节点 id。
1. `c_flow_status`：查任务树与推进状态。入参 `rootId` 可选。回执直接返回 `{ tree, loop, stages, logs }` 四段，与 `cFlow.status` 同源。

### 1.3 slash 命令（五个，经 `cCommand.register` 登记）

1. `flow rollback <nodeId>`：回滚到指定节点，须由用户下指令触发（5.0.3 第 5 条）。入参位置参数 `nodeId` 必填，另有 `--json` 标志。
1. `switch <mode>`：切换流程。入参位置参数 `mode` 必填（取已登记模式名），另有 `--json` 标志。只记「下次分解的缺省模式」，不动当前树（第 7 节 7.10；2026-12-13 部分作废：不再影响起根，见第 9.2 节）。
1. `task`：无位置参数，只读任务树与推进状态；另有 `--json` 标志。
1. `goal`：只读当前节点目标；参数同 `task`（`--json` 标志）。
1. `loop`：只读当前节点循环状态（推进任务在跑还是空闲、重试计数、暂停状态）；参数同 `task`（`--json` 标志）。

五个命令的缺省回执是文本（缩进树加状态行），`--json` 时把同一份结构化数据 `JSON.stringify` 后放进 `text`（`c-command` 的回执只有 `{ kind, text }`）；错误回执取 `{ kind: "error", text }`（第 7 节 7.12）。

### 1.4 功能边界与依赖

1. 做：流程结构（节点树、阶段声明、验收口径、执行后端）、推进循环（回合末推进一个节点）、自动验收（机械命令与语义子代理两条）、阶段记录与变更日志、回滚、模式注册面与选择、任务清单与一次性提示的内容组织。
1. 不做：不替模型判断活干得对不对（验收按节点声明自动执行）；不做多智仆分派与投递对象选择（归 c-group 与上下文）；不接管 c-push 的推进状态（心跳与两态归 c-push）；不做跨会话共享任务树（第 7 节 7.1）。
1. 依赖（`c-flow/package.json` 已声明）：`@dsh-toolset/c-push`、`c-cascade`、`c-guide`、`c-run`、`c-memory`、`c-boundary`；登记面 `cTool` / `cCommand`（经 `ctx.get` 取，不登记构建边）。宿主可选取用面 `ctx.subagents`（`startActivation`）与 `ctx.workflowEngine`（`start`），缺面按 fail-closed 标 `blocked`。

## 2. 内部结构

| 编号 | 文件                      | 职责                                                                                                                                                                                                                    |
| ---- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `c-flow/src/types.ts`     | 公共类型面：`FlowNode` / `FlowNodeSpec` / `FlowMeta` / `FlowStageRecord` / `FlowChangeLog` / `FlowStatus` / `FlowModeDecl` / `FlowConfig` / `CFlow`，由 `c-flow/src/index.ts` 转发导出，批次 5 的模式包只 `import type` |
| 2    | `c-flow/src/ctx.ts`       | ctx 面读取工具：`readService` / 告警出口 / `ctx.effect` 登记 / 注销函数归一，缺面只告警                                                                                                                                 |
| 3    | `c-flow/src/log.ts`       | 告警去重：同一原因只告警一次（键控）                                                                                                                                                                                    |
| 4    | `c-flow/src/config.ts`    | 配置归一：`maxRetries` / `commandTimeoutMs`，非法值回退缺省、不抛错                                                                                                                                                     |
| 5    | `c-flow/src/ids.ts`       | 节点 id 分派：根取 `root`，其后按层级路径 `<父 id>/<深度字母><同父顺序>`（如 `root/a1`、`root/a1/b2`）                                                                                                                  |
| 6    | `c-flow/src/store.ts`     | 存续层：四条存续键的读、写、删，写顺序（记录 → 日志 → 节点与元数据），会话 id 归一                                                                                                                                      |
| 7    | `c-flow/src/tree.ts`      | 树操作：建根、展开、同父顺序、先序遍历、未完成列表、后继集合（回滚用）、当前节点前移                                                                                                                                    |
| 8    | `c-flow/src/checklist.ts` | 任务清单的机械生成与保持位刷新（`cMemory.memorize("c-flow", …)`）；终态 `notice` 追加进保持位                                                                                                                           |
| 9    | `c-flow/src/hosts.ts`     | 宿主可选取用面：`subagents.startActivation` 与 `workflowEngine.start` 的结构读取，`parent` 的取法，缺面判定                                                                                                             |
| 10   | `c-flow/src/executor.ts`  | 执行后端三类：command 走 `cRun.exec`，subagent 与 workflow 走宿主面「拉起并等结束」                                                                                                                                     |
| 11   | `c-flow/src/accept.ts`    | 验收链：机械命令（`cRun.exec`，退出码 0）、语义子代理验收、无命令记 `skipped`、阶段记录写入、打回与重试上限                                                                                                             |
| 12   | `c-flow/src/engine.ts`    | 推进任务：回合末触发、`inFlight` 串行标记、一次推进一个节点、中止路径、终态处理（`failed` / `blocked`）、`whenSettled` 结算信号、终态提示写保持位                                                                       |
| 13   | `c-flow/src/gate.ts`      | 阶段门禁：向 `cBoundary.register` 注册 `c-flow:stage`（`pre-execute`，`judge`），只读阶段拦写类工具与 `bash` / `c_run`                                                                                                  |
| 14   | `c-flow/src/tools.ts`     | 三个模型工具的声明与登记，缺面告警并在 `on("ready")` 重试一次                                                                                                                                                           |
| 15   | `c-flow/src/commands.ts`  | 五个 slash 命令的声明与回执（文本缩进树与 `--json`），缺面告警并在 `on("ready")` 重试一次                                                                                                                               |
| 16   | `c-flow/src/index.ts`     | 入口 `name` / `provide` / `apply(ctx, config)`：服务面装配、推进任务 / 门禁 / 工具 / 命令四段接线、向 cPush 登记回合末门闸、`ctx.effect` 卸载、公共类型再导出                                                           |

### 2.1 数据结构

节点（落 `flow-node` / 键 `node/<节点 id>`，一条一个）：

| 编号 | 字段             | 含义                                                                                             |
| ---- | ---------------- | ------------------------------------------------------------------------------------------------ |
| 1    | `id`             | 节点 id：层级路径 `root` / `root/a1` / `root/a1/b2`（第 7 节 7.3）                               |
| 2    | `parentId`       | 父节点 id；根为 `null`                                                                           |
| 3    | `order`          | 同父顺序，1 基                                                                                   |
| 4    | `goal`           | 节点目标（一句话）                                                                               |
| 5    | `plan`           | 执行规划条目（字符串数组，按声明顺序）                                                           |
| 6    | `acceptCommand`  | 验收命令（可省略；给了就按机械验收跑，语义验收时作验收前先跑的证据命令）                         |
| 7    | `acceptCriteria` | 验收标准（文本；语义验收时是子代理的判据，只写仓库内可核对的事实，机械验收时随阶段记录留档）     |
| 8    | `acceptKind`     | 验收方式：`mechanical` / `semantic` / `skipped`；缺省按「有命令即 mechanical，无命令即 skipped」 |
| 9    | `backend`        | 执行后端：`{ kind, script?, prompt? }`，`kind` 取 `command` / `subagent` / `workflow`            |
| 10   | `stage`          | 阶段归属：`{ name, order, readonly }`，来自模式声明的阶段表；自由分解的节点省略                  |
| 11   | `status`         | `pending`（未验收）/ `done` / `failed` / `blocked`                                               |
| 12   | `retries`        | 打回次数（达 `maxRetries` 置 `failed`）                                                          |
| 13   | `createdAt`      | 建节点时刻（Unix 毫秒）                                                                          |

树元数据（落 `flow-meta` / 键 `meta`）：根节点 id、当前节点 id、模式名、建树时间，另加两个序号游标 `nextStageSeq` / `nextLogSeq`（第 7 节 7.2、7.3）。

阶段记录（落 `flow-stage` / 键 `stage/<序号>`）：

| 编号 | 字段            | 含义                                         |
| ---- | --------------- | -------------------------------------------- |
| 1    | `seq`           | 序号（按树内单调递增）                       |
| 2    | `nodeId`        | 节点 id                                      |
| 3    | `stage`         | 阶段名（自由分解的节点取节点 id）            |
| 4    | `result`        | `passed` / `failed` / `skipped` / `blocked`  |
| 5    | `command`       | 本次验收跑的命令（无命令时省略）             |
| 6    | `code`          | 退出码（未跑命令时省略）                     |
| 7    | `stdoutSummary` | 标准输出摘要（尾部若干行，按实现期定长截取） |
| 8    | `stderrSummary` | 标准错误摘要（同上）                         |
| 9    | `at`            | 验收时刻（Unix 毫秒）                        |
| 10   | `retries`       | 该节点当时的重试次数                         |

变更日志（落 `flow-log` / 键 `log/<序号>`）：

| 编号 | 字段     | 含义                                                                                                                          |
| ---- | -------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1    | `seq`    | 序号（按树内单调递增）                                                                                                        |
| 2    | `at`     | 动作时刻（Unix 毫秒）                                                                                                         |
| 3    | `action` | `create`（建树）/ `expand`（展开）/ `advance`（推进）/ `accept`（验收）/ `rollback`（回滚）/ `switch`（切换）/ `root`（起根） |
| 4    | `nodeId` | 涉及节点（可省略）                                                                                                            |
| 5    | `fields` | 涉及字段名列表                                                                                                                |
| 6    | `before` | 变更前摘要                                                                                                                    |
| 7    | `after`  | 变更后摘要                                                                                                                    |

### 2.2 存续与缓存

1. 四条存续键全部落 cMemory 的 S 级（会话级，库本身按会话分开），键结构与写顺序见第 7 节 7.2；读树只读 `flow-meta` 与 `flow-node` 两个分类，不把阶段记录与变更日志一起读回。
1. 进程内只留四项易失状态：`inFlight`（推进任务串行标记）、现行一次性提示规则的句柄、最近一次认到的会话 id（命令面在 c-command 未透传 `sessionId` 时的兜底）、已登记模式表。任务树、阶段记录、变更日志一律不缓存，每次从 cMemory 现读（决策 7 取「不设上限」后，缓存会与追加写打架）。
1. 落盘失败（`cMemory.write` 抛错）按运行失败处理：推进任务就地中止、告警一次、不推进、不改元数据；记录已写入的部分保留作证据。
1. 重启恢复：`apply` 不预读树，首个 `turn/end` 或首个工具 / 命令调用时按会话 id 现读 `flow-meta`；有元数据即恢复，无则视为该会话还没有树。

### 2.3 推进任务状态机

同一会话同时只跑一个推进任务（`inFlight`），一次任务只推进一个节点（第 7 节 7.4）。

| 编号 | 起点      | 迁移                                                                                               | 终态                                                                                                              |
| ---- | --------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 1    | `idle`    | 收到根会话 `turn/end`，`inFlight` 未置位                                                           | `running`                                                                                                         |
| 2    | `idle`    | 收到 `turn/end` 但 `inFlight` 已置位，或当前会话没有树，或是子代理 / side 会话                     | `idle`（跳过并记一行原因，不告警）                                                                                |
| 3    | `running` | 刷新清单 → 执行后端成功 → 验收通过（`passed` / `skipped`）                                         | 写阶段记录 → 变更日志 → 节点 `done` → 当前节点前移 → 刷新清单（整树完成时附完成提示并 `cPush.pause()`）→ `idle`   |
| 4    | `running` | 验收不通过且 `retries + 1 < maxRetries`                                                            | 打回：`retries + 1`、阶段记录 `failed`、变更日志 `accept`、经 c-guide 投递失败原因、清单保持原样重做 → `idle`     |
| 5    | `running` | 验收不通过且达上限                                                                                 | 阶段记录 `failed` → 变更日志 → 节点 `failed` → 刷新清单（附停住提示）→ `cPush.pause()` → `idle`                   |
| 6    | `running` | 执行后端运行失败                                                                                   | 阶段记录（结果按失败记）→ 变更日志 → 节点 `failed` → 刷新清单（附停住提示）→ `cPush.pause()` → `idle`（不占重试） |
| 7    | `running` | 可选面缺失（`subagents` / `workflowEngine` / `cRun` / `cMemory` 取不到，或语义子代理结论解析不出） | 阶段记录 `blocked` → 节点 `blocked` → 刷新清单（附停住提示）→ `cPush.pause()` → `idle`                            |
| 8    | `running` | 卸载、`flow rollback`、`switch` 之外的显式中止（`ctx.effect` 卸载与回滚会置中止位）                | `aborted`：不再写节点与元数据（已写的记录与日志保留），`inFlight` 复位                                            |

1. 进入 `running` 时先刷新一次清单（保持位与树对齐），再按「执行后端 → 验收 → 写记录 → 前移或打回」走一遍；无论哪条出口，`inFlight` 都在收尾处复位。
1. 中止位在每次写节点与元数据前检查一次：已置位即走第 8 行，避免卸载后还往树上写。
1. `cPush.advance` / `cPush.pause` 只改 c-push 的两态，不改本包的树；终态（第 3 行整树完成、第 5、6、7 行及当前任务已停住 / 异常叶子）都调 `pause`，其余情况让心跳继续。
1. 〔2026-12-13 增补：`idle → running` 之前先看 `cPush.status().mode`，`paused`、`cPush` 缺面或 `status()` 抛错都跳过本次推进；新增「当前任务为 `failed` / `blocked`」的停住出口（只 `cPush.pause()` 加保持位停住提示，不写节点也不动重试计数），`continue` 负责把停住的节点置回 `pending` 并清重试计数；见第 9.6 节〕。
1. 〔2026-12-18 增补：装配时向 `cPush.registerTurnEndGate` 登记 `() => engine.whenSettled()`（装配时 cPush 尚未就绪则首次回合末补登记，装配顺序无关）；终态不登记一次性提示，停住 / 完成提示写保持位并 `dropNote()`；执行后端 `blocked` 也 `pause`（原先漏调）；零收尾回合口径见第 9.6 节〕。

## 3. 实现步骤与顺序

1. 类型面与配置：把骨架 `c-flow/src/index.ts` 的类型挪进 `c-flow/src/types.ts` 并补齐节点、元数据、阶段记录、变更日志与服务面签名；写 `c-flow/src/config.ts`（`maxRetries` 缺省 8、`commandTimeoutMs` 缺省沿用 c-run 的 60000）。入口只做再导出。
1. 存续层：写 `c-flow/src/store.ts` 与 `c-flow/src/ids.ts`，四条存续键的读写删、写顺序、会话 id 归一与三个序号游标；纯函数化便于用例直调（假 cMemory）。
1. 树操作：写 `c-flow/src/tree.ts`，建根、展开（同父顺序）、先序遍历、未完成列表、后继集合、当前任务选择（〔2026-12-13 修正：按后序第一个「状态非 `done` 且（无子节点或子节点全部 `done`）」的节点现算，取不到即整树推进完成，见第 9.4 节〕）。
1. 任务清单：写 `c-flow/src/checklist.ts`，三段机械拼装与保持位覆盖写；刷新时机四处（第 5 节第 4 条）。
1. 执行后端：写 `c-flow/src/executor.ts` 与 `c-flow/src/hosts.ts`，command 走 `cRun.exec({ approval: "never" })`，subagent / workflow 走宿主面拉起并等结束，缺面回 `blocked`。
1. 验收链：写 `c-flow/src/accept.ts`，机械命令判退出码 0、语义子代理验收、无命令记 `skipped`，阶段记录与打回计数。
1. 推进任务：写 `c-flow/src/engine.ts`，经 `cCascade.subscribe("turn/end", "notify", …)` 拿时机、`inFlight` 串行、一次一个节点、中止路径与两条终态。
1. 阶段门禁：写 `c-flow/src/gate.ts`，向 `cBoundary.register` 注册 `c-flow:stage`，只读阶段的写类工具名单与 `bash` / `c_run` 整体拦。
1. 回滚与模式：写回滚（删后继节点、目标节点置回 `pending`、追加 `rollback` 日志）与 `switch` / `select` 的模式表与待用模式记录。
1. 三个模型工具：写 `c-flow/src/tools.ts`，三个工具的参数声明与回执（直接返回数据对象），缺面告警并在 `ready` 重试一次。
1. 五个 slash 命令：写 `c-flow/src/commands.ts`，`flow rollback` / `switch` / `task` / `goal` / `loop`，回执 `{ kind, text }` 加 `--json` 标志。
1. 装配、卸载与用例：在 `apply` 里挂服务面、串联第 2 至 11 步、登记 `ctx.effect` 卸载；用例按第 4 节第 5 条分文件，公共假面放 `c-flow/tests/fake-host.ts`（包脚本 glob 为 `tests/*.test.ts`）。
1. 收尾：把实现期偏差写回第 8 节，按 `c-flow/TASKS.md` 回填执行结论列，同步 `c-flow/README.md` 的接口与配置两节。

## 4. 同批接口与桩

1. 批次 5 的两个模式包（`c-flow-plan` / `c-flow-pipeline8`）将消费 `cFlow.register`：装配期登记模式本体（模式名、说明、阶段列表、构建回调），本包据此起根与执行阶段属性；两个模式包不承担推进与验收。
1. TUI（批次 7）只消费只读面：`cFlow.status` 取结构化数据，`task` / `goal` / `loop` 三个命令取文本视图；本包不为 TUI 另开接口，也不改命令树。
1. c-push 的接口不变（批次 3 已冻结）：本包只用 `advance` / `pause`；`register` 不用（第 7 节 7.4）。c-push 的心跳语义（无人登记时注入固定推进消息）是本包推进时机的来源，语义见 5.13 落地要点 1、2。
1. 本批不交桩。理由：依赖包都是批次 1 至 3 已交付的真实实现，接口已冻结；本包无跨进程协议、无双实现、无待定行为面。交桩会让批次 5 拿到「看似可用」的假服务面，反而掩盖未实现。
1. 桩的失败语义（将来若需要）：服务面未装配时 `ctx.get("cFlow")` 为空，消费方按缺面处理；不返回「全部空操作但报成功」的假对象。
1. 用例分文件：`store.test.ts`（四条键与写顺序）、`tree.test.ts`（建根 / 展开 / 前移 / 后继集合）、`checklist.test.ts`（三段拼装与刷新时机）、`executor.test.ts`（三类后端与缺面）、`accept.test.ts`（机械 / 语义 / skipped / 打回与上限）、`engine.test.ts`（回合末触发、`inFlight`、中止、两条终态）、`gate.test.ts`（只读阶段的名单与 `bash` / `c_run`）、`tools.test.ts`、`commands.test.ts`（含 `--json`）、`assemble.test.ts`（装配与幂等卸载）、`integration.test.ts`（建树 → 推进 → 验收 → 回滚全链路）。

## 5. 风险与降级

1. `cMemory` 缺面或 S 级写失败：任务树无法存续，本包只剩服务面空转；装配时告警一次，推进任务直接跳过并回明确错误（不把「没存住」当成功）。
1. `cCascade` 缺面：拿不到 `turn/end`，推进任务只能由工具面 `c_flow_run continue` 之后的首个回合触发；本包告警一次，其余功能照常。
1. `cRun` 缺面：command 后端与机械验收都跑不了，节点标 `blocked` 并回明确错误；`switch` / `status` / `task` 这些只读面不受影响。
1. 清单刷新时机（实现期口径，供 `DESIGN.md` 对齐）：起根、展开、验收通过前移、打回、回滚、两条终态各刷新一次；推进任务进入 `running` 时先刷新一次（幂等覆盖写，重复无害）。
1. 清单长度：长树可能超过 cMemory 保持位的注入字符上限（缺省 4000），超出部分由 c-memory 截断；本批不做截断策略，记为待决（第 7 节 7.5 的待决项）。
1. 宿主契约漂移（`startActivation` 的选项字段、`workflowEngine.start` 的 `parent` 与 `result` / `dispose`、`sessions` 的读法）：接入集中在 `c-flow/src/hosts.ts`，漂移只改一处；开工与批次验收各对照 `docs/host/HOST-PACKAGES.md` 的 `subagents` / `workflowEngine` 行与 `HOST-UPGRADE-*.md`（rc.3 起用 `startActivation`；`HOST-PACKAGES.md` 已按 rc.4 全量重生成，不依赖旧行号）。
1. 子代理与 workflow 两条后端没有等待上限：拉起后「等结束」可能长时间不返回，推进任务一直占着 `inFlight`，后续回合末全部跳过。本批只记风险（不做超时与取消），真机联调留批次 8。
1. 命令面拿不到会话 id：c-command 原先的 `RouteInput` 只有子命令路径、具名参数、原文与附件，命令面只能按「最近一次认到的会话 id」定位树；多会话进程里可能落到别的会话的树。现状：`RouteInput` 已补可选 `sessionId`（取自宿主命令调用的 agent），命令面优先用它，缺省时才退回兜底；回执仍写明本次定位到的会话 id，取不到时回明确错误而不是静默取默认树。
1. 只读阶段连只读 shell 也不能用：`bash` / `c_run` 整体拦的代价已在决策 10 记为已知偏差，逐步放开（可配置的只读命令白名单）由后续条目承接，本批不做配置键。
1. 语义验收结论的解析：子代理回的是自然语言，本批按固定词判定（回执含「通过」判 `passed`，含「不通过」判打回，其余判 `blocked`）；措辞漂移会让节点停在 `blocked`，调试信息写进阶段记录的标准输出摘要。
1. 心跳文案耦合：一次性提示规则以 c-push 的固定推进消息为匹配文本（第 7 节 7.5），c-push 改文案时本包的提示会失效；缓解：匹配文本取自 `c-push` 常量（只 `import type` 不可行，故本包自重一份常量并加注释，用例断言两处文案一致）。
1. 阶段记录与变更日志无上限（决策 7）：条数随时间增长，`status` 全量返回会变慢；已按决策登记后续条目「记录与日志的归档或清理」，本批不截断。

## 6. 验收口径

逐条对应 5.15「完成判据」九条（本节第 1 至 9 条）与批次表第 4 行（本节第 10 条）：

1. 建树后能推进到节点验收：`c_flow_run new` 起根（`continue` 开启推进）与 `c_flow_decompose` 分解后，派发一次根会话 `turn/end`，执行后端被调一次、验收链跑一次，阶段记录条数加 1，当前节点按结果前移或保持。
1. 验收失败打回并重做，达上限停住：验收命令回非 0 时 `retries` 加 1、清单保持原样、经 c-guide 投递失败原因；循环到 `maxRetries` 时节点 `failed` 且 `cPush.pause` 被调一次。
1. command 后端经 `cRun.exec` 且不弹审批：假 `cRun` 捕获的入参里 `approval` 为 `never`，且执行后端与验收命令各一次。
1. 回滚可回到任一节点：`flow rollback <nodeId>` 后目标节点之后（子孙与其后同级）的 `flow-node` 键全部消失、目标节点 `status` 回 `pending`、`retries` 归零、`flow-log` 多一条 `rollback` 记录、当前节点等于目标节点。
1. 重启后按会话恢复任务树：新 `apply` 后不预读，首个 `turn/end` 或首个工具调用按会话 id 读到同一棵树（元数据与节点逐字段相等）。
1. 阶段记录与变更日志可查：`c_flow_status` 与 `task --json` 返回的记录与日志条数与存续键一一对应，字段齐全。
1. 任务清单在保持位里随推进刷新：每次推进后 `cMemory.memorize` 被调，正文只含当前节点目标与执行规划条目（不下发完整任务树）并在末尾附节点推进顺序约束行；打回时清单与打回前逐字相同。
1. 心跳注入后回合末自动推进：`c_flow_run continue` 调 `cPush.advance` 后，假 c-push 注入一次心跳并派发 `turn/end`，推进任务随即跑一次（`inFlight` 期间再派发一次被跳过）。
1. `goal` / `loop` 只读且与 `status` 一致：两个命令的文本回执与 `cFlow.status` 的同一字段逐字一致（`goal` 取当前节点目标，`loop` 取循环状态、重试计数与暂停状态），且调用前后存续键无变化。
1. 全链路与整包（批次表第 4 行）：`integration.test.ts` 走通「建树 → 推进 → 验收 → 回滚」；`pnpm -C c-flow run check` / `build` / `test` 三条退出码 0 且用例输出 `fail 0`；`pnpm run check:docs` 0 错误 0 警告。
1. 阶段门禁：只读阶段下 `write` / `edit` / `apply_patch` / `patch` / `hash_edit` / `ast_replace`（`write: true`）/ `md_logic`（`action: "replace"`）与 `bash` / `c_run` 全部回 `{ verdict: "deny", reason }`，原因含当前阶段与下一步；非只读阶段与无阶段归属的节点一律弃权；与 c-tool / c-constrain / c-run 同时命中时取先注册者原因（c-flow 是末位）。
1. 缺面与失败的两种结果分开：假面缺失时节点 `blocked` 且回明确错误、不推进；运行失败（执行后端非 0、抛错或宿主 `stopReason` 非 `completed`）时节点 `failed` 并 `cPush.pause` 一次，两者阶段记录的结果字段不同。
1. 语义验收证据命令：带 `acceptCommand` 的 `semantic` 节点先跑证据命令，退出码 0 才起子代理且提示词含命令 / 退出码 / 输出摘要；非 0 直接打回且不起子代理；缺 `cRun` 回 `blocked`；阶段记录保留命令、退出码与输出摘要。
1. 回合末门闸与零收尾回合（2026-12-18）：装配后 `cPush.registerTurnEndGate` 登记一项门闸且空闲时立即结算；慢后端推进在跑时门闸等它结算（`whenSettled`）后才放行；非终态先登记下一步提示再结算；整树完成 / 执行后端 failed / blocked 时先 `pause` 并结算，停住 / 完成提示写保持位、一次性提示为空，c-push 复查模式后不再注入；执行后端 blocked 也 `pause`。

本文件在实现期记录偏差；接口增补同步 `IMPLEMENTATION.md` 5.0.1 / 5.0.2 / 5.0.3 与本节。

## 7. 定稿口径（用户 2026-12-06 裁定，按主题分节）

### 7.1 任务树的会话范围与推进作用域

- 结论：任务树按 `sessionId` 各存一份（cMemory 的 S 级库本身按会话分开，隔离由存储层直接给出）；推进循环只服务根会话，子会话的树只由三个工具与五个命令按 id 建、查、回滚。
- 理由与得失：一棵树只服务根会话会丢掉「子会话独立成树」的余地，而按会话存续不多花一分代价；反过来让 c-push 推进子会话做不到 —— `cPush` 的三方法都不收会话 id、状态只有一份，子会话推进留给批次 8 或后续条目。得失是子会话的树需要用户显式下指令才动，自动推进的好处只落在根会话。
- 实现位置：会话 id 归一见 `c-flow/src/store.ts`（工具面取 `ToolExecutionContext.sessionId`，回合面取 `turn/end` 实参，命令面优先取 `RouteInput.sessionId`、缺省回退「最近一次认到的会话 id」，两者都缺则回明确错误）；推进任务的会话闸在 `c-flow/src/engine.ts`。

### 7.2 存续键结构与写顺序

- 结论：存续细分到每条一条，四个分类 —— `flow-meta` / 键 `meta`（根节点 id、当前节点 id、模式、建树时间）；`flow-node` / 键 `node/<节点 id>`；`flow-stage` / 键 `stage/<序号>`；`flow-log` / 键 `log/<序号>`。一次推进的写顺序是「记录 → 日志 → 节点与元数据」。
- 理由与得失：决策 7 取「不设上限」后，记录与日志的追加写必须是常数代价，细分到每条才不重写历史；`cMemory.read` 按分类整批返回，读树时只读 `flow-node` 与 `flow-meta`，不会把记录一起读回。崩溃一致性靠写顺序：先落记录与日志，再改节点与元数据，崩在中间时节点仍是旧状态但记录已留证据，下次启动可按记录重算。得失是键数随节点与记录增长，删除与清理由回滚与后续归档条目承担。
- 实现位置：`c-flow/src/store.ts` 的四组读写；`IMPLEMENTATION.md` 第 6 节存储行原写「键前缀 `flow/`」，本口径改由四个分类名承载同一隔离作用（分类名已带 `flow` 前缀），存储行文字待主线随批次回写。

### 7.3 节点 id 方案

- 结论：节点 id 取层级路径 —— 根恒为 `root`，子节点为 `<父 id>/<深度字母><同父顺序>`，深度字母按 `a` / `b` / `c`… 编（第 1 层 `a`、第 2 层 `b`），同父顺序从 1 起；例 `root/a1`、`root/a2`、`root/a1/b1`、`root/a2/b1`（用户 2026-12-06 口径）。阶段记录与变更日志仍各用 `nextStageSeq` / `nextLogSeq` 单调编号。
- 理由与得失：id 本身能读出层级与同父次序，`flow rollback <nodeId>` 与 `c_flow_decompose` 的参数可手写且不易指错；不再需要全局节点序号游标，元数据少一个字段。得失是 id 变长（深树尤甚），且订单号在同父内重复时需带上父路径区分。
- 实现位置：`c-flow/src/ids.ts` 的 `depthLetter` / `depthOfId` / `childIdFor`；`c-flow/src/tree.ts` 的 `buildNode` 由父 id 与同父顺序推 id；根节点建树时取 `ROOT_NODE_ID`。

### 7.4 推进时机与推进任务的归属

- 结论：c-flow 自己经 `cCascade.subscribe("turn/end", "notify", …)` 拿时机，不登记 c-push 判定回调；若某处判定回调被调用只回 `inject: false`（本包不接管 c-push）。同一会话同时只跑一个推进任务（`inFlight` 标记），卸载与回滚时中止；一次任务只推进一个节点。
- 理由与得失：c-push 单次判定回调有 5 秒超时，而验收命令缺省 60 秒、上限 600 秒，把执行与验收塞进回调必然超时；改成自持推进任务后，回调恒快、验收可跑任意长，用例注假 `cRun` 后可直接 `await` 任务结束，机械可判。代价是本包多一条事件订阅与一个串行标记，且 `turn/end` 缺面时只能靠工具面触发。一次只推进一个节点，是为了让每个回合的进展可见、可回滚、可复算。
- 实现位置：订阅与串行标记在 `c-flow/src/engine.ts`；`inject: false` 只在接口面留一个恒回该值的桩，不向 c-push 登记。

### 7.5 任务清单的机械生成与一次性提示

- 结论：清单由任务树机械生成，只取当前节点的目标与执行规划条目并附一行推进顺序约束（用户 2026-12-07 口径：保持位只放当步要做的事，不下发完整任务树；2026-12-17 补：末尾附 `NODE_ORDER_LINE`，一次只实施当前节点、验收通过并前移后再实施下一节点，不得提前实施后续节点，越过后先停下按序补验收或回退、不得直接提交）；每次推进后写 `cMemory.memorize("c-flow", 清单)` 动态保持位。进入节点与打回原因这类非终态一次性提示经 `cGuide.register` 投递，`delivery` 取 `steer`；进入节点的提示末行同样附该约束（与清单共用常量）。〔2026-12-18 增补：停住 / 完成提示不再进一次性通道，改由 `refreshChecklist` 的 `notice` 追加进保持位（有活跃树附在清单末尾；整树完成时在 `NO_TREE_CHECKLIST` 之前）；零收尾回合后没有推送消息可匹配〕。
- 理由与得失：清单是「下一步做什么」的唯一来源，最忌模型每回合重新概括；机械拼装同一棵树得到同一份文本，压缩后重注也一致，用例可逐字断言。保持位每步在场，读清单不必翻历史；一次性提示走 c-guide 的 steer，不占保持位，也不会被压缩带走。得失是一份清单除当前节点外只多一行推进顺序约束，做不了条件分支与优先级；提示规则的匹配文本依赖 c-push 的固定推进消息（第 5 节第 11 条）。
- 实现位置：清单与共享常量 `NODE_ORDER_LINE` 在 `c-flow/src/checklist.ts`（`composeChecklist` / `refreshChecklist` 的 `notice`）；非终态一次性提示在 `c-flow/src/engine.ts` 的 `deliverNote`（进入节点、打回原因），写新提示前先摘旧规则句柄，保证一次性。
- 待决（交主线确认）：清单超过保持位注入上限时的截断策略；一次性提示规则的匹配文本是否改为「不匹配文本、每回合重登记」（现取匹配 c-push 固定推进消息，耦合最小）。

### 7.6 验收循环与重试语义

- 结论：刷新清单后验收当前节点 —— 机械命令经 `cRun.exec({ script, approval: "never" })` 判退出码 0；需要语义判断的节点用一次性子代理验收（`ctx.subagents.startActivation`），若节点另带 `acceptCommand` 则先经 `cRun.exec({ script, language: "bash", approval: "never", timeoutMs: commandTimeoutMs })` 跑证据命令（退出码 0 才起子代理并把命令 / 退出码 / 输出摘要写入提示词，非 0 直接打回且不起子代理，缺 `cRun` 回 `blocked`）；通过则写阶段记录、当前节点前移、刷新清单；不通过则打回（重试计数 +1、写阶段记录、经 c-guide 投递失败原因、清单保持原样重做），重试达上限（配置键，缺省 8）置 `failed` 并调 `cPush.pause()`；节点未声明验收命令时视为通过并记一条 `skipped`。
- 理由与得失：退出码是最机械的判据，与 `c_run` 的口径一致；语义判断交一次性子代理，避免本包自己读自然语言。打回才对「重做一次能变好」有用，达上限停住才不无限烧回合。得失是重试计数是节点级而非阶段级，打回一次就记一次；`skipped` 让「没写验收命令」不至于被记成通过。
- 实现位置：整条链在 `c-flow/src/accept.ts`（证据命令执行、输出裁剪与提示词构造在 `runEvidenceCommand` / `clipEvidence` / `semanticPrompt` / `semanticOutputs`），上限读 `c-flow/src/config.ts` 的 `maxRetries`；回执文本归一跳过推理块在 `c-flow/src/hosts.ts` 的 `readResultText`；语义验收的判定词与解析见第 5 节第 10 条。
- 增补（交主线确认）：节点多一个 `acceptKind` 字段（`mechanical` / `semantic` / `skipped`，缺省按「有命令即 mechanical，无命令即 skipped」）。理由：本口径要区分机械验收与语义验收两条路径，单凭「有无验收命令」分不开 —— 没命令的节点还要按通过记 `skipped`。若主线改为「有验收标准即语义验收」，则删掉该字段、改由验收标准是否为空分派。
- 增补（2026-12-17，用户选定）：语义验收节点可另带 `acceptCommand` 作证据命令，延用既有字段与阶段记录字段、不新增节点字段；证据命令的退出码、输出摘要与核对约束写入判定提示词，无法核验时子代理回「不通过」并写明原因。语义验收标准只写仓库内可核对的事实，用户确认 / 真机现象类改用机械验收或由用户经 `flow set` 人工置 `done`。
- 增补（2026-12-17 真机后，用户选 b）：`readResultText` 跳过 `type: "reasoning"` 推理块，只取正文块参与判词；保留先查「不通过」再查「通过」（「不通过」含「通过」子串），避免推理文本里的「不通过」误触发打回。

### 7.7 执行后端的三类与实现范围

- 结论：command 经 `cRun.exec(approval: "never")`；subagent 经 `ctx.subagents.startActivation` 并等结束；workflow 经 `ctx.workflowEngine.start({ script, meta, parent })`，等 `result` 后 `dispose()`。后两类本批只做到「拉起并等结束」，不做预算与模型参数。
- 理由与得失：command 是机械可判的主路径，必须做到能用；两个宿主面是真机联调成本高的可选面，做到「拉起来、等结束、把结果交回验收链」就能把链路走通，多做的预算与模型参数没有验收口径。得失是 workflow 的 `parent: Agent` 必填，取不到就当缺面标 `blocked`。
- 实现位置：`c-flow/src/executor.ts`（三类分派与成功判据）、`c-flow/src/hosts.ts`（两条宿主面的结构读取与缺面判定）。

### 7.8 缺面与运行失败分开

- 结论：可选面缺失时节点标 `blocked` 并回明确错误、不推进；运行失败时记 `failed` 并停住（调 `cPush.pause()`）。
- 增补（2026-12-20）：workflow / subagent 的宿主结果带 `stopReason` 且非 `completed` 统一按运行失败处理，不进入验收；workflow 成功摘要取 `WorkflowResult.value`，见第 11 节。
- 理由与得失：5.15 已排除「缺面按通过」（会把未执行记成通过）；一律 fail-closed 又把「没装面」与「跑失败」混成一个结果，排查困难。分两类后各自有状态值，阶段记录的结果字段也不同。得失是节点多一个状态值，命令面与 `status` 的展示分支要覆盖它。
- 实现位置：`c-flow/src/executor.ts` 与 `c-flow/src/accept.ts` 的出口分流，`c-flow/src/engine.ts` 的两条终态（状态机第 6、7 行）。

### 7.9 阶段门禁与回滚

- 结论：本包向 `cBoundary.register({ id: "c-flow:stage", stage: "pre-execute", use: "judge", callback })` 注册判别；只读阶段拦内置写类工具名单（`write` / `edit` / `apply_patch` / `patch` / `hash_edit` / `ast_replace`（`write: true` 时）/ `md_logic`（`action: "replace"` 时））并整体拦 `bash` 与 `c_run`，返回 `{ verdict: "deny", reason }`，原因写当前阶段与下一步；human / semantic 门禁本批不做（留批次 5）。回滚删目标节点之后的节点、把目标节点置回未验收、追加一条 `rollback` 变更日志，不可逆；`flow rollback <nodeId>` 只由用户下指令触发。
- 理由与得失：写盘要么经写类工具、要么经 `bash` / `c_run`，整体拦这两条通道即可无漏，代价是只读阶段连只读 shell 也不能用（第 5 节第 9 条，后续条目收窄为白名单）。回滚取「删后继 + 置回未验收 + 追加日志」，可机械判定、与旧代记录层回滚同向；反演快照要另存历史树副本，成本与收益不成比例。设施语义：只读阶段是硬约束，按直判 `deny`，不追加送审（`c-boundary` 5.3 第 6 条的末位送审权本包不用）。
- 实现位置：门禁在 `c-flow/src/gate.ts`；回滚在 `c-flow/src/tree.ts` 的后继集合与 `c-flow/src/store.ts` 的删除，命令入口在 `c-flow/src/commands.ts`。

### 7.10 模式切换与多候选选择

- 结论：`switch <mode>` 只记「下次分解的缺省模式」，不动当前树（2026-12-13 部分作废：原口径为「下次起根用哪个模式」，起根已改由 `c_flow_run new` 独占，见第 9.2 节）；`cFlow.select` 无参数时返回候选清单，不自动顶替。
- 理由与得失：不毁树、不改已在推进的节点的取舍；批次 5 的判据「`switch` 后按新模式推进」由「`c_flow_decompose` 既没给 `parentId` 也没给 `mode` 时缺省用选中模式」满足。自动顶替要入口工具名映射表与拦截链（旧代 `flow-arbiter` 全套），本批只有 `c-flow` 一个包且没有内置候选，等批次 5 两个模式包落地后再看是否需要。得失是切换不会立即生效，回执必须写明「下次起根生效」。
- 实现位置：待用模式记在 `flow-meta` 分类的 `pending-mode` 键（不动 `meta`，也就没动当前树），`c-flow/src/index.ts` 的模式表与 `c-flow/src/commands.ts` 的 `switch` 回执。

### 7.11 阶段记录与变更日志的字段

- 结论：变更日志记序号、时间、动作（建树 / 展开 / 推进 / 验收 / 回滚 / 切换 / 起根）、涉及节点与字段、变更前后摘要；阶段记录记节点 id、阶段名、结果（`passed` / `failed` / `skipped` / `blocked`）、命令、退出码、标准输出与标准错误摘要、时间、重试次数。
- 理由与得失：日志服务于「改了什么」与回滚追溯，字段少而稳；阶段记录服务于「验收跑了几次、为什么不过」，多留命令与两路输出摘要才能定位。得失是输出摘要会截断（尾部若干行），完整输出仍在 c-run 的溢写目录里，本包不复制。
- 实现位置：字段定义在 `c-flow/src/types.ts`，写入在 `c-flow/src/store.ts`。

### 7.12 登记面、回执与信封

- 结论：三个模型工具与五个命令一律经 `cTool.register` / `cCommand.register` 登记，缺面告警一次并在 `on("ready")` 重试一次（照 `c-push/src/command.ts` 的写法）；工具回执直接返回数据对象（不套 `{ ok }` 信封），错误抛异常；命令回执 `{ kind: "success" | "error", text }`，缺省文本缩进树，另提供 `--json` 标志（`ParamSpec` 的 `flag: true`）输出 JSON 文本。
- 理由与得失：信封与 `c_run` 的 `{ stdout, stderr, code }`、`c_memory` 的条目数组口径一致，错误由 `c-tool` 与宿主工具层转成工具错误，本包不再自造一层；命令面只有 `{ kind, text }`，结构化数据必须自己序列化进 `text`，`--json` 让人读与机读兼顾，成本只是每个命令多一个 `flag: true` 的参数分支。TUI 仍走服务面 `status` 取结构化数据，不依赖命令输出。得失是不套信封后工具错误只有异常一条路，调用方要在 `try` 里接。
- 实现位置：`c-flow/src/tools.ts` 与 `c-flow/src/commands.ts`，缺面与 `ready` 重试的写法照 `c-flow/src/ctx.ts` 的 `readService`。

### 7.13 装配、卸载与依赖边界

- 结论：照已建成包的惯例 —— 入口导出 `name` / `provide = ["cFlow"]` / `apply(ctx, config)`，撤销动作挂 `ctx.effect`，缺面只告警不抛错，卸载幂等；不 import 依赖包源码，一律 `ctx.get` 加结构类型，只有类型可以 `import type`（跨包公共类型由提供方 `src/index.ts` 导出）。
- 理由与得失：与本仓 20 个插件的装配口径一致，宿主启动不因单个面板缺失而掀翻；`import type` 只产生构建边上无运行时代码，c-flow 的拓扑序因此稳定。得失是结构类型要靠用例守住（假面字段与真实面同步），字段漂移只能靠联调暴露。
- 实现位置：`c-flow/src/index.ts` 的装配与卸载；依赖声明 `inject` 的 `required: []` 与 `optional` 八个面（cPush / cCascade / cGuide / cRun / cMemory / cBoundary / cTool / cCommand）。

### 7.14 配置键

- 结论：配置键三个 —— `maxRetries`（打回上限，缺省 8）、`commandTimeoutMs`（验收命令与 command 后端的超时，缺省沿用 c-run 的 60000，上限沿用 c-run 的 600000）、`pushMessage`（一次性提示规则的匹配文本，缺省与 c-push 的固定推进消息同文）。
- 理由与得失：`maxRetries` 与旧代 `maxRetries` 对齐，用例要能把它压到小值；`commandTimeoutMs` 让长验收命令不必每次显式传超时，缺省与 c-run 一致才不会两处口径打架；`pushMessage` 把「心跳消息文本」这一处耦合收成可配置项，两包文案漂移时改配置即可。`readonlyStages` 不保留（批次 4 决策 24）：阶段只读属性只来自模式声明的阶段表，做成配置键等于把「哪些阶段只读」从模式包搬到 profile，与 5.16 / 5.17「阶段属性由 c-flow 定义并执行」的分工冲突。
- 实现位置：`c-flow/src/config.ts` 归一（非法值回退缺省、不抛错），`c-flow/cordis.patch.yml` 与 `c-flow/README.md` 的配置段在收尾同步。

## 8. 实现偏差记录（实现期回写）

| 编号 | 偏差                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 实现位置                                                                                             | 回写日期   |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------- |
| 1    | 配置键在 `maxRetries` / `commandTimeoutMs` 之外增 `pushMessage`（一次性提示规则的匹配文本, 缺省与 c-push 的固定推进消息同文）; 依据批次 4 决策 24 的「三个键」, 本文件 7.14 原只列两个                                                                                                                                                                                                                                                                                                                                                                                                            | `c-flow/src/config.ts`                                                                               | 2026-12-07 |
| 2    | `c_flow_run` 增可选参数 `goal`（`new` 时根节点目标, 不给取「当前任务」）; 5.0.2 第 9 条只列 `action`, 按 5.0.5 第 4 条「参数为当前草案, 实现时可增补」处理                                                                                                                                                                                                                                                                                                                                                                                                                                        | `c-flow/src/tools.ts`                                                                                | 2026-12-07 |
| 3    | `switch <mode>` 不写变更日志: 追加日志必须递增 `meta` 的 `nextLogSeq`, 与 7.10「不动 `meta`」冲突; 切换动作只记在 `flow-meta` / `pending-mode` 与回执里                                                                                                                                                                                                                                                                                                                                                                                                                                           | `c-flow/src/index.ts`                                                                                | 2026-12-07 |
| 4    | 命令位置参数名取 `node-id` 而非 `nodeId`: `c-command` 的 `ParamSpec.name` 须匹配 `^[a-z][a-z0-9-]*$`, 驼峰名会在注册期被拒                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `c-flow/src/commands.ts`                                                                             | 2026-12-07 |
| 5    | 会话没有任务树时 `status`（含 `c_flow_status` 与三个只读命令）抛明示例外, 不返回空壳状态（避免被读成「树是空的」）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `c-flow/src/index.ts`                                                                                | 2026-12-07 |
| 6    | 已有树时再起根回明确错误（本文件未规定第二种起根语义; 起根会覆盖旧树, 故 fail-closed）, 换树须另开会话或先回滚                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `c-flow/src/index.ts`                                                                                | 2026-12-07 |
| 7    | `switch` 之后起根可省略模式（取 `pending-mode`）, 此时不再按「父节点与模式至少给一个」拒绝: 这是 7.10 的落地方式（`switch` 后按新模式起根）（2026-12-13 部分作废：`switch` 不再影响起根，只记下次分解的缺省模式，见第 9.2 节）                                                                                                                                                                                                                                                                                                                                                                    | `c-flow/src/index.ts`                                                                                | 2026-12-07 |
| 8    | 进程内易失状态多一项「已锁定的根会话 id」: 推进只服务根会话需要它（首个非子代理会话的 `turn/end` 锁定）; 第 2.2 节原列四项                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `c-flow/src/engine.ts`                                                                               | 2026-12-07 |
| 9    | 阶段记录与变更日志的输出摘要口径落定为「尾部 5 行、单条上限 600 字符」; 第 2.1 节原写「按实现期定长截取」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `c-flow/src/accept.ts`                                                                               | 2026-12-07 |
| 10   | `status` 面增两个字段 `pending`（未完成节点, 先序, 状态非 `done`, 含 `failed` / `blocked`）与 `allDone`（未完成清单为空）; 回合末的「是否全部完成」判定与 `status` 面同源, 全部完成即调 `cPush.pause()`。依据用户 2026-12-06 口径「status 服务面可以检查还有哪些任务没有完成」                                                                                                                                                                                                                                                                                                                    | `c-flow/src/index.ts`、`c-flow/src/commands.ts`                                                      | 2026-12-07 |
| 11   | 节点 id 由「递增短 id `root` / `n1`…」改为层级路径 `<父 id>/<深度字母><同父顺序>`（`root/a1`、`root/a1/b2`）, 并删除元数据的 `nextNodeSeq` 游标。依据用户 2026-12-06 口径; 第 7.3 节已按新口径重写                                                                                                                                                                                                                                                                                                                                                                                                | `c-flow/src/ids.ts`、`c-flow/src/tree.ts`、`c-flow/src/types.ts`                                     | 2026-12-07 |
| 12   | 节点增 `container?: boolean`（缺省 `false`）: `true` 表示「要等子节点全部 `done` 之后才进入待验收」, 与「怎么验收」正交（验收方式仍由 `acceptKind` 决定）; 第 2.1 节数据结构原无该字段。存续层读写带上该字段, 旧条目缺省按非容器（2026-12-13 作废：字段已删除，改为「有子节点即要等子节点全部 `done`」，见第 9.3 节）                                                                                                                                                                                                                                                                             | `c-flow/src/types.ts`、`c-flow/src/tree.ts`、`c-flow/src/store.ts`                                   | 2026-12-07 |
| 13   | 推进改为后序验收: 只验收「自身 `pending` 且可验收」的节点（`container: true` 且仍有未完成子节点即不可验收）; 取节点沿后序, 即子节点先于父节点, 当前节点之后取不到时回绕到后序最前的可验收节点。第 7.4 节「一次推进一个节点」不变; 第 4.1 节的先序口径只用于未完成清单（`unfinished` 语义不变: 未完成 = 状态非 `done`）（2026-12-13 部分作废：保留「子节点先于父节点验收的顺序」，当前任务改为第 9.4 节的规则）                                                                                                                                                                                    | `c-flow/src/tree.ts`（`postorder` / `isAcceptable` / `nextAcceptableAfter`）、`c-flow/src/engine.ts` | 2026-12-07 |
| 14   | 固定模式起根生成阶段骨架: 模式声明了阶段表且没有 `build` 回调时, 根节点记录最终任务目标（`container: true`、`acceptKind: "semantic"`）, 每个阶段一个子节点（`container: true`、语义验收、带 `stage: { name, order, readonly }`）, 同父顺序按阶段 `order` 升序给 1..N; 起根一次提交（一条 `create` 日志, `nodes` 含全部）, 当前节点取首个可验收节点。模式给了 `build` 回调则沿用旧行为（只建它返回的那个根）。依据用户 2026-12-07 裁定「根节点记录最终任务目标, 固定模式的阶段是根的子节点」（2026-12-13 作废：固定模式改为先 `c_flow_run new` 再 `c_flow_decompose({ mode })` 两步，见第 9.2 节） | `c-flow/src/index.ts`                                                                                | 2026-12-07 |
| 15   | 根与阶段子节点的语义验收口径: 根的 `acceptCriteria` 取任务原文（任务为空取「当前任务」）, 阶段的 `acceptCriteria` 取该阶段声明的 `accept` 文本（为空取阶段名）, 阶段 `goal` 取「`<任务>` / `<阶段名>`」; 语义验收需要 `acceptCriteria`, 缺 `subagents` 面时节点按既有口径记 `blocked` 且不推进（2026-12-13 部分作废：阶段子节点的语义验收口径保留，根不再记录任务目标与语义验收，见第 9.2 节）                                                                                                                                                                                                    | `c-flow/src/index.ts`、`c-flow/src/accept.ts`                                                        | 2026-12-07 |
| 16   | 2026-12-18 回合末门闸与零收尾回合：装配时向 `cPush.registerTurnEndGate` 登记 `() => engine.whenSettled()`（装配时 cPush 未就绪则首次回合末补登记；`whenSettled` 跟踪当前推进 Promise，`onTurnEnd` 与 `advance` 都登记）；`refreshChecklist` 增可选 `notice`（`composeChecklist`：有活跃树附在清单末尾，无活跃树放提示在 `NO_TREE_CHECKLIST` 之前）；终态分支改 `dropNote()` + 带提示刷新保持位 + `pausePush()`，不再 `deliverNote`；执行后端 `blocked` 补 `pausePush()`；新增 `c-flow/tests/coordination.test.ts`（5 例）与 `checklist.test.ts` 提示用例，更新既有终态断言（c-guide → 保持位）    | `c-flow/src/checklist.ts`、`c-flow/src/engine.ts`、`c-flow/src/index.ts`、`c-flow/tests/`            | 2026-12-18 |

## 9. 2026-12-13 裁定追记（口径迁移）

> 本节是现行口径，代码已按本节落地；第 8 节与正文中关于起根、容器节点、当前任务与推进门控的旧叙述保留作历史，与本节的冲突以本节为准。

### 9.1 建根唯一入口

1. 建根只能经工具 `c_flow_run new`，建的永远是自由根：无阶段声明（不带 `stage`），不写模式名，验收方式落到 `skipped`（根没有验收声明）。根的目标取入参 `goal`，不给取「当前任务」。
1. `c_flow_decompose` 与 `cFlow.decompose` 永不建根：会话还没有树时调用直接报错「还没有任务树，分解前先用 c_flow_run new 起根」。
1. 已有树时再 `new` 仍回明确错误（第 8 节第 6 条不变）。
1. 实现位置：`c-flow/src/index.ts` 的 `startRoot`（唯一建根实现，`toolApi.run` 的 `new` 分支调用）。

### 9.2 固定模式起根改两步

1. 第一步 `c_flow_run new`（可带 `goal`）建自由根；第二步 `c_flow_decompose({ mode })` 在当前任务（此时即根）下按模式阶段表建「每阶段一个子节点」的骨架。模式分解要求该模式有阶段表，内置模式 `free` 没有阶段声明，给 `mode: "free"` 会被拒绝。
1. 骨架口径沿用原第 14、15 条中关于阶段子节点的部分：阶段子节点按语义验收，`acceptCriteria` 取该阶段 `accept` 文本（为空取阶段名），`goal` 取「`<父节点目标> / <阶段名>`」，同父顺序按阶段 `order` 升序依次给 1 至 N，`stage` 取 `{ name, order, readonly }`。
1. 被分解的父节点（第一步建的根）不再写 `container` / `acceptKind` / `acceptCriteria`：它保持自由根的原样，子节点全部 `done` 后按 `skipped` 通过。骨架分解成功时若元数据还没有模式名，顺手写入该模式名。
1. `switch <mode>` 只记「下次分解的缺省模式」：`c_flow_decompose` 既没给 `parentId` 也没给 `mode` 时取它；它不再影响起根（原第 8 节第 7 条与第 7.10 节的「下次起根用哪个模式」作废）。
1. 实现位置：`c-flow/src/index.ts` 的 `stageChildren` 与 `decompose` 的 `mode` 分支；`c-flow/src/store.ts` 的 `readPendingMode` / `savePendingMode`。

### 9.3 删除 `container` 字段

1. `FlowNode` / `FlowNodeSpec` 删除 `container` 字段（原第 8 节第 12 条作废）：改为「有子节点即要等子节点全部 `done` 之后才可验收」，不再要模型显式声明。
1. 旧存续条目里遗留的 `container` 字段在读出时丢弃，不做迁移。
1. 实现位置：`c-flow/src/types.ts`（类型面），`c-flow/src/store.ts`（读出归一）。

### 9.4 当前任务与父节点验收

1. 当前任务 = 后序第一个「状态非 `done` 且（无子节点或子节点全部 `done`）」的节点；等价说法是先序深度优先的第一个未完成叶子。子节点已全 `done` 的父节点排在其后序位置，因此上一阶段验完才轮到父节点自己验收，且父节点优先于它的后续兄弟（原第 13 条中「子节点先于父节点验收的顺序」保留）。
1. `failed` / `blocked` 的节点仍是当前任务：它们是停点，跳过会让推进越过模型该处理的那一步。
1. 元数据里的 `currentNodeId` 只是上次推进记下的当前节点 id，`status` 与推进都按树现算；整树完成（现算取不到节点）时显示回落到该 id，保留末节点的完成态。
1. 父节点验收：分解不改父节点的任何字段；子节点全部 `done` 后由推进按父节点原声明验收（`mechanical` 走 `cRun.exec`、`semantic` 带 `acceptCommand` 时先跑证据命令再起一次性子代理、`skipped` 视为通过）。分解出的子节点一律继承父节点 `stage`（含 `readonly`），显式声明 `stage` 会被拒绝。
1. 实现位置：`c-flow/src/tree.ts` 的 `currentTaskOf` / `advanceCurrent`；`c-flow/src/engine.ts` 的 `runOnce` 与 `applyAccept`。

### 9.5 分解限制

1. 只能分解当前任务：`parentId` 缺省取当前任务，指向别的节点即拒绝并回明确错误（服务面与工具面同一校验）。
1. `mode` 与 `nodes` 不能同给。
1. 每个 `nodes` 项必须显式声明验收：`acceptKind: "mechanical"` 且带 `acceptCommand`，或 `acceptKind: "semantic"` 且带 `acceptCriteria`（可另带 `acceptCommand` 作验收前先跑的证据命令；验收标准只写仓库内可核对的事实）；缺声明、只给 `skipped`、声明不完整都整次拒绝且树不变。
1. 分解成功后 `currentNodeId` 前移到新子节点里 order 最小的那个；分解不调用任何推进开关（不 `advance`、不 `pause`）。
1. 实现位置：`c-flow/src/index.ts` 的 `decompose` / `decomposeUnder` / `assertChildSpecs`。

### 9.6 推进与停住

1. 回合末推进先看 `cPush.status().mode`：`paused` 时跳过；`cPush` 缺面或 `status()` 抛错都按暂停处理（fail-closed）。
1. `c_flow_run new` 建根成功后调 `cPush.pause()` 并置本包暂停态，所以建根后默认不推进；模型选「完成」时用 `c_flow_run continue` 开推进。
1. 当前任务为 `failed` / `blocked` 时自动推进直接停下：`cPush.pause()`、把停住提示写进保持位（含节点 id、状态、可选下一步，例如分解成子任务或用 `continue` 重跑），不写节点也不动重试计数（2026-12-18 起不再投一次性提示）。
1. `continue` 遇到停住的当前任务时先把该节点置回 `pending`、重试计数清零、记一条 `advance` 日志，再跑一次执行后端与验收（用户指令驱动的重试）。
1. 整树完成时保留末节点的完成态显示并 `pause`，完成提示写进保持位。
1. 实现位置：`c-flow/src/engine.ts` 的 `onTurnEnd`（门控顺序与 `whenSettled` 登记）、`runOnce`（停住分支与整树完成分支）、`applyAccept`；`continue` 的复位在 `c-flow/src/index.ts` 的 `resetStoppedCurrent`。

### 9.7 保持不变

1. 任务清单与保持位口径不变：仍只写当前任务一段（当前节点目标与执行规划条目）并附推进顺序约束行，当前任务按第 9.4 节的规则现算。
1. 存续键结构、写顺序、阶段记录与变更日志的字段、阶段门禁与回滚不变；机械验收与 `skipped` 口径不变，语义验收新增可选证据命令（见第 7.6 节 2026-12-17 增补）。
1. 内置模式 `free` 仍登记在模式表里（`select` 的候选清单含它），但不再用于起根，也不能用于分解（无阶段声明）。

### 9.8 作废条目对照

| 编号 | 条目                                            | 处置     | 替代口径                                                                |
| ---- | ----------------------------------------------- | -------- | ----------------------------------------------------------------------- |
| 1    | 第 8 节第 7 条（`switch` 后起根可省略模式）     | 部分作废 | `switch` 只影响下次分解的缺省模式（第 9.2 节第 4 条）                   |
| 2    | 第 8 节第 12 条（`container` 与容器节点）       | 作废     | 删除该字段，有子节点即等子节点全部 `done`（第 9.3 节）                  |
| 3    | 第 8 节第 13 条（后序验收 / 回绕 / 起根）       | 部分作废 | 保留子节点先于父节点的验收顺序，当前任务与停点规则改第 9.4 节           |
| 4    | 第 8 节第 14 条（固定模式起根生成阶段骨架）     | 作废     | 固定模式改「先 new 再 decompose」两步（第 9.2 节）                      |
| 5    | 第 8 节第 15 条（根与阶段子节点的语义验收口径） | 部分作废 | 阶段子节点口径保留；根不再记录任务目标与语义验收（第 9.2 节第 2、3 条） |
| 6    | 第 1.1 至 1.3 节中关于起根与模式参数的叙述      | 作废     | 第 9.1、9.2、9.5 节                                                     |
| 7    | 第 7.10 节「下次起根用哪个模式」                | 部分作废 | 改为「下次分解的缺省模式」（第 9.2 节第 4 条）                          |

### 9.9 回合末门闸与零收尾回合（2026-12-18）

1. 终态零收尾回合：整树完成、当前任务已 `failed` / `blocked`、验收 `blocked` / 达上限 `failed`、异常叶子、执行后端 `failed` / `blocked` 时，本包先 `pausePush()` 并让 `whenSettled()` 结算；c-push 回合末门闸等结算后复查模式为 `paused`，不再注入收尾回合。
1. c-push 回合末协调：`cPush.registerTurnEndGate(gate)` 在回合末模式闸与重入闸之后、判定链之前按注册序等待；c-flow 装配时登记 `() => engine.whenSettled()`，若装配时 cPush 尚未就绪则首次回合末补登记（装配顺序无关）；旧 cPush 没有该面时静默跳过登记，退回旧注入时序。
1. 停住 / 完成提示写保持位：终态不再登记 c-guide 一次性提示并 `dropNote()` 摘旧规则；`refreshChecklist` 增可选 `notice`，有活跃树时附在清单末尾，整树完成（无活跃树）时放在 `NO_TREE_CHECKLIST` 之前；非终态的进入节点 / 打回提示仍走 c-guide 并在门闸结算前登记。
1. 停住出口统一：执行后端 `blocked` 补调 `cPush.pause()`（原先漏调，零收尾回合下会多推一次注入）。
1. 实现位置：`c-flow/src/engine.ts`（`whenSettled`、终态分支、`dropNote` / `pausePush`）、`c-flow/src/checklist.ts`（`composeChecklist` / `refreshChecklist`）、`c-flow/src/index.ts`（门闸登记）；用例见 `c-flow/tests/coordination.test.ts`、`checklist.test.ts`、`engine.test.ts` 与 `entry-note.test.ts`。

## 10. 后续变更追记（2026-12-14）

1. **多树**：一个会话只留一棵活跃树，已完成的树留在 S 级、数量不限；根 id 首棵 `root`，之后按已有根最大序号加一取 `root2` / `root3`…（`src/ids.ts` 的 `nextRootId`）；`status` 回 `trees`（会话全部树：活跃树在前，其余按建树时间倒序），阶段记录与日志只回活跃树部分。原第 2.1 节「单根树」与第 7 节相关叙述保留作历史。
2. **人工置态命令**：slash 命令由五个增至六个，新增 `flow set <node-id> <state>`（`pending` / `done` / `failed` / `blocked`；越过自动判据置 `done` 时回执注明未核验，追加 `source=manual` 的 `advance` 日志、不写阶段记录；置 `pending` 清重试计数，置 `failed` / `blocked` 同时暂停推进；不动当前节点游标）。
3. **只读阶段 shell 白名单**：配置增 `readonlyShellAllow`（缺省 `[]` = 不启用白名单，只读阶段整体拦 `bash` / `c_run`）；非空时仅放行「简单只读命令」（不含重定向 / 管道 / 组合符等，去前导赋值后首词精确命中白名单），其余仍整体拦。
4. **阶段记录与日志归档**：配置增 `stagesKeep` / `logsKeep`（缺省 0 = 不清理）；正数时每次提交后把最早超额条目搬 P 级分类 `c-flow-archive`（键带 `stage-` / `log-` 前缀）再删 S 级，任一步失败按「本次不清理」处理、不阻塞推进。
5. **配置键共七项**：`maxRetries`、`commandTimeoutMs`、`pushMessage`、`subagentProvider`、`readonlyShellAllow`、`stagesKeep`、`logsKeep`；第 7.14 节「三个键」与第 5 节第 1、2 条「不做配置键 / 不设上限」保留作历史（口径以 `c-flow/README.md` 为准）。
6. 相关实现：`src/config.ts`、`src/ids.ts`、`src/store.ts`、`src/gate.ts`、`src/commands.ts`；用例新增 `gate-readonly-shell.test.ts`（5 例）与 `archive.test.ts`（3 例），全包由 182 → 192 例（2026-12-17 证据命令后至 212，2026-12-18 门闸后至 219）。

## 11. 后续变更追记（2026-12-20）

1. **执行后端非正常结束归类**：`hosts.ts` 的 `awaitActivation` 增带 workflow 的 `error` / `value`（仅结果对象自有 `value` 字段时带出，保留 `null`）；`executor.ts` 的 `runSubagent` / `runWorkflow` 在 `stopReason` 存在且非 `completed` 时回 `failed`，失败摘要带 `stopReason` 与宿主 `error` / `diagnostic`（缺失回落回执文本）；workflow 成功摘要优先取 `WorkflowResult.value`（字符串原样、其他 JSON 序列化、`null` 记「（无返回值）」），无该字段回落回执文本。`engine.ts` 既有失败出口（阶段记录、日志、节点 `failed`、`cPush.pause()`、不进入验收）复用不变；语义验收 `accept.ts` 判词逻辑不变。第 7.7、7.8 节为 2026-12-06 定稿记录，本条为 2026-12-20 增补。
2. **side 会话跳过**：`hosts.ts` 增 `isSideSession`（仅 `origin === "side"`，`rewind` 不算）；`engine.ts` 的回合末在子代理判定后、根会话锁定前跳过 side（不锁定根会话）。
3. 用例：`executor.test.ts` 新增 8 例、`engine.test.ts` 新增 3 例（新增 11 例，全包 219 → 230 例）；同步 `README.md`、`DESIGN.md`、`TASKS.md`；追踪文档 `docs/archived/2026-12-20-cflow-logger-side-fixes.md`。

## 12. 后续变更追记（2026-12-23）

1. **保持位初始化触发点**：装配期 `cMemory` 可用时调 `refreshChecklist(store, undefined, warner)` 直接写 `NO_TREE_CHECKLIST`（缺面经 `ready` 补写一次）；`cCascade` 增 `session/created` 订阅，跳过子代理与 side 会话后按 `sessionId` 调 `refreshChecklistFor`；`onTurnEnd` 在 `cPush` 缺面、`status()` 抛错、`paused` 三条不推进分支返回前调 `refreshChecklistFor` 按当前会话树兜底刷新；口径见 `DESIGN.md` 第 4.2 节与 `README.md`。
2. 用例：新增 `checklist-init.test.ts` 10 例、`assemble.test.ts` 补 `session/created` 订阅与注销断言（全包 230 → 240 例）；追踪文档 `docs/archived/2026-12-23-c-flow-retain-init.md`。
