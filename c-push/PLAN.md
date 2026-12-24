# c-push 实现计划

> 职责：服务面与命令面的实现位置、两态状态机、两个触发时机的接线、内部文件划分、实现步骤、同批接口与桩、风险与降级、验收口径与定稿口径。
> 不负责：服务接口与参数的定稿（见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1、5.0.3 与 5.13）、逐项验证命令（见 `c-push/TASKS.md`）。
> 口径：本包属轻量包，不另写 `DESIGN.md`；本阶段只定计划，实现偏差在实现期回写第 8 节。
> 依据：需求侧功能边界、技术方案与接口工具见 `docs/new-generation/PACKAGES.md` 第 13 节；依赖包契约见 5.1（c-sync）与 5.5（c-cascade）；消费方口径见 5.15（c-flow）；第 7 节为 2026-12-05 用户裁定后的定稿口径（`IMPLEMENTATION.md`「批次 3 参数增补与口径收窄」第 4 条）。

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

## 1. 目标与接口引用

一句话目标：把「自主推进」做成一个可开可停的循环 —— 回合结束与定时到期两个时机走同一个上层判定回调，需要注入就让宿主 agent 用 `followup` 继续跑，直到上层调 `pause`。

> 2026-12-24 口径变更：`schedule` 已取消，`trigger` 为 `turn-end` / `heartbeat`，心跳间隔由 `setHeartbeatInterval` 与配置 `heartbeatIntervalMs` 设定，心跳与回合末触发由推进模式同开同关；本节与第 2、3 节及 7.1、7.6、7.7 为历史方案记录，现状以第 7.11 节、第 8 节第 16 条与 `c-push/README.md` 为准。

1. `cPush.register`：入参为判定回调，返回注销函数。判定回调签名 `(trigger, sessionId) => { inject, text? } | Promise<...>`，其中 `trigger` 取 `turn-end`（回合结束）或 `timer`（定时到期），`sessionId` 固定是根会话 id（5.0.1「c-push」段、5.13 落地要点 1 与 6）。
2. `cPush.registerTurnEndGate`：入参为门闸回调 `() => void | Promise<void>`，返回注销函数；回合末注入前按注册序等待全部门闸（门闸在模式闸与重入闸之后、判定链之前），用于等 c-flow 本轮验收 / 推进结算，结束后复查模式再决定是否注入（2026-12-18 用户裁定，见第 7 节 7.10）。
3. `cPush.advance`：开启自动推进，无参数、无返回（5.0.1、5.13 落地要点 3、4）。
4. `cPush.pause`：暂停自动推进，无参数、无返回（同上，由上层如 c-flow 在完工审查通过时调）。
5. `cPush.schedule`：设定推进定时，入参为延时（可选）与间隔（可选），延时与间隔至少给一个，都不给即抛明示例外；只给延时表示触发一次，给间隔表示重复；返回注销函数（5.0.1、5.13 落地要点 5）。
6. `push` 命令：`on` / `off` 两个子命令，分别等价 `cPush.advance` / `cPush.pause`，作用于根会话（5.0.3 第 4 条、`PACKAGES.md` 第 13 节「接口工具」）；`heartbeat` 命令（2026-12-15 用户裁定，见第 7 节 7.7）：`on <秒>` 设置间隔并排期、`off` 清除间隔并撤定时，不改推进模式。
7. 本包无模型工具、无库、无宿主包装；定稿口径见第 7 节。
8. 功能边界（`PACKAGES.md` 第 13 节）：不判断活干得对不对（验收标准由上层给）、不自行收敛（推进开了就一直跑）、不做多 agent 分派；注入内容只取上层回调返回值，本包不生成文案。

## 2. 内部结构

| 编号 | 文件                    | 职责                                                                                                                                                                              |
| ---- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `c-push/src/types.ts`   | 公共类型面：`PushTrigger` / `PushDecision` / `PushJudge` / `TurnEndGate` / `PushScheduleInput` / `PushMode` / `CPush`，由 `c-push/src/index.ts` 转发导出，c-flow 只 `import type` |
| 2    | `c-push/src/state.ts`   | 两态状态机：唯一一份推进状态、`advance` / `pause` 迁移、活跃标志、`inFlight` 重入标记、根会话锁定、已排期句柄集合与复位                                                           |
| 3    | `c-push/src/judge.ts`   | 判定回调登记表与判定链：注册序、幂等注销、逐个 `await` 保序、单次 5 秒超时、异常隔离、首个命中即止、空正文跳过并告警一次                                                          |
| 4    | `c-push/src/gate.ts`    | 回合末门闸登记表与等待：注册序、幂等注销、逐个 `await` 保序、单个抛错告警一次后继续                                                                                               |
| 5    | `c-push/src/cycle.ts`   | 一次推进周期：查模式、活跃标志、重入标记与回合末门闸，复查模式后跑判定链，取到正文后交注入通道；返回跳过的原因                                                                    |
| 6    | `c-push/src/session.ts` | 会话面的结构读取：实参取会话 id、判子代理与 side 会话（`header.origin` / `header.delegationDepth`）、锁定根会话                                                                   |
| 7    | `c-push/src/active.ts`  | 活跃标志：经 cCascade 订阅 `turn/start` 与 `turn/end`，只对根会话置位与清位                                                                                                       |
| 8    | `c-push/src/turn.ts`    | 回合末触发：订阅 `turn/end`，按结束原因决定是否交推进周期；周期延后一拍微任务，让同事件其它订阅者先登记本轮待决工作                                                               |
| 9    | `c-push/src/timer.ts`   | 定时触发：入参校验、经 cSync 的 `schedule` / `interval` 排期与撤销，缺面退回进程内定时器                                                                                          |
| 10   | `c-push/src/inject.ts`  | 注入通道：解析宿主 agent，回合末先等 `whenIdle` 并复查模式再 `followup`，取不到 agent 时告警一次并跳过；cCascade 缺面时从 `agents.list()` 补认根会话                              |
| 11   | `c-push/src/command.ts` | `push` 与 `heartbeat` 命令的声明、回执与登记，经 `ctx.get("cCommand")` 登记，缺面告警并在 `ready` 后重试一次                                                                      |
| 12   | `c-push/src/ctx.ts`     | ctx 面读取工具：`readService` / 告警出口 / `ctx.effect` 登记 / 注销函数归一                                                                                                       |
| 13   | `c-push/src/log.ts`     | 告警去重：同一原因只告警一次（键控）                                                                                                                                              |
| 14   | `c-push/src/index.ts`   | 入口 `name` / `provide` / `apply`：服务面装配、门闸登记、活跃标志 / 回合末 / 定时 / 命令四段接线、卸载；公共类型再导出                                                            |

