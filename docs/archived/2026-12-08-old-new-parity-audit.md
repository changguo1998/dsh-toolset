# 旧代 ↔ 新代 TUI 功能对照审计（2026-12-08）

- 状态：已完成审计；修复已由后续条目落地或经裁定挂起；2026-12-15 归档
- 范围：`TUI` 包全部功能面（命令、界面交互、运行时与适配）
- 旧代基准：`tmp/old-tui/TUI/src`（`main` 分支在用实现，功能齐全）
- 新代基准：`.worktree/new-gen/TUI/src`（批次 7 重建结果，21 包之一）
- 口径：以「运行时是否可达」判定。定义在代码里但没有任何调用方，一律按缺失计
- 状态标记：✓ 有且等价 / △ 有但行为不同 / ✗ 缺失

> 归档说明（2026-12-15）：本文是 2026-12-08 的审计记录，基准路径（`main` 旧代、`.worktree/new-gen`）为审计时点状态。修复去向见 `docs/archived/2026-12-08-tui-parity-restore.md`：批 A / C / D 已落地并登记完成索引（第 20–22 行），批 B 余项与 Pin / Daemon / Group 三块经用户裁定不做，挂起于 `docs/BACKLOG.md` §5；旧适配层死副本已于 `bac4883b` 删除。审计表中的旧代基准不再逐项复检。

## 0. 前置事实

1. **旧适配器死副本**：`TUI/src/app/adapter/` 下 `dsh.ts`、`dsh-events.ts`、`dsh-session.ts`、
   `dsh-panels.ts`、`dsh-approval.ts`、`tool-bootstrap.ts`、`context.ts` 与旧代逐字节相同（仅
   `dsh-events.ts` 有差异），但 `main.ts` 与 `app/index.ts` 零引用，调用方全在 `tests/`。
   新代真正的数据面是 `adapter/host-*.ts`。故「副本里有」不等于「运行时可用」。
2. **界面层无改动**：`layout/` 26 件、`components/` 10 件、`state/` 15 件、`renderer/` 对旧代
   `diff` 后非注释差异为 0（仅删去旧文档引用注释、新增 `usage-window` action）。
   差异集中在 `index.ts`、`main.ts`、`commands.ts` 与新增的 `runtime/*.ts`、`adapter/host-*.ts`。
3. **文件级对照**：旧代 140 个 `.ts`，新代 147 个；共同 115 个，仅旧代有 25 个（约 9400 行），
   仅新代有 32 个。仅旧代有的件多数是「被拆成新文件」或「未接线」两类，逐条见下三节。

## 1. 命令面（旧代 45 条，✓ 15 / △ 9 / ✗ 21）

