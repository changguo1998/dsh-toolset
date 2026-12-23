# c-flow（流程控制）

DSH（DeepSeek Harness）进程内集成插件。把「任务是什么」做成可存续、可推进、可自动验收、可回滚的一棵树：任务树（目标 / 执行规划 / 验收命令 / 验收标准 / 执行后端）+ 自动验收 + 阶段记录 + 变更日志 + 回滚；固定模式（三段 / 八段）经本包服务面注册。

> 状态: 已实现（批次 4 起，后续按条目补齐多树、进入提示、`flow set`、只读白名单、阶段 / 日志归档与 `/task` 整树；2026-12-14 起真机验证记录见 `docs/archived/` 下各追踪文档）。

## 用途与边界

1. 做: 任务树与四条存续键、推进任务（回合末推进一个节点，当前任务按树现算）、验收链（机械命令 / 语义子代理 + 可选证据命令 / `skipped`）、有子节点的节点等子节点全部 `done` 之后自行验收、建根后按固定模式阶段表生成阶段骨架、阶段记录与变更日志、回滚、模式注册与选择、任务清单保持位与一次性提示、只读阶段的阶段门禁。
1. 不做: 不判断活干得对不对（按节点声明的验收命令与验收标准自动执行）；不做多智仆分派（归 c-group）；不接管 c-push 的推进状态（心跳与两态归 c-push）；不做跨会话共享任务树（一棵树按会话各存一份，推进只服务根会话）。

## 接口

服务面 `cFlow`（其他包经 `ctx.get("cFlow")` 取用）:

1. `register({ name, description?, stages?, build? })`: 注册固定模式，返回注销函数。`stages` 每项为 `{ name, order, readonly?, gate?, accept?, note? }`（`note` 是进入该阶段节点时随提示下发的阶段文案），`c_flow_decompose({ mode })` 按这份阶段表建骨架；`build` 仍保留在登记签名里，当前建树不调用它。本包自带内置模式 `free`（自由分解，无阶段声明）。
1. `decompose({ parentId?, mode?, nodes?, sessionId? })`: 只能分解当前任务（`parentId` 缺省取当前任务，指向别的节点即拒绝并回明确错误）；`mode` 与 `nodes` 二选一，给 `mode` 在当前任务下按该模式阶段表建「每阶段一个子节点」的骨架，给 `nodes` 按声明挂子任务。两者都不给时取 `switch` 留下的待用模式。没有任务树时直接报错「还没有任务树，分解前先用 c_flow_run new 起根」。子节点一律继承当前任务的阶段归属，显式给 `stage` 会被拒绝；每个 `nodes` 项必须显式声明验收：`acceptKind: "mechanical"` 带 `acceptCommand`，或 `acceptKind: "semantic"` 带 `acceptCriteria`（可另带 `acceptCommand` 作验收前先跑的证据命令；验收标准只写子代理可在仓库内核对的事实，用户确认类改用机械验收或由用户经 `flow set` 人工置 `done`），缺声明、只给 `skipped`、声明不完整都整次拒绝且树不变。返回 `{ rootId, parentId, nodes }`。
1. `status({ rootId?, sessionId? })`: 只读返回 `{ trees, mode?, currentNodeId, currentGoal, currentNode, pending, loop, paused, stages, logs, sessionId? }`；`trees` 是会话里的全部树（活跃树在前，其余按建树时间倒序；每棵给 `rootId` / `goal` / `status` / `active` / `createdAt` / `mode?` / `nodeCount` / `doneCount` / `nodes`）；`rootId` 只允许传活跃树根，传其它根报错；阶段记录与变更日志只回活跃树的那部分。`currentNodeId` 与 `currentNode` 是当前任务（后序第一个「状态非 `done` 且（无子节点或子节点全部 `done`）」的节点），元数据里的 `currentNodeId` 只在整树完成时用来显示末节点；`pending` 是活跃树里尚未完成的节点（先序，状态非 `done`，含 `failed` / `blocked`）。无树即抛明示例外。
1. `select({ task?, type?, sessionId? })`: 不给任务描述时回候选清单（含 `free`）；给了描述且唯一候选才选定，候选多于一个回清单与「需显式指定」（本批不自动顶替）。

模型工具（经 `cTool.register` 登记，`initial: true`，回执直接返回数据对象，错误抛异常）:

1. `c_flow_run`: `action` 取 `new`（唯一建根入口，建的永远是自由根，可带 `goal`；建完即暂停推进；一个会话只留一棵活跃树——活跃树根未完成时起根报错，根已完成时按 `root` → `root2`… 递增新根并保留旧树）/ `continue`（开启自动推进；当前任务已 `failed` / `blocked` 时先把该节点置回 `pending`、重试计数清零，再跑一次执行后端与验收）/ `pause`（暂停自动推进）；回执 `{ root, rootNode, currentNode, loop }`。
1. `c_flow_decompose`: 入参同 `cFlow.decompose`（`parentId?` / `mode?` / `nodes?`）；回执 `{ rootId, parentId, nodes }`。
1. `c_flow_status`: 入参 `rootId?`；回执同 `cFlow.status`（含 `trees` 全部树与 `pending` 未完成清单）。

slash 命令（经 `cCommand.register` 登记，回执 `{ kind, text }`，均带 `--json` 标志）:

1. `flow rollback [node-id]`: 回滚到指定节点（缺省退到先序上一个节点；须由用户下指令触发，不可逆）。
1. `flow set <node-id> <state>`: 人工把某个节点置为指定状态，`state` 取 `pending` / `done` / `failed` / `blocked`；越过自动判据（有未完成子节点也能置 `done`，回执注明未核验），追加一条 `source=manual` 的 `advance` 日志、不写阶段记录；置 `pending` 清重试计数，置 `failed` / `blocked` 同时暂停推进；不动当前节点游标。
1. `switch <mode>`: 只记「下次分解的缺省模式」（`c_flow_decompose` 既没给 `parentId` 也没给 `mode` 时取它），不动当前树，也不影响建根。
1. `task`: 只读任务树（活跃树缩进树 + 已完成树摘要）与状态行（循环 / 进度 / 未完成清单 / 会话定位）。
1. `goal`: 只读当前节点目标（与 `status.currentGoal` 逐字一致）。
1. `loop`: 只读循环状态（推进是否在跑、重试计数、暂停状态、最近一行状态）。

## 建根、分解与当前任务

