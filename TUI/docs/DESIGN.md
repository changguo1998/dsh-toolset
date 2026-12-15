# TUI 设计（新代）

> 职责：TUI 包的分层、单向数据流、各层契约与已知边界（新代重写后重写本文件；旧代设计见 `tmp/old-tui/TUI/docs/DESIGN.md`，只作历史对照）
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

- 直接订阅宿主事件（不经 `c-cascade`）：`session/event` 内的 turn、step、tool、assistant、user、title、goal、todo、sandbox、approval-policy、model-selection、agent-preset、compaction 等；另有 `agent/assistant-stream`、`agent/status`、`subagent/start`、`subagent/end`（即时刷新 Agents 块）、`goal/activation-changed`、`approval/request`、`user-questions/request`。
- `session/event` 按 `seq` 守卫：`seq <= lastSeq` 丢弃、非当前活跃会话丢弃、间隙接受不补缺。
- 审批面板以 `cBoundary` 观察者身份注册在 `approval` 时机，**只缓存历史上下文**；面板数据另从 `approval/request` 取；`cBoundary` 缺失时面板照常，只是少了历史上下文。
- 正文块身份目前按「固定 index + 工具调用后 +1」派生，未采用宿主 `chunk.index`，故同 step 内「正文 → 工具 → 正文」的第二段正文另起块。
- 状态行性能读数（TTFB / 解码速率）在 `adapter/host-events.ts` 采集：`step/start` 记起点、流帧首块与 `tool/call` / `tool/result` 内容累计估算 token、`assistant/message` 收尾归零，经 `performance` 归一事件送状态层；纯计算在 `adapter/perf.ts`，口径见 `TUI/README.md`。

## 3. 状态与绘制

- `AppState` 是**显示状态**（缓冲行、光标、滚动、焦点、面板、状态行取值），用完即弃、不落盘；宿主日志与持久化是另一层，两者不混。
- 绘制节律：`paint()` 标脏 + 同一 tick 合帧（microtask 冲刷），另有跨回合帧率上限；事件 burst 不逐事件重绘。
- 滚动位置用「段键 + 段内行」表达，段键失效回落「距底偏移」，故底部新增、窗口 resize、向上扩窗都不移动锚定内容。

## 4. 命令面

- 36 条本地界面命令（含 `cls` / `exit` / `thinking` / `usage` / `context` 五个别名）的目录在 `src/app/commands.ts`、分派在 `runtime/local-commands.ts`；命令目录是 `/help` 与补全的单一来源，**不登记**进 `cCommand`（2026-12-12 裁定，宿主命令表只读）。
- slash 行三段路由：本地目录 → 宿主命令表 → **fail-close**（未知命令只给提示，绝不把 slash 行当用户消息发给模型）。
- 本地命令与宿主同名时保留宿主命令（`c-command` 侧告警 `host-name-conflict`）。
- 补全候选来自命令目录：`cCommand.completions()` 投影（本仓插件登记）与宿主 `commands.list(undefined)` 全局视图（宿主原生命令 `/compact` / `/feedback` / `/goal`，不经 `cCommand`）按序合并，同名只留先到者；本地界面命令在两侧都优先；`@` 文件提及走宿主 `fileReferences`（60ms 去抖 + 在途取消），服务缺失即整特性关闭。

### 4.1 模型面工具 `c_log`

- 单个工具按来源读日志：`shell`（会话目录 `shell.log` 与 `.1` 轮转副本，`adapter/c-log.ts` 的 `parseShellLogBlocks`）与 `notice`（宿主会话事件里 `source.form='notice'` 的消息，`parseNoticeEvents` 去重后按时间取最近 N 条）。
- 登记走 `cTool.register`（`adapter/c-log-tool.ts`，`source: "TUI"`）；缺 `cTool` 只告警一次、不登记，TUI 其余功能不受影响。参数只有 `source` / `limit` / `since` 三项，非法值回明确失败回执，不抛错。
- notice 不直读 zstd 日志：读取链与历史面板同源（live `sessions.get` → `sessionQuery.readSession` → `readSurface`），因此本包仍无第三方运行时依赖。

