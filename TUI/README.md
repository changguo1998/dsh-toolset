# @dsh-toolset/tui

## 定位

DSH（DeepSeek Harness）进程内集成终端界面包，按批次 7 的 7a / 7b / 7c 三段重建，后续按旧代对照与各条目补齐到当前形态。

## 怎么起

本包是 cordis 插件（导出 `name` / `inject` / `apply`），不声明 `bin`；由宿主加载后接管终端：

```sh
dsh --profile <profile>            # profile 里已挂载本包条目
dsh --profile <profile> --resume <会话 id>   # 启动即恢复指定会话
dsh --profile <profile> -c                   # 启动即加载最近会话
dsh --profile <profile> --model <provider>/<model>:high   # 启动即切模型与思考等级
```

宿主能力一律经 `ctx.get(名字)` 读取（`agents` / `cmdlineArgs` / `cBoundary` / `sessionQuery` /
`cCommand` / `commands` / `fileReferences` 等），本包不 import 任何 `@deepseek-ai/*`、`@dsh-toolset/*` 包。

## 参数

插件 config（profile patch 的 `config` 段）与启动参数同义，命令行优先；模型三项（`--provider` / `--model` / `--effort`）只有启动参数，基线取宿主 `agent-default-model`：

| 编号 | 参数                                                              | 说明                                                                                                                                                                                         |
| ---- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `--resume <id>` / `config.resume`                                 | 恢复指定会话；失败告警后改为新建                                                                                                                                                             |
| 2    | `-c` / `--continue` / `config.continueLatest`                     | 取 `sessionQuery.listSessions()` 同目录最新一条恢复（排除 `origin: "side"`，`rewind` 保留；读不出回落 `cPath.listSessions`，回落时 best-effort 读会话日志首行判 side）；拿不到列表时改为新建 |
| 3    | `--provider <名>`                                                 | 启动时只改 provider（保留当前 model / effort）                                                                                                                                               |
| 4    | `--model <provider>/<model>[:<effort>]` 或裸 `<model>[:<effort>]` | 启动时改模型；带 provider 段同时改 provider；裸 model 用当前 provider；`:effort` 后缀同时设思考等级                                                                                          |
| 5    | `--effort <等级>`                                                 | 启动时设思考等级；未命中回退该模型最低等级                                                                                                                                                   |
| 6    | `config.cwd`                                                      | 新建会话、`/new`、`/init` 与状态行共用的 cwd（缺省 `process.cwd()`）                                                                                                                         |
| 7    | `config.approval.timeoutMs` / `config.approvalTimeoutMs`          | 审批超时（缺省 60s；`approval.timeoutMs` > 顶层 `approvalTimeoutMs` > 60s；面板内按任意键后不再超时）                                                                                        |
| 8    | `config.frameIntervalMs`                                          | 跨帧帧率上限（ms；0 = 不限立即出帧，缺省 100 ≈ 10Hz）                                                                                                                                        |
| 9    | `config.theme`                                                    | 启动初始主题（`dark` / `light`，优先于 `colorschema.active`；非法回落 `dark`）                                                                                                               |
| 10   | `config.messageGutter`                                            | 对话左右交错留白列数（0..20，缺省 4；非法回退默认并告警）                                                                                                                                    |

模型路由只取宿主 `agent-default-model` 基线与上述启动参数，不读取旧式 `config.provider` / `config.model` / `config.reasoningEffort` 回落（裁定 17C）。

启动模型参数口径：

1. 写法：`--flag value` 与 `--flag=value` 均可；缺值、空值、以 `-` 开头的值忽略；重复项取最后一个；未知参数忽略；`--resume` 优先于 `-c`。
2. 优先级：命令行 > 宿主默认模型（profile 的 `agent-default-model`）；三项在会话创建 / 恢复前并入初始路由（`agentOptions`），句柄就绪后同步写入宿主 `Agent.model.select`，**首个请求即生效**；恢复会话缺的字段按记录选择补齐。
3. 启动后校验：按宿主模型目录校验——`--model` 拆分失败或目录组合不存在 → 告警并保留命令行路由（不回退默认）；effort 未命中 → 回退该模型最低等级并告警；成功后状态行与提示回显 `current model -> <provider>/<model>[:<effort>]`。
4. 只有 `--provider` / `--effort` 且拿不到完整 provider / model 路由时：告警「启动参数未构成完整模型路由」或 `startup model: no current model route`，不猜。

## 配置（tui.config.json 与 profile patch）

配置三源，优先级 **profile patch > 包内 `TUI/tui.config.json` > 内置默认**（段内逐键浅合并，
见 `src/app/config.ts` 的 `mergeTuiConfig`）。profile patch 指 `cordis.patch.yml` 里 `- id: tui`
的 `config` 段；可覆盖 TUI 配置段（主题段在 patch 里叫 `colorschema`，文件名 `theme`），另加本插件运行项
（`resume` / `continueLatest` / `cwd` / `approvalTimeoutMs` / `frameIntervalMs` / `theme` / `messageGutter` / `herdr`，见上表与下一节）。
旧 `localLog` 段与旧模型回落键已移除（裁定 16C/17C）；`/config` 仍为兼容保留旧键类型表，但运行期不消费。

配置热更新（`internal/update` 钩子，`src/app/config-hot-update.ts`）：**一律不重建 fiber**，避免连带退出会话；
`theme` 改动就地切换主题，其余键保留会话并提示「需重启 dsh 才生效」；比较基准取已接受值，连续切回启动值也能正确应用。

`TUI/tui.config.json` 是随包发布的中性默认值（不含任何机器路径），可覆盖的段与键：

