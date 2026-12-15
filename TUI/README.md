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

| 编号 | 参数                                                              | 说明                                                                                                |
| ---- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1    | `--resume <id>` / `config.resume`                                 | 恢复指定会话；失败告警后改为新建                                                                    |
| 2    | `-c` / `--continue` / `config.continueLatest`                     | 取 `sessionQuery.listSessions()` 同目录最新一条恢复；拿不到列表时改为新建                           |
| 3    | `--provider <名>`                                                 | 启动时只改 provider（保留当前 model / effort）                                                      |
| 4    | `--model <provider>/<model>[:<effort>]` 或裸 `<model>[:<effort>]` | 启动时改模型；带 provider 段同时改 provider；裸 model 用当前 provider；`:effort` 后缀同时设思考等级 |
| 5    | `--effort <等级>`                                                 | 启动时设思考等级；未命中回退该模型最低等级                                                          |
| 6    | `config.cwd`                                                      | 新建会话的 cwd（缺省 `process.cwd()`）                                                              |
| 7    | `config.approvalTimeoutMs`                                        | 审批超时（缺省 60s，到点按拒绝裁定）                                                                |
| 8    | `config.frameIntervalMs`                                          | 跨帧帧率上限（0/缺省 = 立即出帧）                                                                   |

启动模型参数口径：

1. 写法：`--flag value` 与 `--flag=value` 均可；缺值、空值、以 `-` 开头的值忽略；重复项取最后一个；未知参数忽略；`--resume` 优先于 `-c`。
2. 优先级：命令行 > 宿主默认模型（profile 的 `agent-default-model`）；三项在会话创建 / 恢复前并入初始路由（`agentOptions`），句柄就绪后同步写入宿主 `Agent.model.select`，**首个请求即生效**；恢复会话缺的字段按记录选择补齐。
3. 启动后校验：按宿主模型目录校验——`--model` 拆分失败或目录组合不存在 → 告警并保留命令行路由（不回退默认）；effort 未命中 → 回退该模型最低等级并告警；成功后状态行与提示回显 `current model -> <provider>/<model>[:<effort>]`。
4. 只有 `--provider` / `--effort` 且拿不到完整 provider / model 路由时：告警「启动参数未构成完整模型路由」或 `startup model: no current model route`，不猜。

## 配置（tui.config.json 与 profile patch）

配置三源，优先级 **profile patch > 包内 `TUI/tui.config.json` > 内置默认**（段内逐键浅合并，
见 `src/app/config.ts` 的 `mergeTuiConfig`）。profile patch 指 `cordis.patch.yml` 里 `- id: tui`
的 `config` 段；其中 TUI 配置段与文件同名（主题段叫 `colorschema`），另加本插件运行项
（`resume` / `continueLatest` / `cwd` / `approvalTimeoutMs` / `frameIntervalMs`，见上表）。

`TUI/tui.config.json` 是随包发布的中性默认值（不含任何机器路径），可覆盖的段：

| 编号 | 段                             | 说明                                                                      |
| ---- | ------------------------------ | ------------------------------------------------------------------------- |
| 1    | `theme.active`                 | 启动默认主题（`dark` / `light`，非法回落 `dark`）                         |
| 2    | `theme.paletteDir`             | 调色板目录；`""` 显式禁用文件查找，直接用内置兜底快照                     |
| 3    | `theme.palettes.<id>`          | 内联调色板覆盖（优先级：内联 > `paletteDir` 文件 > 内置快照，逐字段回退） |
| 4    | `notify.enabled`               | 声音提醒总开关（只决定标题栏 bell 符号取值）                              |
| 5    | `layout.footerHeight`          | 底部两行绝对行数（输入区 + 提示行）；缺省按终端高 1/5、上限 4             |
| 6    | `layout.activityHeightDivisor` | 回合区高 = `contentTopH / divisor`（缺省 2 ≈ 1/2）                        |
| 7    | `layout.activityTopRow`        | 回合区分隔行锚定（`"half"` 或绝对行号；配置后替代比例分配）               |
| 8    | `layout.activityPlacement`     | 回合区排列（`auto` 黄金比自动 / `vertical` / `horizontal`）               |
| 9    | `layout.statusColumnDivisor`   | 状态列宽 = `cols / divisor`（缺省 3 ≈ 1/3，最低 20 列）                   |

