# c-flow（流程控制）

DSH（DeepSeek Harness）进程内集成插件。把「任务是什么」做成可存续、可推进、可自动验收、可回滚的一棵树：任务树（目标 / 执行规划 / 验收命令 / 验收标准 / 执行后端）+ 自动验收 + 阶段记录 + 变更日志 + 回滚；固定模式（三段 / 八段）经本包服务面注册。

> 状态: 批次 4 已实现（`TASKS.md` 任务 1 至 14 通过；任务 15 真机联调未执行，前置为宿主 `subagents` 与 `workflowEngine` 已挂载）。

## 用途与边界

1. 做: 任务树与四条存续键、推进任务（回合末推进一个节点, 后序验收）、验收链（机械命令 / 语义子代理 / `skipped`）、容器节点（等子节点全部 `done` 才验收）、固定模式起根的阶段骨架、阶段记录与变更日志、回滚、模式注册与选择、任务清单保持位与一次性提示、只读阶段的阶段门禁。
1. 不做: 不判断活干得对不对（按节点声明的验收命令与验收标准自动执行）；不做多智仆分派（归 c-group）；不接管 c-push 的推进状态（心跳归 c-push）；不做跨会话共享任务树（一棵树按会话各存一份，推进只服务根会话）。

## 接口

服务面 `cFlow`（其他包经 `ctx.get("cFlow")` 取用）:

1. `register({ name, description?, stages?, build? })`: 注册固定模式, 返回注销函数。`stages` 每项为 `{ name, order, readonly?, gate?, accept? }`；`build({ task, mode, stages })` 返回根节点声明（`FlowNodeSpec`）。本包自带内置模式 `free`（自由分解, 无阶段声明）。声明了阶段表且没给 `build` 时, 起根按阶段表生成阶段骨架（见下节）。
1. `decompose({ parentId?, mode?, nodes?, task?, sessionId? })`: 给 `parentId` 在父节点下挂子节点（节点声明可带 `container`）, 不给即按模式起根（两者都不给且有 `switch` 留下的待用模式时用待用模式）。返回 `{ rootId, parentId, nodes }`。父节点与模式都不给即拒绝; 当前会话已有树时再起根回明确错误。
1. `status({ rootId?, sessionId? })`: 只读返回 `{ rootId, mode?, currentNodeId, currentGoal, currentNode, pending, allDone, loop, paused, tree, stages, logs, sessionId }`；`pending` 是尚未完成的节点（先序，状态非 `done`，含 `failed` / `blocked`），`allDone` 是未完成清单为空；回合末即以这份清单判断是否全部完成，完成即调 `cPush.pause()` 停下推进。无树即抛明示例外。
1. `select({ task?, type?, sessionId? })`: 不给任务描述时回候选清单（含 `free`）；给了描述且唯一候选才选定, 候选多于一个回清单与「需显式指定」（本批不自动顶替）。

模型工具（经 `cTool.register` 登记, 回执直接返回数据对象, 错误抛异常）:

1. `c_flow_run`: `action` 取 `new`（只建自由根, 可选 `goal`）/ `continue`（调 `cPush.advance`）/ `pause`（调 `cPush.pause`）；回执 `{ root, rootNode, currentNode, loop }`。
1. `c_flow_decompose`: 入参同 `cFlow.decompose`；回执 `{ rootId, parentId, nodes }`。
1. `c_flow_status`: 入参 `rootId?`；回执同 `cFlow.status`（含 `pending` 未完成清单与 `allDone`）。

slash 命令（经 `cCommand.register` 登记, 回执 `{ kind, text }`, 均带 `--json` 标志）:

1. `flow rollback <node-id>`: 回滚到指定节点（须由用户下指令触发, 不可逆）。
1. `switch <mode>`: 只记「下次起根用哪个模式」, 不动当前树。
1. `task`: 只读缩进树加状态行（循环 / 进度 / 会话定位）。
1. `goal`: 只读当前节点目标（与 `status.currentGoal` 逐字一致）。
1. `loop`: 只读循环状态（推进是否在跑、重试计数、暂停状态、最近一行状态）。

## 后序验收与容器节点

