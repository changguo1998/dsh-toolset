# c-push：修复回合末注入不唤醒新回合（等 idle 再注入）与结束原因续推口径

状态：关闭　　开启：2026-12-15　　关闭：2026-12-16
本文件是本任务唯一的追踪文档与文档改动位置；计划外文件不改。

## 目标

按用户 2026-12-15 的裁定，修复“任务全部完成前，模型返回 `completed` 后会话不再续推”的问题：

1. 主因修复：回合末判定出推进正文后，先等宿主 agent 空闲（`Agent.whenIdle()`；宿主缺该面时退回一拍宏任务）再 `followup`，保证注入能可靠启动新回合。
2. 续推口径：`completed` / `max-tokens` 以及网络/连接类 `error`（`TRANSPORT` / `TIMEOUT` / `STREAM_CLOSED` / `SERVER` / `RATE_LIMIT` / `EMPTY_RESPONSE` / `MALFORMED_RESPONSE`、`HTTP_408` / `429` / `5xx`）继续推进；`aborted`（人工打断/取消）、`blocked`（任务阻塞）、其余 `error`（`AUTH` / `QUOTA` / `CONTEXT_WINDOW_EXCEEDED` / `UNKNOWN` 等）、`interrupted` / `forked` 跳过并告警一次；载荷缺 `reason` 时沿用旧口径续推。
3. 停住口径：保持 c-flow 现行 `pause` 语义不变（整树完成、节点 blocked/failed、人工/模型暂停时停住）。
4. 等待空闲后不复查推进模式：c-flow 在本回合末刚 `pause` 时仍投出本次已触发的注入（用于送达停住/完成提示），暂停只挡后续触发。

完成判据：`c-push` check / build / test 与全仓 check / build / check:docs 通过；新增/更新用例覆盖 whenIdle 等待、网络错误续推与跳过口径；README / PLAN / TASKS / PACKAGES / IMPLEMENTATION 同步；追踪文档归档。

## 调研

1. 宿主 `dsh-agent-loop/src/agent.ts`：`turn()` 在 `session.append('turn/end')` 返回后同步判 `if (!this.inbox.hasPending) return false`（:433）；`wakeDriver`（:235-257）在 `phase.kind !== 'idle'` 时只在 maintenance 或 abort 后锁存 `wakeRequested`；`kick` 收尾（:274-286）只在 `wakeRequested` 且 inbox 有待办时再唤醒。c-push 的 `runCycle` 先 `await askJudges`，其 `followup` 落在该窗口内，消息入 `next-turn` 但 driver 已决定退出，故不启动新回合。
2. 宿主 `Agent` 公开 `whenIdle(): Promise<void>`（`dsh-agent/src/runtime-types.ts:221`），在整段活动（含替换工作）结束后 resolve；在 `turn/end` 通知里调用不会阻塞宿主。
3. 日志证据（会话 `tui-mxo7ldmf-zmjjfo25`）：turn 27 结束（seq 3743）后 c-push 于 seq 3744 插入，69 秒后用户输入才起 turn 28；turn 30 结束（seq 4101）后 seq 4102 插入，43 秒后用户输入才起 turn 31；turn 39 结束（seq 4989）后 seq 4990 插入，292 秒后 heartbeat 定时器 seq 4996 才带起 turn 40。看似连续的第 31–33 回合是队列里已有残留/用户消息让 `hasPending` 为真。
4. 最小复现（按宿主 `wakeDriver`/`kick`/`turn` 同序）：旧行为 `turns=1, pending=1`（丢唤醒）；等 idle 后注入 `turns` 连续增长；额外一拍微任务或宏任务在当前宿主也可行，但依赖内部时序。
5. 宿主 `turn/end` 的 `reason.kind` 取值：`completed` / `max-tokens` / `aborted{reason}` / `blocked` / `error{error: {code}}` / `interrupted` / `forked`；网络/连接类失败码见 `dsh-llm/src/error.ts`（`TRANSPORT` / `TIMEOUT` / `STREAM_CLOSED` / `SERVER` / `RATE_LIMIT` / `EMPTY_RESPONSE` / `MALFORMED_RESPONSE`、`HTTP_*`）。
6. 备选方案对比（已交用户）：turn/end + `whenIdle`、turn/end + 宏任务延后、`agent/status` idle 事件、`agent/turn-stopping` 钩子、`agent.steer` 同回合续步、c-flow 接管续推、宿主层修复、模型提示、心跳定时器兜底；用户选定 turn/end + `whenIdle`（改动小、保留 c-flow 顺序与包边界、已复现验证）。

## 决策

已定（用户 2026-12-15 裁定）：