调色板解析见 `src/renderer/theme-config.ts`：色值须 `#RRGGBB`、ansi/bright 须 8 项，
非法字段告警后逐级回退，不抛错。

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

本地界面命令：

| 编号 | 命令                                         | 说明                                                                                             |
| ---- | -------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 1    | `/help`                                      | 按键表 + 命令表（含 `cCommand` 登记的插件命令），进会话区                                        |
| 2    | `/quit`                                      | 收尾（恢复终端、注销登记）后以退出码 0 退出进程                                                  |
| 3    | `/theme [dark\|light\|toggle]`               | 无参两主题互切；带参直切；非法参数只出用法提示                                                   |
| 4    | `/clear`                                     | 清空会话区（缓冲 + 节缓存），不动模型上下文                                                      |
| 5    | `/collapse [on\|off]`                        | 回合区详略两态；无参整体切换（on = 各类条目压 1 行）                                             |
| 6    | `/verbose think\|tool\|step`                 | 回合区输出档位：think 全量 / tool 去思考 / step 去思考且工具块压 1 行                            |
| 7    | `/verbose [think\|tool\|reply\|all] on\|off` | 按类别开合回合区显示（与档位共用同一套开关）                                                     |
| 8    | `/model`                                     | 模型选择面板：provider / model / effort 三列（↑/↓ 移动、←/→ 或 Tab 切列、Enter 提交）            |
| 9    | `/provider`                                  | 同 `/model`，焦点先落在 provider 列                                                              |
| 10   | `/effort`                                    | 同 `/model`，焦点先落在 effort 列                                                                |
| 11   | `/policy [ask\|never]`                       | 无参打开审批策略两态面板（写宿主审批服务）；带参直写                                             |
| 12   | `/permission [预设名]`                       | 无参打开权限预设面板；带参转发宿主 `/permission <名>`（宿主写路径）                              |
| 13   | `/session [clean]`                           | 历史会话面板（见「面板」）；`clean` 打开后直入空会话清理确认                                     |
| 14   | `/new`                                       | 新建会话（旧会话留在磁盘上，可经 `/session` 切回）                                               |
| 15   | `/continue`                                  | 切到当前目录最新会话（已是最新则不切换）                                                         |
| 16   | `/stats`（别名 `/usage` `/context`）         | token 用量双口径：最近一次调用 + 本会话累计、上下文占用与缓存命中率                              |
| 17   | `/rename <标题>`                             | 重命名当前会话标题（写宿主 `sessionTitle`；标题栏由 `session/title` 事件刷新）                   |
| 18   | `/task [查询词]`                             | 任务树面板（`cFlow` 全部树：活跃树展开、已完成树与节点默认折叠；`空格` 展开/折叠、`Enter` 详情） |
| 19   | `/guard [查询词]`                            | 守卫面板（边界判别与观察者 / 静态约束 / 注入规则）                                               |
| 20   | `/agents [查询词]`                           | 编组面板（在线会话与别名）                                                                       |
| 21   | `/memory [查询词]`                           | 记忆面板（`cMemory` 三级条目）                                                                   |
| 22   | `/files [关键词]`                            | 文件查询面板（宿主 `fileReferences`；`Enter` 展示路径）                                          |
| 22a  | `/jobs`                                      | 后台任务面板（宿主 `jobs`；`Enter` 取消选中任务）                                                |
| 22b  | `/skills [关键词]`                           | 技能目录面板（宿主技能服务；`Enter` 查看正文）                                                   |
| 22c  | `/tools [关键词]`                            | 工具目录面板（宿主工具服务；`Enter` 查看参数 schema）                                            |
| 22d  | `/search <关键词>`                           | 网页搜索面板（宿主搜索服务；`Enter` 展示链接）                                                   |
| 23   | `/copy`                                      | 最后一条模型回复经 OSC52 写入系统剪贴板（编码前剥离 ANSI）                                       |
| 24   | `/init`                                      | 当前目录无 `AGENTS.md` 时注入初始化指令；已有则提示跳过                                          |
| 25   | `/symbol-unify [on\|off]`                    | 模型输出符号统一开关（无参切换）                                                                 |
| 26   | `/detect-char-width`                         | 重测已知宽度覆盖码点并整帧重绘（需终端支持 CPR 应答）                                            |
| 27   | `/cleanquit`                                 | 打开退出确认面板，「清理并退出」删本会话记录后退出（不可恢复）                                   |
| 28   | `/restart`                                   | 写交接文件（`DSH_TUI_RESTART_FILE`）后以退出码 75 退出，由启动器重启                             |
| 29   | `/cls` `/exit` `/thinking`                   | 旧代别名：分别同 `/clear`、`/quit`、`/effort`（别名只在 TUI 内可用）                             |