| 编号 | 段 / 键                         | 说明                                                                                                     |
| ---- | ------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 1    | `theme.active`                  | 启动默认主题（`dark` / `light`，非法回落 `dark`；顶层 `config.theme` 优先）                              |
| 2    | `theme.paletteDir`              | 调色板目录；`""` 显式禁用文件查找，直接用内置兜底快照                                                    |
| 3    | `theme.palettes.<id>`           | 内联调色板覆盖（优先级：内联 > `paletteDir` 文件 > 内置快照，逐字段回退）                                |
| 4    | `notify.enabled`                | 声音提醒总开关（缺省开启；任务结束一声；审批 / 问答需交互一声，超阈值后每秒催）                          |
| 5    | `notify.idleThresholdMs`        | 需交互后开始催的阈值（ms，最小 1000，缺省 8000）                                                         |
| 6    | `layout.footerHeight`           | 底部两行绝对行数（输入区 + 提示行）；缺省按终端高 1/5、上限 4                                            |
| 7    | `layout.activityHeightDivisor`  | 回合区高 = `contentTopH / divisor`（缺省 2 ≈ 1/2）                                                       |
| 8    | `layout.activityTopRow`         | 回合区分隔行锚定（`"half"` 或绝对行号；配置后替代比例分配）                                              |
| 9    | `layout.activityPlacement`      | 回合区排列（`auto` 黄金比自动 / `vertical` / `horizontal`）                                              |
| 10   | `layout.statusColumnDivisor`    | 状态列宽 = `cols / divisor`（缺省 3 ≈ 1/3，最低 20 列）                                                  |
| 11   | `session.autoCleanEmpty`        | 自动清理空会话（缺省开启；启动 / 切换 / 优雅退出时清理，判据：已持久化 + 非 live + 非当前 + 无用户消息） |
| 12   | `approval.timeoutMs`            | 审批超时（ms，≥ 1000；优先级见参数表第 7 行；到点按拒绝裁定）                                            |
| 13   | `symbolNormalizer.recommended`  | 追加推荐字符（内置 39 个之外的治理区放行符；非字符串项忽略并告警）                                       |
| 14   | `symbolNormalizer.aliases`      | 追加 / 覆盖别名映射（键非空、值须字符串；空串值表示删除该符号；非法项忽略并告警）                        |
| 15   | `symbolNormalizer.warnModel`    | 回合审查是否向模型发反馈提醒（缺省 `true`；`false` = 只提示人、不提醒模型）                              |
| 16   | `symbolNormalizer.injectGuide`  | 是否经宿主 `systemPrompt.section` 注册会话开局指南段（缺省 `true`）                                      |
| 17   | `symbolNormalizer.cooldownMs`   | 同符号冷却时间窗（ms，缺省 `600000` = 10 分钟；`0` 关闭时间维度）                                        |
| 18   | `symbolNormalizer.cooldownRuns` | 同符号冷却 run 次数（缺省 `3`；`0` 关闭次数维度；时间与次数任一未过期即冷却）                            |

`symbolNormalizer` 段（旧代 symbol-normalizer 插件配置迁入，六个键均可选）同样按「profile patch > 包内
`tui.config.json` > 内置默认」段内浅合并；非法值回退缺省并在启动时告警一次；改动需重启 dsh 生效
（热更新只提示需重启）。语义与边界见「符号规范」节。

调色板解析见 `src/renderer/theme-config.ts`：色值须 `#RRGGBB`、ansi/bright 须 8 项，
非法字段告警后逐级回退，不抛错。

`/settings`（只读，`ns：value` 每行，secret 脱敏）与 `/config [list|show <id>|set <id> <key>=<value>|unset <id> <key>]`
（经宿主 `configEditor.edit` 写配置 patch：一般写 profile patch，条目被 home patch 覆盖时写 home patch；失败 / 无服务只提示）分属两个命令面；`/config` 写入后由宿主 HMR
触发 `internal/update`，按上述热更新口径处理。

## herdr 面板状态显示（旧版 herdr-integration）

TUI 同时承担旧版 `herdr-integration` 的面板桥：dsh 在 herdr 面板内运行时，向当前 herdr pane 上报 agent 状态与会话引用，供 herdr 面板显示 working / blocked / idle。**只有握手环境变量齐全才启用**，否则整段空转（不订阅事件、不连 socket、不挂定时器）：

| 编号 | 环境变量            | 作用                         |
| ---- | ------------------- | ---------------------------- |
| 1    | `HERDR_ENV`         | 必须为 `1`                   |
| 2    | `HERDR_SOCKET_PATH` | herdr unix socket 路径，非空 |
| 3    | `HERDR_PANE_ID`     | 当前 pane id，非空           |

能力与旧版对齐：

1. **状态上报**：订阅 `agent/status`，按根 agent（`ctx.agents.list()` 中排除 `session.header.origin === "subagent"` 与 `delegationDepth > 0` 的会话；`side` / `rewind` 子会话与普通会话均算根；兼容旧宿主 `roots()`）的实时状态推导并上报 `working` / `blocked` / `idle`；启动时同步既有根 agent 并强制上报一次；同状态 + 同 message 不重复发送。
2. **blocked 事件桥**：三类来源各自计数，任一 pending 即上报 `blocked`，全部解除才回落：

| 编号 | 来源                     | 触发                                                               | message                |
| ---- | ------------------------ | ------------------------------------------------------------------ | ---------------------- |
| 1    | `approval/request`       | 审批请求 pending                                                   | `waiting for approval` |
| 2    | `user-questions/request` | ask_user_question 提问 pending                                     | `waiting for user`     |
| 3    | `session/event`          | `turn/end` 且 `reason` 为 `blocked`（字符串或 `{kind:'blocked'}`） | `waiting for input`    |

前两者以观察者身份包住 TUI 自己的应答者调用（begin → await 面板应答 → finally 解除），不认领请求、不影响裁决；第三类由下一次 `turn/start` 解除。三类来源都带各自的 message。
3. **压缩期工作中**：`compaction/start` 到配对 `compaction/end` 之间上报 `working`（message `compacting context`）；只认当前根会话的压缩，`end` 带 `error` 也照常回落，blocked 优先级不变。
4. **会话上报与切换**：启动、`--resume`、`/session`、`/continue`、`/new` 与在册 `/fork` 采纳时即时发 `pane.report_agent_session`（首次带 `session_start_source: "startup"`，之后省略）；切换时清掉上一会话遗留的 turn 阻塞与在途压缩，并按当前根列表重算活跃状态；只认 TUI 当前活跃会话，旧会话迟到的事件不会把会话引用切回。
5. **退出释放**：进程 `exit` 时同步子进程尽力发 `pane.release_agent`；插件卸载 / HMR 走异步 `release`，保证面板不残留本 agent。
6. **协议与自愈**：三个 method（`pane.report_agent_session` / `pane.report_agent` / `pane.release_agent`）走换行分隔 JSON 的短连接；`seq` 逐条取 `max(上一条 + 1, Date.now() * 1000)`；首档等响应超时 `attemptTimeoutMs`（缺省 500ms）失败后立即补发一次（上限 1500ms）；状态串行排队、同刻多条只留最新；按 `refreshIntervalMs`（缺省 20s）周期原样重发以夺回 herdr 侧丢失的 pane 归属。

配置（`- id: tui` 下 `config.herdr`，四项均可选；仅需覆盖缺省时写）：

```yaml
- id: tui
  name: "@dsh-toolset/tui"
  config:
    herdr:
      source: dsh # 面板来源标识（默认 dsh；不得以 herdr: 开头，该前缀为 herdr 保留）
      agent: dsh # agent 标识（默认 dsh）
      attemptTimeoutMs: 500 # 首档发送等待响应超时 ms（默认 500）
      refreshIntervalMs: 20000 # 周期补发间隔 ms（默认 20000；0 关闭）
```

