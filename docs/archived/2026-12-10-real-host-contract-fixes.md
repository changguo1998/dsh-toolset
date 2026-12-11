# 真机装配三处契约缺口修复（2026-12-10）

> 接取条目：**真机装配三处契约缺口：模型路由未传 / `ctx.effect` 误用 / 工具入参未拆包装**
> 状态：关闭（2026-12-11）
> 层：项目级（跨 TUI 与 20 个插件包中的五个）

## 1. 现象（真机，profile `new-gen-batch7`）

在临时 `DSH_HOME` + 临时 profile 起新代 TUI 后：

1. 输入提交后**不产生回合**：状态行恒 `0 ms 0 t/s`，会话日志只有 5 行头部事件，用户块终态恒 `?`。
2. 修好回合后，模型面 14 个工具里 4 个（`coagent` / `c_channel` / `c_group` / `c_run`）不在工具面。
3. 这 4 个进入工具面后，调用回执恒为「未知动作 undefined」或「参数 script 必须是非空字符串」。

## 2. 根因（三处独立缺陷，均属契约错配）

| 编号 | 位置                                                                                                                                       | 根因                                                                                                                                                                                                                                                                                                                               | 真机表现                                                                                                                |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1    | `TUI/src/main.ts:140`（改前 `agentOptions = {}`）                                                                                          | 宿主 `agent-default-model` 只是配置持有者（`dsh-agent-default-model` 的 `currentSelection()`），不会把 provider/model 写进 agent；建会话不传 `agentOptions` 时 `agent.model.current()` 为 `undefined`，宿主 `ReactLoopAgent.preStep` 抛 `has no provider/model`，该错误在 driver 边界（`agent.ts:277`）被 `catch (_error) {}` 吞掉 | 提交无回合、无报错、日志无事件                                                                                          |
| 2    | `TUI/src/app/adapter/host-session.ts:30-54`                                                                                                | `asAgentLike` 把宿主 Agent 的 `followup` / `steer` 摘成裸函数返回；宿主方法是依赖 `this` 的类方法（内部 `this.send`），裸调用抛 `this.send is not a function`，被 `submit` 的 `catch` 吞成 `none`                                                                                                                                  | 补上模型路由后仍无回合；stderr 桥 notice 显示 `submit threw: TypeError: this.send is not a function`                    |
| 3    | `c-channel/src/faces.ts`、`c-group/src/service.ts`、`c-run/src/faces.ts`、`c-spawn/src/index.ts`、`c-sync/src/timers.ts` 的 `attachEffect` | cordis `ctx.effect(execute)` **立即执行** `execute` 并把其**返回值**当注销函数；这五处把 disposer 直接当 execute 传入，等于挂载即注销                                                                                                                                                                                              | 登记成功的工具被当场摘除：`coagent` / `c_channel` / `c_group` / `c_run` 逐个「注册后立刻 dispose」（c-tool 侧埋点实证） |
| 4    | `c-channel/src/tool.ts`、`c-group/src/tool.ts`、`c-spawn/src/tool.ts`、`c-run/src/tool.ts` 的 `argsOf` / `parseToolInput`                  | `cTool.register` 派发给执行体的是 `{ arguments, callId, agent, … }` 执行上下文，模型参数在 `arguments` 里；这四处只读裸对象，整份参数读成空                                                                                                                                                                                        | 回执「未知动作 undefined」「参数 script 必须是非空字符串」                                                              |

缺陷 1、2 在 TUI；缺陷 3、4 在四个插件包（c-sync 只踩 3）。

## 3. 计划改动文件清单

- `TUI/src/main.ts`：新增 `resolveModelRoute`（取 `agentDefaultModel.currentSelection()`，空则告警一次），建会话与 `/new`、`/session` 切换都带路由。
- `TUI/src/app/index.ts`：`AppDeps.agentOptions` + `#agentOptions`，`/new` 与 `/session` 切换透传。
- `TUI/src/app/adapter/host-session.ts`：`asAgentLike` 以原宿主对象为 receiver 转发 `followup` / `steer`。
- `c-channel/src/faces.ts`、`c-group/src/service.ts`、`c-run/src/faces.ts`、`c-spawn/src/index.ts`、`c-sync/src/timers.ts`：`attachEffect` 改 `effect(() => dispose)`。
- `c-channel/src/tool.ts`、`c-group/src/tool.ts`、`c-spawn/src/tool.ts`、`c-run/src/tool.ts`：参数读出先拆 `arguments` / `params` / `input` 包装。
- 用例：`TUI/tests/host-session-bind.test.ts`（新）、`TUI/tests/main-assemble.test.ts`（加路由用例）、四包各一份 `effect-contract.test.ts`（新）与 tool 用例里的入参包装用例；`c-run/tests/fake-ctx.ts`、`c-group/tests/helpers/fakes.ts`、`c-channel/tests/helpers/fakes.ts`、`c-spawn/tests/service.test.ts`、`c-sync/tests/service.test.ts`、`c-sync/tests/timers.test.ts` 的假 `ctx.effect` 改成 cordis 语义（立即执行 + 存返回值）。