`check`/`build` 通过后可用 `/help` 查看命令目录；`cCommand` 缺失时补全只留本地目录，本地路由照常。

退出链（沿用旧代 `exit-guards.ts` 口径）：`Ctrl+C` 首按清输入并提示、750ms 内再按打开
退出确认面板；`Ctrl+D` 仅在输入区为空且空闲时打开同一面板；面板选项为「取消 / 退出 dsh /
清理并退出（/cleanquit）/ 重启 dsh（仅启动器声明交接文件时出现）」。`session.autoCleanEmpty`
（缺省开启）在启动与优雅退出时清理空会话（判据：已持久化 + 非 live + 非当前 + 无用户消息）。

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
- **模型选择面板**（`/model` `/provider` `/effort`）：三列 provider / model / effort；`↑/↓` 移动、
  `←/→` 或 `Tab` 切列、空格预选、可打印字符与 `Backspace` 编辑当前列筛选词（effort 列不筛）、
  `Enter` 提交、`Esc` 两段（先清筛选词再关面板）。目录与推理等级来自宿主 `llm`
  （`listProviders` / `listModels` / `resolveModelInfo`），会话当前选择取 `Agent.model.current()`、
  回落 `agentDefaultModel`；提交走 `Agent.model.select({provider, model, reasoningEffort?})`，
  成功后回显状态行模型段与 notice。`llm` 未挂载或无模型时只告警一次，不开空面板。
- **状态选项面板**（`/policy` `/permission`）：单列选项；`↑/↓` 移动、空格预选、`Enter` 提交并关闭、
  `Esc` 取消。policy 当前值取 `approval/policy` 事件回读的状态字段，提交走宿主
  `ctx.get("approval").setPolicy(agent, policy)`；permission 目录取宿主 `permissionPresets`，
  提交转发宿主 `/permission <预设名>`（写路径归宿主）。
- **历史会话面板**（`/session`）：列表 = 会话记录（编辑时间倒序，来自 `adapter/session-records.ts`）。
  `↑/↓` 移动、`Tab` 切范围（本目录 / 全部）、`Space` 标记、`a` 全选、`c` 清标记、`d`/`Delete`
  删除、`x` 清理空会话、`Enter` 切换（`agents.resume` 后回放历史行）、`Esc` 关闭。可删判据
  （已持久化 + 非 live + 非当前）与陈旧守卫都在状态层，迟到的回执按面板状态丢弃。
  `/new` 走 `agents.create`，`/continue` 取当前目录最新记录切换（恢复路径见 `adapter/host-agents.ts`）。
