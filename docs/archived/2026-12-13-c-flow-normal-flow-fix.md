# c-flow 正常流程修复：语义验收 provider、blocked 停住、阶段占位（2026-12-13）

> 接取条目：`docs/BACKLOG.md` §1 三条——「c-flow：语义验收与 `subagent` / `workflow` 后端不传 provider…」「c-flow：节点 `blocked` 当回合不 `cPush.pause()`…」「c-flow：无阶段节点的阶段记录把 `stage` 写成节点 id」
> 状态：关闭（2026-12-13 关闭；真机全链路通过，见 6.3 节）
> 层：项目级（`c-flow`）

## 1. 目标与判据

让 c-flow 的「正常流程」在真机上跑通：语义验收能起子代理并拿到结论、`blocked` 当回合停住推进、阶段记录不再用节点 id 冒充阶段名。

判据：

1. `startActivation` 的入参按宿主 `SubagentActivationSpec` 给全：`provider` / `label` / `prompt`（ContentBlock 数组）/ `parent` / `signal` / `delivery`；provider 缺省 `spawn`，可由配置 `subagentProvider` 覆盖。
2. 带 `semantic` 验收的节点在真机不再报 `no subagent provider registered for "undefined"`，回执含「通过」即 `passed`。
3. 节点变 `blocked` 的当回合即 `cPush.pause()`（与 `failed` 对齐），不再等下一回合末。
4. 无阶段归属的节点，阶段记录 `stage` 写「（无阶段）」而不是节点 id。
5. `pnpm -C c-flow run check` / `pnpm -C c-flow run test` 通过，既有用例不退化。

## 2. 调研

1. 宿主 `dsh-subagent` 的 `startActivation(spec)` 要求 `SubagentActivationSpec`：`provider: string`（按名字查注册表，查不到抛 `NO_PROVIDER`）、`label`、`prompt: ContentBlock[]`、`signal: AbortSignal`、`delivery: 'parent' | 'caller'`（`dsh-subagent/src/types.ts:29-46`）。
2. 官方 `tool-subagent` 的调法可直接对照：`dsh-tool-subagent/src/index.ts:313-340`（`prompt: [{ type: 'text', text }]`、`provider: config.provider`、`label: args.description`、`signal: exec.signal`、`delivery: 'parent'`）。
3. 本组合启用的 provider 是 `spawn`（`~/.dsh/profiles/fff/cordis.patch.yml:256-262` 的 `tool-subagent.config.provider: spawn`），对应 `dsh-subagent-spawn-in-process` 的注册名缺省 `spawn`。
4. 修复前 c-flow 只传 `{ prompt: string, parent }`（`c-flow/src/accept.ts`、`c-flow/src/executor.ts`），provider 为 `undefined` → 宿主 `expectProvider(undefined)` 抛 `no subagent provider registered for "undefined"`。
5. `blocked` 分支只写状态与日志（`c-flow/src/engine.ts`），`pausePush()` 仅在 `failed` 分支与下一回合末的检查里调，故当回合 `loop.state` 仍 `idle`。
6. 阶段记录 `stage` 取 `stageNameOf(node)`，回落成 `node.id`。

## 3. 决策（已定）

1. provider 走配置：`FlowConfig.subagentProvider`（缺省 `spawn`），非法值告警并回落缺省。
2. `delivery` 取 `caller`（本包自己等回执，不走父级投递）。
3. 取消信号用一次性 `AbortController`（本包不设超时，维持原口径）。
4. 阶段占位名定为「（无阶段）」，`stageNameOf` 仍用于消息文案（保留节点 id 便于定位）。

## 4. 计划改动文件清单

| 编号 | 文件                     | 改动                                                                |
| ---- | ------------------------ | ------------------------------------------------------------------- |
| 1    | `c-flow/src/types.ts`    | `FlowConfig` / `ResolvedFlowConfig` 增 `subagentProvider`           |
| 2    | `c-flow/src/config.ts`   | `DEFAULT_SUBAGENT_PROVIDER = "spawn"` 与归一逻辑                    |
| 3    | `c-flow/src/hosts.ts`    | `SubagentStartInput` 改宿主契约形态；新增 `subagentSpec()` 组装助手 |
| 4    | `c-flow/src/accept.ts`   | 语义验收传完整 spec；阶段记录 `stage` 用 `EMPTY_STAGE_NAME`         |
| 5    | `c-flow/src/executor.ts` | subagent 后端传完整 spec                                            |
| 6    | `c-flow/src/engine.ts`   | `blocked` 当回合 `pausePush()`                                      |
| 7    | `c-flow/tests/*`         | 假宿主与新契约对齐；新增阶段占位用例                                |

## 5. 实现记录