| 编号 | 旧命令              | 旧代作用                                   | 新代落点或缺失                          | 状态 | 差异                                                      |
| ---- | ------------------- | ------------------------------------------ | --------------------------------------- | ---- | --------------------------------------------------------- |
| 1    | `help`              | 命令表 + 按键表                            | `commands.ts:319`、`runtime/help.ts:37` | ✓    | 合并 `cCommand` 候选                                      |
| 2    | `clearscreen`       | 清会话区缓冲与节缓存                       | `commands.ts:327`（改名 `clear`）       | △    | 旧名不再识别                                              |
| 3    | `cls`               | `clearscreen` 别名                         | 缺失                                    | ✗    | 别名未保留                                                |
| 4    | `quit`              | 释放句柄后退出                             | `commands.ts:320`                       | ✓    | 同走 dispose 收尾                                         |
| 5    | `exit`              | `quit` 别名                                | 缺失                                    | ✗    | 别名未保留                                                |
| 6    | `cleanquit`         | 删本会话记录与历史后退出                   | 缺失                                    | ✗    | 适配器面备好但无接线                                      |
| 7    | `clean`             | `cleanquit` 别名                           | 缺失                                    | ✗    | 亦无主体命令                                              |
| 8    | `restart`           | 交接文件 + 退出码 75 重启                  | 缺失                                    | ✗    | 契约整体未接                                              |
| 9    | `model`             | 无参开面板；带参直切                       | `commands.ts:342`                       | △    | 只开面板，带参被忽略（`resolveModelSpec` 已移植无人调用） |
| 10   | `provider`          | 带参只改 provider                          | `commands.ts:347`                       | △    | 仅开面板并定位列                                          |
| 11   | `effort`            | 带参设思考等级                             | `commands.ts:352`                       | △    | 仅开面板并定位列                                          |
| 12   | `thinking`          | `effort` 别名                              | 缺失                                    | ✗    | 别名未保留                                                |
| 13   | `theme`             | dark/light 互切或指定                      | `commands.ts:322`                       | ✓    | 决策函数同构                                              |
| 14   | `symbol-unify`      | 模型输出符号统一开关                       | 缺失                                    | ✗    | 状态位与 action 在，无入口                                |
| 15   | `detect-char-width` | 重新实测终端字符宽度                       | 缺失                                    | ✗    | 探针机制在，无命令入口                                    |
| 16   | `session`           | 历史会话面板 + clean                       | `commands.ts:367`                       | ✓    | 面板键位更全                                              |
| 17   | `continue`          | 恢复本目录最近会话                         | `commands.ts:377`                       | ✓    | 同口径                                                    |
| 18   | `new`               | 新建会话不重启进程                         | `commands.ts:372`                       | ✓    | 同口径                                                    |
| 19   | `copy`              | 复制最后一条回复（OSC52）                  | 缺失                                    | ✗    | `buildOsc52` 已移植无路由                                 |
| 20   | `goal`              | 宿主命令全形态（新建/编辑/暂停/恢复/清空） | `c-flow/src/commands.ts:290`            | △    | 仅只读当前节点目标                                        |
| 21   | `policy`            | ask/never 面板或直写                       | `commands.ts:357`                       | ✓    | 同两态                                                    |
| 22   | `permission`        | 预设面板 / 带参切换                        | `commands.ts:362`                       | ✓    | 带参转发宿主                                              |
| 23   | `jobs`              | 后台任务面板（Enter 取消）                 | 缺失                                    | ✗    | 数据面备好无命令                                          |
| 24   | `init`              | 缺 `AGENTS.md` 时注入初始化指令            | 缺失                                    | ✗    | `INIT_PROMPT` 已移植无命令                                |
| 25   | `stats`             | 用量：最近一次 + 上下文占比                | `commands.ts:382`                       | ✓    | 另加本会话累计                                            |
| 26   | `usage`             | `stats` 别名                               | `commands.ts:386`                       | ✓    | 保留                                                      |
| 27   | `context`           | `stats` 别名                               | `commands.ts:387`                       | ✓    | 保留                                                      |
| 28   | `rename`            | 重命名会话标题                             | `commands.ts:389`                       | ✓    | 决策函数同构                                              |
| 29   | `skills`            | 技能目录面板                               | 缺失                                    | ✗    | 数据面在死副本                                            |
| 30   | `agents`            | 子代理面板，Enter 中断                     | `commands.ts:404`                       | △    | 改编组面板，Enter 变详情，不再中断                        |
| 31   | `tools`             | 工具目录面板                               | 缺失                                    | ✗    | 同上                                                      |
| 32   | `settings`          | 只读配置展示（脱敏）                       | 缺失                                    | ✗    | 同上                                                      |
| 33   | `config`            | 插件条目配置编辑 list/show/set/unset       | 缺失                                    | ✗    | `config-edit.ts` 纯逻辑未移植                             |
| 34   | `fork`              | 分叉当前会话                               | 缺失                                    | ✗    | 仅死副本有                                                |
| 35   | `task`              | 任务树只读面板                             | `commands.ts:394`                       | ✓    | 数据源换 `cFlow`                                          |
| 36   | `guard`             | 守卫记录面板，Enter 看策略                 | `commands.ts:399`                       | △    | 三源合并，Enter 变详情                                    |
| 37   | `memory`            | 知识库概要/search/list/remove/replace/add  | `commands.ts:409`                       | △    | 改三级条目面板，插件子命令被本地同名遮蔽                  |
| 38   | `loop`              | 循环面板                                   | `c-flow/src/commands.ts:307`            | △    | 面板变文本回执                                            |
| 39   | `group`             | 群组状态 notice                            | 缺失                                    | ✗    | 数据面在死副本                                            |
| 40   | `contract`          | 契约概览                                   | 缺失                                    | ✗    | 同上                                                      |
| 41   | `workflows`         | 工作流运行面板                             | 缺失                                    | ✗    | 同上                                                      |
| 42   | `council`           | 并行评审子代理                             | 缺失                                    | ✗    | 同上                                                      |
| 43   | `collapse`          | think/tool/reply/all 显隐                  | `commands.ts:332`                       | ✓    | 语法保留                                                  |
| 44   | `verbose`           | 类别显隐开关                               | `commands.ts:337`                       | ✓    | 语法保留并加档位                                          |
| 45   | `search`            | 多 provider 网页搜索面板                   | 缺失                                    | ✗    | 数据面在死副本                                            |

