# TUI 设计（新代）

> 职责：TUI 包的分层、单向数据流、各层契约与已知边界（新代重写后重写本文件；旧代设计未随仓库保留）
> 不负责：使用说明与命令表（见 `TUI/README.md`）、渲染与折行的逐条算法（见 `TUI/docs/SPEC.md`）
> 过期条件：分层或数据流改动时随代码维护

## 1. 分层与单向数据流

```
宿主事件 ──► adapter（归一化）──► runtime/events（事件 → action）──► state（纯 reducer）
                                                                    │
state ──► layout（纯排版）──► FrameRow[] ──► renderer（增量上屏）──► 终端
   ▲                                        │
   └──────────── 按键 ◄── renderer/input ◄───┘
```

| 编号 | 层     | 目录                                                      | 职责                                                                                                                                                                                                                                                                                       |
| ---- | ------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | 渲染   | `src/renderer/`                                           | 帧缓冲、变化行游程重写、ANSI 键解码、truecolor 主题、宽度实测、raw mode 与退出恢复；不感知宿主                                                                                                                                                                                             |
| 2    | 排版   | `src/app/layout/`（含 `pipeline/`）与 `src/app/layout.ts` | 状态 → 带语义样式的行：内容走七段管线（分节 → 解析 → 分流 → 结构 → 测量 → 摊平 → 组装），面板与 chrome 走 Box 链；纯函数                                                                                                                                                                   |
| 3    | 状态   | `src/app/state/`                                          | `AppState`（显示状态）、action 联合与纯 reducer；`buildFrame(state, size)` 的唯一输入                                                                                                                                                                                                      |
| 4    | 适配   | `src/app/adapter/host-*.ts`                               | 宿主事件与服务的**结构类型封套**：事件归一化、`seq` 守卫、审批与问答应答链、命令表只读投影、会话读写、模型与用量、`$` 落盘                                                                                                                                                                 |
| 5    | 运行时 | `src/app/runtime/`                                        | 事件桥、绘制节律、按键分派、命令面、各面板编排、生命周期与探针                                                                                                                                                                                                                             |
| 5.1  | 控制件 | `src/app/controller/`                                     | 控制器搬出的五块：`panels`（面板宿主出口与列表装载）、`lifecycle`（节拍、命令目录、空会话清理、审批答复、退出链）、`restore`（快照与模型/模式回填、恢复重放）、`session-switch`（会话切换与新建）、`command-actions`（本地命令动作与面板保鲜）；只经各自 `*Deps` 结构面工作，不 import App |
| 6    | 入口   | `src/main.ts`                                             | cordis 插件：`inject` 声明、参数解析、建会话、装配 App、订阅事件、卸载                                                                                                                                                                                                                     |

分层纪律：排版层与渲染层是**纯函数 + 无宿主依赖**，可整体单测；一切宿主交互只出现在 `adapter/` 与 `main.ts`，两侧用本地结构类型对接，不 import 其他包的源码。

## 2. 事件接入