1. 续推机制：保留 c-cascade 的 `turn/end` 订阅与现有 c-flow 顺序；判定出正文后等宿主 agent 空闲（`whenIdle`，缺面退回一拍宏任务）再 `followup`。
2. 停住口径：保持 c-flow 现行停住口径（整树完成、blocked/failed、人工/模型 pause 时停）。
3. 跳过 / 续推：`completed` / `max-tokens` / 网络连接类 `error` 续推；`blocked`、人工打断 `aborted`、其余 `error` 不续推；`interrupted` / `forked` 非实时回合不续推。

规划补充（唯一做法）：

1. `c-push/src/inject.ts`：`AgentLike` 增可选 `whenIdle()`；新增 `waitForAgentIdle(agent, warner)`（有 `whenIdle` 用它，调用抛错告警一次后退回一拍宏任务；缺面直接用一拍宏任务 `setImmediate`）；`injectText` 改为异步并接受 `{ waitForIdle?: boolean }`，在 `waitForIdle` 时等待空闲后再调 `followup`。
2. `c-push/src/cycle.ts`：`turn-end` 触发传 `waitForIdle: true`，`timer` 触发不等待；等待后不复查模式（注释写明口径）。
3. `c-push/src/turn.ts`：解析 `reason.kind` + `reason.error.code`；新增 `TRANSIENT_ERROR_CODES` / `isTransientErrorCode` / `turnEndInfoOf`；`completed` / `max-tokens` / 网络类 `error` / 缺 `reason` 续推（网络类告警一次），其余跳过并各告警一次；保留 `turnEndReasonOf` 兼容导出。
4. 测试：`fake-host.ts` 的 `FakeAgent` 增加 `whenIdle()` 与 `whenIdleGate`；`turn.test.ts` 增加 whenIdle 门控、定时不等待、网络类/非网络类错误、`aborted`/`blocked`/`interrupted`/`forked`/`max-tokens` 用例；现有 78 例保持通过。
5. 文档：`c-push/README.md`、`c-push/PLAN.md`、`c-push/TASKS.md`、`docs/new-generation/PACKAGES.md`、`docs/new-generation/IMPLEMENTATION.md`。
6. 任务树：`root4` 下挂单个机械验收子节点 `root4/a1`（回合末唤醒问题修复后本任务收尾，单子任务一次收束；根节点验收待下一回合末）。

## 计划改动文件清单

