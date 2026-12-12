# c-flow（流程控制）

DSH（DeepSeek Harness）进程内集成插件。把「任务是什么」做成可存续、可推进、可自动验收、可回滚的一棵树：任务树（目标 / 执行规划 / 验收命令 / 验收标准 / 执行后端）+ 自动验收 + 阶段记录 + 变更日志 + 回滚；固定模式（三段 / 八段）经本包服务面注册。

> 状态: 批次 4 已实现（`TASKS.md` 任务 1 至 14 通过；任务 15 真机联调未执行，前置为宿主 `subagents` 与 `workflowEngine` 已挂载）。

## 用途与边界

1. 做: 任务树与四条存续键、推进任务（回合末推进一个节点，当前任务按树现算）、验收链（机械命令 / 语义子代理 / `skipped`）、有子节点的节点等子节点全部 `done` 之后自行验收、建根后按固定模式阶段表生成阶段骨架、阶段记录与变更日志、回滚、模式注册与选择、任务清单保持位与一次性提示、只读阶段的阶段门禁。
1. 不做: 不判断活干得对不对（按节点声明的验收命令与验收标准自动执行）；不做多智仆分派（归 c-group）；不接管 c-push 的推进状态（心跳与两态归 c-push）；不做跨会话共享任务树（一棵树按会话各存一份，推进只服务根会话）。

## 接口

服务面 `cFlow`（其他包经 `ctx.get("cFlow")` 取用）:

1. `register({ name, description?, stages?, build? })`: 注册固定模式，返回注销函数。`stages` 每项为 `{ name, order, readonly?, gate?, accept? }`，`c_flow_decompose({ mode })` 按这份阶段表建骨架；`build` 仍保留在登记签名里，当前建树不调用它。本包自带内置模式 `free`（自由分解，无阶段声明）。
1. `decompose({ parentId?, mode?, nodes?, sessionId? })`: 只能分解当前任务（`parentId` 缺省取当前任务，指向别的节点即拒绝并回明确错误）；`mode` 与 `nodes` 二选一，给 `mode` 在当前任务下按该模式阶段表建「每阶段一个子节点」的骨架，给 `nodes` 按声明挂子任务。两者都不给时取 `switch` 留下的待用模式。没有任务树时直接报错「还没有任务树，分解前先用 c_flow_run new 起根」。子节点一律继承当前任务的阶段归属，显式给 `stage` 会被拒绝；每个 `nodes` 项必须显式声明验收：`acceptKind: "mechanical"` 带 `acceptCommand`，或 `acceptKind: "semantic"` 带 `acceptCriteria`，缺声明、只给 `skipped`、声明不完整都整次拒绝且树不变。返回 `{ rootId, parentId, nodes }`。
1. `status({ rootId?, sessionId? })`: 只读返回 `{ rootId, mode?, currentNodeId, currentGoal, currentNode, pending, allDone, loop, paused, tree, stages, logs, sessionId }`；`currentNodeId` 与 `currentNode` 是当前任务（后序第一个「状态非 `done` 且（无子节点或子节点全部 `done`）」的节点），元数据里的 `currentNodeId` 只在整树完成时用来显示末节点；`pending` 是尚未完成的节点（先序，状态非 `done`，含 `failed` / `blocked`），`allDone` 是未完成清单为空。无树即抛明示例外。
1. `select({ task?, type?, sessionId? })`: 不给任务描述时回候选清单（含 `free`）；给了描述且唯一候选才选定，候选多于一个回清单与「需显式指定」（本批不自动顶替）。

模型工具（经 `cTool.register` 登记，回执直接返回数据对象，错误抛异常）:

1. `c_flow_run`: `action` 取 `new`（唯一建根入口，建的永远是自由根，可带 `goal`；建完即暂停推进）/ `continue`（开启自动推进；当前任务已 `failed` / `blocked` 时先把该节点置回 `pending`、重试计数清零，再跑一次执行后端与验收）/ `pause`（暂停自动推进）；回执 `{ root, rootNode, currentNode, loop }`。
1. `c_flow_decompose`: 入参同 `cFlow.decompose`（`parentId?` / `mode?` / `nodes?`）；回执 `{ rootId, parentId, nodes }`。
1. `c_flow_status`: 入参 `rootId?`；回执同 `cFlow.status`（含 `pending` 未完成清单与 `allDone`）。

slash 命令（经 `cCommand.register` 登记，回执 `{ kind, text }`，均带 `--json` 标志）:

1. `flow rollback <node-id>`: 回滚到指定节点（须由用户下指令触发，不可逆）。
1. `switch <mode>`: 只记「下次分解的缺省模式」（`c_flow_decompose` 既没给 `parentId` 也没给 `mode` 时取它），不动当前树，也不影响建根。
1. `task`: 只读缩进树加状态行（循环 / 进度 / 会话定位）。
1. `goal`: 只读当前节点目标（与 `status.currentGoal` 逐字一致）。
1. `loop`: 只读循环状态（推进是否在跑、重试计数、暂停状态、最近一行状态）。