- 直接订阅宿主事件（不经 `c-cascade`）：`session/event` 内的 turn、step、tool、assistant（`assistant/attempt` 结算与 `assistant/message` 最终化 / `finalize`）、user、title、goal、todo、plan / sandbox / permission、approval-policy、model-selection、agent-preset、compaction（`compaction/summary` 与 `compaction/prune`）等；另有 `agent/assistant-stream`、`agent/status`、`subagent/start`、`subagent/end`（即时刷新 Agents 块）、`goal/activation-changed`、`approval/request`、`user-questions/request`。
- `session/event` 按 `seq` 守卫：`seq <= lastSeq` 丢弃、非当前活跃会话丢弃、间隙接受不补缺；交付与压缩剪枝遮蔽（`compaction-prune.seqs`）都按 `seq` 关联。全部归一出站事件带 `seq` 元数据。
- 审批面板以 `cBoundary` 观察者身份注册在 `approval` 时机，**只缓存历史上下文**；面板数据另从 `approval/request` 取，`tool/call` 参数按 `callId` 进 `approval-tool-calls` 缓存供明细回查（上限 64 条）；`cBoundary` 缺失时面板照常，只是少了历史上下文；`approval-closed` 带 id 只关对应面板，面板内任意操作即停超时并隐藏倒计时。
- herdr 面板桥（旧版 `herdr-integration` 语义，实现在 `adapter/herdr-*`）：握手环境变量齐全时启用。`agent/status` 按 `agents.list()` 根代理（排除 `origin === "subagent"` 或 `delegationDepth > 0`，含 `side` / `rewind`；兼容旧宿主 `roots()`）投影活跃度；`approval/request` 与 `user-questions/request` 在 TUI 应答者调用外做观察型阻塞计数（不认领请求）；`session/event` 处理 `turn/end{blocked}` / `turn/start` 与当前根会话的 `compaction/start|end`；状态经 herdr unix socket 短连接上报 `working` / `blocked` / `idle`（含 message、会话引用、seq 闸门与周期补发），进程退出经 `process.once("exit")` 同步 release，卸载 / HMR 经 `dispose` 异步 release。App 的 `onSessionChange` 回调与 `activeSessionId` 读取面让 `--resume` / `/session` / `/new` / 在册 `/fork` 采纳时即时采纳新会话、清上一会话的 turn 阻塞与在途压缩，并挡住旧会话迟到事件。
- 正文块身份按 `(sessionId, turn, step, blockIndex)` 派生：流式块按块累计文本，`assistant/attempt` 到达时按块去重（同文不重复落）；同 step 内「正文 → 工具 → 正文」的第二段正文另起块。
- 其他注入与事件：`notice` 形态 / `agent/inbox/spliced` 去重、`inbox-claim` 认领排队块、`feedback` / `schedule` / `tool-ptc-dispatch*` / `workflow` / `command` 配对 / `hook` 结果（含 exitCode）/ `code-dispatch` / `rule-injection`；`time-context` 注入（`source.kind === "time-context"`）实时与历史统一折叠为一行 notice「时间上下文已更新」；`c-push` 与 `c-memory` 来源纳入注入白名单；`surfaceOp` 事件跳过；`jobs-changed` 另经 `jobs.events` 订阅即时刷新。
- 状态行性能读数（TTFB / 解码速率）在 `adapter/host-events.ts` 采集：`step/start` 记起点、流帧首块与 `tool/call` / `tool/result` 内容累计估算 token、`assistant/message` 收尾归零，经 `performance` 归一事件送状态层；纯计算在 `adapter/perf.ts`，口径见 `TUI/README.md`。
- 交付入口做两项文本保护：跨来源整段纯空白分片丢弃（同来源内部空白保留）；非打印控制字符剔除并计数，turn 结束告警一次后清零。启动重放期间到达的交付先挂起，重放落定后补发。

## 3. 状态与绘制

- `AppState` 是**显示状态**（缓冲行、光标、滚动、焦点、面板、状态行取值），用完即弃、不落盘；宿主日志与持久化是另一层，两者不混。会话级本地事实（主题、状态列 / 下半区显隐、符号统一）与模型 / 模式 / 策略快照另落 `<会话目录>/tui-state.json`（`adapter/session-ui-state.ts`，400ms 合并写）。
- 绘制节律：`paint()` 标脏 + 同一 tick 合帧（microtask 冲刷），另有跨帧帧率上限（真机缺省 100ms ≈ 10Hz，`0` 为不限）；事件 burst 不逐事件重绘。
- 滚动位置用「段键 + 段内行」表达，段键失效回落「距底偏移」，故底部新增、窗口 resize、向上扩窗都不移动锚定内容。
- 状态列随状态行 1 秒节拍首拍即探（`runtime/status-column.ts`）：值变化才落状态；隐藏时只刷标题栏靶子（`cFlow.status` + `cPush.status().mode`，目标 + 心跳）/ flow-track；状态行节拍器同样首拍立即执行。时钟符号与 c-push 解绑，本版本恒灰（定时另立条目）。
- 声音提醒（`runtime/lifecycle.ts` 的 `createBell`）：`notify.enabled` 缺省开启；任务结束一声；审批 / 问答弹出即一声，超过 `notify.idleThresholdMs`（缺省 8s）后每秒催，任意按键即停。
- 配置热更新：`internal/update` 钩子（rc.4 两参 waterfall `(resolvedConfig, next)`；不调 `next` 即否决重启）由 `config-hot-update.ts` 分类，`theme` 就地切换，其余键只提示重启、不重建 fiber。

## 4. 命令面