- **共享列表面板**（`/task` `/guard` `/agents` `/memory` `/files` `/jobs` `/skills` `/tools` `/search`）：
  一个面板组件按 kind 出标题与空态，数据面各自对应 `cFlow` / （`cBoundary` + `cConstrain` + `cGuide`） /
  宿主 `sessions` 与 `cSync` / `cMemory` / 宿主 `fileReferences` / 宿主 `jobs` / 宿主技能服务 /
  宿主工具服务 / 宿主搜索服务；服务未挂载只提示一次、**不开空面板**。
  `↑/↓` 移行、`PgUp/PgDn` 整页、`Enter` 主操作（按命令分派：`/jobs` 取消任务、`/skills` `/tools` 取详情、
  `/search` 展示链接、其余展示详情或路径）、`空格` 切换多树面板（`/task`）的展开/折叠、`r` 手动重拉、`Esc` 关闭；
  命令参数作查询词。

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

Pin / Daemon / Group 三块因本仓无服务面整块省略（见「缺面说明」）。Todo 标题的完成数 / 总数按这批同父兄弟算；Task 标题给未完成数 / 整树节点数，「整树完成」时保留末节点完成态、不出现空态。Memory 块空列表去块、读失败保留既有快照。宿主 `todo/write` 不再进状态列（事件与状态字段仍保留）。

折叠按帧高自动分级：L0 不折叠、L1 隐藏已完成条目（Goal 留最近 1 条历史）、L2 只留进行中条目
（Goal 压成标题行）、L3 进行中条目也压 1 行。`Ctrl+S` 两态：未聚焦则聚焦该列，已聚焦则收起
（列宽归 0、面积并入会话区、焦点回会话区）；聚焦态 `↑/↓` 与 `PgUp/PgDn` 滚该列。

## 补全

- 候选 = 本地命令目录 + `cCommand.completions()` 投影（启动同步一次，落在 `state.registryCommands`）；
  同名以本地目录优先，排序为「名更短（更贴近输入）优先、同长按字典序」。
- 键位：`Tab` 接受焦点候选（命令补尾随空格）、`↑`/`↓` 在候选间移动（不滚回合区）、`Esc` 只收起候选。
- 命令候选只在输入仍是首个命令 token 时出现；提示行文案随候选类别切换（`layout/hints.ts`）。
- `@` 文件提及：探测宿主 `ctx.get("fileReferences")`（`dsh-file-reference` 服务面，
  provider 为 `dsh-file-reference-local`）。挂载时按光标处活动 `@` token 取候选（60ms 去抖 +
  在途取消，迟到的回执按 token 丢弃），`Tab` 就地插入提及（目录保持 `@"dir/` 续开下一级）；
  未挂载时**整特性关闭**：`@` 按普通字符输入，不弹面板、不报错。

## 当前能力

- 界面：起界面（备用屏 + raw mode）、输入编辑与提交、流式上屏、工具行、审批面板、状态行、
  标题栏状态符号组（沙箱 / 审批策略 / 符号统一 / 声音 / 定时 / 团队，`•` 右侧 plan 段位与
  flow-track，预设名另起一段）、按键提示行（随状态切换，恒 1 至 2 行）、左侧状态列
  （Goal / Todo / Jobs / Agents / Task / Memory 六块，另带 `Ctrl+S` 两态与折叠四级；Pin / Daemon /
  Group 三块因无服务面整块省略）、问答 / 模型选择 / 状态选项 / 历史会话 / 共享列表五类面板。
- 列表族：`/task` `/guard` `/agents` `/memory` `/files` `/jobs` `/skills` `/tools` `/search` 打开共享列表面板，
  数据面缺哪一块就只提示不开面板；面板打开期间按 2 秒间隔保鲜重拉（面板关了定时器自行退场）；
  `/task` 列全部树（活跃树展开、已完成树与节点默认折叠，`空格` 切换），`/files` 与 `@` 提及
  共用宿主 `fileReferences`。
