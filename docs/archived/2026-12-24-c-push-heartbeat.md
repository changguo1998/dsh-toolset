# c-push 心跳与推进同开关、/heartbeat 只设间隔与默认配置（接取条目：`docs/BACKLOG.md`「c-push 心跳与推进同开关、/heartbeat 只设间隔与默认配置」）

状态：已关闭　　开启：2026-12-24　　关闭：2026-12-24
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

按用户 2026-12-24 裁定调整 c-push 与 TUI 标题栏口径：

1. c-push 只负责推进：取消 `schedule`；心跳间隔改由服务面 `setHeartbeatInterval(intervalMs)` 设置，配置项 `heartbeatIntervalMs` 缺省 10000（10 秒）；`/heartbeat <秒>` 只设间隔（无 `on` / `off` 子命令），重启回配置缺省。
2. 心跳触发与回合末触发同开同关：只由推进模式 `automatic` / `paused` 控制；`advance` / `pause` 与 c-flow 的 `continue` / `pause` 同时启停两者；无任务树时两者照常触发，注入默认推进消息 `继续当前任务：查询并完成正在进行的任务`（或有登记方正文）。
3. 靶子符号绑定「目标+心跳」：有目标且自动推进绿 / 有目标但暂停黄 / 无目标或读不到推进状态灰。
4. 时钟符号本任务与 c-push 解绑，保留符号且恒灰；定时能力另立 `docs/BACKLOG.md` #4，与推进互不影响。

## 调研 （来源：本仓源码 / 文档 / 会话实测；2026-12-24）

### 1. c-push 现状

1. 模式与定时：`c-push/src/state.ts:14-48` 只有 `mode` 两态与单份 `schedule` 参数 / `armed`；`advance()` 在 `automatic` 态按 `schedule` 排期，`pause()` 撤销全部句柄但保留 `schedule`（`c-push/src/index.ts:123-132`）。
2. `schedule` 服务面：`CPush.schedule(input)` 支持 `delayMs`（一次性）与 `intervalMs`（重复），两者至少给一个；返回只撤本次排期的注销函数（`c-push/src/types.ts:35-41`、`:75-80`；`c-push/src/timer.ts:44-64`、`:154-169`）。
3. 心跳命令：`/heartbeat on <秒>` 调 `service.schedule({ intervalMs })` 并保存注销句柄，`/heartbeat off` 清除间隔并撤销定时；不改推进模式（`c-push/src/command.ts:149-222`；`c-push/src/index.ts:159-174`）。
4. 触发：`runCycle` 只查 `mode === "automatic"`（`c-push/src/cycle.ts:74`）；回合末先等门闸再复查模式（`:97-103`），心跳定时触发只带 `skipWhenActive` 且不等待门闸（`:110-118`）；无登记方时注入 `PUSH_TEXT`（`:60`、`:114`；`source.kind = "c-push"`，`c-push/src/inject.ts:22`）。全仓生产代码无 `cPush.register` 调用（仅测试），无任务树时回合末注入的就是默认推进消息。
5. 状态快照：`status()` 返回 `{ scheduled, armed, mode }`（`c-push/src/types.ts:46-54`；`c-push/src/index.ts:150-154`），供 TUI 等只读展示。
6. 配置：`PushConfig` 目前只有 `judgeTimeoutMs`（缺省 5000；`c-push/src/index.ts:56-73`）；真实 `~/.dsh/profiles/fff/cordis.patch.yml` 无 c-push 配置段，走缺省。
7. 文档：`c-push/README.md:5`、`:15-56`、`c-push/PLAN.md:177-182`、`:204-211` 记 `schedule` 与 `/heartbeat on|off` 口径；`docs/new-generation/IMPLEMENTATION.md:332-344`、`:511`、`:782-797` 与 `docs/new-generation/PACKAGES.md:304-327` 记同口径。

### 2. c-flow 与无树行为

1. c-flow 在 `turn/end` 先读 `cPush.status().mode`，`paused` / 缺面 / 抛错时跳过推进（`c-flow/src/engine.ts:846-868`）；`automatic` 时 `runOnce` 读树，无树返回 `{ kind: "skipped", reason: "没有任务树" }` 且不调 `pause`（`:588-592`）。
2. c-flow 向 `cPush` 登记回合末门闸 `() => engine.whenSettled()`（`c-flow/src/index.ts:1049-1066`），门闸只等待不否决；无树时门闸放行后 c-push 回合末仍注入默认推进消息。
3. 因此「无任务树时回合末是否生效」只取决于 `mode`：新会话默认 `paused` 不触发；手动 `/push on` 或自动推进态下无树时触发；c-flow 建根与终态都会调 `pause`，正常流程无树时多为 `paused`。