- 40 条本地界面命令（含 `cls` / `exit` / `thinking` / `usage` / `context` / `clean` 六个别名）的目录在 `src/app/commands.ts`、分派在 `runtime/local-commands.ts`，动作在 `controller/command-actions.ts` 与 `controller/panels.ts`；命令目录是 `/help` 与补全的单一来源，**不登记**进 `cCommand`（2026-12-12 裁定，宿主命令表只读）。`/help` 的键位段与 `runtime/keys.ts` 实际绑定同源，命令段合并本地目录、`cCommand` 与宿主 `commands.list` 三源。
- slash 行三段路由：本地目录 → 宿主命令表 → **fail-close**（未知命令只给提示，绝不把 slash 行当用户消息发给模型）；`/memory <子命令>`、`/permission <预设>` 等显式转交宿主命令。
- 本地命令与宿主同名时保留宿主命令（`c-command` 侧告警 `host-name-conflict`）。
- 补全候选来自命令目录：`cCommand.completions()` 投影（本仓插件登记）与宿主 `commands.list(undefined)` 全局视图（宿主原生命令 `/compact` / `/feedback` / `/goal`，不经 `cCommand`）按序合并，同名只留先到者；本地界面命令在两侧都优先；`@` 文件提及走宿主 `fileReferences`（60ms 去抖 + 在途取消），服务缺失即整特性关闭。
- 配置命令：`/settings` 只读 `settings.describe()`（secret 脱敏）；`/config` 解析 `/config [list|show <id>|set <id> <key>=<value>|unset <id> <key>]`，经 `configEditor.edit` 写 profile patch，写入前按 `CONFIG_KEY_TYPES` 校验已知键（宿主无运行时 schema 的键由 TUI 侧兜底），失败 / 无服务只提示。
- `/fork` 走 rc.4 路线 A：活跃会话 live 数据的 `readonlyView()` → `sessionData.fork`（`at` 取最后事件 seq，空会话不可分叉）→ `agents.createFromData`（`mode:"create"`，沿用当前模型路由），不切换活跃；子 Agent 句柄登记在 `App.#forkHandles`，切换 / 退出 / 卸载时释放；在册期间 `/session` 选中该子会话时采纳其已持有句柄直接切换（其余子句柄一并释放），外部 live 会话仍不可切；错误码按 rc.4 契约中文映射。`/clean` 与 `/cleanquit` 等价，直接走清理并退出流程（不弹确认面板）；`/symbol-unify` 保留开关 / 标题图标 / 快照，on 时展示层归一与回合审查实际生效、off 原样（见 4.2 节）。

### 4.1 模型面工具 `c_log`

- 单个工具按来源读日志：`shell`（会话目录 `shell.log` 与 `.1` 轮转副本，`adapter/c-log.ts` 的 `parseShellLogBlocks`）、`notice`（宿主会话事件里 `source.form='notice'` 的消息，`parseNoticeEvents` 去重后按时间取最近 N 条）、`tui`（TUI 本地提示：`#notice` / `#noticeLines`，读 `adapter/local-notices.ts` 的内存缓冲）与 `runtime`（运行期 stderr 桥接的宿主或插件外部日志行，同一内存缓冲）；`tui` / `runtime` 仅当前进程、不落盘、不写 `shell.log`，重启清空，空结果注明“仅当前进程”。
- 本地提示缓冲（`adapter/local-notices.ts`）：`main.ts` 创建共享实例并传给 App 与 `registerCLogTool`；记录 `{ ts, source, tone, text }`，按条数 500 / 总字节 256 KiB 双上限淘汰最旧（单条超字节上限保留最新一条）；`#notice` / `#noticeLines` 记 `tui`，stderr 桥接行记 `runtime` 且不重复记 `tui`；`executeCLog` 读缓冲、按来源过滤后经 `since` / `limit` 截取并用 `renderLocalNoticeLog` 渲染，缺缓冲时 `tui` / `runtime` 回明确失败。
- 登记走 `cTool.register`（`adapter/c-log-tool.ts`，`source: "TUI"`）；缺 `cTool` 只告警一次、不登记，TUI 其余功能不受影响。参数只有 `source` / `limit` / `since` 三项，非法值回明确失败回执，不抛错。
- notice 不直读 zstd 日志：读取链与历史面板同源（live `sessions.get` → `sessionQuery.readSession` → `readSurface`），因此本包仍无第三方运行时依赖。

### 4.2 符号规范（旧代 symbol-normalizer 并入）