- 历史会话：`/session` 面板（切换 / 删除 / 批量标记 / 清理空会话）、`/new` 新建、`/continue`
  切最新；三条都走宿主 `agents.create` / `agents.resume`，切换后从会话记录回放历史行。
  启动即恢复（`-c` / `--resume`）同样在首帧后把既有消息与工具记录逐条重放到会话区
  （thinking 不还原、整条纯空白丢弃；读取失败只给 warn 提示，不阻塞启动）。
- 事件：`session/event` 的 turn / step / tool / assistant/message / user/message / session-title /
  goal / todo / sandbox / approval-policy / agent-preset / model-selection / compaction 子集，另有
  `subagent` / `subagent-activity` / `command` / `hook` / `workflow` / `compaction-prune` /
  `feedback` / `retry-started` / `jobs-changed` / `agents-changed` 归一化（`rule-injection` 落一条
  notice，`inbox-claim` 显式忽略），另有 `subagent/start` 与 `subagent/end`（即时刷新 Agents 块）、
  `agent/assistant-stream`（流式增量与状态行性能读数）、`agent/status`、
  `goal/activation-changed`、`approval/request` 与 `user-questions/request`（两条 waterfall 应答链）。
- 服务面：标题栏 plan 段位与 flow-track、状态列 Todo / Task 经 `ctx.get("cFlow")` 的
  `status({ sessionId })` 惰读（未挂载按灰）；命令目录与补全经 `ctx.get("cCommand")`；slash 行派发经
  `ctx.get("commands")`；`@` 提及经 `ctx.get("fileReferences")`；模型面板经 `ctx.get("llm")` 与
  `agentDefaultModel`；`/policy` 写 `ctx.get("approval")`；`/permission` 读
  `ctx.get("permissionPresets")`；列表族与状态列另读 `cBoundary` / `cConstrain` / `cGuide` /
  `cMemory` / `cSync` / `jobs` / `skills` / `tools` / `web` / `subagents` / `sessions` / `sessionQuery`
  （缺面即整块省略或只提示）；
  `$` 模式复查读 `ctx.get("guard")`（缺面 fail-open 并告警一次）。
- 键位：可打印字符、Backspace、Delete、←/→、Home/End；无区域焦点时 ↑/↓ 在输入区按行移光标、
  PgUp/PgDn 跳本行行首行尾；`Tab` 在输入为空时按「会话区 → 回合区 → 状态列 → 无焦点」循环焦点
  （有补全候选时改为接受候选），区域聚焦后 ↑/↓ 滚该区一行、PgUp/PgDn 整页、Home/End 翻到最旧与
  最新；`Enter` 提交、`Ctrl+J` 输入区换行、`Ctrl+P`/`Ctrl+N` 输入历史、`Ctrl+E`/`Ctrl+T`/`Ctrl+S`
  聚焦会话区/回合区/状态列（同区再按收起）、`Ctrl+↑`/`Ctrl+↓` 半屏、`Ctrl+L` 全帧重绘、
  `Ctrl+D` 空闲且输入为空时退出、`Ctrl+C` 连按两次退出、`Esc` 关审批 / 收起补全 / 清空输入；
  面板态按键整键被面板接管（不落入输入区）。
- 提交：非 slash 输入按输入模式分流（`<` followup / `>` steer（默认） / `!` 打断并发送 /
  `$` 本地 shell）：
  空闲时作为一轮消息 `followup` 直发；运行中 `>` 走宿主 `steer`（next-step，step 边界认领）、
  `<` 走宿主 `followup`（next-turn，回合开始认领），两者都在会话区登记**排队块**（已投递、未被
  认领的文本；用户块右缘竖线按 `followup` 灰 / `steer` 黄着色）。宿主无 `steer` 时降级
  `followup`、排队块按实际通道记并提示一次；`!` 忙时先 `agent.cancel({kind:'user'})` 再直发。
  输入区光标在开头时按 `<` / `!` / `$` 切模式（提交后回落默认 `>`）；slash 行走命令面（不发模型）。