### 3. TUI 符号现状

1. 靶子：`TUI/src/app/runtime/status-column.ts:252-296` 用 `cFlow.status({ sessionId })` 的树存在性与 `cPush.status().mode` 算 `taskTarget`（有树 + automatic 绿 / paused 黄 / 无树或读不到灰）；`TUI/src/app/layout/title-bar.ts:168-176` 渲染；`TUI/src/app/index.ts:734-739` 接线。
2. 时钟：`TUI/src/app/index.ts:1501-1522` 的 `#refreshPushScheduled()` 读 `cPush.status().scheduled` 派发 `daemon`；`TUI/src/app/state/types.ts:699-701`、`initial.ts:86`、`actions.ts:205-206`、`reducer-view.ts:88-90` 与 `title-bar.ts:51-55`、`:177-178` 均为该口径；`TUI/tests/title-timer-symbol.test.ts` 覆盖 scheduled 真 / 假 / 形状不符 / 未挂载。
3. 文档：`TUI/README.md:274`、`:394`，`TUI/docs/SPEC.md:86`、`:102`，`TUI/docs/DESIGN.md:45` 记「c-push 定时」与靶子口径。
4. 现有测试：`TUI/tests/title-bar-status.test.ts:227` 用 `cPush.status().mode` 测靶子三态（`scheduled: false` 仍带旧字段）；`TUI/tests/title-timer-symbol.test.ts` 专测时钟。

### 4. 定时能力现状

1. 本仓无独立定时 / 提醒包；真实 `fff` profile 未挂宿主 `schedule` 服务；c-push 是唯一进程内定时资源消费方（`cSync.interval` / `schedule`）。
2. 用户 2026-12-24 裁定：c-push 与时钟符号解绑；定时（如设定 2 小时后提醒）另立条目（`docs/BACKLOG.md` #4），与推进 / 心跳互不影响。

## 决策

1. 心跳 / 定时语义（用户 2026-12-24 裁定，选定 b）
   - a) 心跳指自动推进（含回合末与定时）；定时指同一定时器。
   - b) 心跳指每隔一段时间发送检查一次；定时指独立的一次性提醒（如 2 小时后提醒）；两者分离。
   - 理由：用户明确区分两个概念；c-push 只保留心跳，定时另立条目。
2. 取消 `schedule` 的范围（用户 2026-12-24 裁定，选定 b）
   - a) 保留 `CPush.schedule` 只解绑时钟。
   - b) 取消 `schedule`；服务面提供一个设定心跳间隔的新名字函数（不能叫 schedule）。
   - 选定：`setHeartbeatInterval(intervalMs)`；返回 `PushStatus`。删除 `CPush.schedule`、`PushScheduleInput`、`delayMs` / `intervalMs` 排期入参及对应状态。
   - 理由：用户要求名字更换且不再以 schedule 表达心跳；保留旧方法会与「取消 schedule」冲突。
3. 心跳与回合末的开关联动（用户 2026-12-24 裁定，选定 a）
   - a) 两者都以推进模式为唯一开关：`automatic` 时都开，`paused` 时都关；无任务树时不额外拦截，照常触发并注入默认推进消息（无登记方正文时）。
   - b) 心跳 / 回合末按任务树存在性门控。
   - 理由：用户要求「心跳触发和回合末触发总是同时开同时关」；现行回合末不按树拦截，心跳保持一致；c-push 不新增对 c-flow 的依赖。
4. 默认间隔配置（用户 2026-12-24 裁定，选定 a）
   - a) 配置键 `heartbeatIntervalMs`，缺省 `10000`（10 秒）；非法值告警一次并回退缺省。
   - b) 键用秒 `heartbeatIntervalSec: 10`。
   - 理由：与 c-push 既有 `judgeTimeoutMs` 等毫秒键一致；缺省 10 秒由用户指定。