## 5. 会话恢复与本地能力

- 启动恢复：`--resume <id>` / `-c` 经 `agents.resume({ resumeSessionId })`；恢复后由 `runtime/session-replay.ts` 逐条重放历史（读口链：live 内存事件 → `readSurface` → `readSession`），`thinking` 不还原、纯空白丢弃。
- 启动模型参数：`--provider` / `--model` / `--effort` 经 `runtime/lifecycle.ts` 的 `parseStartupArgs` 解析（两种写法、空值忽略、未知参数忽略）；`runtime/startup-model.ts` 的 `planStartupRoute` 并入初始路由（命令行 > 宿主 `agentDefaultModel`，`--model` 拆 provider / model / effort 三段），`main.ts` 在会话句柄就绪后同步 `planStartupSelection` + `Agent.model.select`（首请求即生效；恢复会话缺字段按记录选择补齐），`app.start()` 后由 `App.applyStartupModel`（`controller/command-actions.ts`）按模型目录校验、effort 未命中回退最低等级并回显状态行与 notice；组合不存在只告警并保留命令行路由。
- 显示开关（主题、状态列显隐、下半区、符号统一）落 `<会话目录>/tui-state.json`，400ms 合并写，切换会话与 `dispose` 前 flush。
- `>` 走 `steer`、`<` 走 `followup` 排队、`!` 打断并发送、`$` 本地 shell：`sh -c` 非交互、30 秒超时、单流 2 万字符截断、`guard.inspectCommand` 复查 fail-open；命令与输出写会话目录 `shell.log`（1 MiB 轮转为 `.1`），notice 给路径与行区间，模型经 `c_log` 工具按来源读取。

## 6. 装配与降级

- 入口 `inject = ["agents", "cmdlineArgs", "sessionTitle", "llm"]`；`agents.create` 与 `agents.resume` 前用 `withAgentFactory` 有界等宿主 `dsh-agent-loop` 注册工厂（仅对 `no agent factory` 重试 50ms × 至 3000ms）。
- bundle 声明（`TUI/cordis.patch.yml`）：插入本包条目与宿主 `tool-ask-user`（`@deepseek-ai/dsh-tool-ask-user`，提供模型侧 `ask_user_question`；宿主 `user-questions` 服务由 `dsh-base` 挂载，面板与应答链见第 2 节与 README「面板」）；停用 `dsh-base` 的 `session-title-llm`，由本包 `tui-title-cutoff` 独占会话标题 provider。
- 装配失败直写 stderr：宿主 boot 期会把 `ctx.logger` 的 warn 收进 `startupLogs`，成功启动时不输出，只写 logger 等于故障不可见。
- 所有宿主面一律 `ctx.get`（严格模式下读未 `inject` 的属性会抛错），缺面时降级告警一次。

## 7. 已知边界

1. 控制器 `src/app/index.ts` 约 1786 行：面板层、生命周期与退出链、会话恢复、会话切换与新建、命令动作组五块已搬出到 `controller/` 下五个模块；剩下的装配面（起停、按键与提交入口、`#runHostCommand`、各 deps 构造器等）仍在 `index.ts`。
2. 旧代适配层已于 2026-12-13 删除（`dsh.ts` 旧工厂与 10 个分面文件、4 份旧用例；`adapter/types.ts` 保留为纯类型桶）；`adapter/session-ui-state.ts` 是活代码，读写 `tui-state.json`。
3. 状态列接 Goal、Todo、Jobs、Agents、Task 五块与 Memory 块（C 级保持项）；Pin、Daemon、Group 三块因新代无对应服务面整块省略。Todo 与 Task 同取 `cFlow.status({ sessionId })`：Todo 列「当前节点 + 同父兄弟」，Task 列「根 → 当前节点」路径。
4. `c_log` 的两个来源按需读取：shell 依赖会话目录已落盘（会话尚未持久化时回明确失败），notice 依赖宿主读取面可用（缺失时回明确失败）。
5. 词条与取舍的由来见 `docs/archived/2026-12-07-new-gen-batch7.md`（批次 7 追踪文档）。