状态机：

1. 两态，初值暂停态。`paused`（暂停）→ `automatic`（自动推进）只由 `advance` 触发，`automatic` → `paused` 只由 `pause` 触发；两个方向都幂等，重复调用不改状态也不重复排期。
2. 推进状态只有一份（根会话那份），不按会话 id 分表：`advance` / `pause` / `schedule` 都不收会话 id，`push on|off` 也作用于根会话；子代理与 `origin: "side"` 会话的事件一律忽略（`origin: "rewind"` 按普通会话）。
3. 根会话按「首个非子代理、非 side 会话」锁定，其后不再更换；取不到会话 id 或锁定后出现别的根会话时告警一次并跳过该次触发。回合事件进不来时（`cCascade` 缺面）定时触发先用 `agents.list()` 里的非子代理、非 side agent 补认一次根会话，认不到才跳过。
4. 状态字段：模式、活跃标志、`inFlight` 重入标记、已登记的定时参数、已排期句柄集合、根会话 id 与根会话对象、最近一次判定时刻。
5. 存续：全部在进程内，不落盘；进程重启后回到暂停态，不恢复未完成的推进（任务树与阶段记录归 c-flow 的 S 级存储）。

两个触发时机：

1. 回合末：经 `cCascade.subscribe("turn/end", "notify", callback)` 订阅（`IMPLEMENTATION.md` 5.5 表第 3 行，notify 类，实参 `(session, event)`）；只对根会话生效，按结束原因决定是否交推进周期：`completed` / `max-tokens` / 网络连接类 `error` 续推，`aborted` / `blocked` / 其余 `error` / `interrupted` / `forked` 跳过并告警一次（2026-12-15 口径，见第 7 节 7.8 与第 8 节偏差 12）。周期延后一拍微任务再跑，让同一 `turn/end` 的其它订阅者（如 c-flow）先登记本轮待决工作，回合末门闸才能等到它。
2. 定时：经 `cSync.schedule(delayMs, callback)` 与 `cSync.interval(intervalMs, callback)` 排期（5.1）。c-sync 只把撤销挂在自己的 ctx effect 上，不挂调用方，故本包必须自己保存返回的注销函数并在 `pause` 与卸载时调用。
3. 两个时机落到同一个入口：先查当前模式，再查活跃标志（只对定时）与重入标记；回合末再等全部门闸并复查模式；都通过才跑判定链；模式为暂停、会话活跃（定时）、或正在判定时直接跳过并给出原因。

判定回调调用顺序与异常处理：

1. 登记表按注册序调用（先登记先调），可返回 Promise 的回调逐个 `await` 保序；首个返回 `inject: true` 且正文非空的结果即止，其余登记方本次不再调。
2. 单次回调超时 5 秒：跳过该登记方、告警一次、继续问下一个。
3. 回调抛错或异步拒绝：捕获、告警一次、视为「本次不注入」，继续问下一个登记方，不冒泡到事件派发路径。
4. 回调返回 `inject: true` 但正文为空或纯空白：跳过这次注入并告警一次，不继续问下一个，也不改用缺省文案（口径见第 7 节 7.3）。
5. 全部登记方都不注入，或有登记方异常且无人给出正文：按心跳语义注入固定推进消息 `继续当前任务：查询并完成正在进行的任务`（2026-12-06 用户口径，见第 7 节 7.6），`turn/end` 的派发路径原样结束，不改宿主事件。

注入实现：

1. 注入只经宿主 agent 的 `followup(message)`，一次调用注入一条，不排队、不合并正文、不加工标点与前后缀。`message` 是宿主 `UserMessage` 的结构子集：唯一 `id`、`role: "user"`、`content: [{ type: "text", text }]`、`source: { kind: "c-push" }`（宿主契约是收对象而不是字符串，纯字符串会让回合首步抛 `reading 'kind'` 并把 `agent/inbox/spliced` 写成不合 v4 格式的记录，见第 8 节偏差 10）。
2. agent 解析顺序：`turn/end` 实参上 `session.agent` → `ctx.get("agents")` 按会话 id 反查 → `agents.list()` 里按会话 id 匹配；三级都取不到时告警一次并跳过本次注入（记为「无可用 agent」，不计失败、不重试）。
3. 不经 c-guide：本包与 c-guide 的边界是「时机与条件固定」（`PACKAGES.md` 第 13 节「与 c-guide 分工」），一次性注入直接用宿主 `followup`，不写保持位、不做内容匹配与去重。
4. `followup` 抛错或返回的 Promise 拒绝：只告警一次，不重试、不回滚状态。
5. 回合末等待空闲：判定出正文后先 `await agent.whenIdle()`（宿主 `Agent.whenIdle`；缺面或等待失败退回一拍宏任务）再 `followup`，避开宿主 `turn()` 在 `turn/end` 后同步判 inbox、`kick` 尚未转 idle 的收尾竞态；等空闲后复查推进模式，暂停即跳过（2026-12-18 口径，取代 7.8 中「等待后不复查模式」；见 7.10）。定时触发不等待门闸与 `whenIdle`。