1. 建根: `c_flow_run new` 是唯一建根入口，建的永远是自由根（无阶段声明，验收方式落到 `skipped`，目标取 `goal`，不给取「当前任务」）；建根成功后调 `cPush.pause()` 并置本包暂停态，所以建根后默认不推进，模型选「完成」时用 `c_flow_run continue` 开推进。`c_flow_decompose` 与 `cFlow.decompose` 永不建根，没有树时调用直接报错。
1. 多树: 一个会话只留一棵活跃树，已完成的树留在 S 级、数量不限。活跃树根未完成时再 `c_flow_run new` 报错（含活跃根与未完成节点数，提示改用 `c_flow_decompose`）；根已完成时按 `root` → `root2` → `root3`… 递增根 id 建新树，旧树的节点、阶段记录与日志原样保留，阶段 / 日志序号接着旧树游标走。
1. 固定模式分两步: 先 `c_flow_run new`（可带 `goal`），再 `c_flow_decompose({ mode })`，在当前任务（此时即根）下按模式阶段表建骨架，每个阶段一个子节点；阶段子节点按语义验收，验收标准取该阶段 `accept` 文本（为空取阶段名），同父顺序按阶段 `order` 升序给 1 至 N，阶段归属随子节点继承，只读阶段的门禁随之生效。
1. 当前任务: 后序第一个「状态非 `done` 且（无子节点或子节点全部 `done`）」的节点，等价说法是先序深度优先的第一个未完成叶子；子节点已全 `done` 的父节点排在其后序位置，因此上一阶段验完才轮到父节点自己验收，且父节点优先于它的后续兄弟。`failed` / `blocked` 的节点仍是当前任务。
1. 父节点验收: 分解不改父节点任何字段；子节点全部 `done` 后由推进按父节点原声明验收（`mechanical` 走 `cRun.exec`（显式 `language: "bash"`，脚本按 shell 命令执行，`node -e '…'` 等解释器调用不被误判）、`semantic` 起一次性子代理判完成、`skipped` 视为通过）。分解出的子节点一律继承父节点 `stage`（含 `readonly`）。
1. 语义验收证据: `semantic` 节点带 `acceptCommand` 时，c-flow 先经 `cRun.exec`（显式 `language: "bash"`、审批 `never`、超时取 `commandTimeoutMs`）跑该命令；退出码 0 才起一次性子代理，并把命令、退出码、标准输出与标准错误摘要写进判定提示词（单条输出上限 4000 字符，超出保留首尾并标截断）；退出码非 0 直接打回且不启动子代理，缺 `cRun` 回 `blocked`，执行抛错按打回处理。判定提示词要求只依据仓库内可核对的事实与证据（可读取仓库文件核对），无法核验时回「不通过」并写明原因；阶段记录保留命令、退出码与输出摘要（命令成功时 `stdoutSummary` 合并验收命令输出与子代理结论，`stderrSummary` 记命令标准错误或子代理诊断）。
1. 语义验收标准: 只写子代理可在仓库内核对的事实；需要用户确认或真机观察的节点改用机械验收（命令核对产物）或由用户经 `flow set` 人工置 `done`。
1. 语义验收判词: 子代理回执只取正文块，`type: "reasoning"` 的推理块不参与判词；判词仍先查「不通过」再查「通过」（「不通过」含「通过」子串），其余回执判 `blocked`。
1. 执行后端失败归类（2026-12-20）: workflow / subagent 的宿主结果带 `stopReason` 且不是 `completed`（如 `error` / `cancelled` / `aborted` / `max-tokens`）时按运行失败处理（写失败阶段记录与日志、节点 `failed`、停住，不进入验收）；失败摘要带 `stopReason` 与宿主 `error` / `diagnostic`；workflow 成功摘要取 `WorkflowResult.value`（脚本无返回值记「（无返回值）」，无该字段时回落回执文本）。
1. 根会话判定（2026-12-20）: 推进只服务根会话，子代理与 `origin: "side"` 会话的回合末跳过（不锁定根会话）；`origin: "rewind"` 按普通会话处理。
1. 推进与停住: 回合末推进先看 `cPush.status().mode`，`paused` 时跳过（`cPush` 缺面或 `status()` 抛错按暂停处理）；当前任务为 `failed` / `blocked` 时自动推进直接停下，调 `cPush.pause()` 并把停住提示写进保持位（含节点 id、状态、可选下一步），不写节点也不动重试计数；整树完成时保留末节点的完成态显示并暂停，完成提示同样写保持位。终态（整树完成 / blocked / failed，含执行后端 blocked）一律当回合即 `pause`，不再推收尾回合。
1. 回合末协调与零收尾回合: 装配时向 `cPush` 登记回合末门闸（`registerTurnEndGate`，等待 `engine.whenSettled()`）；若装配时 `cPush` 尚未就绪，首次回合末再补登记（装配顺序无关，c-push 周期延后一拍微任务能等到）。c-push 回合末注入前先等本轮推进结算，再复查模式决定是否注入。非终态在结算前登记下一步 / 打回的一次性提示，随后由推送消息匹配送达；终态不登记一次性提示（并摘掉旧规则），c-push 复查到 `paused` 后跳过注入，停住 / 完成说明由保持位在下一用户回合交给模型，TUI 状态照常显示。旧 cPush 没有门闸接口时静默跳过登记，退回旧注入时序。
1. 任务清单: 保持位仍只写当前任务一段（当前节点目标与执行规划条目），末尾附节点推进顺序约束（`NODE_ORDER_LINE`：一次只实施当前节点；验收通过并推进到下一节点后再实施下一节点；不得提前实施后续节点；发现已越过时先停下按序补验收或回退，不得直接提交），当前任务按上述规则现算。终态时把停住 / 完成提示追加进保持位（有活跃树附在清单末尾；整树完成时提示在前、「开始任务时优先建任务树」在后）。初始化（2026-12-23）：装配且 `cMemory` 可用时先写常驻提示「开始任务时优先建任务树」（缺面则 `ready` 后补写）；`session/created`（根会话，跳过子代理 / side）按该会话树刷新（新会话写常驻提示、恢复会话写当前清单）；回合末因 `cPush` 暂停 / 缺面 / `status()` 抛错不推进时也按当前会话树兜底刷新。保持位只有一个 `c-flow` 槽位，同进程多根会话后触发者覆盖前者。
1. 进入提示: 进入节点时（建根后根节点、分解后首子节点）经 `c-guide` 投一条一次性提示，匹配文本取 `pushMessage`；内容为目标 + 阶段文案（`stage.note`，纯静态）+ 验收命令 / 标准 + 分支行（叶子：先判断本节点能否拆分；父节点验收轮：子任务已全部完成，现在做验收）+ 推进顺序约束行（与清单同文，共用 `NODE_ORDER_LINE`）。异常叶子（无子节点 + `command` 后端无脚本 + 验收 `skipped` 且无标准）判 `blocked`、写阶段记录与日志、停 `cPush.pause()`，停住说明写保持位（不登记一次性提示）。
1. 只读阶段门禁: 写类工具（`write` / `edit` / `apply_patch` / `patch` / `hash_edit`、条件型 `ast_replace` 写态与 `md_logic` 替换）照旧拦；`bash` / `c_run` 在 `readonlyShellAllow` 白名单非空时放行「简单只读命令」（不含重定向 / 管道 / 组合符，去前导赋值后首词命中白名单），其余整体拦。白名单为空 = 只读阶段整体拦 shell。
1. 阶段记录与日志归档: `stagesKeep` / `logsKeep` 为 0（缺省）时不清理；为正数时每次提交后把最早的超额条目搬 P 级分类 `c-flow-archive`（键带 `stage-` / `log-` 前缀）再从 S 级删除；任一步失败按「本次不清理」处理，不阻塞推进。