1. `docs/BACKLOG.md`、`docs/implementation/2026-12-15-c-push-turn-end-wake.md`（本文件）。
2. `c-push/src/inject.ts`、`c-push/src/cycle.ts`、`c-push/src/turn.ts`。
3. `c-push/tests/fake-host.ts`、`c-push/tests/turn.test.ts`（必要时 `inject.test.ts`）。
4. `c-push/README.md`、`c-push/PLAN.md`、`c-push/TASKS.md`。
5. `docs/new-generation/PACKAGES.md`、`docs/new-generation/IMPLEMENTATION.md`。
6. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`（收尾追加第 72 条，并修正第 71 行表格内未转义的 `|`）。

明确不做：

1. 不改宿主 `dsh` 安装包；不新增 c-cascade 事件面或 `Agent` 注入方式。
2. 不改 c-flow 的 `pause` 语义与 blocked / failed 处理；不把推进决策移交 c-flow。
3. 不改 `CPush` 服务面签名与命令行为；不新增配置键。
4. 不把 `agent/turn-stopping` / `steer` 作为触发或续步机制。
5. 不修“停住/完成回合仍可能多一次已触发的收尾注入”（残余，记入 BACKLOG P2）；不代为刷新 fff profile；不提交（收尾后询问）。

## 实现记录

1. 2026-12-15 登记：`docs/BACKLOG.md` 条目改为已定方案（P1 进行中）；建本追踪文档；建 c-flow 任务树 `root4` 与单子任务 `root4/a1`（综合机械验收）。
2. `c-push/src/inject.ts`：`AgentLike` 增可选 `whenIdle?()`；新增 `InjectOptions { waitForIdle?: boolean }`、`nextMacrotask()`（`setImmediate`）、`waitForAgentIdle(agent, warner)`（`whenIdle` 优先，抛错告警 `when-idle-failed` 后退回一拍宏任务；缺面同样退回）、`deliverToAgent`（原 `followup` 逻辑抽出）；`injectText` 改为异步并按 `waitForIdle` 等待空闲后交付。注入消息载荷不变（结构型用户消息）。
3. `c-push/src/cycle.ts`：`await injectText(..., { waitForIdle: trigger === "turn-end" })`；注释写明等待后不复查模式（c-flow 本回合末 `pause` 时本次注入仍用于送达停住/完成提示，暂停只挡后续触发）；`timer` 触发不等待。
4. `c-push/src/turn.ts`：新增 `TRANSIENT_ERROR_CODES`（7 码）、`isTransientHttpCode`（408 / 429 / 5xx）、`isTransientErrorCode`、`TurnEndInfo`、`turnEndInfoOf`、`decideTurnEnd`；订阅回调按判定跳过并 `warnOnce`（`turn-end-error` / `turn-end-aborted` / `turn-end-blocked` / `turn-end-<kind>`），网络类 `error` 告警 `turn-end-transient` 后继续触发周期；缺 `reason` 继续；保留 `turnEndReasonOf` 兼容；文件头职责说明同步。
5. `c-push/tests/fake-host.ts`：`FakeAgent` 增 `whenIdle()`、`whenIdleGate` 与 `whenIdleCalls`。
6. `c-push/tests/turn.test.ts`：新增 8 例（whenIdle 门控等待、等待期间 pause 仍投出本次并挡后续、定时不等待 whenIdle、whenIdle 抛错回退宏任务、瞬时错误码分类、网络类错误续推并告警、`max-tokens` 续推、`aborted`/`blocked`/`QUOTA`/`interrupted`/`forked` 跳过）；原有错误回合用例保持；总用例 78 → 86。
7. 文档：`c-push/README.md` 口径 8–10 与目录表、`c-push/PLAN.md` §2 表 / §2 触发与注入 / §6 验收口径（6、13）/ §7.8 / §8.12、`c-push/TASKS.md` 第 13 行、`docs/new-generation/PACKAGES.md` §13、`docs/new-generation/IMPLEMENTATION.md` 5.13 落地要点 7 与完成判据；`docs/BACKLOG.md` 移除本条目、更新完成范围并补记残余 P2 条目；完成索引追加第 72 条（第 91 行）并修复第 71 行表格内未转义 `|`。
8. 收尾：追踪文档关闭并移入 `docs/archived/2026-12-15-c-push-turn-end-wake.md`；未提交，等待用户确认；`fff` profile 刷新由用户自行执行安装脚本并重启（当前运行会话仍是旧代码）。

## 偏差

1. c-flow 任务树为 `root4` + 单子任务 `root4/a1`；`root4/a1` 在 turn 48 末验收通过，根 `root4` 在 turn 49 末自动通过并收束整树，c-flow 随后 `pause`。用户于 2026-12-16 21:30 重新安装并重启后，已确认安装目录 5 个 c-push dist 文件与仓库构建产物哈希一致，并完成真机续推验证（见“测试与证据”第 8 条）。
2. 等待空闲后不复查模式（按 7.8 口径；用例“等待期间 c-flow 暂停”固化为本次仍投出、后续不再注入）；若用户/模型在等待期间手动 `pause`，本次已触发的注入仍可能投出一次，属已知取舍。
3. 瞬时错误码按推荐集合取 `TRANSPORT` / `TIMEOUT` / `STREAM_CLOSED` / `SERVER` / `RATE_LIMIT` / `EMPTY_RESPONSE` / `MALFORMED_RESPONSE` 与 `HTTP_408` / `429` / `5xx`；`ABORTED` / `QUOTA` / `ACCOUNT_QUOTA` / `AUTH` / `CONTEXT_WINDOW_EXCEEDED` / `UNKNOWN` / 其他 `HTTP_4xx` / `TOOL_ACTIVATION_FAILED` 按不续推处理。
4. 顺带修正完成索引第 71 行表格单元内未转义的 `|`（`on|off` → `on / off`），避免列错位；该修正属文档修复，不改第 71 条语义。
5. 本次全量 `pnpm run test` 21 包全过（含 `c-spawn` 98 例、`TUI` 1255 例；此前 `c-spawn` live 的 herdr socket 失败本次未复现，属环境差异）。
6. 停住/完成回合仍可能多推一次收尾回合（c-push 注入在 c-flow 异步验收前已过模式闸），登记为 BACKLOG P2 条目，本次不改。

## 测试与证据

1. `pnpm -C c-push run check` → 退出码 0，无 `error TS`。
2. `pnpm -C c-push run build` → 退出码 0，生成 `c-push/dist/src/index.js`。
3. `pnpm -C c-push run test` → `tests 86 / pass 86 / fail 0`（原 78 例 + 新增 8 例）；关键输出含：
   - `✔ 回合末等宿主 agent 空闲后再注入：whenIdle 未完成前不 followup`
   - `✔ 等待空闲期间 c-flow 暂停：本次已触发的注入仍投出，暂停只挡后续触发`
   - `✔ 定时触发不等待 whenIdle：到点即注入`
   - `✔ whenIdle 抛错：告警一次并退回一拍宏任务仍注入`
   - `✔ 瞬时错误码分类：网络/连接类为真，配额/鉴权/未知/HTTP 4xx 为假`
   - `✔ 网络/连接类错误仍续推：告警一次并注入推进消息`
   - `✔ max-tokens 回合续推：注入推进消息`
   - `✔ 不续推的结束原因：aborted / blocked / 非网络 error / interrupted / forked`
4. `pnpm run check` → 21 包 OK；`pnpm run build` → 21 包 OK；`pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 694 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
5. `pnpm run test` → 21 包全部 OK：`c-parse 93`、`c-command 84`、`c-path 50`、`c-cascade 60`、`c-boundary 63`、`c-sync 74`、`c-tool 92`、`c-memory 93`、`c-spawn 98`、`c-constrain 62`、`c-run 130`、`c-channel 95`、`c-guide 91`、`c-push 86`、`c-flow 201`、`c-flow-plan 13`、`c-flow-pipeline8 13`、`c-file 43`、`c-group 68`、`preference-analysis 2`、`TUI 1255`，全部 `fail 0`。
6. 只读最小复现（按宿主 `wakeDriver` / `kick` / `turn` 时序，cap 4 回合）：旧行为 `{turns:1, pending:1, phase:"idle"}`（丢唤醒）；`whenIdle` 后注入 `{turns:4, pending:2}`（正常续推；宏任务/额外微任务在当前宿主同样可续推，但依赖内部时序）。
7. c-flow 任务树 `root4/a1` 机械验收命令（收尾后手动复核）：

   ```text
   test -f docs/archived/2026-12-15-c-push-turn-end-wake.md && test ! -f docs/implementation/2026-12-15-c-push-turn-end-wake.md && ! grep -Fq 'c-push：回合末注入不唤醒新回合' docs/BACKLOG.md && grep -Fq 'c-push：回合末注入不唤醒新回合' docs/archived/2026-12-13-backlog-new-gen-completed-index.md && grep -Fq 'whenIdle' c-push/README.md && grep -Fq 'whenIdle' c-push/PLAN.md && grep -Fq 'whenIdle' docs/new-generation/PACKAGES.md && grep -Fq 'whenIdle' docs/new-generation/IMPLEMENTATION.md && grep -Fq 'TRANSPORT' c-push/README.md && pnpm -C c-push run check && pnpm -C c-push run test && git diff --check && echo ROOT4-A1-ACCEPT-OK
   ```

   结果：`ROOT4-A1-ACCEPT-OK`（退出码 0；收尾后手动复核通过，回合末由 c-flow 再验收）。

