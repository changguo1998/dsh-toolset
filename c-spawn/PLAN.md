# c-spawn 计划（增员）

> 管什么: 常驻独立进程会话的拉起与退出 —— 经 herdr 开 tab, 再在 tab 内运行命令启动会话; 就绪以 `cSync.report` 的上报信号为准; 模型面只给 `coagent`。不管什么: 任务分派与协作编排（归 c-group）、会话间通信（归 c-channel）、终端操作面（不开放给模型）。本包属轻量包, 只交 `PLAN.md` 与 `TASKS.md`, 不写 `DESIGN.md`。

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

## 1. 目标与接口引用

一句话目标: 把「拉起一个常驻会话」与「退出并清理」收敛成确定性动作 —— 拉起立即回执、就绪异步确认、退出后进程结束且登记撤销。契约见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 的 c-spawn 段、5.0.2 第 4 条与 5.7, 不新增接口; 类型在 `src/index.ts` 定稿（骨架已给 `SpawnOptions` / `SpawnReceipt` / `KillTarget` / `CSpawn` / `CSpawnConfig`）。

| 编号 | 方法             | 入参                                                                                                            | 返回                                                                     |
| ---- | ---------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1    | `cSpawn.spawn`   | 工作目录（可选）、模型（可选）、权限（可选）、首条指令（可选）                                                  | tab id 与可选进程 id; 立即回执, 就绪经 `cSync.report` 上报, 不在回执里等 |
| 2    | `cSpawn.kill`    | 会话 id（可选）、别名（可选）、tab id（可选）, 三者至少一个                                                     | 无; 进程退出且本地登记与 cSync 侧登记一并撤销                            |
| 3    | 模型面 `coagent` | `action` 取 spawn / list / kill; spawn 收首条指令与可选工作目录 / 模型 / 权限; list 无参; kill 收会话 id 或别名 | spawn 为 tab id 与可选进程 id; list 为本会话记录; kill 无                |

## 2. 内部结构

1. `src/index.ts`: 接线（`name` / `provide` / `inject` / `apply` / 公共类型）, 装配服务面并挂 `ctx.effect` 撤销。
2. `src/config.ts`: 配置归一与缺省: `herdrBinPath`（缺省取 `HERDR_BIN_PATH`, 再缺省在 `PATH` 找 `herdr`）、`herdrSocketPath`（缺省 `HERDR_SOCKET_PATH`, 再缺省 `$XDG_CONFIG_HOME/herdr/herdr.sock`, 再缺省 `~/.config/herdr/herdr.sock`）、`launchCommand`（缺省 `dsh`）、`createTimeoutMs`（5000）、`closeTimeoutMs`（3000）、`socketTimeoutMs`（500）、`readyTimeoutMs`（120000）、`pollIntervalMs`（500）、`maxLive`（4）。
3. `src/herdr.ts`: 通道两形态。写动作走 herdr CLI argv, 经 `node:child_process` 的 `spawn` 直调: `tab create --workspace <id> --cwd <cwd> --label <label> --no-focus`（取 `.result.tab.tab_id` 与 `.result.root_pane.pane_id`）、`pane run <paneId> <命令>`、`pane send-text` 加 `send-keys enter`、`pane process-info --pane <paneId>`（取进程 id）、`tab close <tabId>`。读动作走 unix socket 单请求连接: 连上写一行 JSON、收一行 JSON 即关（`pane.read` 回执带 `revision` / `truncated`）。两形态都以注入面（`HerdrRunner` / `SocketConnector`）实现, 用例用假实现, 不依赖真 herdr。
4. `src/launch.ts`: 启动命令拼装与校验: 值走受控字符集（`^[A-Za-z0-9._:/-]{1,64}$`）, 拼成 `<launchCommand> [--model <m>] [--permission <p>]`; 首条指令不进 argv, 拉起后经 `pane send-text` 投递。
5. `src/registry.ts`: 进程内登记表, 每条记录 `{ tabId, paneId, pid?, cwd?, sessionId?, alias?, state, startedAt, reason? }`, `state` 取 `starting` / `ready` / `unclaimed` / `closed`; 按 `sessionId` / `alias` / `tabId` 三路反查; `kill` 成功后移出, 卸载时清空。
6. `src/ready.ts`: 就绪确认: 后台按 `pollIntervalMs` 读 `cSync.status({ kind: "session" })`（辅以 `cSync.aliasList()`）, 与拉起前的会话登记快照做差集, 命中新出现的一条即转 `ready` 并回填 `sessionId` 与 `alias`; 超 `readyTimeoutMs` 转 `unclaimed` 并记原因。判定只看上报信号, 不看进程是否起着。
7. `src/tool.ts`: `coagent` 登记, 经 `ctx.get("cTool")` 的 `register` 交自持结构类型（`name` / `description` / `parameters` / `execute` / `shortDescription` / `initial`）, 只声明服务名与结构类型, 不 `import` c-tool。
8. `src/service.ts`: 两动作装配: `spawn` 进程内串行并判 `maxLive`, `kill` 按反查结果执行。

