# c-boundary 实现计划

> 职责: 单包文件划分、数据结构、实现步骤、同批接口与桩、风险与降级、验收口径
> 不负责: 接口与参数(见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 与 5.3)、逐项验证命令(见 `TASKS.md`)
> 口径: 本包属重包, `DESIGN.md` 在实现期另写; 本阶段只定计划。

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

## 1. 目标与接口引用

一句话目标: 订阅宿主 `tool/call` 与工具执行链三步, 按 `callId` 与 agent 聚合一份调用上下文, 到时机整份交给注册者, 并按时机与返回词表把判定转交宿主相应通道。

1. `cBoundary.register`: 入参为判别 id(必填)、用途(判别 / 观察, 缺省判别)、时机(执行前 / 审批时 / 执行后)与回调; 返回注销函数。判别者收上下文并返回放 / 拦 / 送审与原因; 观察者只收上下文, 不返回判定。
2. `cBoundary.list`: 无参数; 返回单列表, 每项含判别 id、注册者、用途、时机与顺序; 顺序只对判别者计, 观察者该项为空。
3. 本包无模型工具、无库、无宿主包装、无 slash 命令; 不新增接口, 也不定义规则(规则归注册方, 静态名单归 c-constrain)。

## 2. 内部结构

1. `src/types.ts`: 公共类型 `BoundaryUse` / `BoundaryStage` / `BoundaryVerdict` / `JudgeResult` / `BoundaryContext` / `BoundaryRegistration` / `BoundaryEntry` / `CBoundary`, 由 `src/index.ts` 转发导出, 消费方只 `import type`。
2. `src/context.ts`: 上下文聚合。进程内两层表 —— 会话 id → (callId → 调用记录)。记录字段为工具名、原始参数、摘要、收到 `tool/call` 的时刻、agent 与会话 id、回合与 step、状态(未完成 / 已完成)、审批请求、执行结果与最后访问时刻。摘要取工具名与原始参数首行, 截断到 120 字符; 时间取 `tool/call` 时刻, 不用审批或执行的时刻。交给回调的上下文取该记录加会话历史上下文(引用宿主会话, 不复制整段历史), 审批时附审批请求, 执行后附执行结果。
3. `src/registry.ts`: 注册表与注销。判别者与观察者各一份有序表, 记注册序与注销函数; `list` 由其投影, 顺序按预留位次表加注册序。
4. `src/chain.ts`: 三个时机的判定链, 观察者前置调用、取消检查、异常隔离与原因取首个都在此。
5. `src/host.ts`: 宿主观测面 —— 订阅四个面并做载荷收敛与返回词映射: `tool/call` 会话事件取 `{ callId, name, arguments }` 与所在回合 / step; `tools/pre-execute` 收 `(exec, next)`, 回 `{ kind: "deny", reason }` 或 `next()`; `tools/post-execute` 收 `(exec, result, next)`, 回 `{ kind: "block", feedback: [{ type: "text", text: reason }] }` 或 `next()`; `approval/request` 收 `(req, next)`, 回宿主裁定词。`src/index.ts` 的 `apply` 只做装配与卸载。
6. 存续: 全部进程内, 不落盘; 宿主 ctx 释放时注销全部订阅与注册, 表随服务实例丢弃。
7. 旧代参考(只借写法, 不照抄): `rule-engine` 的消费者注册与 waterfall 接线、`behavior-correction` 的执行前判别回执、`escalation-hint` 的 `tools/post-execute` 改写与 `signal` 中断即返回取消的写法。

## 3. 实现步骤与顺序

1. `src/types.ts` 定稿类型, 把骨架的 `callback(context: unknown)` 收窄为收 `BoundaryContext`、回 `JudgeResult | undefined`。
2. `src/registry.ts`: 注册、注销、注册序、预留位次表(`c-tool` → `c-constrain` → `c-run` → `c-flow`)与 `list` 投影。
3. `src/context.ts`: `tool/call` 吸收与合并、摘要与时间、TTL 与 LRU(会话内上限 256 条、闲置 10 分钟淘汰且自最后访问起算)、待审批条目固定不清理、`callId` 缺失的唯一匹配回退。
4. `src/chain.ts`: 三时机链。执行前拦与送审短路、审批时任一拦即拒且全放后交 `next()`、执行后放不短路而拦与送审即拦下; 原因取首个; 判别者异常按弃权处理。
5. `src/host.ts` 与 `apply`: 审批监听置前注册(prepend)再注册 `tools/pre-execute` 与 `tools/post-execute`, 保证观察者先于界面应答者拿到上下文; 返回词映射到 `next()`、执行前 `{ kind: "deny", reason }`、执行后 `{ kind: "block", feedback: [...] }`、`ctx.approval.request` 与裁定词表; 记录全部卸载函数。
6. `tests/`: 按第 6 节逐条建用例, 覆盖上下文、三时机链、观察者前置、取消、`list` 与回退规则。
7. 偏差回写本节与第 5 节, 并在 `TASKS.md` 记验证结论。