- `$` 本地 shell：本地子进程（`sh -c`）执行，不经模型、不进模型上下文；缺省 30 秒超时
  （先 SIGTERM 后 SIGKILL）、单流输出 2 万字符截断。执行前若 `ctx.get("guard")` 有
  `inspectCommand` 就复查一次：命中即不执行（回执上屏），服务缺失或抛错则 fail-open 放行并告警
  一次。命令与输出以 `kind="shell"` 行上屏，同时写入**当前会话目录**下的 `shell.log`
  （每条命令一段，带时间戳与退出码；文件超 1 MiB 轮转为 `shell.log.1`），notice 给出文件路径与
  本次行区间；模型经 `c_log` 工具按来源读取（见「模型面工具」）。
- 标题栏：会话别名 `@别名`（2026-12-12 起显示在**状态符号组与标题之间**；`cSync.aliasList`
  有该会话条目才显示 `@别名`，窄宽时最先让位）、状态符号组（沙箱 / 审批 / 开关 / plan / 定时 /
  团队）与工作流组（`•` 分隔）、标题。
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
- 会话状态快照：TUI 本地开关（主题 / 状态列显隐 / 下半区显隐 / 符号统一）按会话落
  `<会话目录>/tui-state.json`（400ms 合并写，切换会话与 dispose 前 flush），启动与切换时回填。
- 缺面说明：状态列的 Pin / Daemon / Group 三块在本仓暂无服务面，**数据面暂缺，整块省略**。

按裁定不做：状态列 Pin / Daemon / Group 三块的数据面（本仓暂无服务面，整块省略；挂起项与恢复条件见 `docs/BACKLOG.md` §5）。

## 模型面工具（`c_log`）

本包向模型面提供一个工具 `c_log`，经 `cTool.register` 登记（catalog + 揭示由 c-tool 管；缺 `cTool` 只告警一次、不登记）。

| 编号 | 来源     | 数据                 | 说明                                                                                     |
| ---- | -------- | -------------------- | ---------------------------------------------------------------------------------------- |
| 1    | `shell`  | 会话目录 `shell.log` | `$` 模式的命令与输出，含轮转副本 `.1`；每条记录带起止时间戳与退出摘要                    |
| 2    | `notice` | 宿主会话事件         | `source.form='notice'` 的消息原文（subagent 收尾 / 后台任务 / 模型切换等一次性事件交代） |

参数：`source` 必填（`shell` / `notice`），`limit` 缺省 20 上限 200，`since` 为 ISO 8601 或 epoch 毫秒（只取该时刻之后）。
读取面：shell 走 `session-paths.ts` 定位会话目录后读文件；notice 走宿主读取链（live `sessions.get` → `sessionQuery.readSession` → `readSurface`），不直读 zstd 日志。
只读、不写库；非法参数与读取失败一律回 `{ ok: false, error, text }`，不抛错。

## 目录

```text
src/main.ts              插件入口（取宿主服务 → 建 App → 接事件 → 挂卸载）
src/app/index.ts         App 控制器（装配、生命周期起停、按键与提交入口等装配面）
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
src/app/adapter/         宿主事件归一化、审批与问答应答链、显式模型目录与策略写路径、
                         提交通道（followup / steer / cancel）、会话标题写面、命令表与
                         文件提及的结构面、列表面板与历史会话的数据面、
                         `$` 输出落文件（会话目录内 shell.log，1 MiB 轮转）
                         （任务 / 守卫 / 编组 / 记忆 / 文件 / 会话记录 / 作业 / 子代理）
src/app/state/           纯状态层（types / actions / reducer / updates）
src/app/layout/          排版与帧组装（复制体，本段不改；算法规格见 docs/SPEC.md）
src/renderer/            终端渲染基座（复制体，本段不改）
tui.config.json          随包默认配置（中性值，无机器路径）
```

各层分工与数据流见 `docs/DESIGN.md`，排版与渲染的逐条算法见 `docs/SPEC.md`。