定时器生命周期与卸载：

1. `advance` 时按已登记的 `schedule` 参数排期：延时非空先排一次 `schedule`，间隔非空再排 `interval`；重复 `advance` 不重复排期。
2. `schedule` 参数变更时先撤销旧句柄再按新参数排期（仅在自动推进态才排）；`cPush.schedule` 返回的注销函数只撤这次排期并清掉已登记参数，不改模式。
3. `pause` 撤销全部定时句柄；定时回调入口再查一次模式与活跃标志，作为残留句柄的双保险。
4. 卸载经 `ctx.effect`：摘 cCascade 订阅、撤全部定时句柄、注销 `push` / `heartbeat` 命令、清空状态与登记表；`ctx.effect` 缺失时只告警一次，仍返回可用的卸载函数供调用方手动执行；卸载幂等。
5. 缺面降级：`cCascade` 缺失只失去回合末触发与活跃标志（定时触发仍可用），`cSync` 的排期面缺失退回进程内定时器，两者都缺失时本包只剩服务面与命令面（见第 5 节）。

## 3. 实现步骤与顺序

1. 类型定稿：把骨架 `c-push/src/index.ts` 的类型挪进 `c-push/src/types.ts` 并补齐判定结果与定时参数字段，入口只做再导出；服务方法名与返回保持 5.0.1 草案，会话 id 不入参（第 7 节 7.2）。
2. 状态机：写 `c-push/src/state.ts`，含唯一一份状态、两态迁移、活跃标志、重入标记与句柄集合；纯函数化便于用例直调。
3. 判定链：写 `c-push/src/judge.ts`，登记序、幂等注销、逐个 `await`、5 秒超时、异常隔离、首个命中即止、空正文跳过与告警。
4. 推进周期：写 `c-push/src/cycle.ts`，模式 / 活跃标志 / 重入三道闸，跑判定链后交注入通道。
5. 会话面：写 `c-push/src/session.ts`，实参取会话 id、判子代理与 side 会话、锁定根会话。
6. 活跃标志与回合末触发：写 `c-push/src/active.ts` 与 `c-push/src/turn.ts`，各订阅自己的事件；cCascade 缺面告警一次。
7. 定时触发：写 `c-push/src/timer.ts`，入参校验（至少一个）、经 cSync 排期、句柄集合与撤销、缺面退回进程内定时器（`unref`）。
8. 注入通道：写 `c-push/src/inject.ts`，agent 三级解析与 `followup` 调用，无 agent 时告警一次并跳过。
9. 命令面：写 `c-push/src/command.ts`，声明 `push`（`on` / `off`）与 `heartbeat`（`on <秒>` / `off`）与回执文案，经 `ctx.get("cCommand")` 登记，缺面告警并按 `ready` 重试一次。
10. 装配与卸载：在 `apply` 里挂服务面、串联第 6 至 9 步、登记 `ctx.effect` 卸载；缺面路径逐一告警且不抛错，卸载幂等。
11. 用例：`c-push/tests/` 一级放状态机、判定链、回合末与活跃标志、定时、注入、命令、装配七类，公共假面放 `c-push/tests/fake-host.ts`（只放一级，包脚本 glob 为 `tests/*.test.ts`）。
12. 收尾：把实现期口径偏差写回第 8 节，并按 `c-push/TASKS.md` 回填执行结论列；同步 `c-push/README.md`。

## 4. 同批接口与桩

1. c-flow（批次 4）将消费 `register` / `advance` / `pause` / `schedule`：建树后 `register(judge)`，judge 按触发时机与根会话 id 判断当前节点是否完成、需要就返回 stage 目标描述；`c_flow_run` 的 continue 调 `advance()`，pause 调 `pause()`；完工审查通过后调 `pause()`（5.15 落地要点 7；不带会话 id，见第 7 节 7.2）。
2. TUI（批次 7）只消费只读状态：循环状态经 c-flow 的 `task` / `loop` 命令显示（5.0.3 第 7、8 条），本包不另开查询接口；TUI 的 `push` 本地命令转发到命令面。
3. 本批不交桩。理由：接口已由骨架的 `c-push/src/index.ts` 类型定型，消费方只 `import type` 加 `ctx.get("cPush")`；本包无跨进程协议、无双实现、无待定行为面。交桩会让 c-flow 在装配期拿到「看似可用」的假服务面，反而掩盖未实现。
4. 桩的失败语义（将来若需要）：服务面未装配时 `ctx.get("cPush")` 为空，消费方按缺面处理；不返回「全部空操作但报成功」的假对象。
5. 同批五包（c-channel / c-guide / c-constrain / c-push / c-run）互不调用，本批只验 c-push 到 c-sync、c-cascade 两条已冻结的依赖边。

## 5. 风险与降级