5. `/heartbeat` 命令形态（用户 2026-12-24 裁定，选定 b）
   - a) 保留 `on <秒>` / `off` 子命令，`on` 只设间隔。
   - b) 改为 `/heartbeat <秒>` 直接设间隔；不提供 `off`；无参 / 非法参数报错并给示例 `10`。
   - 理由：用户明确「只用来设置心跳间隔」「不提供 off」。
6. 心跳服务面与状态快照（选定 a）
   - a) `CPush.setHeartbeatInterval(intervalMs): PushStatus`；`PushStatus` 改为 `{ mode, heartbeatIntervalMs }`；心跳是否生效由 `mode` 唯一表达；删除 `scheduled` / `armed` 公开字段。
   - b) 保留 `scheduled` / `armed` 字段兼容。
   - 理由：`schedule` 取消后旧字段语义失效；TUI 靶子与 c-flow 只读 `mode`；命令回执可用 `mode` + `heartbeatIntervalMs`。
7. 触发时机枚举（选定 b）
   - a) 保留 `PushTrigger = "turn-end" | "timer"`。
   - b) 改为 `PushTrigger = "turn-end" | "heartbeat"`。
   - 理由：c-push 已不再承担「定时」，`timer` 易与 #4 定时混淆；全仓无生产 `register` 调用，改名只影响本包源码、测试与文档。
8. 靶子符号（选定 a）
   - a) 沿用三态：有目标且自动推进（目标+心跳开）绿 / 有目标但暂停黄 / 无目标或读不到推进状态灰；代码逻辑不变，改注释、文档与测试口径。
   - b) 改两态或改由心跳定时器驱动。
   - 理由：心跳开关已等同 `mode`，现有树 + `mode` 口径即「目标+心跳」；无需新增数据面。
9. 时钟符号（用户 2026-12-24 裁定，选定 a）
   - a) 本任务与 c-push 解绑，保留符号且恒灰；定时能力另立 `docs/BACKLOG.md` #4。
   - b) 本次隐藏时钟符号。
   - 理由：用户要求先解绑、定时另立条目；保留位置便于后续接定时条目。
10. 心跳定时器实现（选定 a）

- a) 保留 cSync 定时面（只取 `interval` / `now`，缺面退回进程内 `unref` 定时器）；`advance()` 按当前心跳间隔排期，`pause()` 撤句柄；`setHeartbeatInterval()` 在自动态立即换间隔重排，暂停态只记值；卸载撤句柄并复位。
- b) 另起独立心跳模块 / 新包。
- 理由：改动面最小，保留既有活跃跳过、重入、门闸、注入与降级口径。

## 规划

任务拆分（c-flow 树：根 → 单节点 a1；全部实施与验证完成后由机械验收收束）：

1. T1 条目、追踪文档与方案（本文件）。
2. T2 c-push 改造：`setHeartbeatInterval` 服务面、配置 `heartbeatIntervalMs`（缺省 10000）、心跳随模式排期、`/heartbeat <秒>` 命令、触发枚举改名、移除 `schedule`；同步用例与包文档。
3. T3 TUI 解绑：删除 `#refreshPushScheduled` 与 cPush→时钟链路，时钟恒灰；靶子注释 / 文档改为目标+心跳；同步用例与 TUI 文档。
4. T4 契约与清单回写：`docs/new-generation/IMPLEMENTATION.md`、`docs/new-generation/PACKAGES.md`、c-push `README` / `PLAN` / `TASKS`、TUI `README` / `SPEC` / `DESIGN`、根 `README` 如涉及。
5. T5 验证与收尾：`format`、全仓 `TEST_CACHE=0` check / build / test、`check:docs`、`git diff --check`；归档追踪文档、清理 BACKLOG #5、补完成索引、更新 #4 来源；按检查点询问提交（未获同意不提交）。

计划改动文件清单：