## 4. 同批接口与桩

1. 本批无消费方: 批次 1 交付 `cBoundary.register` / `cBoundary.list` 与第 2 节第 1 条的类型, 同批无包调用本包, 因此不交桩, 也无桩的失败语义; 本包不依赖任何新代包。
2. 后续接入: 批次 2 的 c-tool(未揭示判别)是首个判别者, 批次 3 的 c-constrain(静态名单)与 c-run(解释器直调)跟进, 批次 4 的 c-flow(阶段门禁)补齐判别链, 批次 7 的 TUI 以观察者注册; 各方只 `import type` 加 `ctx.get("cBoundary")`, 不改本包代码。
3. 注册约定(对其他包的要求): 一律经 `register` 登记; 判别 id 写成 `<包名>:<用途>`, 注册者取 id 中 `:` 之前的部分, 无冒号时与 id 同值; 判别者返回 `{ verdict, reason? }`, 弃权返回 `undefined`; 观察者回调返回空。
4. 判别顺序只按预留位次表加注册序, 表外判别者排末位, 观察者不计入; 同一工具多处命中时原因取先注册者。
5. 执行前送审只允许判别链末位(现为 c-flow): 链在排序后核对返回送审者的位次, 非末位返回送审时按拦处理并告警一次(fail-closed); 后续新增需要送审的判别者必须排到末位, 不得在送审之后追加硬拦。

## 5. 风险与降级

1. 宿主契约漂移: 钩子名、载荷字段与 `next()` 语义以 `docs/host/DSH-CTX-API.md` 为准(§3 审批、§4 agent、§6 插件接入面), 开工与批次验收各对照一次; 载荷缺字段按缺省容忍, 不抛。
2. 缺面降级: `ctx.on` 或任一钩子订阅失败只告警一次, 服务面仍可注册; 执行前钩子订阅失败时工具调用照常执行(fail-open), 不阻塞宿主启动, 同时 `list()` 显式报告判别面不可用供消费方自查(已定口径, 见第 6 条)。
3. 回调异常: 观察者异常只记日志; 判别者异常按弃权处理(执行前放、审批时交 `next()`、执行后接受)并记日志, 不因插件缺陷拦死工具。
4. 清理风险: 待审批条目在审批结束前不清理, 由审批裁定、`signal` 中断与 `session/disposed` 兜底; 会话表上限与 TTL 只作用于已完成条目。
5. 已定口径(用户 2026-12-05 裁定): 执行前非末位判别者返回送审时按拦处理并告警一次 —— fail-closed, 取舍是拦截不被绕过, 代价是判别者写错位置时多拦一次。
6. 已定口径(用户 2026-12-05 裁定): 执行前钩子订阅失败时维持 fail-open 并告警一次, 同时 `list()` 显式报告判别面不可用供消费方自查 —— 取舍是宿主与工具可用性优先, 代价是此情形下拦截失效且只有一条告警可见。

## 6. 验收口径

1. 同一时机多个判别者按位次表加注册序执行; 同时命中时原因取先注册者, 审批时拒绝原因取首个拦者。
2. 观察者在同一时机先于判别链收到同一份上下文, 回调完成后才继续; 观察者异常不影响判定。
3. 执行前拦与送审短路、放不否决、全部放才放; 审批时放与送审不否决、任一拦即拒、全部无拦交下一应答者; 执行后放不短路、拦与送审按宿主 block 回执拦下且送审告警一次。
4. 审批请求的 `signal` 已中断时按取消返回, 不调用观察者、判别者与 `next()`, 调用前后各检查一次。
5. 审批时能取到原始工具参数; `callId` 缺失且该 agent 与工具名只有一个未完成调用时按回退取, 多候选不猜、只带审批请求字段并告警一次。
6. 摘要不超过 120 字符且时间为 `tool/call` 时刻; 上下文按 TTL 与上限清理, 待审批条目不清理; 执行后步骤能看到执行结果。
7. `list` 的判别部分与位次表加注册序一致, 观察者顺序为空; 注册随 ctx 释放, 注销即从链上摘除; 执行前送审只由末位判别者使用。