非法配置值（空串、`herdr:` 前缀、非正数、负数 / 非有限数）在握手启用时告警一次并回退缺省；四项均不在 `tui.config.json` 中，只读 profile patch。

边界：

1. 只跟踪根 agent：子 agent（`origin: "subagent"` 或 `delegationDepth > 0`，含 subagent / jobs）的状态不翻转面板展示；子会话压缩被忽略；`side` / `rewind` 作为当前活跃会话时可正常跟踪。
2. 观察者而非应答者：不认领 `approval/request` / `user-questions/request`，不改变 TUI 面板的裁定结果。
3. 单 pane、无跨进程同步、无长连接：状态只报给握手得到的 `HERDR_PANE_ID`；多个 dsh 进程 / 多个 pane 各自独立上报。
4. 协议按 herdr 0.9.5（protocol 22）schema 核对，三个 method 与旧版一致；不启用 `resume_argv`、`pane.report_metadata`、`pane.clear_agent_authority` 等旧版未用字段 / method，也不上报 `done` 状态。
5. 旧版要求把 `herdr-integration` bundle 排在 TUI 之前；并入 TUI 后不再有 bundle 顺序要求。

## 命令面

命令目录分两层：宿主侧是 `c-command` 包的服务面 `cCommand`（`ctx.get("cCommand")`），本包**只读**
它的补全投影（`completions()` → `state.registryCommands`），用 `/help` 与补全候选的第二来源；
TUI 自己的界面命令目录在 `src/app/commands.ts`（单一来源），**不登记**进宿主命令表——与旧代同口径
（2026-12-12 裁定：避免与宿主同名命令撞车，也不把面板类命令暴露给其他前端）。真需要宿主处理的
形式按行转交（如 `/permission <预设>` → `commands.execute`）。slash 行的路由是三段：

1. 本地界面命令目录命中 → 本地执行；
2. 未命中 → 宿主命令表 `ctx.get("commands").execute(agent, line, [], signal)`（`c-command` 在 `apply`
   里 `attachToHost` 把登记的命令投影进这张表）；
3. 宿主侧也未解析（或命令服务不可用）→ **fail-close**：提示未知命令，输入区置失败色；
   该行**绝不**作为用户消息发给模型。

本地界面命令（共 40 条，其中 6 条为旧代别名；`/help` 与补全同源）：

| 编号 | 命令                                                                  | 说明                                                                                                                                                                                                                                                                                    |
| ---- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `/help`                                                               | 按键表 + 命令表（本地、`cCommand` 与宿主 `commands` 三源），进会话区                                                                                                                                                                                                                    |
| 2    | `/quit`                                                               | 统一收尾链（清理空会话 → 释放句柄 → 恢复终端）后以退出码 0 退出                                                                                                                                                                                                                         |
| 3    | `/settings`                                                           | 只读展示全部宿主设置项（`ns：value`，secret 脱敏）                                                                                                                                                                                                                                      |
| 4    | `/config [list\|show <id>\|set <id> <key>=<value>\|unset <id> <key>]` | 插件条目配置编辑（经宿主 `configEditor.edit` 写配置 patch：一般 profile patch，被 home patch 覆盖时写 home patch；值校验失败 / 服务缺失只提示）                                                                                                                                         |
| 5    | `/theme [dark\|light\|toggle]`                                        | 无参两主题互切；带参直切；非法参数只出用法提示                                                                                                                                                                                                                                          |
| 6    | `/clear`                                                              | 清空会话区（缓冲 + 节缓存），不动模型上下文                                                                                                                                                                                                                                             |
| 7    | `/collapse [on\|off]`                                                 | 回合区详略两态；无参整体切换（on = 各类条目压 1 行）；亦可按 `[类别] on\|off`                                                                                                                                                                                                           |
| 8    | `/verbose think\|tool\|step`                                          | 回合区输出档位：think 全量 / tool 去思考 / step 去思考且工具块压 1 行                                                                                                                                                                                                                   |
| 9    | `/verbose [think\|tool\|reply\|all] on\|off`                          | 按类别开合回合区显示（与档位共用同一套开关）                                                                                                                                                                                                                                            |
| 10   | `/model [spec]`                                                       | 无参打开三列模型面板（provider / model / effort）；带参直切（同 `/provider`/`/effort` 校验）                                                                                                                                                                                            |
| 11   | `/provider [名]`                                                      | 无参开面板并聚焦 provider 列；带参只改 provider（保留 model / effort，组合不存在告警不切）                                                                                                                                                                                              |
| 12   | `/effort [等级]`                                                      | 无参开面板并聚焦 effort 列；带参只改思考等级（未命中告警不切）                                                                                                                                                                                                                          |
| 13   | `/policy [ask\|never]`                                                | 无参打开审批策略两态面板（写宿主审批服务）；带参直写（`ask` 每次工具调用询问 / `never` 不弹审批面板，需审批的调用直接拒绝）                                                                                                                                                             |
| 14   | `/permission [预设名]`                                                | 无参打开权限预设面板；带参转发宿主 `/permission <名>`（宿主写路径）                                                                                                                                                                                                                     |
| 15   | `/session [clean]`                                                    | 历史会话面板（见「面板」）；`clean` 打开后直入空会话清理确认                                                                                                                                                                                                                            |
| 16   | `/new`                                                                | 新建会话（沿用 `config.cwd`；旧会话留在磁盘上，可经 `/session` 切回）                                                                                                                                                                                                                   |
| 17   | `/continue`                                                           | 切到当前目录最新会话（已是最新则不切换）                                                                                                                                                                                                                                                |
| 18   | `/stats`（别名 `/usage` `/context`）                                  | token 用量双口径：最近一次调用 + 本会话累计、上下文占用与缓存命中率                                                                                                                                                                                                                     |
| 19   | `/rename <标题>`                                                      | 重命名当前会话标题（写宿主 `sessionTitle`；标题栏由 `session/title` 事件刷新）                                                                                                                                                                                                          |
| 20   | `/fork`                                                               | 分叉当前会话为新会话（rc.4 路线 A：live 会话只读数据 → `sessionData.fork` → `agents.createFromData`，不切换活跃；错误码映射中文提示）。子句柄在切换 / 退出 / 卸载时释放；在册期间可经 `/session` 选中该子会话直接采纳切换（其余子句柄一并释放），外部 live 会话仍不可切；空会话不可分叉 |
| 21   | `/task [查询词]`                                                      | 任务树面板（`cFlow` 全部树：活跃树展开、已完成树与节点默认折叠；`空格` 展开/折叠、`Enter` 详情）                                                                                                                                                                                        |
| 22   | `/guard [查询词]`                                                     | 守卫面板（边界判别与观察者 / 静态约束 / 注入规则）                                                                                                                                                                                                                                      |
| 23   | `/agents [查询词]`                                                    | 编组面板（在线会话与别名；`Enter` 详情）                                                                                                                                                                                                                                                |
| 24   | `/memory [子命令]`                                                    | 无参打开记忆面板（`cMemory` 三级条目）；带参（`search` / `show` / `delete` 等）转发宿主 `/memory` 命令                                                                                                                                                                                  |
| 25   | `/files [关键词]`                                                     | 文件查询面板（宿主 `fileReferences`；`Enter` 展示路径）                                                                                                                                                                                                                                 |
| 26   | `/jobs`                                                               | 后台任务面板（宿主 `jobs`，订阅 `jobs.events` 即时刷新；`Enter` 取消选中任务）                                                                                                                                                                                                          |
| 27   | `/skills [关键词]`                                                    | 技能目录面板（宿主技能服务；`Enter` 查看正文）                                                                                                                                                                                                                                          |
| 28   | `/tools [关键词]`                                                     | 工具目录面板（rc.4 `tools.getAll(agent)` 列当前 Agent 可见工具、`Enter` 经 `tools.get(name, agent)` 看描述与参数）；PTC 根下只列 `run_code` 程序入口                                                                                                                                    |
| 29   | `/search <关键词>`                                                    | 网页搜索面板（宿主搜索服务；`Enter` 展示链接）                                                                                                                                                                                                                                          |
| 30   | `/copy`                                                               | 最后一条模型回复经 OSC52 写入系统剪贴板（编码前剥离 ANSI）                                                                                                                                                                                                                              |
| 31   | `/init`                                                               | 当前会话目录无 `AGENTS.md` 时直接发送初始化指令并回显 `/init`；已有则提示跳过                                                                                                                                                                                                           |
| 32   | `/symbol-unify [on\|off]`                                             | 符号统一开关（无参切换）；on 时展示层把正文变体归一为推荐符号并在回合末审查提醒；off 原样、不替换不提醒；服务不可用时原文透传并提示                                                                                                                                                     |
| 33   | `/detect-char-width`                                                  | 重测已知宽度覆盖码点并整帧重绘（需终端支持 CPR 应答）                                                                                                                                                                                                                                   |
| 34   | `/cleanquit`                                                          | 直接删本会话记录后退出（不可恢复），不弹确认面板                                                                                                                                                                                                                                        |
| 35   | `/clean`                                                              | 同 `/cleanquit`（旧代别名，同样直接清理并退出）                                                                                                                                                                                                                                         |
| 36   | `/restart`                                                            | 启动器声明交接文件时写当前会话 id 并以退出码 75 退出；未声明时只提示「重启不可用」不退出                                                                                                                                                                                                |
| 37   | `/cls`                                                                | 旧代别名：同 `/clear`（只在 TUI 内可用）                                                                                                                                                                                                                                                |
| 38   | `/exit`                                                               | 旧代别名：同 `/quit`                                                                                                                                                                                                                                                                    |
| 39   | `/thinking`                                                           | 旧代别名：同 `/effort`                                                                                                                                                                                                                                                                  |
| 40   | `/usage` `/context`                                                   | 旧代别名：同 `/stats`                                                                                                                                                                                                                                                                   |