1. `docs/BACKLOG.md`、`docs/implementation/2026-12-24-c-push-heartbeat.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`
2. `c-push/src/types.ts`、`c-push/src/state.ts`、`c-push/src/timer.ts`、`c-push/src/index.ts`、`c-push/src/command.ts`、`c-push/src/cycle.ts`
3. `c-push/tests/`（`fake-host.ts` 及涉及 `schedule` / `scheduled` / `armed` / `timer` 触发 / `heartbeat` 命令的用例文件）
4. `c-push/README.md`、`c-push/PLAN.md`、`c-push/TASKS.md`
5. `TUI/src/app/index.ts`、`TUI/src/app/layout/title-bar.ts`、`TUI/src/app/state/types.ts`、`TUI/src/app/state/initial.ts`、`TUI/src/app/state/actions.ts`、`TUI/src/app/state/reducer-view.ts`、`TUI/src/app/runtime/status-column.ts`、`TUI/src/main.ts`（按实际需要）
6. `TUI/tests/title-timer-symbol.test.ts`、`TUI/tests/title-bar-status.test.ts`（及涉及 `daemonEnabled` / `cPush.status` 的用例）
7. `TUI/README.md`、`TUI/docs/SPEC.md`、`TUI/docs/DESIGN.md`
8. `docs/new-generation/IMPLEMENTATION.md`、`docs/new-generation/PACKAGES.md`

明确不做：

1. 不实现定时提醒能力与时钟三态（另立 `docs/BACKLOG.md` #4）；不接宿主 `schedule` 服务。
2. 不改 c-flow / c-guide / c-sync 行为；不加任务树门控；不改 c-push 回合末门闸、whenIdle、结束原因与判定链。
3. 不改 profile 配置（缺省 10 秒走配置缺省；需要覆盖时由用户另配）；不改 `c-push/cordis.patch.yml`（无需新增条目）。
4. 不提交（未获用户明确同意前不 commit / push）；不改 `STATUS.md`。

## 实现记录

1. 2026-12-24：按用户裁定登记 `docs/BACKLOG.md` #4（TUI 定时提醒与时钟符号绑定，定时另立条目）与 #5（本任务）；建追踪文档；建 c-flow 树 `root5` 并拆单节点 `root5/a1` 承载实施与机械验收。
2. c-push 服务面与状态：`c-push/src/types.ts` 删 `PushScheduleInput` 与 `CPush.schedule`，`PushTrigger` 的 `"timer"` 改为 `"heartbeat"`；`PushStatus` 改为 `{ mode, heartbeatIntervalMs }`；新增 `CPush.setHeartbeatInterval(intervalMs)`。`c-push/src/state.ts` 以 `heartbeatIntervalMs` 取代 `schedule`，`createState(heartbeatIntervalMs?)` 缺省 10000；`resetState` 回缺省。`c-push/src/timer.ts` 改为心跳专用：`DEFAULT_HEARTBEAT_INTERVAL_MS = 10_000`、`normalizeHeartbeatInterval`（有限数字且 ≥ 1 毫秒，否则 `TypeError`）、`resolveTimers`（只取 cSync 的 `interval` / `now`，缺面告警一次并退回进程内 `unref` 定时器）、`armHeartbeat` / `disarmHeartbeat`；删除 `normalizeSchedule` / `delayMs` / 间隔排期逻辑。
3. c-push 入口：`c-push/src/index.ts` 的 `PushConfig` 增 `heartbeatIntervalMs`（缺省 10000；非法值告警一次回退缺省）；`advance()` 切到 `automatic` 并按当前心跳间隔排期，`pause()` 切到 `paused` 并撤心跳句柄；`setHeartbeatInterval()` 只改间隔（自动态立即撤旧排期重排，暂停态只记录）；`status()` 回 `{ mode, heartbeatIntervalMs }`；命令依赖改 `setHeartbeatInterval` 并删 `heartbeatDisposer` / `clearHeartbeat`；`cycle("heartbeat")` 带 `skipWhenActive`，`cycle("turn-end")` 保持门闸与 `whenIdle`；`c-push/src/cycle.ts` 同步注释与触发枚举；`inject.ts` / `gate.ts` / `turn.ts` 仅同步注释。
4. `/heartbeat` 命令：`c-push/src/command.ts` 改为无子命令根命令 `heartbeat <秒>`（位置参数 `seconds`，number），`runHeartbeat` 校验正数秒（换算后 ≥ 1 毫秒）；自动态回执写「当前自动推进，心跳按此间隔触发」，暂停态写「当前推进暂停，/push on 后按此间隔触发」；无参或非法值回 `HEARTBEAT_INVALID_TEXT`（`heartbeat 需要正数秒数（例如 /heartbeat 10）`）；不再提供 `on` / `off` / `clearHeartbeat`。`push` 的 `on` / `off` 语义与回执文案不变，描述补充「回合末与心跳同时开关」。
5. TUI 解绑：`TUI/src/app/index.ts` 删除 `#refreshPushScheduled()` 及 ticker 调用，时钟符号不再读 `cPush.status().scheduled`；`daemonEnabled` 保持初值 `undefined`（标题栏时钟符号保留且恒灰）；`TUI/src/main.ts`、`TUI/src/app/layout/title-bar.ts`、`runtime/status-column.ts`、`state/{types,initial,actions,reducer-view}.ts` 与 `tests/helpers/appHarness.ts` 同步注释口径；靶子计算逻辑不变（`cFlow.status` 树 + `cPush.status().mode`：有目标且 automatic 绿 / 有目标但 paused 黄 / 无目标或读不到推进状态灰）。`TUI/tests/title-timer-symbol.test.ts` 改写为解绑验证（旧/新 `cPush.status()` 形状均不写 `daemonEnabled`，时钟符号渲染恒灰）；`TUI/tests/title-bar-status.test.ts` 的 cPush 假面改为 `{ mode, heartbeatIntervalMs: 10000 }` 并补「有树但 cPush 未挂载 → 灰」子例。
6. 用例：`c-push/tests/{state,timer,command,assemble,push-message,integration,turn,gate,inject}.test.ts` 同步新口径，补默认 10 秒心跳、心跳与回合末同开同关、配置自定义/非法回退、暂停态设间隔、心跳不等待门闸与 `whenIdle`、无任务树默认推进消息等用例；删除延时定时与 `/heartbeat off` 用例。
7. 文档回写：`c-push/README.md`、`PLAN.md`（新增 7.11 与第 8 节第 16 条，7.6 / 7.7 标注被取代）、`TASKS.md`（后续变更追记）；TUI `README.md`、`docs/SPEC.md`、`docs/DESIGN.md`；根 `README.md` / `README.zh.md` 的 c-push 行；`docs/PACKAGES.md`；`docs/new-generation/IMPLEMENTATION.md`（5.0.1 / 5.0.3 / 5.0.5 / 5.13 / 5.14 相关 c-push 段）与 `docs/new-generation/PACKAGES.md`（§13 与 c-sync 定时说明）。
8. 收尾：追踪文档归档到 `docs/archived/2026-12-24-c-push-heartbeat.md`；`docs/BACKLOG.md` 移除 #5、保留 #2 / #3 / #4；完成索引补第 115 条；工作区无临时文件。