## 2. 界面与交互（88 项，✓ 42 / △ 13 / ✗ 33）

### 2.1 面板族

| 编号 | 项                                                                               | 旧代位置                                      | 新代位置或缺失                  | 状态 | 差异                        |
| ---- | -------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------- | ---- | --------------------------- |
| 1    | 审批面板键位                                                                     | `runtime/interaction.ts:84`、`keys.ts:91`     | `runtime/keys.ts:349`           | ✓    | 等价                        |
| 2    | 审批无效键提示                                                                   | `runtime/interaction.ts:700`                  | `runtime/keys.ts:387`           | ✓    | 文案改写                    |
| 3    | 审批描述窗滚动上界                                                               | `runtime/interaction.ts:934`                  | `runtime/keys.ts:54`            | △    | 退化为常量，靠渲染层 clamp  |
| 4    | 审批超时倒计时起点                                                               | `runtime/wiring.ts:583`                       | `runtime/events.ts:421`         | ✓    | 等价                        |
| 5    | 审批按键即停自动超时                                                             | `runtime/interaction.ts:686`                  | 缺失                            | ✗    | 按键后仍会自动裁定          |
| 6    | 审批倒计时 1 秒重绘                                                              | `runtime/frame.ts:648`                        | 缺失                            | △    | 只靠状态行节拍间接重绘      |
| 7    | 问答面板全交互                                                                   | `question-transition.ts:69`                   | `runtime/question-panel.ts:69`  | ✓    | 另加 PgUp/PgDn 整页         |
| 8    | 问答描述窗上界                                                                   | `runtime/interaction.ts:925`                  | `runtime/question-panel.ts:248` | ✓    | 上界由几何给                |
| 9    | 模型选择面板                                                                     | `model-transition.ts`、`runtime/panels.ts:65` | `runtime/model-panel.ts:200`    | ✓    | 三条路径对应                |
| 10   | 状态选项面板                                                                     | `runtime/panels.ts:185`                       | `runtime/status-panel.ts:71`    | ✓    | 无预选回退一致              |
| 11   | jobs 面板                                                                        | `runtime/panels.ts:366`、`keys.ts:129`        | 缺失（状态与渲染在）            | ✗    | 无入口、无键位，面板不可达  |
| 12   | 列表面板键位                                                                     | `keys.ts:139`                                 | `runtime/list-panels.ts:185`    | ✓    | 含 `r` 刷新                 |
| 13   | 列表面板打开/互斥/失败先关再提示                                                 | `runtime/panels.ts:235`                       | `runtime/list-panels.ts:57`     | ✓    | 等价                        |
| 14   | 列表 Enter 详情（skills/tools/task/loop）                                        | `runtime/panels.ts:285`                       | `runtime/list-panels.ts:171`    | ✗    | 只把 payload 当 notice      |
| 15   | 列表 Enter guard 策略快照                                                        | `runtime/panels.ts:324`                       | 缺失                            | ✗    | 无                          |
| 16   | 列表 Enter 中断子代理                                                            | `runtime/panels.ts:345`                       | 缺失                            | ✗    | 不调 `interruptAgent`       |
| 17   | 面板 2 秒保鲜 + `r` 手动刷新                                                     | `runtime/panels.ts:27`                        | `runtime/list-panels.ts:66`     | ✓    | 单飞、kind 守卫一致         |
| 18   | 面板族命令覆盖（skills/tools/workflows/loop/search/group/contract/council/jobs） | `commands.ts:419`                             | `commands.ts:394`               | ✗    | 整族未接                    |
| 19   | 历史面板五阶段键位                                                               | `keys.ts:150`                                 | `runtime/history-panel.ts:399`  | ✓    | 覆盖一致                    |
| 20   | 历史标记/全选/删除/清理                                                          | `runtime/interaction.ts:297`                  | `runtime/history-panel.ts:136`  | ✓    | 判据与文案同                |
| 21   | 历史 view 阶段进入                                                               | `runtime/session.ts:854`（旧代亦未接线）      | 缺失                            | △    | 键位在，无进入方法          |
| 22   | 历史切换前落盘与切后回填                                                         | `runtime/session.ts:892`                      | `runtime/history-panel.ts:299`  | △    | 4×250ms 空 surface 轮询缺失 |