| 编号 | 任务               | 落地                                                                                                                                                                                | 结论                                                                                                                                                                         |
| ---- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | provider 透传      | `hosts.ts` 的 `subagentSpec()`（provider/label/ContentBlock 正文/一次性 AbortSignal/delivery caller）；`accept.ts` 与 `executor.ts` 各自组装，provider 取 `config.subagentProvider` | ✓ `accept.test.ts` 断言 `provider === "spawn"`、`delivery === "caller"`；`executor.test.ts` 断言整份 spec（含 `AbortSignal`）；`integration.test.ts` 断言语义验收带 provider |
| 2    | 配置项             | `types.ts` / `config.ts` 增 `subagentProvider`，缺省 `spawn`，非法值告警回落                                                                                                        | ✓ `pnpm -C c-flow run check` 通过                                                                                                                                            |
| 3    | blocked 当回合停住 | `engine.ts` 的 `blocked` 分支补 `pausePush()`                                                                                                                                       | ✓ `parent-agent.test.ts` 改为断言「当回合即 `paused`」                                                                                                                       |
| 4    | 阶段占位           | `accept.ts` 的 `EMPTY_STAGE_NAME = "（无阶段）"`，`stageRecord` 用它                                                                                                                | ✓ 新增用例「阶段记录：无阶段归属的节点写占位名」                                                                                                                             |

## 6. 验证

| 编号 | 范围        | 命令                                                                          | 结果                                                         |
| ---- | ----------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------ |
| 1    | c-flow 类型 | `pnpm -C c-flow run check`                                                    | ✓ 退出码 0                                                   |
| 2    | c-flow 测试 | `pnpm -C c-flow run test`                                                     | ✓ `tests 171` / `pass 171` / `fail 0`（基线 170，新增 1 条） |
| 3    | 全仓        | `pnpm run check` / `pnpm run build` / `pnpm run test` / `pnpm run check:docs` | 见交付说明                                                   |
| 4    | 真机        | `c_flow_run new` → `c_flow_decompose({ mode: "plan" })` → `continue`          | 待重启宿主后复核（需先把新 `dist` 装进 profile）             |

## 6.1 真机复核（2026-12-13 第二轮，重启后）

1. provider 透传生效：`c_flow_run continue` 后回合末 `root/a1` 的语义验收不再报 `no subagent provider registered`，错误变成「语义验收结论解析不出（回执里既无「通过」也无「不通过」）」，说明子代理已按 `spawn` provider 起成功。
2. 新发现的第二个缺陷：宿主 `SubagentActivation.result` 解出的是 `SubagentResult`，正文在 `output: ContentBlock[]`；`readResultText` 只认字符串字段，数组被跳过 → 读到空串。修法：`readResultText` 对 `output` / `content` / `lastAssistantMessage` / `blocks` 递归展开（字符串、数组、嵌套对象都处理），并补三条用例。
3. 附带确认：`blocked` 当回合 `loop.state: "paused"`、`paused: true` 已生效（新增 `pausePush()` 起作用）。
4. 附带观察（未改）：`blocked` 写入的 `loop.message` 随后被子代理会话的回合末覆盖成「子代理会话的回合末不推进」，属文案优先级问题。

## 6.2 真机复核（2026-12-13 第三轮）

1. 三轮现象：`root/a1` 仍 `blocked`，阶段记录正文为空。逐层排查后定位到 `awaitResultOf` 的缺陷：await 一个 thenable 后**直接返回**、不再递归，而宿主 `startActivation` 是 async，`Promise → 激活对象 → result → SubagentResult` 有三层，只解两层。
2. 修法：thenable 分支改为 `return awaitResultOf(await holder)`；并给 `ActivationOutcome` 补 `stopReason` / `diagnostic` / `outputLength`，`accept.ts` 在「解析不出结论」时把它们写进原因与阶段记录，避免下次只看到空回执。
3. 用例：新增「三层等待链能读出正文」（断言 `passed`）与「空回执带回 stopReason / diagnostic」。

## 6.3 真机复核（2026-12-13 第四轮，全链路通过）

1. 建一棵验证树：`root/a1` 机械验收（`true`）、`root/a2` 语义验收（判据写明「直接回通过」）。
2. `c_flow_run continue` 后回合末依次执行：`a1` `passed`（阶段记录 seq 9，`stage` 为「（无阶段）」）；`a2` 起子代理、约 10 秒回执，判词「通过」→ `passed`（seq 10，`stdoutSummary` 保留子代理正文）；父节点 `root` 验收 `skipped`（seq 11）；循环 `state: "paused"`、消息「节点 root 已通过，整树推进完成」；日志 seq 23、24 记录游标前移与 `done`。
3. 前一轮（seq 8）还验到「不通过」路径：子代理正文被判词识别为「不通过」，记 `failed` 并 `retries` +1，属正确行为而非缺陷。
4. 由此确认：provider 透传、等待链解包、回执解析、判词分流、父节点验收、整树完成停住、阶段占位七项均已在真机成立。

## 7. 遗留

1. 一次性提示投递：真机推进顺利时界面没有 c-flow 提示，只有「投递失败」告警（`c-guide/src/deliver.ts:96-113` 的 `agent.steer` 失败路径）。已登记 BACKLOG 新条目，不在本条范围。
2. 本会话任务树已是终态（`root` 及其子节点全 `done`），真机复核需要先 `/flow rollback` 或另开会话新建树。
3. `workflow` 后端仍不传 provider：本组合未启用 `workflowEngine`，暂无真机路径可验；口径上与 subagent 对齐留待启用时补。
4. `blocked` 的 `loop.message` 会被子代理会话的回合末覆盖（见 6.1 第 4 条），需要时另立条目。