8. 真机验证（2026-12-16 21:30 重新安装并重启后）：`fff` profile 的 `c-push/dist/src/{inject,turn,cycle,command,index}.js` 与仓库构建产物 SHA-256 全部一致；TUI 进程启动时间与安装时间一致。已临时 `c_flow_run continue` 开启推进，turn 52 结束（1797428047478）后 c-push 于 1797428047501（seq 5700，23ms 后）插入推进消息，同一毫秒 turn 53 自动启动（seq 5701），无队列残留、无心跳定时器；收到的 user 消息为 `c-push` 的“继续当前任务：查询并完成正在进行的任务”。随后 c-flow 判定整树完成并 `pause`，本轮已调 `c_flow_run pause` 确认推进暂停（消息“没有待验收的节点，整树推进完成”），不再续推。

## 收尾

1. 已回写：`c-push/README.md`、`c-push/PLAN.md`、`c-push/TASKS.md`、`docs/new-generation/PACKAGES.md`、`docs/new-generation/IMPLEMENTATION.md`；`docs/BACKLOG.md` 移除本条并登记残余 P2 条目。
2. 追踪文档已关闭并移入 `docs/archived/2026-12-15-c-push-turn-end-wake.md`；完成索引追加第 72 条（第 91 行），第 71 行表格 `|` 已修正，`docs/BACKLOG.md` 完成范围更新为第 61–91 行。
3. c-flow 任务树 `root4` 已整树完成并暂停；用户已重新安装并重启（2026-12-16 21:30），真机验证正常 `completed` 回合末自动续推成功（turn 52 → 53），推进已保持暂停。`aborted` / `blocked` 不续推与网络类 `error` 续推由本包用例覆盖，未另做真机故障注入。
4. 遗留：停住/完成回合仍可能多推一次收尾回合（BACKLOG P2）；c-spawn herdr live 测试环境依赖；`aborted` / `blocked` / 网络类 `error` 仅单测覆盖，未真机故障注入。
5. 已提交：本次提交 `fix(c-push): 回合末等宿主空闲再注入并收窄续推口径`（含本追踪文档与全部相关文档、测试与源码）。