### 2.2 键位与编辑

| 编号 | 项                                              | 旧代位置                                   | 新代位置或缺失                          | 状态 | 差异                   |
| ---- | ----------------------------------------------- | ------------------------------------------ | --------------------------------------- | ---- | ---------------------- |
| 23   | 表驱动键位分派                                  | `keys.ts:1`                                | `runtime/keys.ts:161`（if 链）          | △    | 新增键无编译期穷举保护 |
| 24   | Ctrl+E/T/S 一键一区域                           | `runtime/interaction.ts:806`               | `runtime/keys.ts:211`                   | ✓    | 等价                   |
| 25   | Tab 语义                                        | `runtime/interaction.ts:366`（无焦点语义） | `runtime/keys.ts:249`（空输入循环三区） | △    | 与旧裁定相反，属新引入 |
| 26   | Esc 语义                                        | `runtime/interaction.ts:348`（不清输入）   | `runtime/keys.ts:237`（清空输入）       | △    | 误按丢正文             |
| 27   | Ctrl+P / Ctrl+N 输入历史                        | `runtime/interaction.ts:839`               | `runtime/keys.ts:206`                   | ✓    | 等价                   |
| 28   | Ctrl+L 重绘                                     | `runtime/interaction.ts:855`               | `runtime/keys.ts:188`                   | ✓    | 无差异                 |
| 29   | 模式键 `/` `<` `!` `$`                          | `runtime/interaction.ts:894`               | `runtime/keys.ts:36`                    | ✓    | 判据同                 |
| 30   | Backspace 回退输入模式                          | `runtime/interaction.ts:626`               | 缺失                                    | ✗    | 只删字符               |
| 31   | Alt+Enter 等效 Enter                            | `runtime/interaction.ts:637`               | `runtime/keys.ts:233`                   | ✓    | 等价                   |
| 42   | 多行输入（Ctrl+J、↑↓ 移行、PgUp/PgDn 行首行尾） | `runtime/interaction.ts:861`               | `runtime/keys.ts:201`                   | ✓    | 同源                   |
| 43   | Home/End 光标语义                               | `runtime/interaction.ts:531`（整体首尾）   | `runtime/keys.ts:94`（行内首尾）        | △    | 语义收窄               |
| 44   | 粘贴整段插入                                    | `runtime/interaction.ts:644`               | `runtime/keys.ts:76`                    | ✓    | 等价                   |
| 45   | Delete 前向删除                                 | 旧代无                                     | `runtime/keys.ts:86`                    | ✓    | 新代新增               |
| 46   | 命令补全                                        | `runtime/interaction.ts:366`、`:1225`      | `runtime/completion.ts:19`              | ✓    | 可见候选裁断一致       |
| 47   | `@` 提及                                        | `runtime/interaction.ts:1254`              | `runtime/completion.ts:16`              | ✓    | 去抖与迟到丢弃一致     |
| 48   | 提及服务探测降级                                | `runtime/interaction.ts:1334`              | `index.ts:1803`                         | ✓    | 同口径                 |

### 2.3 滚动与区域

| 编号 | 项                          | 旧代位置                     | 新代位置或缺失                       | 状态 | 差异                 |
| ---- | --------------------------- | ---------------------------- | ------------------------------------ | ---- | -------------------- |
| 32   | 会话区行滚动                | `runtime/frame.ts:315`       | `runtime/frame.ts:118`               | ✓    | 段键表达             |
| 33   | 会话区近顶自动扩窗          | `runtime/frame.ts:317`       | 缺失                                 | ✗    | 滚到窗口顶即停       |
| 34   | 会话区 PgUp/PgDn 按用户块跳 | `runtime/interaction.ts:478` | `runtime/frame.ts:213`               | ✓    | 含最多 4 轮扩窗      |
| 35   | 会话区 Home 到最旧并再物化  | `runtime/interaction.ts:545` | `runtime/frame.ts:248`               | ✓    | 判据与平移一致       |
| 36   | 会话区 End 回底部           | `runtime/interaction.ts:605` | `runtime/keys.ts:262`                | ✓    | 同一 action          |
| 37   | 回合区行滚动                | `runtime/frame.ts:363`       | `runtime/frame.ts:156`               | ✓    | 段键锚定             |
| 38   | 回合区 PgUp/PgDn 按 Step 跳 | `runtime/frame.ts:396`       | `runtime/frame.ts:279`（固定 10 行） | ✗    | 等级错开消失         |
| 39   | 回合区 Home 到顶            | `runtime/frame.ts:465`       | 缺失                                 | ✗    | 按 Home 会去滚会话区 |
| 40   | Ctrl+↑/↓ 半屏               | `runtime/interaction.ts:414` | `runtime/keys.ts:221`                | △    | 半屏档位消失         |
| 41   | 状态列滚动与整页            | `scroll-helpers.ts:16`       | `runtime/keys.ts:282`                | ✓    | 方向与页高一致       |