`check`/`build` 通过后可用 `/help` 查看命令目录；`cCommand` 缺失时补全只留本地目录与宿主命令表投影，本地路由照常。

> `/tools` 经 `tools.getAll(agent)` / `tools.get(name, agent)` 读取当前 Agent 可见工具面；native 根下包含本仓经 `cTool` 登记的工具（非初始工具为短说明 + 宽松占位参数，初始工具为完整定义）。PTC 根（`tool-registry-ptc`）下服务只暴露 `run_code` 程序入口，程序内绑定工具不经服务读面，`/tools` 照实只列该入口。

退出链（沿用旧代 `exit-guards.ts` 口径）：`Ctrl+C` 首按清输入并提示、750ms 内再按打开
退出确认面板；`Ctrl+D` 仅在输入区为空且空闲时打开同一面板；面板选项为「取消 / 退出 dsh /
清理并退出 / 重启 dsh（仅启动器声明交接文件时出现）」。`/quit`（含 `/exit`）直接走「退出 dsh」流程，
`/cleanquit`（含 `/clean`）直接走「清理并退出」流程，两条命令都不弹面板。`session.autoCleanEmpty`
（缺省开启）在启动、会话切换与优雅退出时清理空会话（判据：已持久化 + 非 live + 非当前 + 无用户消息）；
退出时先清理空会话并把进度上屏（最长等 5 秒，超时提示后继续退出）。「清理并退出」先释放句柄再删本会话目录；
`/restart` 交接文件路径取 `DSH_TUI_RESTART_FILE`，兼容旧名 `DSH_RESTART_FILE`（新名优先）。
未捕获异常 / 未处理拒绝由渲染器恢复终端后以退出码 1 退出，异常文本绕过运行期 stderr 桥直写原始 stderr，确保闪退原因可见。

> 宿主 0.3.0-rc.4 已知缺陷：空会话清理的 live 集合判定读 `entry.sessionId`，与宿主 `sessions.list()` 返回的 `id` / `header.id` 不符，live 集合恒空，可能把 live 会话算进待删清单；对照 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.3 第 3 条，待修。

用法提示与参数决策都在 `commands.ts`（`/rename`、`/theme`、`/model` 等的纯函数决策），
`runtime/local-commands.ts` 只做副作用分派。

## 面板

面板都占回合区（渲染层保证），输入区与提示行总高不变。

- **问答面板**：接宿主 `user-questions/request` waterfall 应答链（插件入口注册、卸载注销），
  请求归一化为 `question` 事件驱动 `state.question`。`Tab` 切描述窗与选项窗、`↑/↓` 随焦点窗
  分派（滚题干 / 移项）、`PgUp/PgDn` 按焦点窗整页、数字键 `1-9` 直接标记第 n 项、空格标记、
  `Enter` 提交整批答案（还有下一题则切题）、`Esc` 拒绝该请求（宿主拿到失败结果）。
  高亮在「自定义回答」兜底项时可打印字符就地编辑，caret 由渲染层 `questionCaretFor` 定位。
  模型侧 `ask_user_question` 由本包 bundle 的 `cordis.patch.yml` 显式插入宿主
  `tool-ask-user`（`@deepseek-ai/dsh-tool-ask-user`）；宿主 `user-questions` 服务由 `dsh-base` 挂载。
  `time-context`（`@deepseek-ai/dsh-time-context`）同样由本包 bundle 显式插入，使用默认配置
  （每 10 分钟最多注入一次、进程时区），实时与历史统一折叠为一行 notice「时间上下文已更新」。