- 归属：旧代 `symbol-normalizer` 插件于 2026-12-24 并入 TUI（决策 1c，不新增包）。纯逻辑集中在
  `app/symbol-normalizer.ts`：39 个推荐符号表（与 `dev/standard/rules.mjs` 的 `SYMBOLS` 同源）、
  旧代默认别名表（97 条，含 `AGENTS.md` 固定映射）、治理区 / 正文内容性字符 / 零宽字符判定、
  `normalizeSymbols`、`maskCodeSpans`、`SymbolReviewer`（逐符号冷却按会话进程内记账）、
  `buildSymbolGuide`、服务面类型与 `createSymbolNormalizerRuntime`；配置段 `symbolNormalizer`
  六键在 `app/config.ts` 归一（非法值回退缺省并告警）。
- 服务面：`main.ts` 装配期造运行体并经 `ctx.provide("symbolNormalizer", …)` 提供 `normalize` /
  `onReview` / `status`（对外经 `ctx.get("symbolNormalizer")` 可读，App 直读同一实例）；`status().sessions`
  取审查器的冷却记账会话数；`onReview` 监听器抛错隔离并告警。
- 展示层归一：`App.#normalizeText()` 仅在 `/symbol-unify` on 且服务可用时给出归一函数，经
  `FrameLoopOptions.normalize → buildFrame → buildTopRegion → pipelineContent → structure` 传入渲染管线；
  `structure.ts` 对正文段落（顶层、引用 / 列表内、表格单元格）应用替换，用户块与代码块跳过；
  `rows.ts` 行缓存键含归一开 / 关态（`n0` / `n1`），切换开关后历史行重算。off 或服务缺失时原文透传。
- 开局指南段：`injectGuide`（缺省 true）时 `main.ts` 经 `ctx.get("systemPrompt").section` 注册静态段
  `symbol-normalizer/guide`（order 4000、`interpolate: false`），内容由 `buildSymbolGuide(rules)` 生成
  （别名最多列 20 条、示例以行内代码包裹避免自触发）；stop 句柄随 `unbinds` 在卸载时注销；缺面 / 抛错
  只告警一次，`injectGuide: false` 不注册。
- 回合审查与注入：`main.ts` 的 TUI 本地旁路 `session/event` 订阅（不经 App 活跃会话过滤，与自动标题
  提交记账共用）按会话累积 `assistant/message` 正文，`turn/end` 结算（`/symbol-unify` off 时跳过）；
  命中后 `symbolRuntime.emitReview` 推 notice（App 只对活跃会话写本地 warn 提示），
  `feedback !== null`（`warnModel` 控制）时经 `followupAfterIdle` → `agents.get(sessionId).followup`
  注入结构化 user 消息（`id` / `role` / 文本块 / `source.kind: "symbol-normalizer"`）：先等宿主
  `Agent.whenIdle`（缺面或失败退回一拍宏任务），等空闲后复查开关再交付；取不到 agent、抛错或异步拒绝
  只告警一次，不抛回事件回调。`agents` 结构面在 `adapter/host-agents.ts` 补 `get` 与 followup 封装。
- 边界：不重写会话正文、不阻断回合；代码段与引用示例不参与审查；标点 / 间距只做指南引导；`status()`
  冷却记账随会话保留至进程结束（`clearSession` 供测试）。

## 5. 会话恢复与本地能力