1. `cCascade` 缺面：`ctx.get("cCascade")` 为空时告警一次，服务面照常挂出，只失去回合末触发与活跃标志；定时触发仍可用（根会话改从 `agents.list()` 补认，活跃标志恒为假）。
2. `cSync` 缺面：`schedule` / `interval` 缺失时告警一次并退回进程内 `setTimeout` / `setInterval`（`unref`，不拖住进程退出）；`cSync` 整体缺面时只剩回合末触发。
3. 宿主没有可用 agent 实例：按第 2 节三级解析取不到时告警一次并跳过注入；killed / disposed 的 agent 调 `followup` 抛错，按注入失败告警一次，不重试。
4. 判定回调抛错或超时：逐个捕获，记日志后视为不注入并继续下一个登记方，不中断 `turn/end` 的派发路径与定时排期。
5. 回调返回空正文：跳过注入并告警一次，不改用缺省提醒（第 7 节 7.3），避免上层写错时被掩盖。
6. 定时器重叠触发：定时回调入口先查模式、活跃标志与重入标记，重入直接跳过；`interval` 回调体内异常就地捕获，不中断后续排期。
7. `pause` 后残留句柄：`pause` 撤销全部定时句柄，定时回调入口再查模式作双保险；注销函数幂等，重复 `pause` 不抛错。
8. 判定回调长期不返回：单次 5 秒超时兜底，超时后该登记方被跳过，`inFlight` 在 `finally` 里复位，不会永久卡住推进。
9. 宿主契约漂移（`followup` 名称或实参、`session/event` 载荷、`turn/end` 的 reason 取值、`SessionHeader.origin`）：接入集中在 `c-push/src/inject.ts`、`c-push/src/turn.ts` 与 `c-push/src/session.ts`，漂移只改一处；开工与批次验收各对照 `docs/host/DSH-CTX-API.md` 第 4 节一次。
10. 多会话混淆：推进状态只有一份，只认根会话；子代理与 side 会话的事件（`header.origin === "subagent"` / `"side"` 或 `header.delegationDepth > 0`）一律忽略，不推进也不置活跃标志。

## 6. 验收口径

逐条对应 5.13「完成判据」与批次表第 3 行「自动推进可开可停」：

1. 开启后回合结束即注入：`advance` 后派发一次根会话的 `turn/end`，判定回调被调一次（`trigger` 为 `turn-end`、`sessionId` 与实参一致），假 agent 的 `followup` 收到一条消息对象（唯一 `id`、`role: "user"`、`content` 里正文与回调返回值逐字相同、`source.kind` 为 `c-push`）且只一次。
2. 定时到点注入：`advance` 加 `schedule({ delayMs })` 或 `schedule({ intervalMs })` 后把手控时钟拨过该时长，判定回调被调一次（`trigger` 为 `timer`），`followup` 一次。
3. 会话活跃时定时不额外注入：派发 `turn/start` 后拨钟不调判定回调；随后的 `turn/end` 仍照常调一次（只由回合结束触发）。
4. `pause` 后不再注入：`pause` 后派发 `turn/end` 与拨钟均不再调判定回调、不再 `followup`，且手控时钟的待触发条目为 0（句柄已撤销）。
5. 注入内容取上层回调返回值：注入消息里 `content` 的正文与回调返回值逐字相同（含标点与空白），本包不加工、不包装、不追加前后缀。
6. 结束原因与续推：`completed` / `max-tokens` / 网络连接类 `error`（`TRANSPORT` / `TIMEOUT` / `STREAM_CLOSED` / `SERVER` / `RATE_LIMIT` / `EMPTY_RESPONSE` / `MALFORMED_RESPONSE`、`HTTP_408` / `429` / `5xx`）续推并调判定回调；`aborted` / `blocked` / 其余 `error` / `interrupted` / `forked` 不调判定回调、不注入，告警一次；缺 `reason` 按续推处理。随后的正常回合仍照常推进。
7. 判定链：Promise 回调按注册序 `await` 保序；单次超时被跳过并告警一次；抛错后继续问下一个；同一会话正在判定时后到的触发直接跳过；空正文跳过并告警一次。
8. `schedule` 入参：延时与间隔都不给即抛明示例外；只给延时只触发一次；给间隔重复触发。
9. `push` 命令：`on` / `off` 分别等价 `advance` / `pause`，作用于根会话；子代理与 side 会话的 `turn/end` 不触发推进。
10. 登记与注销：`register` 返回的注销函数调用后不再调该回调，二次注销不抛错；`ctx.effect` 卸载后订阅、定时句柄、命令登记与状态全部撤销，重复卸载不抛错。
11. 降级路径：`cCascade` / `cSync` / agent 三类缺面各有一条用例，断言只告警一次且 `apply` 不抛错；回调抛错与空正文各有一条用例，按第 5 节第 4、5 条处理。
12. 整包：`check` / `build` / `test` 三条命令退出码 0 且用例输出 `fail 0`；文档改动后 `pnpm run check:docs` 0 错误 0 警告。
13. 回合末空闲等待：`whenIdle` 未完成前不 `followup`，完成后注入一次；`whenIdle` 抛错告警一次并退回一拍宏任务仍注入；定时触发不等待 `whenIdle`；等待期间 `pause` 后本次注入跳过、后续回合末也不注入。
14. 回合末门闸：门闸未放行前不跑判定链、不等空闲、不注入；放行后注入默认推进消息；等待期间 `pause` 则复查模式跳过（零收尾回合）；同一 `turn/end` 后登记的订阅者先登记待决工作、门闸能等到它；多门闸按注册序逐个等待，单个抛错告警一次后继续；定时触发不等待门闸；注销与卸载后不再等待。