- **模型选择面板**（`/model` `/provider` `/effort`）：三列 provider / model / effort；`↑/↓` 移动、
  `←/→` 或 `Tab` 切列、空格预选、可打印字符与 `Backspace` 编辑当前列筛选词（effort 列不筛）、
  `Enter` 提交、`Esc` 两段（先清筛选词再关面板）。目录与推理等级来自宿主 `llm`
  （`listProviders` / `listModels` / `resolveModelInfo`），会话当前选择取 `Agent.model.current()`、
  回落 `agentDefaultModel`；提交走 `Agent.model.select({provider, model, reasoningEffort?})`，
  成功后回显状态行模型段与 notice。`llm` 未挂载或无模型时只告警一次，不开空面板。
  带参直切（`/model <spec>`、`/provider <名>`、`/effort <等级>`）走同一套目录校验：`/provider` 保留当前
  model / effort；`/effort` 校验等级（未命中告警）；目标组合不存在只告警不写选择。
- **状态选项面板**（`/policy` `/permission`）：单列选项；`↑/↓` 移动、空格预选、`Enter` 提交并关闭、
  `Esc` 取消。policy 当前值取 `approval/policy` 事件回读的状态字段，提交走宿主
  `ctx.get("approval").setPolicy(agent, policy)`：`ask` 每次工具调用询问，`never` 不弹审批面板，
  需审批的调用直接拒绝（宿主短路为 `rejected`，不是自动放行）；permission 目录取宿主
  `permissionPresets`，提交转发宿主 `/permission <预设名>`（写路径归宿主）。
- **历史会话面板**（`/session`）：列表 = 会话记录（编辑时间倒序，来自 `adapter/session-records.ts`；排除 `origin: "side"` 会话，`rewind` 保留）。
  `↑/↓` 移动、`Tab` 切范围（本目录 / 全部）、`Space` 标记、`a` 全选、`c` 清标记、`d`/`Delete`
  删除、`x` 清理空会话、`Enter` 切换（`agents.resume` 后回放历史行）、`Esc` 关闭。可删判据
  （已持久化 + 非 live + 非当前）与陈旧守卫都在状态层，迟到的回执按面板状态丢弃。
  `/new` 走 `agents.create`（沿用 `config.cwd`），`/continue` 取当前目录最新记录切换（恢复路径见
  `adapter/host-agents.ts`）；`/fork` 走 rc.4 路线 A：取活跃会话 live 数据的 `readonlyView()`，以最后事件 seq 为 `at`（空会话不可分叉）调 `sessionData.fork`，再 `agents.createFromData(..., { mode: "create" })` 建子 Agent，不自动切换；子句柄在切换 / 退出 / 卸载时释放；在册期间可经 `/session` 选中该子会话直接采纳切换（其余子句柄一并释放），外部进程持有的 live 会话仍提示不可切。
- **共享列表面板**（`/task` `/guard` `/agents` `/memory` `/files` `/jobs` `/skills` `/tools` `/search`）：
  一个面板组件按 kind 出标题与空态，数据面各自对应 `cFlow` / （`cBoundary` + `cConstrain` + `cGuide`） /
  宿主 `sessions` 与 `cSync` / `cMemory` / 宿主 `fileReferences` / 宿主 `jobs` / 宿主技能服务 /
  宿主工具服务（rc.4 `getAll(agent)` / `get(name, agent)`；PTC 根下只列 `run_code`）/ 宿主搜索服务；服务未挂载只提示一次、**不开空面板**。
  `↑/↓` 移行、`PgUp/PgDn` 整页、`Enter` 主操作（按命令分派：`/jobs` 取消任务、`/skills` `/tools` 取详情、
  `/search` 展示链接、其余展示详情或路径；行带 `blockedReason` 时先关面板再提示）、`空格` 切换多树面板
  （`/task`）的展开/折叠、`r` 手动重拉（所有支持刷新的列表）、`Esc` 关闭；命令参数作查询词。
  `/jobs` 另订阅宿主 `jobs.events`，作业状态变化即时刷新状态列与面板；`/memory` 带参时转发宿主
  `/memory` 命令，无参才开本地面板。

## 状态列

左侧状态列随状态行 1 秒节拍保鲜（Task / Todo、Jobs、Agents、Memory 各读一次快照，值变化才落状态），共六块：

| 编号 | 块     | 数据来源                                                                              |
| ---- | ------ | ------------------------------------------------------------------------------------- |
| 1    | Goal   | 会话事件里的 goal 子集 + `goal/activation-changed`（自动续轮开关）                    |
| 2    | Todo   | `cFlow.status({ sessionId })`：当前节点 + 同父兄弟（同层并列，当前节点标 `●`）        |
| 3    | Jobs   | 宿主 `jobs.list(caller)`                                                              |
| 4    | Agents | 宿主 `subagents.listDescendants(sessionId)` + `cSync.aliasList()`                     |
| 5    | Task   | 同一份回执的「根 → 当前节点」任务栈（纵向，末位 = 当前帧）                            |
| 6    | Memory | `cMemory.recall()` 的 C 级保持项（每 owner 一条；块头 `Memory`，条目带 `•` 与 owner） |

Pin / Daemon / Group 三块因本仓无服务面整块省略（见「缺面说明」）。Todo 标题的完成数 / 总数按这批同父兄弟算；Task 标题给未完成数 / 整树节点数，「整树完成」时保留末节点完成态、不出现空态。Memory 块空列表去块、读失败保留既有快照。宿主 `todo/write` 不再进状态列（事件与状态字段仍保留）。标题栏的靶子（任务目标 + 心跳）由 `cFlow.status` 的任务树与 `cPush.status().mode` 驱动：有目标且自动推进（心跳开）绿 / 有目标但暂停黄 / 无目标或读不到推进状态灰；flow-track 符号由同一份 `cFlow.status` 快照驱动；状态列隐藏时仍只跑这一路标题符号探针，不读其余状态列快照。时钟符号已与 c-push 解绑，保留位置且恒灰，定时能力另立 `docs/BACKLOG.md` 条目。

折叠按帧高自动分级：L0 不折叠、L1 隐藏已完成条目（Goal 留最近 1 条历史）、L2 只留进行中条目
（Goal 压成标题行）、L3 进行中条目也压 1 行（Task / Todo 的标题与条目同样只占 1 行并截断）。
`Ctrl+S` 两态：未聚焦则聚焦该列，已聚焦则收起（列宽归 0、面积并入会话区、焦点回会话区）；
聚焦态 `↑/↓` 与 `PgUp/PgDn` 滚该列。

## 补全

- 候选 = 本地命令目录 + `cCommand.completions()` 投影（启动同步一次，落在 `state.registryCommands`）；
  同名以本地目录优先，排序为「名更短（更贴近输入）优先、同长按字典序」。