1. 节点字段 `container`（缺省 `false`）: `true` 表示「要等子节点全部 `done` 之后才进入待验收」; 它与「怎么验收」正交, 验收方式仍由 `acceptKind` 决定（机械命令 / 语义子代理 / `skipped`）。
1. 推进是后序的: 只验收「自身 `pending` 且可验收」的节点 —— 不可验收指状态非 `pending`, 或 `container: true` 且仍有未完成子节点（子节点状态非 `done`）。取节点沿后序（子节点先于父节点）, 当前节点之后取不到时回绕到后序最前的可验收节点; 容器父节点在子节点全部 `done` 之前不会被验收。
1. 未完成清单（`status.pending`）语义不变: 先序、状态非 `done`（含 `failed` / `blocked`）, 与 `container` 无关。
1. 起根阶段骨架: 模式声明了阶段表且没有 `build` 回调时, 起根生成「根 + 每个阶段一个子节点」——

   | 编号 | 节点       | `container` | `acceptKind` | `acceptCriteria`                     | `goal`              | `stage`                     |
   | ---- | ---------- | ----------- | ------------ | ------------------------------------ | ------------------- | --------------------------- |
   | 1    | 根         | `true`      | `semantic`   | 任务原文（为空取「当前任务」）       | 任务原文            | 不带                        |
   | 2    | 阶段子节点 | `true`      | `semantic`   | 该阶段 `accept` 文本（为空取阶段名） | `<任务> / <阶段名>` | `{ name, order, readonly }` |

   阶段子节点的同父顺序按阶段 `order` 升序依次给 1..N; 根与阶段子节点一次提交, 变更日志只一条 `create`（`nodes` 含全部）; 当前节点取首个可验收节点（即第一阶段子节点）。模式给了 `build` 回调则沿用旧行为: 只建它返回的那个根, 不自动生成阶段节点。

1. 语义验收需要 `acceptCriteria`; 缺 `subagents` 面时节点按既有口径记 `blocked`, 推进停住不前进。

## 依赖

1. 运行时: `c-push`（心跳与两态）、`c-cascade`（`turn/end` 推进时机）、`c-run`（command 后端与机械验收）、`c-memory`（任务树 / 阶段记录 / 变更日志的 S 级存续与清单保持位）、`c-guide`（一次性提示）、`c-boundary`（阶段门禁判别）。
1. 登记类: `c-tool`（模型工具）、`c-command`（slash 命令）。
1. 宿主可选取用面: `ctx.subagents`（subagent 后端与语义验收）、`ctx.workflowEngine`（workflow 后端）；缺面按 fail-closed 标 `blocked`。

## 配置

profile 用户 patch 里按 bundle 条目 id `c-flow` 追加 `config`；三个键, 非法值回退缺省且只告警一次:

| 编号 | 配置键             | 缺省                                     | 含义                                                                              |
| ---- | ------------------ | ---------------------------------------- | --------------------------------------------------------------------------------- |
| 1    | `maxRetries`       | 8                                        | 节点验收打回上限; 达上限置 `failed` 并调 `cPush.pause()`                          |
| 2    | `commandTimeoutMs` | 60000                                    | 验收命令与 command 后端的超时（毫秒; 上限 600000, 沿用 c-run 口径）               |
| 3    | `pushMessage`      | `继续当前任务：查询并完成正在进行的任务` | 一次性提示规则的匹配文本; 缺省与 c-push 的固定推进消息同文, c-push 改文案时须同步 |

示例（写在 profile 的用户 patch 里, 覆盖本包条目）:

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
  tests/      fake-host.ts（假面）与 14 个 *.test.ts
  PLAN.md     内部结构、数据结构、实现步骤、验收口径与偏差记录
  DESIGN.md   任务树存续、推进-验收循环、清单与门禁的机制（重包）
  TASKS.md    可机械验证的任务清单与执行结论
```

## 文档

1. `PLAN.md`: 内部结构、数据结构、实现步骤与验收口径（第 8 节记实现偏差）。
1. `DESIGN.md`: 机制叙述（树形状、四条存续键、推进状态机、清单与保持位、门禁与验收时序）。
1. `TASKS.md`: 逐项验证命令与执行结论。
1. 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 / 5.0.2 第 9 至 11 条 / 5.0.3 第 5 至 8 条 / 5.15。