本文件在实现期记录偏差；接口增补同步 `IMPLEMENTATION.md` 5.0.1 与本节。

## 7. 定稿口径（用户 2026-12-05 裁定）

### 7.1 定时缺省延时与间隔

- 结论：不设缺省值。`cPush.schedule` 的延时与间隔至少给一个，都不给即拒绝并抛明示例外（含一个可直接照抄的入参示例）；只给延时表示触发一次，给间隔表示重复，两个都给时先按延时触发一次、其后按间隔重复。
- 理由与得失：设缺省会把「多久推一次」藏进本包的隐含配置，上层读代码看不出节奏，且缺省值与回合长度、抑制手段无关，容易自激；把节奏交给调用方一次写清，本包只做校验与排期。
- 实现位置：校验在 `c-push/src/timer.ts`，异常文案写明「延时与间隔至少给一个」并给出 `{ delayMs }` / `{ intervalMs }` 两个示例；间隔必须为正数，延时可为 0。

### 7.2 `advance` / `pause` / `schedule` 是否会话隔离

- 结论：不隔离。c-push 只管理根会话，推进状态只有一份（根会话那份），子代理与 `origin: "side"` 会话不推进（`origin: "rewind"` 按普通会话）；`advance` / `pause` / `schedule` 都不加会话 id 参数，`push on|off` 命令也作用于根会话。
- 理由与得失：c-flow 的任务树按会话存续，但 c-push 是节点内的操作 - 检查循环，一次推进只服务一个根会话；两级或缺省加覆盖的口径会让「`push off` 到底关了谁」说不清，命令面又拿不到会话 id，最终两边都难解释。统一成一份状态后，服务面与命令面的作用范围完全一致，实现与用例也少一层。
- 实现位置：状态只有一张 `c-push/src/state.ts` 的状态对象；根会话按首个非子代理、非 side 会话锁定，判定回调实参的 `sessionId` 就是它；定时触发先到而根会话还没锁定时，先用 `agents.list()` 里的非子代理、非 side agent 补认，认不到就告警一次并跳过这次触发（不给上层一个编造的会话 id）。

### 7.3 判定回调返回空正文时的处理

- 结论：跳过这次注入并告警一次，不替上层编文案，也不继续问下一个登记方。
- 理由与得失：本包只按回调结果注入、不承担文案；注入缺省提醒会掩盖上层写错，第 6 节第 5 条「注入内容与返回值逐字相同」的判据也无法保持；把空正文当 `inject: false` 继续下一个，会让同一现象有两种语义，排查更慢。
- 实现位置：`c-push/src/judge.ts` 的判定链在命中空正文时返回 `empty` 结果，`c-push/src/cycle.ts` 据此结束本次周期。

### 7.4 `push` 命令的作用范围

- 结论：作用于根会话，`on` / `off` 分别等价 `cPush.advance` / `cPush.pause`，回执写明作用范围。
- 理由与得失：推进状态只有一份且属于根会话，命令面不需要猜会话 id；回执写明「根会话」即可让用户知道影响面，多会话进程里也不会误以为只影响眼前这一会话。
- 实现位置：`c-push/src/command.ts` 的两个子命令直接调服务面的 `advance` / `pause`，回执文案固定。

### 7.5 同一回合内定时与回合末同时命中的合并口径

- 结论：不设抑制窗、不按回合号去重。同一会话正在判定时后到的触发直接跳过；先后到达的两次触发各注入一次。
- 理由与得失：抑制窗要靠时间去猜「是不是同一次意图」，把两件事挤成一件，还要多一个配置键与一套窗口口径；按回合号去重要给 5.5 表的 `turn/start` 消费方加订阅语义（跨包契约），本批不改。真正会重复的只有「判定尚未返回时又来一次触发」，这一个场景由重入标记直接挡掉，语义最窄也最准。
- 实现位置：`c-push/src/state.ts` 的 `inFlight` 标记与 `c-push/src/cycle.ts` 的三道闸；`pause` 后残留句柄由模式判定兜底。

### 7.6 默认推进消息与可选定时（2026-12-06 用户口径，批次 3 收尾后改定；2026-12-24 定时口径被 7.11 取代）

- 结论：c-push 只负责不让会话停下来，不管任务状态。默认只有回合末一个时机，注入一条推进消息；定时（心跳）由上层经 `schedule` 显式设定，默认不轮询。没有任何登记方给出正文时用默认推进消息 `继续当前任务：查询并完成正在进行的任务`（`c-push/src/cycle.ts` 的 `PUSH_TEXT`）。
- 理由与得失：任务内容归 c-flow 组织并经营 c-guide / c-memory 投递，c-push 不该判断「还有没有活」；把判定回调降级为「可选的自定义正文」，无人登记也能自转。原口径「无人要求注入即不注入」会让 `automatic` 在无登记方时静默空转；反过来若默认就起定时器，则会在无人需要时白跑轮询。
- 边界：登记方存在但返回空正文时仍跳过本轮并告警一次（不混用默认推进消息），保留批次 3 定稿的空正文语义；`register` 接口与判定链不变，向后兼容。
- 实现位置：`c-push/src/cycle.ts` 的 `runCycle`（`none` 走 `PUSH_TEXT`）、`c-push/tests/push-message.test.ts` 五条用例（含「未设定 schedule 时拨时间不触发」）、`c-push/tests/integration.test.ts` 的抛错口径。