## 4. 实现记录

- TUI 路由：`resolveModelRoute(ctx, warnOnce)` 读宿主 `agentDefaultModel.currentSelection()`，取 `provider` / `model` / 可选 `reasoningEffort`；缺字段回 `{}` 并 `warnOnce("model-route-empty", …)`。`agentOptions` 同时传给 `agents.create`、`agents.resume` 与 `App`（后者供 `/new`、`/session` 切换复用）。
- 修好后状态行由 `—:none` 变为 `tg/ds41f:low`，首条消息即起回合（`⇆1 #1`），标题栏自动落会话标题，`ctx 15.3k(2%)•cache 1%` 正常。
- `asAgentLike`：`followup` / `steer` 一律 `fn.call(agent, message)` 转发；`steer` 缺失时 `followup` 回落到 `steer`。
- `attachEffect`：五处统一改 `(ctx.effect as (execute: () => () => void) => unknown).call(ctx, () => dispose)`，并写注释说明 cordis 契约。
- 入参拆包装：四处统一按 `arguments` → `params` → `input` 顺序取第一个对象，取不到才当裸参数表（与 c-memory / c-flow 既有口径一致）。

## 5. 测试与证据

### 5.1 单元与集成（机械验收）

| 命令                  | 结果                                                                            |
| --------------------- | ------------------------------------------------------------------------------- |
| `pnpm run check`      | ✓ 21 包全部通过                                                                 |
| `pnpm run build`      | ✓ 21 包全部通过                                                                 |
| `pnpm run test`       | ✓ 全绿；TUI 1379 例、c-run 125、c-channel 95、c-spawn 94、c-group 63、c-sync 60 |
| `pnpm run check:docs` | ✓ 97 篇现行 Markdown / 650 个 .ts，错误 0 / 警告 0                              |

新增用例：TUI 4 例（`resolveModelRoute` 两例、装配传路由一例、`host-session-bind` 五例）；四包各 2 例（`effect-contract`）+ 1 例（入参包装）。

### 5.2 真机验收（`dsh --profile new-gen-batch7 --patch tmp/new-gen-model.patch.yml`）

- 回合：输入「只回复两个字：收到」→ `⇆1 #1`，流式思考上屏，回执「收到」，标题自动更新。
- 模型面 14 个工具逐个调通（回执原样）：

| 编号 | 工具                                                 | 回执要点                                                               |
| ---- | ---------------------------------------------------- | ---------------------------------------------------------------------- |
| 1    | `c_log`                                              | `{"ok":true,"source":"shell","count":1,...}`                           |
| 2    | `c_tool_query`                                       | `{"ok":true,"state":"revealed"}` / `already-revealed`                  |
| 3    | `c_memory`                                           | `{"action":"query","keyword":"脚本","hits":[]}`                        |
| 4    | `c_memory_retain`                                    | `{"action":"hold","state":{"owner":"lead","held":true,...}}`           |
| 5    | `c_file_structure` / `c_file_search` / `c_file_refs` | 揭示成功，可调用                                                       |
| 6    | `c_flow_run` / `c_flow_decompose` / `c_flow_status`  | 揭示成功，可调用                                                       |
| 7    | `c_run`                                              | `{"ok":true,"stdout":"ok-from-c-run\n","stderr":"","code":0}`          |
| 8    | `c_channel`                                          | `{"ok":true,"action":"inbox","messages":[],"text":"收件箱为空"}`       |
| 9    | `c_group`                                            | `{"ok":true,"action":"create","group":{"name":"g1",...}}`              |
| 10   | `coagent`                                            | `{"ok":true,"action":"list","records":[],"text":"本会话没有拉起记录"}` |

- TUI 命令面：`/help` 列 36 条、`/model` 三列面板（`* tg` / `* ds41f`）、`/tools` 宿主工具投影、`/new` 落 notice 均正常。

## 6. 遗留

1. `c_channel` 的 `send` / `lookup`、`c_group` 的 `add-member` / `connect` / `instruct` / `broadcast` / `settle`、`coagent` 的 `spawn` / `kill` 只验到「调用进得去、回结构化回执」，未做双会话联调（需第二个会话在线）。
2. `c_run` 未声明 `initial: true`，模型面需先揭示再调用；与 `c_channel` / `c_group` / `coagent` 口径不一致，留待裁定。
3. 并行跑全量 `test` 时 c-sync 偶发 `code: 'closed'`（Redis 资源竞态，单包复跑 60/60 通过），属既有噪声，本轮未改。