本文件在实现期记录偏差; 接口增补同步 `IMPLEMENTATION.md` 5.0 与本节。

## 7. 实现偏差记录（实现期回写）

1. 类型面: `BoundaryCallback` 收 `BoundaryContext` 并返回 `JudgeResult | undefined | void`（可返回 Promise）; 骨架里的 `callback(context: unknown): unknown` 已按第 3 节第 1 条收窄。
2. 上下文增补字段（参数级, 不改方法名）: `stage` / `agent`（会话键或对象身份令牌） / `session`（会话句柄引用） / `turn` / `step` / `approval` / `result`; `callId` 与 `sessionId` 取不到时省略。
3. `list()` 返回项取判别联合: 注册项带 `kind: "registration"`, 缺面报告项为 `{ kind: "face-unavailable", face, stage?, reason }`。5.0.1 的"单列表 + 五项字段"形态保留在注册项里; 缺面报告是第 5 节第 6 条已定裁定的落地形态, 属返回结构增补。
4. `order` 在每个时机的判别链内从 1 起算: 三个时机各一条独立链, 不跨时机连续编号（5.0.1 未规定跨时机口径, 取"链内位次"）。
5. 注册入参非法（空 id / 非法时机 / 非函数回调）直接抛 `TypeError`: 契约未规定, 取显式失败而非静默忽略, 便于其他包在 apply 期暴露写错。
6. 执行前送审落地为 `ctx.approval.request({ agent, toolName, callId?, reason })`; 审批服务缺面时按拦处理并告警一次（契约只写"交宿主审批", 未规定缺面姿态, 取 fail-closed, 与送审的末位守卫同向）。
7. 未见 `tool/call` 就进入钩子时（异常时序或重放）, 记录 `time` 取首次观测时刻; 正常路径仍取 `tool/call` 时刻, 第 6 节第 6 条判据不变。
8. 会话键归一口径: 优先 `session.id`（记 `s:<id>`）, 无 id 时用对象身份令牌（记 `o:<n>`）; 不新增对外字段, 只影响内部匹配（见 `c-boundary/DESIGN.md` 2.1）。
9. 无配置键: TTL 10 分钟与单会话上限 256 条为内部常量; 用例经 `CallStore` 构造注入假时钟与小阈值, 不经宿主 config（第 5 节与 5.0.1 都未列配置项）。
10. 待审批条目占满上限时不再让位并告警一次（宁可超上限, 也不丢待审批调用）; 契约只写"固定不清理", 未规定溢出姿态, 取"不丢优先"。
11. 第 5 节两项已定裁定的落地结论: 执行前非末位判别者返回送审时按拦处理并告警一次（第 5 节第 5 条）, 执行前钩子订阅失败维持 fail-open 并由 `list()` 报告判别面不可用（第 5 节第 6 条）——两条都按裁定原样实现, 无偏差; 对应用例见 `c-boundary/tests/chain.test.ts` 与 `c-boundary/tests/host.test.ts`。

## 8. 后续变更追记（2026-12-18 起）

1. （2026-12-18 记录，2026-12-19 已修正）宿主 0.3.0-rc.4 与 0.2.2-rc.5 的 `tools/post-execute` 的 `PostToolDecision` 只有 `accept` / `block`；本包原返回 `{ kind: "deny", reason }` 不被宿主识别、按接受处理，执行后「拦下」不生效。2026-12-19 已改为 `{ kind: "block", feedback: [{ type: "text", text: reason }] }`，并补真宿主集成测试 `c-boundary/tests/host-integration.test.ts`（经 `runProfile` 起真宿主，实测结果被改判 `isError`；执行前 `deny` 保持原契约并作负向对照）；详见 `c-boundary/DESIGN.md` §3.2 注记、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.3 第 1 条与追踪文档 `docs/archived/2026-12-19-c-boundary-post-execute-block.md`。
2. 2026-12-14 真机复核为「部分确认」：执行前拦与 `/guard` 面板已见，送审、审批否决、执行后拦与审批 `signal` 取消未触发，仍以 63 例作代理证据（见 `TASKS.md` §真机验证）。
3. 2026-12-19 真宿主集成用例实测覆盖执行前 `deny` 与执行后 `block`（放行路径同用例对照通过）；执行后送审告警、审批时否决与审批 `signal` 取消仍以假 ctx 用例作代理证据（见 `TASKS.md` 任务 8 与「真机验证」）。