### 7.7 人工心跳命令 `/heartbeat on|off`（用户 2026-12-15 裁定；2026-12-24 被 7.11 取代）

- 结论：新增独立 slash 命令 `/heartbeat`，带 `on` / `off` 两个子命令，作用于根会话；`on <秒>` 的间隔以秒为单位且必填（正数，换算后至少 1 毫秒），只调 `cPush.schedule({ intervalMs })`、不改当前推进模式；`off` 清除间隔并撤销定时、不改推进模式；`/push off` 暂停并保留已设间隔，`/push on` 按原间隔恢复排期。
- 理由与得失：定时心跳原先只能由上层代码显式调用 `schedule`，缺少人工入口；把心跳开关做成独立命令而不是 `/push` 的子命令，可让「推进模式」与「定时节奏」各自开关、语义清楚；`on` 只设间隔不自动切模式，避免用户只想调间隔时意外改变自动推进状态；秒为单位便于直接输入，必填避免把节奏藏进隐含缺省值（延续 7.1 不设缺省间隔的口径）。
- 边界：`/heartbeat on` 不立即注入，首次触发在一个间隔之后；`/heartbeat off` 只清间隔并撤定时，自动推进态下回合末注入照常；不修改 `CPush` 服务面签名，排期注销句柄由入口经命令依赖持有。
- 实现位置：`c-push/src/command.ts` 的 `buildHeartbeatCommand` / `parseHeartbeatSeconds` / `registerPushCommands`，`c-push/src/index.ts` 的 `commandDeps` 与 `heartbeatDisposer`，`c-push/tests/command.test.ts` 心跳用例。

### 7.8 回合末续推时机与结束原因口径（用户 2026-12-15 裁定）

- 结论：保留 `turn/end` 判定点；判定出正文后先等宿主 agent 空闲（`Agent.whenIdle()`，宿主缺该面或等待失败退回一拍宏任务）再 `followup`，不再提前在回合收尾窗口内注入；~~等待后不复查模式（c-flow 本回合末刚 `pause` 时仍投出本次注入以送达停住/完成提示，暂停只挡后续触发）~~（被 7.10 取代：回合末先等 c-flow 结算并复查模式，暂停即跳过）。结束原因上，`completed` / `max-tokens` / 网络连接类 `error`（`TRANSPORT` / `TIMEOUT` / `STREAM_CLOSED` / `SERVER` / `RATE_LIMIT` / `EMPTY_RESPONSE` / `MALFORMED_RESPONSE`、`HTTP_408` / `429` / `5xx`）续推；`aborted`（人工打断/取消）、`blocked`、其余 `error`（`AUTH` / `QUOTA` / `CONTEXT_WINDOW_EXCEEDED` / `UNKNOWN` 等）、`interrupted` / `forked` 跳过并告警一次；c-flow 在整树完成 / blocked / failed 的 `pause` 停住口径不变。
- 理由与得失：宿主 `turn()` 在 `turn/end` 发布后同步判 `inbox.hasPending`，`kick` 收尾又只认 `wakeRequested`；c-push 的 `followup` 落在该窗口内时不会唤醒新回合（会话日志 turn 27、30、39 均有丢唤醒空档）。等 `whenIdle` 后注入最贴合宿主公开契约且改动集中在注入通道；用 `turn-stopping` 钩子更靠前但要扩事件面与契约，用宏任务延后依赖内部时序，由 c-flow 接管续推则要跨包调整边界。结束原因按用户“任务阻塞、人工打断不续推；网络波动、连接中断仍续推”的口径分类，避免修好唤醒后取消/阻塞回合被续推，也避免网络抖动导致任务停住。
- 边界：`timer` 触发不等待 `whenIdle`；~~c-flow 停住/完成时本次已触发的注入仍可能多推一个收尾回合（残余，记入遗留）~~（已被 7.10 取代：零收尾回合）；不修改宿主安装包。
- 实现位置：`c-push/src/inject.ts` 的 `waitForAgentIdle` / `injectText`（`waitForIdle` 选项）、`c-push/src/cycle.ts` 的回合末 `waitForIdle: true`、`c-push/src/turn.ts` 的 `TRANSIENT_ERROR_CODES` / `isTransientErrorCode` / `turnEndInfoOf` / `decideTurnEnd`，`c-push/tests/turn.test.ts` 新用例。

### 7.10 回合末门闸与零收尾回合（用户 2026-12-18 裁定）

- 结论：终态（整树完成 / 节点或当前任务 blocked / failed）零收尾回合。c-push 新增 `registerTurnEndGate(gate)`；c-flow 装配时登记 `() => engine.whenSettled()`。回合末周期在模式闸与重入闸后按注册序等待全部门闸，再复查模式（暂停即跳过）；判定出正文并等 `whenIdle` 后再复查一次模式（暂停即跳过）。c-flow 终态不再登记 c-guide 一次性提示，停住 / 完成说明改由 `refreshChecklist` 的 `notice` 写进保持位；非终态的进入节点 / 打回提示仍在门闸结算前登记，随后由推送消息匹配送达。
- 理由与得失：用户要求完成即停、无多余回合；同时消除慢验收（证据命令 / 语义子代理 / 较长机械命令）下下一回合先于验收判定启动、提示漏投或旧提示重投的竞态。代价是下一回合延后到验收结算（受 c-flow 命令超时缺省 60 秒与语义子代理耗时影响），门闸不设超时；终态提示不再即时进入模型回合，由保持位在下一用户回合交给模型、TUI 状态照常显示。
- 边界：定时触发不等待门闸；门闸抛错告警一次后继续；c-push 判定链与 5 秒超时不变；不新增宿主包装。
- 实现位置：`c-push/src/gate.ts`、`c-push/src/cycle.ts`、`c-push/src/inject.ts`、`c-push/src/turn.ts`、`c-push/src/index.ts`、`c-push/src/types.ts`；`c-push/tests/gate.test.ts` 与 `turn.test.ts` 更新。