- 启动恢复：`--resume <id>` / `-c` 经 `agents.resume({ resumeSessionId })`；恢复后由 `runtime/session-replay.ts` 逐条重放历史（读口链：live `Session.readEvents()` → `readSurface` → `readSession`），`thinking` 不还原、纯空白丢弃、`withTurnBoundaries` 补回合边界（live 事件为空或读取失败时回落持久化读取）。`-c` 与 `/session` 历史列表排除 `origin: "side"` 会话（`rewind` 保留；`--resume` 显式指定不受限）。
- 恢复回填链（`controller/restore.ts`）：模型按「日志 `model/selection` → 快照 model → 最近 `request/header` → 宿主实时默认」；模式按「日志末条 → 快照 → 宿主 `permissionPresets` 默认」（plan 为布尔，缺省 off）；策略按「日志 → 快照 → 宿主默认」。快照由 `runtime/session-state.ts` 在状态变化时写 `model` / `modes` / `policy`。
- 启动模型参数：`--provider` / `--model` / `--effort` 经 `runtime/lifecycle.ts` 的 `parseStartupArgs` 解析（两种写法、空值忽略、未知参数忽略）；`runtime/startup-model.ts` 的 `planStartupRoute` 并入初始路由（命令行 > 宿主 `agentDefaultModel`，`--model` 拆 provider / model / effort 三段），`main.ts` 在会话句柄就绪后同步 `planStartupSelection` + `Agent.model.select`（首请求即生效；恢复会话缺字段按记录选择补齐），`app.start()` 后由 `App.applyStartupModel`（`controller/command-actions.ts`）按模型目录校验、effort 未命中回退最低等级并回显状态行与 notice；组合不存在只告警并保留命令行路由。
- 显示开关（主题、状态列显隐、下半区、符号统一）落 `<会话目录>/tui-state.json`，400ms 合并写，切换会话与 `dispose` 前 flush。
- 退出链（`controller/lifecycle.ts` + `adapter/exit-guards.ts`）：`/quit` 与退出确认面板的「退出 dsh」走 `finishExit`（退出阶段清理空会话并上屏、5 秒超时保护、释放句柄与渲染器后 `exit(0)`）；`/cleanquit`（`/clean`）与退出确认面板的「清理并退出」在句柄释放后、渲染器关闭前删本会话目录；退出确认面板仅由 `Ctrl+C` 双击与 `Ctrl+D` 打开，`/quit` 与 `/cleanquit` 均直接执行对应退出流程、不弹面板；空会话清理的 live 集合取 `sessions.list()` 会话的 `id` / `header.id`（旧 `sessionId` 兜底）；`/restart` 写交接文件（`DSH_TUI_RESTART_FILE` 优先，兼容 `DSH_RESTART_FILE`）后以退出码 75 退出、跳过清理；无启动器声明交接文件时 `/restart` 只提示「重启不可用」不退出。初始句柄由 App 托管释放，`process.once("exit")` 仅作兜底并随卸载移除。未捕获异常 / 未处理拒绝：渲染器恢复终端后经 `writeFatalError` 直写 fd 2（绕过运行期 stderr 桥）并以 1 退出，异常文本为 `String(injected)`。
- `>` 走 `steer`、`<` 走 `followup` 排队、`!` 先把排队内容按序并入再打断并发送、`$` 本地 shell：`sh -c` 非交互、30 秒超时、单流 2 万字符截断、`guard.inspectCommand` 复查 fail-open；提交即回显 `$ <命令>`，`dispose` 后迟到回执丢弃；命令与输出写会话目录 `shell.log`（1 MiB 轮转为 `.1`），notice 给路径与行区间，模型经 `c_log` 工具按来源读取。
- `/init` 按当前会话 cwd 判 `AGENTS.md` 是否存在，直接发送初始化指令并回显 `/init`；`/provider <名>` 与 `/effort <等级>` 按目录校验后只改对应字段。

## 6. 装配与降级

- 入口 `inject = ["agents", "cmdlineArgs", "sessionTitle", "llm"]`；`agents.create` 与 `agents.resume` 前用 `withAgentFactory` 有界等宿主 `dsh-agent-loop` 注册工厂（仅对 `no agent factory` 重试 50ms × 至 3000ms）；`-c` 取最近会话先等 `sessionQuery` / `cPath` 并发装载（3 秒），再按同目录 + 持久化 + 非活跃 + 非 `origin: "side"` + 编辑时间取最新（`cPath` 回落条目带 `dir` 时由 `isSideSessionDir` best-effort 读会话日志首行判 side，读不出保守保留）。
- 配置来源：**profile patch > 包内 `tui.config.json` > 内置默认**；`main.ts` 归一 `messageGutter` / 顶层 `theme` / 审批超时（`approval.timeoutMs` > `approvalTimeoutMs` > 60s）/ `frameIntervalMs`（缺省 100）/ `notify` / `session.autoCleanEmpty`（缺省 true）/ `symbolNormalizer`（六键，非法值回退缺省并告警），并向 App 注入 `cwd`、`initialHandle`、`jobs` 订阅、`settings` / `configEditor` 等服务惰读（`symbolNormalizer` 服务由本包 `ctx.provide` 提供、App 直读运行体）。`internal/update` 钩子按 rc.4 两参 waterfall 一律否决重建（不调 `next`），可热应用键（`theme`）就地生效，其余键提示需重启。
- bundle 声明（`TUI/cordis.patch.yml`）：插入本包条目与宿主 `tool-ask-user`（`@deepseek-ai/dsh-tool-ask-user`，提供模型侧 `ask_user_question`；宿主 `user-questions` 服务由 `dsh-base` 挂载，面板与应答链见第 2 节与 README「面板」）；停用 `dsh-base` 的 `session-title-llm`，由本包 `tui-title-cutoff` 独占会话标题 provider。
- herdr 面板桥接：`main.ts` 在 App 建成后创建 `createHerdrStatusReporter`（`config.herdr` 四项经归一后传入；握手缺省读 `process.env`，`AssembleOptions.env` 供测试隔离环境；`activeSessionId` 读 `app.state.activeSessionId`；初始会话显式 `onActiveSession` 一次，App 的 `onSessionChange` 回调转交后续切换）；未握手时返回空转对象，不订阅、不连 socket、不挂定时器。`assemble` 返回的 `dispose` 先解绑事件再调上报器 `dispose`（卸载路径异步 release）；`apply` 的 `process.once("exit")` 兜底在进程退出时调用 `assembly.dispose`，由上报器自持的 exit 监听同步 `releaseSync`，避免 `/quit` 绕过 cordis 卸载时残留面板 agent。
- 装配失败直写 stderr：宿主 boot 期会把 `ctx.logger` 的 warn 收进 `startupLogs`，成功启动时不输出，只写 logger 等于故障不可见。
- 所有宿主面一律 `ctx.get`（严格模式下读未 `inject` 的属性会抛错），缺面时降级告警一次。