示例（固定模式，`plan` 由批次 5 的模式包登记；命令按次序执行）:

```text
1. c_flow_run({ action: "new", goal: "<任务>" })    → 建自由根，推进暂停
2. c_flow_decompose({ mode: "plan" })               → 当前任务（即根）下建阶段骨架
3. c_flow_run({ action: "continue" })               → 开启自动推进
```

自由分解不经过模式:

```text
1. c_flow_run({ action: "new", goal: "<任务>" })
2. c_flow_decompose({ nodes: [{ goal: "<子任务>", acceptKind: "mechanical", acceptCommand: "pnpm run check" }] })
```

语义验收带证据命令（验收前先跑命令，输出交给判定子代理）:

```text
1. c_flow_run({ action: "new", goal: "<任务>" })
2. c_flow_decompose({ nodes: [{ goal: "<子任务>", acceptKind: "semantic", acceptCriteria: "<仓库内可核对的判据>", acceptCommand: "pnpm run check:docs" }] })
```

## 依赖

1. 运行时: `c-push`（心跳与两态）、`c-cascade`（`turn/end` 推进时机、`session/created` 保持位初始化）、`c-run`（command 后端与机械验收）、`c-memory`（任务树 / 阶段记录 / 变更日志的 S 级存续与清单保持位）、`c-guide`（一次性提示）、`c-boundary`（阶段门禁判别）。
1. 登记类: `c-tool`（模型工具）、`c-command`（slash 命令）。
1. 宿主可选取用面: `ctx.subagents`（subagent 后端与语义验收）、`ctx.workflowEngine`（workflow 后端）；缺面按 fail-closed 标 `blocked`。

## 配置

profile 用户 patch 里按 bundle 条目 id `c-flow` 追加 `config`；七键，非法值回退缺省且只告警一次:

| 编号 | 配置键               | 缺省                                     | 含义                                                                                                       |
| ---- | -------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 1    | `maxRetries`         | 8                                        | 节点验收打回上限；达上限置 `failed` 并调 `cPush.pause()`                                                   |
| 2    | `commandTimeoutMs`   | 60000                                    | 验收命令与 command 后端的超时（毫秒；上限 600000，沿用 c-run 口径）                                        |
| 3    | `pushMessage`        | `继续当前任务：查询并完成正在进行的任务` | 非终态一次性提示（进入节点 / 打回）规则的匹配文本；缺省与 c-push 的固定推进消息同文，c-push 改文案时须同步 |
| 4    | `subagentProvider`   | `spawn`                                  | 语义验收与 subagent 后端用的宿主子代理 provider 名                                                         |
| 5    | `readonlyShellAllow` | `[]`（不启用白名单）                     | 只读阶段放行的只读命令名白名单；空数组 = 只读阶段整体拦 `bash` / `c_run`                                   |
| 6    | `stagesKeep`         | 0                                        | 阶段记录保留条数（0 = 不清理）；超额最早条目搬 P 级 `c-flow-archive`                                       |
| 7    | `logsKeep`           | 0                                        | 变更日志保留条数（0 = 不清理）；同 `stagesKeep` 口径                                                       |

示例（写在 profile 的用户 patch 里，覆盖本包条目）:

```yaml
- id: c-flow
  config:
    maxRetries: 5
    commandTimeoutMs: 120000
```

## 目录结构

```text
c-flow/
  src/        入口 index.ts、类型面 types.ts、存续 store.ts、树 tree.ts、清单 checklist.ts、
              执行后端 executor.ts / hosts.ts、验收 accept.ts、推进任务 engine.ts、门禁 gate.ts、
              工具 tools.ts、命令 commands.ts、配置 config.ts、ids.ts、ctx.ts、log.ts
  tests/      fake-host.ts（假面）与 23 个 *.test.ts
  PLAN.md     内部结构、数据结构、实现步骤、验收口径与偏差记录
  DESIGN.md   任务树存续、推进-验收循环、清单与门禁的机制（重包）
  TASKS.md    可机械验证的任务清单与执行结论
```

## 文档

1. `PLAN.md`: 内部结构、数据结构、实现步骤与验收口径（第 8 节记实现偏差，第 9 节记 2026-12-13 口径迁移追记）。
1. `DESIGN.md`: 机制叙述（树形状、四条存续键、推进状态机、清单与保持位、门禁与验收时序）。
1. `TASKS.md`: 逐项验证命令与执行结论。
1. 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 / 5.0.2 第 9 至 11 条 / 5.0.3 第 5 至 8 条 / 5.15。