## 偏差

1. 决策 5 原写「`seconds` 必填」；实现时 c-push 命令声明的 `ParamSpec` 不设 `required: true`，由 `runHeartbeat` 校验缺失 / 非法并回带示例的错误。原因：c-command 路由层对 `required` 缺失回的是通用「缺必填参数：seconds」，不含 `/heartbeat 10` 示例；不设 required 才能让无参请求进入执行回调并回带示例。运行时语义仍为必填（缺参必报错）；c-push 用例断言 `param.required !== true` 并直接验证缺参错误文案。证据：`c-push/tests/command.test.ts`「登记的命令声明」与「heartbeat 非法秒数 / 缺参」用例。
2. 未改 `c-push/PLAN.md` 第 1–3 节与 7.1、7.6、7.7 的旧方案正文（保留历史）；顶部已加 2026-12-24 口径变更注记，现状见 7.11 / 第 8 节第 16 条与 README。原因：符合 `PLAN.md` 的「历史记录 + 追记」口径，避免大段改写历史。
3. 关闭时未做真机验收；2026-12-25 关闭后补做（见「关闭后补记（2026-12-25 真机验收）」）：真实 `fff` / `fff-test` 已同步并 11:35 重启，实测通过。全量 e2e 仍未跑（e2e 无覆盖心跳间隔 / 时钟符号 / 靶子的用例，全量约 8 分钟且不验证本变更面）。

## 测试与证据