### 2.4 状态面与日志链

| 编号 | 项                                   | 旧代位置                                                                       | 新代位置或缺失                 | 状态 | 差异                 |
| ---- | ------------------------------------ | ------------------------------------------------------------------------------ | ------------------------------ | ---- | -------------------- |
| 49   | 状态列 Task 块                       | `runtime/task-status.ts:105`                                                   | `runtime/status-column.ts:117` | ✓    | 数据源换 `cFlow`     |
| 50   | 状态列 Flow 块                       | `runtime/wiring.ts:217`                                                        | `runtime/status-column.ts:141` | △    | 数据源换面，口径重写 |
| 51   | 状态列 Pin/Daemon/Group              | `runtime/wiring.ts:247`                                                        | 缺失                           | ✗    | 无服务面，整块省略   |
| 52   | 状态列 Jobs 块                       | `runtime/wiring.ts` jobs                                                       | `runtime/status-column.ts:212` | ✓    | 判等一致             |
| 53   | 状态列 Agents 块                     | `runtime/wiring.ts:196`                                                        | `runtime/status-column.ts:240` | ✓    | 含 cSync 别名        |
| 54   | 标题栏 plan 段位                     | `runtime/wiring.ts:391`                                                        | `runtime/probes.ts:30`         | ✓    | 四态配色同           |
| 55   | 标题栏 flow/daemon 开关符号          | `runtime/wiring.ts:327`                                                        | 缺失                           | ✗    | 无 producer，恒灰    |
| 56   | 标题栏 Agent Teams 开关              | `runtime/wiring.ts:416`                                                        | 缺失                           | ✗    | 字段在无读取         |
| 57   | 缓存命中率判定                       | `runtime/wiring.ts:367`                                                        | 缺失                           | ✗    | 无 producer          |
| 58   | 状态行会话别名                       | `runtime/wiring.ts:441`                                                        | `index.ts:1166`                | ✓    | 值变化才落           |
| 59   | 状态行 time/cwd/git                  | `status.ts:32`                                                                 | `runtime/status-queries.ts:8`  | ✓    | 逐条移植             |
| 60   | 提示行文案                           | `layout/hints.ts`                                                              | `layout/hints.ts`              | ✓    | 逐字复制             |
| 61   | notice 双写                          | `runtime/frame.ts`                                                             | `index.ts:1226`                | ✓    | 等价                 |
| 62   | notice 时间来源前缀                  | `notice-format.ts:30`                                                          | 缺失                           | ✗    | 全部 notice 无前缀   |
| 63   | stderr 桥（运行期进回合区）          | `stderr-bridge.ts:80`                                                          | 缺失                           | ✗    | 裸写落输入区         |
| 64   | 宿主噪声行过滤                       | `stderr-bridge.ts:50`                                                          | 缺失                           | ✗    | 会持续刷屏           |
| 65   | 外部日志 tone 判定                   | `stderr-bridge.ts:35`                                                          | 缺失                           | ✗    | 无分级着色           |
| 66   | rule-engine 告警总线订阅             | `runtime/wiring.ts:956`                                                        | 缺失                           | ✗    | 插件告警退回 stderr  |
| 67   | 符号审查事件 notice                  | `runtime/wiring.ts:908`                                                        | 缺失                           | ✗    | 不上屏               |
| 68   | 启动挂起日志补发                     | `runtime/wiring.ts:947`                                                        | 缺失                           | ✗    | 启动期日志不排队     |
| 69   | 非打印控制字符警告                   | `runtime/wiring.ts:899`                                                        | 缺失                           | ✗    | 只累加不提示         |
| 70   | 退出确认合成问答面板                 | `runtime/interaction.ts:1028`、`exit-guards.ts:18`                             | 缺失                           | ✗    | 第二按直接退出       |
| 71   | 清理并退出 / `cleanquit` 二次确认    | `runtime/interaction.ts:1130`、`exit-guards.ts:30`                             | 缺失                           | ✗    | 无面板与删除步骤     |
| 72   | 重启交接与 `/restart`                | `runtime/interaction.ts:1063`、`exit-guards.ts:21`                             | 缺失                           | ✗    | 契约整体未接         |
| 73   | 退出时空会话清理                     | `runtime/lifecycle.ts:448`                                                     | 缺失                           | ✗    | 收尾路径不存在       |
| 74   | Ctrl+D 退出守卫                      | `exit-guards.ts:8`、`runtime/interaction.ts:799`                               | `runtime/keys.ts:196`          | △    | 判据简化且直退       |
| 75   | Ctrl+C 双击窗口与首按清输入          | `exit-guards.ts:17`（750ms）                                                   | `index.ts:219`（1500ms）       | △    | 窗口放宽一倍         |
| 76   | 声音提醒                             | `runtime/lifecycle.ts:576`、`runtime/wiring.ts:587`                            | 缺失                           | ✗    | 从不响铃             |
| 77   | 按键停止催促响铃                     | `runtime/interaction.ts:676`                                                   | 缺失                           | ✗    | 同上                 |
| 78   | 终端过小警告                         | `runtime/lifecycle.ts:40`                                                      | 缺失                           | ✗    | 判据与文案未移植     |
| 79   | 任务块判定口径                       | `runtime/task-status.ts:65`                                                    | `runtime/status-column.ts:112` | △    | 旧两条启发式取消     |
| 80   | 符号宽度自校正                       | `runtime/lifecycle.ts:65`、`layout/markdown.ts:403`、`layout/width-symbols.ts` | 缺失接线（API 在）             | ✗    | 只用静态表           |
| 81   | `/detect-char-width` 手动重测        | `runtime/lifecycle.ts` reprobe                                                 | 缺失                           | ✗    | 无入口               |
| 82   | `TUI_WIDTH_PROBE` / `TUI_WIDTH_DUMP` | `runtime/lifecycle.ts:65`                                                      | 缺失                           | ✗    | 诊断开关失效         |
| 83   | 运行指示闪烁（virt-tick 250ms）      | `runtime/wiring.ts:121`                                                        | 缺失（reducer 在）             | ✗    | 相位不推进           |
| 84   | 符号宽度静态表                       | `layout/width-symbols.ts`、`layout/eaw-table.ts`                               | 同左                           | ✓    | 逐字复制             |
| 85   | 符号统一开关与快照                   | `state/reducer-view.ts:81`                                                     | 同上                           | ✓    | 四字段一致           |
| 86   | components 十件                      | `components/*.ts`                                                              | `components/*.ts`              | ✓    | 零代码差异           |
| 87   | layout 二十六件                      | `layout/*.ts`                                                                  | `layout/*.ts`                  | ✓    | 非注释差异 0         |
| 88   | state 与 renderer                    | `state/*.ts`、`renderer/*.ts`                                                  | 同左                           | ✓    | 仅增 `usage-window`  |