## 7. 已知边界

1. 控制器 `src/app/index.ts` 约 2050 行：面板层、生命周期与退出链、会话恢复、会话切换与新建、命令动作组五块已搬出到 `controller/` 下五个模块；剩下的装配面（起停、按键与提交入口、`#runHostCommand`、各 deps 构造器等）仍在 `index.ts`。
2. 旧代适配层已于 2026-12-13 删除（`dsh.ts` 旧工厂与 10 个分面文件、4 份旧用例；`adapter/types.ts` 保留为纯类型桶）；`adapter/session-ui-state.ts` 是活代码，读写 `tui-state.json`。
3. 状态列接 Goal、Todo、Jobs、Agents、Task 五块与 Memory 块（C 级保持项）；Pin、Daemon、Group 三块因新代无对应服务面整块省略。Todo 与 Task 同取 `cFlow.status({ sessionId })`：Todo 列「当前节点 + 同父兄弟」，Task 列「根 → 当前节点」路径。
4. `c_log` 的四个来源按需读取：shell 依赖会话目录已落盘（会话尚未持久化时回明确失败），notice 依赖宿主读取面可用（缺失时回明确失败），`tui` / `runtime` 依赖 `main.ts` 注入的进程内缓冲（缺失时回明确失败；仅当前进程、重启清空）。
5. `localLog` 段与旧 `config.provider` / `config.model` / `config.reasoningEffort` 回落不承接（`shell.log` + `c_log` 与宿主 `agentDefaultModel` 基线替代）；`config-edit.ts` 的旧键类型表仅用于 `/config` 编辑校验，运行期不消费。
6. 符号规范由 TUI 自带（旧代 `symbol-normalizer` 并入）：`/symbol-unify` 开关同时控制展示层归一与回合审查 / 注入；展示层归一作用于正文段落（含引用 / 列表 / 表格；用户块与代码块跳过），不重写会话正文；标点 / 间距只做指南引导。审批倒计时沿用状态行 1s 节拍，不另设定时器。
7. 空会话清理的 live 集合判定在 rc.4 下有已知缺陷：`controller/lifecycle.ts` 读 `entry.sessionId`，而宿主 `sessions.list()` 返回的 Session 用 `id` / `header.id`，live 集合恒空，可能把 live 会话算进待删清单；对照 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.3 第 3 条，待修。
8. 词条与取舍的由来见 `docs/archived/2026-12-07-new-gen-batch7.md`（批次 7 追踪文档）与 `docs/archived/2026-12-16-tui-parity-repair.md`。
9. herdr 状态上报的 `turn/end{blocked}` 与 `turn/start` 沿用旧版不按会话过滤（只对压缩按当前根会话过滤；切换会话时由 `onActiveSession` 清一次 turn-blocked）；旧会话或子代理迟到的 turn 事件仍可能影响 turn 阻塞计数。根代理按 rc.4 `origin` / `delegationDepth` 判定，子代理状态不翻转面板。