1. `pnpm -C c-push run check`：退出码 0（`tsc -p tsconfig.json --noEmit` 无输出）。
2. `pnpm -C c-push run test`：`tests 95 / pass 95 / fail 0`（`duration_ms` 约 312 ms）。
3. `pnpm -C TUI run check`：退出码 0。
4. `pnpm -C TUI run test`：`tests 1540 / pass 1540 / fail 0`（`duration_ms` 约 8434 ms；其中标题栏两组定向测试 12/12 通过）。
5. `TEST_CACHE=0 pnpm run check`：21 包全 OK；`TEST_CACHE=0 pnpm run build`：21 包全 OK；`TEST_CACHE=0 pnpm run test`：21 包全 OK，合计 **3484 pass / 0 fail**（c-push 95、TUI 1540、auto-approve 281、c-flow 240、c-run 135、c-parse 95 等）。
6. `pnpm run check:docs`：`✓ check:docs 通过: 100 篇现行 Markdown / 773 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
7. `git diff --check`：无输出；改动文件 `format` 通过（见收尾）。
8. 全量 e2e 未执行；真实 profile 同步与真机验收已于 2026-12-25 关闭后补做，见「关闭后补记（2026-12-25 真机验收）」。

## 收尾

1. `docs/BACKLOG.md`：移除 #5（c-push 心跳与推进同开关…），保留 #2 / #3 / #4；§1 说明改为现有 3 项（保留 #2 / #3 编号，新增 #4 定时条目）；#4 来源指向归档追踪文档。
2. 追踪文档移入 `docs/archived/2026-12-24-c-push-heartbeat.md`；`docs/implementation/` 下无残留。
3. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 补第 115 条（本任务；因尚未提交，条目写「本次变更」与追踪文档，不写提交哈希）。
4. 回写文档见实现记录第 7 条；`docs/PACKAGES.md`、根 README 双语、TUI 与 c-push 文档同步。
5. 提交检查点（关闭后）：用户 2026-12-24 选择「提交全部相关变更」；本任务全部相关变更按关闭后一次提交，提交信息 `feat(c-push): 心跳与推进同开关并精简 /heartbeat`；此前未提交。真机验收结果由 2026-12-25 文档补记提交 `docs(c-push): 补记真机验收结果` 记录（关闭后唯一补记提交，无代码改动）。
6. 关闭后补记（2026-12-25）：用户授权一次文档补记提交，将真实 profile 真机结果补入本文件与完成索引第 115 条；代码与行为未改。

## 关闭后补记（2026-12-25 真机验收）

1. 同步与重启：用户将真实 `fff` / `fff-test` 同步到 `d6de0ca8` 构建并 11:35 重启（`session.lock` / `tui-state.json` 11:35）；两 profile 的 c-push `command.js` / TUI `index.js` 等产物与仓库构建 SHA-256 一致（如 c-push `command.js` 为 `f180c0ba…`）；`fff` 无 c-push 用户配置覆盖（走缺省 10000ms）。
2. 无告警：`c_log({source:"runtime"})` 0 条；`c_log({source:"tui"})` 与 `command/done` 记录核对如下。
3. 命令实测（TUI 本地提示 + 会话 `command/done`）：
   1. 11:48:55 `/heartbeat` → `kind=error`：`heartbeat 需要正数秒数（例如 /heartbeat 10）`。
   2. 11:49:01 `/heartbeat 30` → `kind=success`：`心跳间隔已设为 30 秒（作用于根会话，当前推进暂停，/push on 后按此间隔触发）`。
   3. 11:49:06 `/heartbeat on 30` → `kind=error`：`heartbeat: 参数 seconds 需要数字：on`（`on` / `off` 已移除）。
   4. 11:49:13 `/heartbeat 5` → `kind=success`：`心跳间隔已设为 5 秒（作用于根会话，当前推进暂停，/push on 后按此间隔触发）`。
   5. 11:49:15 `/push on` → `kind=success`：`自动推进已开启（作用于根会话）`。
4. 心跳实测：`/push on` 后约 5 秒（11:49:20）c-push 心跳触发新回合，会话日志出现 `turn/start` 与 `user/message`（`source.kind = "c-push"`，正文逐字 `继续当前任务：查询并完成正在进行的任务`）；随后 c-flow 在 `root5`（已完成树）上判定整树完成并暂停推进，11:49:51 回合结束后的回合末未再出现 c-push 注入，保持位为「整树推进完成：没有待验收的节点（推进已暂停，等待用户指示）」，11:50:06 用户新消息正常。
5. 界面确认：用户反馈「没什么问题」（时钟恒灰、靶子按目标+心跳口径）。
6. 未真机覆盖：默认 10 秒间隔（运行期先被 `/heartbeat 30`、后 `/heartbeat 5` 覆盖；配置缺省 10000ms 由 `c-push` 用例覆盖；运行期 5 秒覆盖保留到下次重启）；全量 e2e 未跑（见偏差 3）。