## 3. 运行时与适配（34 项，✓ 15 / △ 9 / ✗ 10）

| 编号 | 功能                               | 旧代位置                                              | 新代位置或缺失                                             | 状态 | 差异                                                                                                                                          |
| ---- | ---------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 启动新建会话                       | `main.ts:843`                                         | `main.ts:161`、`adapter/host-agents.ts:88`                 | ✓    | 新加工厂就绪有界轮询                                                                                                                          |
| 2    | 会话恢复 `--resume` / `-c`         | `main.ts:495`                                         | `main.ts:145`、`main.ts:353`                               | ✓    | `-c` 改同 cwd 优先                                                                                                                            |
| 3    | 会话切换                           | `runtime/session.ts:882`                              | `runtime/history-panel.ts:296`                             | ✓    | 陈旧守卫与重放齐                                                                                                                              |
| 4    | `/new`                             | `runtime/session.ts:999`                              | `runtime/history-panel.ts:381`                             | △    | 缺切后状态回填与自检补发                                                                                                                      |
| 5    | `/fork`                            | `runtime/session.ts:1041`                             | 缺失（仅死副本）                                           | ✗    | 无命令路由                                                                                                                                    |
| 6    | 会话标题                           | `runtime/session.ts:973`                              | `adapter/host-title.ts:27`                                 | ✓    | 走宿主写面                                                                                                                                    |
| 7    | 启动即恢复历史折叠                 | `runtime/session.ts:83`                               | `runtime/session-replay.ts:37`                             | ✓    | 陈旧丢弃等价                                                                                                                                  |
| 8    | 启动与切换回填会话状态             | `runtime/session.ts:56`                               | `index.ts:740`                                             | △    | 只回填模型，goal/todo/mode/policy 无折叠                                                                                                      |
| 9    | 宿主事件订阅与 seq 守卫            | `runtime/wiring.ts:491`、`adapter/dsh-events.ts:346`  | `adapter/host-events.ts:234`                               | △    | 只覆盖 7a 子集，`inbox-claim`/`rule-injection`/`subagent-activity`/`ui-flags`/`workflow`/`command`/`hook`/`retry`/`compaction-prune` 未归一化 |
| 10   | 命令目录同步                       | `runtime/wiring.ts:113`                               | `index.ts:1849`                                            | ✓    | 来源改 `cCommand`                                                                                                                             |
| 11   | 文件提及                           | `runtime/interaction.ts:1336`                         | `runtime/completion.ts:119`                                | ✓    | 逐字节同                                                                                                                                      |
| 12   | 模型目录与思考等级                 | `runtime/wiring.ts:148`                               | `adapter/host-model.ts:98`                                 | ✓    | 另加窗口缓存                                                                                                                                  |
| 13   | 权限/agent 预设目录                | `runtime/wiring.ts:80`                                | `adapter/host-policy.ts:128`                               | △    | agent 预设目录无读取点                                                                                                                        |
| 14   | 状态列四块数据面                   | `runtime/wiring.ts:204`、`runtime/task-status.ts:105` | `runtime/status-column.ts:117`                             | △    | 改 1 秒轮询，缺 jobs 事件推与即时刷新                                                                                                         |
| 15   | 状态列 Pin/Daemon/Group            | `runtime/wiring.ts:248`                               | 缺失                                                       | ✗    | 无服务面                                                                                                                                      |
| 16   | 标题栏 plan 保鲜                   | `runtime/wiring.ts:394`                               | `runtime/probes.ts:79`                                     | ✓    | 单飞判等                                                                                                                                      |
| 17   | 标题栏 flow/daemon/cache/team 保鲜 | `runtime/wiring.ts:330`                               | 缺失                                                       | ✗    | 四项无写入方                                                                                                                                  |
| 18   | 会话别名刷新                       | `runtime/wiring.ts:443`                               | `index.ts:1166`                                            | ✓    | 连续失败告警阈值未迁                                                                                                                          |
| 19   | 启动空会话清理                     | `runtime/lifecycle.ts:375`                            | `state/types.ts:328`（无调用方）                           | △    | 判据在，未接线                                                                                                                                |
| 20   | 退出空会话清理                     | `runtime/lifecycle.ts:448`                            | 缺失                                                       | ✗    | 无清理、无上屏提示、无超时兜底                                                                                                                |
| 21   | 退出码与重启契约                   | `app/exit-guards.ts:8`、`runtime/interaction.ts:800`  | 仅 `index.ts:1057`、`:1902`                                | ✗    | 无交接文件、无 75、无确认面板、无 `/cleanquit`                                                                                                |
| 22   | stderr 桥接                        | `stderr-bridge.ts:80`、`main.ts:260`                  | 缺失                                                       | ✗    | 同上第 2.4 节                                                                                                                                 |
| 23   | 本地输出旁路日志数据面             | `adapter/local-log.ts:148`、`runtime/wiring.ts:636`   | `adapter/shell-log.ts:154`                                 | △    | 只剩 `$` 模式落文件，无读取面与 notice 条目                                                                                                   |
| 24   | 模型面工具 `tui_local_log`         | `adapter/local-log-tool.ts:101`                       | 缺失                                                       | ✗    | 无 `tools.register` 调用                                                                                                                      |
| 25   | notice 历史数据面                  | `adapter/notice-history.ts:79`                        | 缺失                                                       | ✗    | 无回读通道                                                                                                                                    |
| 26   | 模型面工具 `notice_history`        | `adapter/notice-history-tool.ts:96`                   | 缺失                                                       | ✗    | 未注册                                                                                                                                        |
| 27   | `/config` 编辑纯逻辑               | `app/config-edit.ts:39`                               | 缺失（仅死副本适配器面）                                   | ✗    | 无路由                                                                                                                                        |
| 28   | 空会话判据与删除核心               | `state/types.ts:301`、`adapter/dsh-session.ts:541`    | `state/types.ts:301`、`adapter/host-history.ts:171`        | ✓    | 面板路径齐                                                                                                                                    |
| 29   | 会话状态快照                       | `runtime/session.ts:132`                              | `runtime/session-state.ts:24`                              | ✓    | 载荷收窄为四项开关                                                                                                                            |
| 30   | 生命周期与状态行节拍               | `app/status.ts:32`、`runtime/lifecycle.ts:497`        | `runtime/lifecycle.ts:74`、`runtime/status-queries.ts:119` | ✓    | 幂等 dispose                                                                                                                                  |
| 31   | 定时器统一面 `clock-base`          | `app/app-deps.ts:76`                                  | 缺失（直接 `setInterval`）                                 | △    | 不再随时间片撤销                                                                                                                              |
| 32   | 装配依赖面契约                     | `app/app-deps.ts:69`                                  | `app/index.ts:235`                                         | ✓    | 形态改惰读函数                                                                                                                                |
| 33   | 服务惰读与装配降级                 | `main.ts:1099`                                        | `runtime/context.ts:7`                                     | ✓    | 告警一次不掀翻                                                                                                                                |
| 34   | 旧适配器副本去留                   | —                                                     | `adapter/dsh.ts:212` 等 6 件                               | △    | 零引用，易误判功能已具备                                                                                                                      |