- 键位：`Tab` 接受焦点候选（命令补尾随空格）、`↑`/`↓` 在候选间移动（不滚回合区）、`Esc` 只收起候选。
- 命令候选只在输入仍是首个命令 token 时出现；提示行文案随候选类别切换（`layout/hints.ts`）。
- `@` 文件提及：探测宿主 `ctx.get("fileReferences")`（`dsh-file-reference` 服务面，
  provider 为 `dsh-file-reference-local`）。挂载时按光标处活动 `@` token 取候选（60ms 去抖 +
  在途取消，迟到的回执按 token 丢弃），`Tab` 就地插入提及（目录保持 `@"dir/` 续开下一级）；
  未挂载时**整特性关闭**：`@` 按普通字符输入，不弹面板、不报错。

## 符号规范

旧代 `symbol-normalizer` 插件已于 2026-12-24 并入 TUI（决策 1c）：不新增包，符号规范由本包自带，
同时保留 `symbolNormalizer` 服务面供外部消费者读取。`/symbol-unify` 开关实际生效：

1. 符号表：内置 39 个推荐符号（与 `dev/standard/rules.mjs` 的 `SYMBOLS`、`AGENTS.md` 符号规范同源）
   与旧代默认别名表（97 条，含 `AGENTS.md` 固定映射）；配置可用 `recommended` / `aliases` 扩展或覆盖；
   治理区外的文字、标点、零宽字符与正文内容性排版字符天然放行。
2. 展示层归一：`/symbol-unify` on 且服务可用时，App 把 `normalize` 传入渲染管线；正文段落
   （含引用 / 列表 / 表格内文本）的变体替换为推荐符号，用户块与代码块保持原文；off 或服务缺失时
   原文透传。归一不修改会话记录与本地缓冲，只影响展示；开关切换后历史行重新计算（行缓存键含开关态）。
3. 开局指南段：`injectGuide`（缺省 true）时经宿主 `systemPrompt.section` 注册静态段
   `symbol-normalizer/guide`（order 4000、`interpolate: false`）；内容由配置生成（推荐清单、
   变体映射最多列 20 条、标点与间距要求、代码段豁免说明），随本包卸载注销；`injectGuide: false`
   不注册，`systemPrompt` 不可用时只告警一次。
4. 回合审查与反馈：按会话累积整回合助手正文（`assistant/message`），在 `turn/end` 结算；围栏与
   内联代码内的符号引用示例豁免；emoji 起源变体要求更换（空串别名要求删除）、普通变体只报计数、
   白名单外符号列入警示。逐符号冷却按会话进程内记账（`cooldownMs` 缺省 10 分钟 / `cooldownRuns`
   缺省 3，双维度任一未过期即冷却，`0` 关闭对应维度）；命中合并为一条本地 warn 提示（仅活跃会话）
   与一条 `[符号规范]` 模型反馈（`warnModel: false` 只提示人）。反馈经
   `agents.get(sessionId).followup` 延后一拍注入结构化 user 消息（`source.kind` 为
   `symbol-normalizer`；先等宿主 `Agent.whenIdle`，缺面或失败退回一拍宏任务，避开 `turn/end`
   收尾竞态）；`/symbol-unify` off 时审查与注入一并跳过。
5. 服务面：本包经 `ctx.provide("symbolNormalizer", …)` 提供 `normalize(text)`（返回
   `{ text, replacedCount, remaps, emojiRemaps, unrecommended }`）、`onReview(listener)`（订阅
   `{ sessionId, notice, feedback }` 事件，返回注销函数）与 `status()`（返回 `recommended` /
   `aliases` / `warnModel` / `cooldownMs` / `cooldownRuns` / `sessions`）；外部经
   `ctx.get("symbolNormalizer")` 读取。
6. 边界：不重写会话正文、不阻断回合；标点与间距只做指南引导，不替换不审查；代码块不参与展示归一
   与审查；`/symbol-unify` off 时展示层、提示与模型反馈全部停用。

## 当前能力

- 界面：起界面（备用屏 + raw mode）、输入编辑与提交、流式上屏、工具行、审批面板、状态行、
  标题栏（预设段 / 环境与行为符号组 / 工作流符号组 / 会话别名 / 标题；见下「标题栏」）、
  按键提示行（随状态切换，恒 1 至 2 行）、左侧状态列
  （Goal / Todo / Jobs / Agents / Task / Memory 六块，另带 `Ctrl+S` 两态与折叠四级；Pin / Daemon /
  Group 三块因无服务面整块省略）、问答 / 模型选择 / 状态选项 / 历史会话 / 共享列表五类面板。
- 列表族：`/task` `/guard` `/agents` `/memory` `/files` `/jobs` `/skills` `/tools` `/search` 打开共享列表面板，
  数据面缺哪一块就只提示不开面板；面板打开期间按 2 秒间隔保鲜重拉（面板关了定时器自行退场）；
  `/task` 列全部树（活跃树展开、已完成树与节点默认折叠，`空格` 切换），`/files` 与 `@` 提及
  共用宿主 `fileReferences`；`/task` 保鲜重拉保留用户已有的折叠 / 展开选择，仅新出现的行采用默认折叠。
- 历史会话：`/session` 面板（切换 / 删除 / 批量标记 / 清理空会话）、`/new` 新建、`/continue`
  切最新、`/fork` 分叉；前三条走宿主 `agents.create` / `agents.resume`，`/fork` 走 `sessionData.fork` + `agents.createFromData`（不切活跃；`/session` 可直接采纳在册子句柄切换；其余子句柄随切换 / 退出 / 卸载释放）；历史列表与 `-c` 均排除 `origin: "side"` 会话（`rewind` 保留；`--resume <id>` 显式指定不受限）；
  切换后从会话记录回放历史行（`withTurnBoundaries` 补回合边界，live 事件为空或读取失败时回落持久化读取）。
  启动即恢复（`-c` / `--resume`）同样在首帧后把既有消息与工具记录逐条重放到会话区
  （thinking 不还原、整条纯空白丢弃；读取失败只给 warn 提示，不阻塞启动）；恢复回填链为
  「日志 `model/selection` → 快照 model → 最近 `request/header` → 宿主实时默认」，模式与策略同理
  按「日志末条 → 快照 → 宿主 `permissionPresets` 默认」补齐。