存续与缓存: 登记表只在进程内存, 不设登记目录与状态文件, 不落盘（第 5 节已定口径第 2 项）; 别名与在线登记以 cSync 为准, 本包只读; tab id 到会话 id 的对应只在本进程有效, 进程重启后的残留 tab 按 label `c-spawn/<tabId>` 识别, 不自动回收。

## 3. 实现步骤与顺序

1. `config.ts`: 归一配置与三级缺省, 钉死寻址口径。
2. `herdr.ts` 写通道: argv 封装、信封解析（`{ id, result | error }`）与超时, 先交可注入 Runner。
3. `herdr.ts` 读通道: socket 单请求连接, 连通 / 超时 / 坏报文三态。
4. `launch.ts`: 命令拼装与值校验, 首条指令投递串。
5. `registry.ts`: 登记表与状态机, 三路反查。
6. `ready.ts`: 差集差出候选会话, 假时钟可推进。
7. `service.ts` + `index.ts`: `spawn` / `kill` 装配, 通道失败 fail-closed, 卸载撤销。
8. `tool.ts`: `coagent` 三 action 分派, 经 cTool 桩验登记。
9. 联调用例: 假通道走完整拉起与退出链路; 真会话用例在 herdr 通道就绪时才跑。

## 4. 同批接口与桩

1. 本包消费 c-sync（已在 `package.json` 的 `link:../c-sync`, 冻结契约见 `c-sync/src/index.ts` 与 `c-sync/src/types.ts`, 只 `import type`）: `cSync.status({ kind: "session" })` 读会话登记（就绪判定与 list）、`cSync.aliasList()` 取别名与在线状态、`cSync.aliasClear({ sessionId })` 在 `kill` 后撤销。`cSync.report(sessionId)` 由被拉起的会话自行调用, 本包只读其结果, 不代它上报。
2. 本包被消费: c-group 与 TUI 只经 `ctx.get("cSpawn")` 的 `spawn` / `kill` 与 cSync 的只读登记, 不触碰通道; c-tool 收 `coagent` 登记（本包按结构类型交声明, 不产生构建边）。
3. 桩与失败语义: herdr 不可解析（无 bin 或 socket 不在）时 `spawn` / `kill` 一律抛以 `c-spawn:` 起头的明确错误, fail-closed, 不退化为宿主进程内 `subagent`（`IMPLEMENTATION.md` 第 8 节风险 11）; `coagent` 的 `list` 在通道不可用时仍读本地登记; cSync 未挂上时按 `inject` 等它, 不空转。
4. 依赖增补: 无。只用 `node:child_process`、`node:net`、`node:fs`、`node:os`、`node:path` 等标准库。

## 5. 风险与降级

| 编号 | 风险                                                   | 降级与应对                                                                                                                                            |
| ---- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | herdr 不可用或版本差异（socket 与 CLI 报文漂移）       | fail-closed: 回明确失败, 不静默降级; 探活失败只告警一次; 信封形状不符回 `herdr-bad-response` 并附原始响应前 200 字符                                  |
| 2    | 并发拉起时「新出现的会话登记」只能按差集匹配, 可能认错 | `spawn` 进程内串行加 `maxLive` 上限; 匹配按差集, 辅以宿主 `sessions` 的 `header.cwd` 与记录 cwd 比对并取最早; 认不到即转 `unclaimed` 并留原因, 不硬认 |
| 3    | 宿主契约漂移（`inject` / `provide` / `effect` 形态）   | 装配前对照 `docs/host/DSH-CTX-API.md`; 取服务一律受保护读取, 缺面告警一次                                                                             |
| 4    | `kill` 后登记撤销失败（cSync 不可用或会话已退）        | 先关 tab 再清本地登记, `cSync.aliasClear` 失败只告警; `session` 登记本身有 60 秒存活时长, 到期自动下线                                                |
| 5    | 进程重启后残留 tab 无法自动回收                        | 拉起时把 tab 标成 `c-spawn/<tabId>`; 重启后不猜, 残留写进 `kill` 的失败提示与 `README.md`, 由用户手工关闭                                             |

已定口径（用户 2026-12-05 裁定）:

1. 「拉起失败」与「未上报就绪」两种结局分开: 通道失败（herdr 不可解析、`tab create` 或 `pane run` 报错）即抛以 `c-spawn:` 起头的明确错误; 已开 tab 但就绪超时不抛错, `spawn` 照常返回回执, 记录转 `unclaimed` 并留原因, 由 `coagent` 的 list 显示。理由: 守住 5.7 的立即回执, 并把两种结局分开。
2. 记录存放位置: 进程内 `Map`, 在线与别名以 `cSync` 为准, 不落盘。理由: `cSync` 没有 tab id 与 pid, 只经它无法按 tab id 反查 `kill`; 落盘与轻量包定位不符。

## 6. 验收口径