## 建根、分解与当前任务

1. 建根: `c_flow_run new` 是唯一建根入口，建的永远是自由根（无阶段声明，验收方式落到 `skipped`，目标取 `goal`，不给取「当前任务」）；建根成功后调 `cPush.pause()` 并置本包暂停态，所以建根后默认不推进，模型选「完成」时用 `c_flow_run continue` 开推进。`c_flow_decompose` 与 `cFlow.decompose` 永不建根，没有树时调用直接报错。
1. 固定模式分两步: 先 `c_flow_run new`（可带 `goal`），再 `c_flow_decompose({ mode })`，在当前任务（此时即根）下按模式阶段表建骨架，每个阶段一个子节点；阶段子节点按语义验收，验收标准取该阶段 `accept` 文本（为空取阶段名），同父顺序按阶段 `order` 升序给 1 至 N，阶段归属随子节点继承，只读阶段的门禁随之生效。
1. 当前任务: 后序第一个「状态非 `done` 且（无子节点或子节点全部 `done`）」的节点，等价说法是先序深度优先的第一个未完成叶子；子节点已全 `done` 的父节点排在其后序位置，因此上一阶段验完才轮到父节点自己验收，且父节点优先于它的后续兄弟。`failed` / `blocked` 的节点仍是当前任务。
1. 父节点验收: 分解不改父节点任何字段；子节点全部 `done` 后由推进按父节点原声明验收（`mechanical` 走 `cRun.exec`、`semantic` 起一次性子代理判完成、`skipped` 视为通过）。分解出的子节点一律继承父节点 `stage`（含 `readonly`）。
1. 推进与停住: 回合末推进先看 `cPush.status().mode`，`paused` 时跳过（`cPush` 缺面或 `status()` 抛错按暂停处理）；当前任务为 `failed` / `blocked` 时自动推进直接停下，调 `cPush.pause()` 并投一条一次性提示（含节点 id、状态、可选下一步），不写节点也不动重试计数；整树完成时保留末节点的完成态显示并暂停。
1. 任务清单: 保持位仍只写当前任务一段（当前节点目标与执行规划条目），当前任务按上述规则现算。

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

## 依赖

1. 运行时: `c-push`（心跳与两态）、`c-cascade`（`turn/end` 推进时机）、`c-run`（command 后端与机械验收）、`c-memory`（任务树 / 阶段记录 / 变更日志的 S 级存续与清单保持位）、`c-guide`（一次性提示）、`c-boundary`（阶段门禁判别）。
1. 登记类: `c-tool`（模型工具）、`c-command`（slash 命令）。
1. 宿主可选取用面: `ctx.subagents`（subagent 后端与语义验收）、`ctx.workflowEngine`（workflow 后端）；缺面按 fail-closed 标 `blocked`。

## 配置

profile 用户 patch 里按 bundle 条目 id `c-flow` 追加 `config`；三个键，非法值回退缺省且只告警一次:

| 编号 | 配置键             | 缺省                                     | 含义                                                                              |
| ---- | ------------------ | ---------------------------------------- | --------------------------------------------------------------------------------- |
| 1    | `maxRetries`       | 8                                        | 节点验收打回上限；达上限置 `failed` 并调 `cPush.pause()`                          |
| 2    | `commandTimeoutMs` | 60000                                    | 验收命令与 command 后端的超时（毫秒；上限 600000，沿用 c-run 口径）               |
| 3    | `pushMessage`      | `继续当前任务：查询并完成正在进行的任务` | 一次性提示规则的匹配文本；缺省与 c-push 的固定推进消息同文，c-push 改文案时须同步 |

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
              工具 tools.ts、命令 commands.ts、配置 config.ts、ctx / log / ids 小件
  tests/      fake-host.ts（假面）与 15 个 *.test.ts
  PLAN.md     内部结构、数据结构、实现步骤、验收口径与偏差记录
  DESIGN.md   任务树存续、推进-验收循环、清单与门禁的机制（重包）
  TASKS.md    可机械验证的任务清单与执行结论
```

## 文档

1. `PLAN.md`: 内部结构、数据结构、实现步骤与验收口径（第 8 节记实现偏差，第 9 节记 2026-12-13 口径迁移追记）。
1. `DESIGN.md`: 机制叙述（树形状、四条存续键、推进状态机、清单与保持位、门禁与验收时序）。
1. `TASKS.md`: 逐项验证命令与执行结论。
1. 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 / 5.0.2 第 9 至 11 条 / 5.0.3 第 5 至 8 条 / 5.15。