### 7.11 心跳与推进同开关、取消 schedule、`/heartbeat <秒>`（用户 2026-12-24 裁定）

- 结论：c-push 只负责推进，不再承担定时。取消 `schedule` 服务与 `delayMs` / `intervalMs` 排期入参；服务面改为 `setHeartbeatInterval(intervalMs)`（返回 `PushStatus`），`status()` 改为 `{ mode, heartbeatIntervalMs }`。配置新增 `heartbeatIntervalMs`（缺省 10000 毫秒 = 10 秒，非法值告警一次回退缺省）。心跳触发与回合末触发同开同关：只由 `mode === "automatic"` 控制，`advance` / `pause` 与 c-flow 的 `continue` / `pause` 同时开关两者；无任务树时两者照常触发并注入默认推进消息。触发枚举 `PushTrigger` 的 `"timer"` 改为 `"heartbeat"`。`/heartbeat <秒>` 直接设置间隔，无 `on` / `off` 子命令、不提供 `off`；自动态立即按新间隔重排，暂停态只记录、恢复后生效；重启回配置缺省。时钟符号与 c-push 解绑（TUI 保留符号且恒灰，定时能力另立 `docs/BACKLOG.md` 条目）。
- 理由与得失：用户明确区分「心跳（每隔一段时间检查）」与「定时（定时提醒）」，并要求心跳与回合末触发同开同关、靶子绑定目标+心跳；保留 `schedule` 或独立心跳开关会继续产生「靶子灰但心跳在跑 / 靶子绿但心跳关」的不一致。取消 `schedule` 后 c-push 状态更简单（只剩模式 + 心跳间隔），代价是上层如需延时提醒要另走定时条目。
- 边界：不改 c-flow / c-guide / c-sync 行为；不加任务树门控（无树时照常触发，与回合末一致）；不改回合末门闸、`whenIdle`、结束原因与判定链；`/push off` 保留已设心跳间隔，`/push on` 按当前间隔恢复；心跳间隔不持久化，重启回配置缺省。
- 实现位置：`c-push/src/types.ts`、`state.ts`、`timer.ts`、`index.ts`、`command.ts`、`cycle.ts` 与 `c-push/tests/`；TUI 侧见 `TUI/README.md` 与 `TUI/docs/SPEC.md`。

## 8. 实现偏差记录（实现期回写）

1. 内部结构由初稿 8 个文件扩到 13 个：新增 `c-push/src/cycle.ts`（把「查闸 + 跑判定链 + 交注入」收成一处，回合末与定时共用）、`c-push/src/session.ts`（会话 id 与子代理判定）、`c-push/src/ctx.ts`（`readService` / 告警出口 / 卸载登记）、`c-push/src/log.ts`（按原因去重的告警）；第 2 节表格已同步。
2. 状态不再按会话 id 分桶，也没有 `unknown` 桶与抑制窗：定稿后只剩一份状态（第 7 节 7.2、7.5），初稿的每会话桶、`injectGapMs` 抑制窗与 `maxInjectsPerMinute` 注入上限一并删除。
3. 判定超时值做成配置项 `judgeTimeoutMs`（缺省 5000 毫秒），只为让用例不必真等 5 秒；生产缺省仍是 5 秒，与 5.13 一致。
4. 初稿未写到的一条降级路径：`cCascade` 缺面时回合事件进不来，根会话 id 无从获得；定时触发先用 `agents.list()` 里的非子代理 agent 补认一次根会话，认不到才告警并跳过（`c-push/src/inject.ts` 的 `findRootSession`）。
5. `schedule` 的间隔必须为正数：初稿曾想把 `intervalMs: 0` 解释为「只触发一次」，定稿改成「只给延时即一次」，于是 0 与负数按非法入参抛错，`delayMs: 0` 仍然可用。
6. 读钟只用于记状态里的「最近一次判定时刻」；排期全走 cSync 的 `schedule` / `interval`，定时回执不依赖 `now`。
7. 用例共 63 例，全部用假 ctx、假 cCascade、假 agent 加 `ManualClock` 拨钟，不连 Redis；真实 Redis 到点信号属 c-sync 的验收范围，本包不重复验。
8. `push` 命令的 `ready` 重试沿用 c-sync 的既有写法（`ctx.on("ready", retry)`），登记失败只告警一次，不二次重试。
9. 保留骨架期的 `c-push/tests/skeleton.test.ts`（条目名、`provide` 与畸形 ctx 三条断言），其余用例按第 3 节第 11 步分七个文件。
10. 2026-12-12 真机事故后的载荷与触发口径修正（本条取代第 2 节注入实现初稿的「`followup(text)` 交纯字符串」）：宿主契约是 `followup(message: UserMessage)`，纯字符串会让回合首步读 `message.source.kind` 时抛 `Cannot read properties of undefined (reading 'kind')`，并把 `agent/inbox/spliced` 写成 `inserted: ["…"]`——v4 格式校验要求 `inserted` 是消息对象，整份会话日志因此判损坏、无法再加载（真机会话 `tui-mxkgc1lj-bbtwyzri`）。修法：`c-push/src/inject.ts` 内构造结构型消息（唯一 `id`、`role: "user"`、`text` 块、`source.kind = "c-push"`）；另在 `c-push/src/turn.ts` 的 `turn/end` 订阅处加一条：`reason.kind === "error"` 时告警一次并跳过本轮推进。用例 69 → 72。
11. 2026-12-15 新增 `/heartbeat on|off` 命令：`c-push/src/command.ts` 自持类型补 `params` 与带参 `execute`，登记函数由单个 `push` 扩为 `push` + `heartbeat`（`registerPushCommands`）；`c-push/src/index.ts` 持有心跳排期注销句柄并组装 `PushCommandDeps`；`c-push/tests/command.test.ts` 补心跳与非法参数用例（用例 72 → 78）。`/push` 回执与 `/heartbeat` 的边界见 7.7。
12. 2026-12-15 回合末唤醒竞态修复与结束原因口径：`c-push/src/inject.ts` 的 `injectText` 改为异步并新增 `waitForIdle` 选项与 `waitForAgentIdle`（`whenIdle` 优先、失败或缺失退回一拍宏任务）；`c-push/src/cycle.ts` 仅回合末触发传 `waitForIdle: true`；`c-push/src/turn.ts` 的结束原因判定由“只跳过 error”改为“completed / max-tokens / 网络类 error 续推，aborted / blocked / 其余 error / interrupted / forked 跳过并告警”，新增 `TRANSIENT_ERROR_CODES` / `isTransientErrorCode` / `turnEndInfoOf`；`c-push/tests/turn.test.ts` 补 8 例（用例 78 → 86），`fake-host.ts` 的 `FakeAgent` 增 `whenIdle` 与 `whenIdleGate`。口径见 7.8。
13. 2026-12-18 新增回合末门闸与零收尾回合（见第 7.10 节）：新增 `c-push/src/gate.ts`（`GateRegistry` 与 `runTurnEndGates`）与服务面 `registerTurnEndGate`，内部结构 13 → 14 文件；`c-push/src/turn.ts` 回合末周期延后一拍微任务，让同事件其它订阅者先登记本轮待决工作；`c-push/src/cycle.ts` 在模式闸与重入闸后等待门闸并复查模式；`c-push/src/inject.ts` 增 `shouldInject` 在等 `whenIdle` 后复查模式；`c-push/src/types.ts` 增 `TurnEndGate` 与 `CPush.registerTurnEndGate`；`c-push/tests/gate.test.ts` 新增 6 例、`turn.test.ts` 改「等待期间 pause 注入跳过」用例（用例 86 → 92）。口径见 7.10。