- 事件：`session/event` 归一化覆盖 turn（`turn/start` / `turn/end` 收尾原因与通知）/ step / tool
  （`tool/call` 配对、`tool/result` 按 `callId` 匹配）/ assistant（`assistant/attempt`、`assistant/message`
  结算与 `finalize`、被打断标记）/ user（`user/message`、`agent/inbox/spliced`、`notice` 形态去重、
  `inbox-claim`）/ session-title / goal / todo / plan / sandbox / permission / approval-policy /
  agent-preset / model-selection / compaction（`compaction/summary` 摘要、`compaction/prune` 携带
  `seqs` 按事件号遮蔽打灰）/ feedback / schedule / tool-ptc 派发 / rule-injection / retry；另有
  `command`（run/done 配对）、`hook`（invoked/result 含 exitCode）、`workflow`、`code-dispatch`、
  `jobs-changed`、`agents-changed`、`subagent`、`subagent-activity`；注入白名单含 `c-push` / `c-memory`
  等来源；全部交付携带宿主 `seq`；总线侧另接 `subagent/start` 与 `subagent/end`（即时刷新 Agents 块）、
  `agent/assistant-stream`（流式增量与状态行性能读数）、`agent/status`、`goal/activation-changed`、
  `approval/request` 与 `user-questions/request`（两条 waterfall 应答链）。`rule-injection` 落一条
  notice，`time-context` 注入（`source.kind === "time-context"`）实时与历史同口径折叠为一行 notice
  「时间上下文已更新」（不露 `<system-reminder>` 外框、不占用户块），`inbox-claim` 更新排队块认领。交付入口丢弃跨来源的整段纯空白分片（保留同来源内部空白），
  turn 结束时对剔除的非打印控制字符告警一次并清零计数。
- 服务面：标题栏 plan 段位、靶子与 flow-track、状态列 Todo / Task 经 `ctx.get("cFlow")` 的
  `status({ sessionId })` 惰读（未挂载按灰）；靶子另读 `ctx.get("cPush").status().mode`（未挂载或抛错按灰）；
  时钟符号不再读 c-push；命令目录与补全经 `ctx.get("cCommand")`；slash 行派发经
  `ctx.get("commands")`；`@` 提及经 `ctx.get("fileReferences")`；模型面板经 `ctx.get("llm")` 与
  `agentDefaultModel`；`/policy` 写 `ctx.get("approval")`；`/permission` 读
  `ctx.get("permissionPresets")`；`/settings` 读 `ctx.get("settings")`、`/config` 写
  `ctx.get("configEditor")`；`symbolNormalizer` 由本包 `ctx.provide` 提供（`normalize` / `onReview` /
  `status`，供 `/symbol-unify`、渲染管线与外部消费者使用），审查反馈经
  `ctx.get("agents").get(sessionId).followup` 注入、指南段经 `ctx.get("systemPrompt").section`
  注册；列表族与状态列另读
  `cBoundary` / `cConstrain` / `cGuide` / `cMemory` / `cSync` / `jobs`（含 `jobs.events` 订阅）/
  `skills` / `tools` / `web` / `subagents` / `sessions` / `sessionQuery`（缺面即整块省略或只提示）；
  `$` 模式复查读 `ctx.get("guard")`（缺面 fail-open 并告警一次）。
- 键位：可打印字符、Backspace、Delete、←/→ 编辑输入；`Home`/`End` 无焦点时到本行首尾；
  `↑`/`↓` 优先移补全候选，无焦点时输入区按行移光标；有区域焦点时 `↑`/`↓` 滚该区一行、
  `PgUp`/`PgDn` 整页（会话区按回合、回合区按 step；无焦点时跳输入行首尾）、`Home`/`End` 翻到
  最旧与最新（回合区 Home 到顶）；`Ctrl+↑`/`Ctrl+↓` 半屏滚动；`Tab` 只接受补全候选（不再循环焦点）；
  `Ctrl+E`/`Ctrl+T`/`Ctrl+S` 聚焦会话区 / 回合区 / 状态列（状态列再按收起，其余再按由 App 收起）；
  `Enter` 提交、`Ctrl+J` 换行；`Ctrl+P`/`Ctrl+N` 输入历史（面板焦点下不接管）；
  `Ctrl+L` 全帧重绘；`Ctrl+D` 空闲且输入为空时打开退出确认面板；`Ctrl+C` 连按两次（750ms 内）打开退出确认面板；
  `Esc` 关面板 / 收起补全候选，空输入且有焦点时退出焦点（不打断运行、不丢正文）；光标在输入开头时
  `Backspace` 回退模式到 `>`；`<` / `!` / `$` / `/` 在光标位于开头时切模式。审批面板：`1`/`y` 允许、
  `2`/`n` 拒绝、`←`/`→` 切焦点、`Tab` 切窗、`↑`/`↓` 滚描述窗、`Esc` 取消、`Enter` 提交当前焦点；
  面板态按键整键被面板接管（不落入输入区），`/help` 的键位段与上述绑定同源。
- 提交：非 slash 输入按输入模式分流（`<` followup / `>` steer（默认） / `!` 打断并发送 /
  `$` 本地 shell）：
  空闲时作为一轮消息 `followup` 直发；运行中 `>` 走宿主 `steer`（next-step，step 边界认领）、
  `<` 走宿主 `followup`（next-turn，回合开始认领），两者都在会话区登记**排队块**（已投递、未被
  认领的文本；用户块右缘竖线按 `followup` 灰 / `steer` 黄着色）。宿主无 `steer` 时降级
  `followup`、排队块按实际通道记并提示一次；`!` 忙时先把已排队文本按原顺序并入待发内容，再
  `agent.cancel({kind:'user'})` 并整条直发。
  输入区光标在开头时按 `<` / `!` / `$` 切模式（提交后回落默认 `>`）；slash 行走命令面（不发模型）。
- `$` 本地 shell：本地子进程（`sh -c`）执行，不经模型、不进模型上下文；缺省 30 秒超时
  （先 SIGTERM 后 SIGKILL）、单流输出 2 万字符截断。提交后先回显 `$ <命令>`，再异步执行；
  `dispose` 后迟到的回执不再上屏、不落文件。执行前若 `ctx.get("guard")` 有
  `inspectCommand` 就复查一次：命中即不执行（回执上屏），服务缺失或抛错则 fail-open 放行并告警
  一次。命令与输出以 `kind="shell"` 行上屏，同时写入**当前会话目录**下的 `shell.log`
  （每条命令一段，带时间戳与退出码；文件超 1 MiB 轮转为 `shell.log.1`），notice 给出文件路径与
  本次行区间；模型经 `c_log` 工具按来源读取（见「模型面工具」）。
- 标题栏：段序为「预设段 → 环境 / 行为符号组 → `•` → 工作流符号组 → 会话别名 `@别名` → 标题」。
  环境组：沙箱、审批策略、符号统一、声音提醒、任务靶子（目标 + 心跳，始终显示）、定时（待接定时条目，当前恒灰）、
  Agent Teams；工作流组：plan 段位、flow-track（服务未读到则整项省略）。`cSync.aliasList` 有该会话
  条目才显示 `@别名`。窄宽让位顺序：预设段 → 别名段 → 整组符号 → 标题截断。