## 4. 统计

| 编号 | 领域               | 项数   | ✓     | △     | ✗     |
| ---- | ------------------ | ------ | ----- | ----- | ----- |
| 1    | 命令面             | 45     | 15    | 9     | 21    |
| 2    | 界面与交互         | 88     | 42    | 13    | 33    |
| 3    | 运行时与适配       | 34     | 15    | 9     | 10    |
| 4    | 合计（去重后约数） | 约 120 | 约 60 | 约 25 | 约 54 |

## 5. 修复批次建议

| 编号 | 批次                         | 内容                                                                                                                                                                           | 主要依赖                                     | 量级 |
| ---- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- | ---- |
| 1    | A 命令面补齐                 | 别名（`cls` `exit` `clean` `thinking`）与带参（`model` `provider` `effort`）、`copy`、`init`、`symbol-unify`、`detect-char-width`                                              | 纯本地命令，零新数据面                       | 小   |
| 2    | B 面板族接线                 | `/jobs`、`/skills`、`/tools`、`/workflows`、`/search`、`/group`、`/contract`、`/council`，列表 Enter 的详情/策略/中断三动作                                                    | 需把死副本里的数据面搬到 `adapter/host-*.ts` | 中   |
| 3    | C 退出与日志链               | 退出确认面板、`/cleanquit`、`/restart` 与交接文件、启动与退出空会话清理、stderr 桥与噪声过滤、notice 前缀、声音提醒、小终端警告                                                | `sessionQuery`、`deleteSessionDir` 已在      | 中   |
| 4    | D 状态面 producer 与滚动档次 | Pin/Daemon/Group 三块、标题栏 flow/daemon/team、cache 判定、virt-tick 闪烁、宽度自校正与两个诊断开关、回合区 Step 跳与 Home、会话区近顶扩窗、Ctrl+↑/↓ 半屏、Backspace 回退模式 | 部分需新服务面或宿主能力                     | 大   |

## 6. 待用户裁定的行为差异

| 编号 | 差异                     | 旧代                          | 现状       | 需裁定          |
| ---- | ------------------------ | ----------------------------- | ---------- | --------------- |
| 1    | `Tab` 空输入是否循环焦点 | 不循环（2026-10-14 裁定取消） | 循环三区   | 保留哪种        |
| 2    | `Esc` 是否清空输入       | 不清（只退焦点）              | 清空       | 保留哪种        |
| 3    | `Ctrl+C` 双击窗口        | 750ms                         | 1500ms     | 取哪个值        |
| 4    | `Ctrl+D` 是否先确认      | 弹确认面板                    | 直接退出   | 是否补确认面板  |
| 5    | 回合区 PgUp/PgDn 单位    | 按 Step 跳                    | 固定 10 行 | 是否回到按 Step |