14. 2026-12-18 rc.4 复核（`INVALID_TOOL_ARGUMENTS`）：rc.4 起工具参数错误改报 `INVALID_TOOL_ARGUMENTS` 并默认重试，`MALFORMED_RESPONSE` 仅指协议违规；本包 `TRANSIENT_ERROR_CODES` 保持不把 `INVALID_TOOL_ARGUMENTS` 当作网络瞬时错误加入续推（工具参数错误由宿主重试，不应触发回合末续推），无需改代码与用例；第 7.8 节与第 8 节第 12 条原列 `MALFORMED_RESPONSE` 口径按此理解。
15. 2026-12-20 side 会话排除：`c-push/src/session.ts` 增 `isSideSession`（仅 `origin === "side"`，`rewind` 不算），`resolveRootSession` 对 side 返回 `{ kind: "skip", reason: "side" }`（不锁定根会话、不告警）；`c-push/src/inject.ts` 的 `findRootSession` 跳过子代理与 side，选下一个非 side 候选。用例 `turn.test.ts`（side 回合末不触发、不锁根会话、不置活跃，rewind 仍推进）与 `inject.test.ts`（`findRootSession` 跳过 side / 子代理、定时补认只向非 side 注入）共新增 5 例，全包 92 → 97 例；文档与 `c-push/README.md`、`c-push/PLAN.md` 同步，追踪文档 `docs/archived/2026-12-20-cflow-logger-side-fixes.md`。
16. 2026-12-24 心跳与推进同开关、取消 `schedule`（见 7.11）：`types.ts` 删 `PushScheduleInput` / `schedule`、增 `setHeartbeatInterval` 与新的 `PushStatus`，`PushTrigger` 的 `"timer"` 改 `"heartbeat"`；`state.ts` 以 `heartbeatIntervalMs` 取代 `schedule`；`timer.ts` 只保留心跳间隔校验 `normalizeHeartbeatInterval`、`armHeartbeat` / `disarmHeartbeat` 与只取 `interval` / `now` 的 `resolveTimers`（缺面回落进程内 `unref` 定时器）；`index.ts` 增配置 `heartbeatIntervalMs`（缺省 10000，非法告警回缺省）、`advance` / `setHeartbeatInterval` 按当前间隔排期、`pause` 撤句柄；`command.ts` 的 `heartbeat` 改为无子命令根命令 `heartbeat <秒>`，`PushCommandDeps` 改 `setHeartbeatInterval` 并删 `clearHeartbeat`；`cycle.ts` 仅同步触发枚举与注释；用例由 97 例改为 95 例（删延时/`heartbeat off` 类用例，补默认 10 秒、同开同关、配置回退等用例）；`c-push/README.md`、`PLAN.md`、`TASKS.md` 与 `IMPLEMENTATION.md`、`PACKAGES.md`、TUI 文档同步。追踪文档 `docs/archived/2026-12-24-c-push-heartbeat.md`。