- 状态行：时间（`HH:MM`，与旧代一致只到分钟）、当前目录（家目录缩成 `~`）、git 摘要
  （`分支 ↑领先 ↓落后 +未暂存新增 ~未暂存修改 -未暂存删除`，计数 0 省略，非仓库给 `—`）、
  模型段与 `ctx` / `cache` / 速率段。
  时间、目录、git 与别名随 1 秒节拍刷新（git 与别名读取单飞，未回不叠发）；速率段为最近一步的
  实时性能读数（不带 `ttfb` 标签）：首块到达后显示首字节延时（首块时刻 − 本步 `step/start` 起点，
  近似口径；<1s 用 ms、≥1s 用 s 保留 1 位小数）与解码速率 `t/s`（1s 窗口采样：上一采样以来的
  估算 token 增量 ÷ 时间增量，内容含正文 / 思考 / 工具调用参数与结果；首投速率记 0，≥100 取整、
  否则 1 位小数）；投递按 1s 节流，该步收尾归零为 `0ms 0 t/s`，极窄宽时该段先让位。
- 用量：状态行 `ctx` 段 = 最近一次调用 `input + cacheRead`（占比分母取宿主
  `llm.resolveModelInfo(provider, model).context.contextWindow`，未知时只显绝对量），
  `cache` 段 = 该次调用的缓存命中率；`/stats` 并列本会话累计（会话切换清零）。
- 会话状态快照：TUI 本地开关（主题 / 状态列显隐 / 下半区显隐 / 符号统一）与该会话的模型 / 模式 /
  审批策略快照按会话落 `<会话目录>/tui-state.json`（400ms 合并写，切换会话与 dispose 前 flush），
  启动与切换时回填。
- 缺面说明：状态列的 Pin / Daemon / Group 三块在本仓暂无服务面，**数据面暂缺，整块省略**；符号规范由
  本包自带，不依赖外部规则包；`systemPrompt` 缺面时指南段不注册并告警一次，`agents.get` 缺面时模型
  反馈注入跳过并告警一次，展示层归一与提示照常。

按裁定不做：状态列 Pin / Daemon / Group 三块的数据面（本仓暂无服务面，整块省略）。

## 模型面工具（`c_log`）

本包向模型面提供一个工具 `c_log`，经 `cTool.register` 登记（catalog + 揭示由 c-tool 管；缺 `cTool` 只告警一次、不登记）。

| 编号 | 来源      | 数据                 | 说明                                                                                            |
| ---- | --------- | -------------------- | ----------------------------------------------------------------------------------------------- |
| 1    | `shell`   | 会话目录 `shell.log` | `$` 模式的命令与输出，含轮转副本 `.1`；每条记录带起止时间戳与退出摘要                           |
| 2    | `notice`  | 宿主会话事件         | `source.form='notice'` 的消息原文（subagent 收尾 / 后台任务 / 模型切换等一次性事件交代）        |
| 3    | `tui`     | 进程内内存缓冲       | TUI 本地提示（`#notice` / `#noticeLines`：操作回执、`/help`、配置告警等）；仅当前进程，重启清空 |
| 4    | `runtime` | 进程内内存缓冲       | 运行期 stderr 桥接的宿主或插件外部日志行；仅当前进程，重启清空                                  |

参数：`source` 必填（`shell` / `notice` / `tui` / `runtime`），`limit` 缺省 20 上限 200，`since` 为 ISO 8601 或 epoch 毫秒（只取该时刻之后）。
读取面：shell 走 `session-paths.ts` 定位会话目录后读文件；notice 走宿主读取链（live `Session.readEvents()` → `sessionQuery.readSession` → `readSurface`），不直读 zstd 日志；`tui` / `runtime` 读 `adapter/local-notices.ts` 的共享内存缓冲（条数 500、总字节 256 KiB 双上限淘汰最旧，单条超限保留最新），不落盘、不写 `shell.log`，空结果注明“仅当前进程”，重启即清空。
只读、不写库；非法参数与读取失败一律回 `{ ok: false, error, text }`，不抛错。

## 目录

```text
src/main.ts              插件入口（取宿主服务 → 建 App → 接事件 → 挂卸载；配置热更新钩子）
src/app/index.ts         App 控制器（装配、生命周期起停、按键与提交入口等装配面）
src/app/commands.ts      本地命令目录与 slash 纯决策（/help 与补全的单一来源）
src/app/config.ts        tui.config.json 归一化、合并与配置段归一（messageGutter / symbolNormalizer）
src/app/symbol-normalizer.ts  符号规范（推荐表与别名、归一、指南段、回合审查与冷却、服务面运行体；
                         旧代 symbol-normalizer 并入）
src/app/config-edit.ts   /config 的解析、点路径读写、值校验与格式化
src/app/config-hot-update.ts  profile 配置热更新分类与 internal/update 钩子
src/app/controller/      控制器的可拆件（各自只经结构面工作, 不 import App）:
                         panels（各面板宿主出口与列表面板数据装载）/
                         lifecycle（运行期节拍、命令目录、空会话清理、审批答复、退出链）/
                         restore（快照回填、模型与模式回填、恢复会话重放、上下文窗口解析）/
                         session-switch（会话切换与新建）/ command-actions（本地命令动作与面板保鲜）
src/app/runtime/         绘制节律 / 按键 / 事件桥 / 生命周期 / 服务面惰读 / ctx 读取面 /
                         本地界面命令 / slash 路由 / 补全与 `@` 提及调度 / help 文案 /
                         问答面板 / 模型选择面板 / 状态选项面板 / 历史会话面板 /
                         共享列表面板（含 2 秒保鲜）/ 状态列保鲜 / 会话状态快照调度 /
                         `$` 本地 shell 执行面 / 启动历史重放
src/app/adapter/         宿主事件归一化、审批与问答应答链、审批明细缓存（approval-tool-calls）、
                         显式模型目录与策略写路径、设置与配置编辑面（host-config）、退出守卫与
                         重启交接（exit-guards）、提交通道（followup / steer / cancel）、
                         会话标题写面、命令表与文件提及的结构面、列表面板与历史会话的数据面、
                         `$` 输出落文件（会话目录内 shell.log，1 MiB 轮转）、本地提示内存缓冲（local-notices）、
                         herdr 面板桥（herdr-client 协议 / herdr-state 状态推导 / herdr-status 上报装配）
                         （任务 / 守卫 / 编组 / 记忆 / 文件 / 会话记录 / 作业 / 子代理）
src/app/state/           纯状态层（types / actions / reducer / updates）
src/app/layout/          排版与帧组装（算法规格见 docs/SPEC.md）
src/renderer/            终端渲染基座（复制体，本段不改）
tui.config.json          随包默认配置（中性值，无机器路径）
```

各层分工与数据流见 `docs/DESIGN.md`，排版与渲染的逐条算法见 `docs/SPEC.md`。