1. 单包: `cd c-spawn && npm run check`、`cd c-spawn && npm run build` 退出码 0; `cd c-spawn && npm test` 输出含 `fail 0`。
2. 拉起链路（假通道）: 假 Runner 按 argv 回固定信封, 断言 `tab create` 的 cwd / label 与 `pane run` 的命令串; `spawn` 立即返回 `{ tabId }`, 不等就绪。
3. 就绪判定: 假 cSync 在 `spawn` 之后才让 `status({ kind: "session" })` 多出一条登记, 记录由 `starting` 转 `ready` 并回填 `sessionId` 与 `alias`; 一直不出现则经假时钟推进到 `readyTimeoutMs` 转 `unclaimed` 并留原因, `spawn` 的回执照常返回, 不抛错。
4. 退出闭环: 假通道记下 `tab close` 的 tab id, 断言 `kill` 后本地登记读不到、`cSync.aliasClear({ sessionId })` 被调一次, 重复 `kill` 回明确失败。
5. 失败语义: herdr 不可解析时 `spawn` / `kill` 抛 `c-spawn:` 起头的错误, 用例断言不退化; 信封形状不符回 `herdr-bad-response`; 就绪超时不走抛错路径（见第 3 条）。
6. 真会话联调（外部依赖）: 前置 `test -S "${HERDR_SOCKET_PATH:-$HOME/.config/herdr/herdr.sock}"` 通过才执行; 拉起后 `cSync.aliasList` 能看到该会话与别名, `kill` 后进程退出且 `status({ kind: "session" })` 不再含该会话; 前置不通过时该任务记「未执行」, 不算通过（`IMPLEMENTATION.md` 4.3 第 3 条）。

本文件在实现期记录偏差; 接口增补同步 `IMPLEMENTATION.md` 5.0 与本节。

## 7. 实现偏差记录（任务 1 至 10 完成期追加）

以下为实现期与上文契约不一致或上文未定的位置, 结论均不改; 每项给出实际做法与影响面。

1. **workspace id 不在配置面**: 第 2 节第 2 条的九项配置没有 workspace 字段, 但第 2 节第 3 条的 argv 需要 `tab create --workspace <id>`。实际做法: 由 `src/index.ts` 的 `workspaceIdFromEnv()` 直读 herdr 握手期注入的 `HERDR_WORKSPACE_ID`, 取不到即省略 `--workspace`（由 herdr 用默认 workspace）。`src/config.ts` 未动（任务 1 已定稿, 其用例按九项断言）。影响: 需固定 workspace 时经环境变量给; 是否新增配置键 `herdrWorkspaceId` 交主线决策（见第 4 节回报的增补候选）。
2. **tab label 不能含 tab id**: 第 5 节风险 5 要求 label 写成 `c-spawn/<tabId>`, 但 label 必须在 `tab create` 时给出, 此刻 tab id 尚未返回。实际做法: label 取本进程生成的序号 `c-spawn/<seq>`; 残留 tab 按前缀 `c-spawn/` 识别, 识别粒度从「单个 tab」变为「本包开过的一批 tab」。影响: 只影响重启后人工清理时的辨认方式, 不影响 `kill` 反查（反查走登记表）。
3. **就绪差集未接入 cwd 比对**: 第 5 节风险 2 的应对写了「辅以宿主 `sessions` 的 `header.cwd` 与记录 cwd 比对并取最早」。实际做法: `cSync.status({ kind: "session" })` 的快照只有 `key`（会话 id）与持有者（别名）, 不含 cwd; 已定口径第 2 项又限定记录只在进程内 Map, 因此 `src/ready.ts` 的 `pickNewSession()` 只按差集取最早更新的一条, cwd 比对未接入。影响: 并发拉起同 cwd 的多条会话时仍按「最早」猜, 认错即留给超时路径（转 `unclaimed`）, 不硬认。
4. **读通道的用途**: 第 2 节第 6 条要求就绪判定只看上报信号。实际做法: `pane.read`（socket 单请求）只在就绪超时时取屏尾附加到 `unclaimed` 的原因里作诊断证据, 不参与判定; 另在 `README.md` 的边界里写明。影响: 读通道在链路里有实际调用点而不空转, 判定口径未变。
5. **真会话用例的 cSync 断言**: 第 6 节第 6 条要求 `cSync.aliasList` 能看到该会话、`kill` 后 `status({ kind: "session" })` 不再含它。实际做法: 本包跨包只允许 `import type`（不产生运行期依赖）, 用例内无法建真 cSync; `tests/live.test.ts` 改为断言 herdr 通道闭环（`spawn` 回真 tab id、`readPane` 可读、`kill` 关 tab 后登记读不到、重复 `kill` 明确失败）, 就绪与别名回填由假 cSync 的用例守（`tests/service.test.ts` / `tests/ready.test.ts`）。前置 `test -S` 通过, 该用例实际执行并通过。影响: 跨进程上报的端到端断言留待具备真 cSync 的联调环境补。
6. **`pane process-info` 的取值路径**: 第 2 节第 3 条只写「取进程 id」。实际报文为 `result.process_info.foreground_processes[].pid`, 无前台进程时回退 `shell_pid`, 两者都取不到即省略 `pid`（回执与登记都不带该键）。影响: 回执形状不变。
