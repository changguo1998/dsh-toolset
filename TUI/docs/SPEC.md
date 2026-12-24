# TUI 渲染与排版规格（Spec，新代）

> 职责：TUI 包排版与渲染的逐条算法规格——七段流水线、折行与字符宽度、Box 布局、帧几何、各区域规格、排版输出契约、渲染层抗闪烁机制、主题契约
> 不负责：使用说明与命令表（见 `TUI/README.md`）、分层与数据流（见 `TUI/docs/DESIGN.md`）、宿主接口（见 `docs/host/DSH-CTX-API.md`）
> 过期条件：排版管线、折行口径、帧几何或渲染报文策略改动时随代码维护；旧代同名规格未随仓库保留

本规格按**新代当前实现**写：旧代 894 行规格里的历史排查过程、量化脚本与已过时段落不再收录；代码位置一律给相对 `TUI/src/` 的路径。

## 1. 总原则

1. 渲染只有一个字节出口：`renderer/`。排版层（`app/layout/`）只产出 `FrameRow[]` 与几何报告，不写终端。
2. 文本叶逐字符折行只有一处实现：`app/layout/pipeline/wrap.ts` 的 `wrapLeaf`（核在 `app/layout/wrap-core.ts`）；`measure` 的行数必须等于 `wrapLeaf` 的结果长度，不得另算。
3. 帧几何只有一个来源：`app/layout/geometry.ts` 的 `metricsFor`（及各区域尺寸函数）。任何区域尺寸都不在别处再算一遍。
4. 样式只表达语义：排版层写 `ColorName` 或 `#RRGGBB`，渲染层按主题解析为 truecolor；排版层不出现 ANSI 字节（不变量见 §7）。
5. 缺面降级：宿主服务缺失时对应区域整块省略或只提示，不影响其余区域出帧。

## 2. 数据流与七段流水线

```
宿主事件 / 用户输入
  → App 状态（app/state/，reducer 收敛）
  → 排版（app/layout/，纯函数）
  → FrameRow[]（renderer 的 FrameRow / FrameSegment / FrameStyle）
  → 渲染（renderer/，变化行游程 + 报文）
  → 终端
```

内容路径固定七段（`app/layout/pipeline/`，顺序不可交换）：

| 编号 | 段   | 代码位置       | 做什么                                                      |
| ---- | ---- | -------------- | ----------------------------------------------------------- |
| 1    | 分节 | `sections.ts`  | 回合 / 条目切成「节」，节的边界同时是滚动与渐进窗口的粒度   |
| 2    | 解析 | `parse.ts`     | 文本块与 markdown 结构的解析（标题、列表、代码块、表格）    |
| 3    | 分流 | `route.ts`     | 解析结果按目标区域分到会话区与回合区两条内容流              |
| 4    | 结构 | `structure.ts` | 段落 / 列表 / 表格 / 代码块的结构化包装（含缩进与悬挂参数） |
| 5    | 测量 | `measure.ts`   | 自底向上算每个 Box 的高度（叶高 = `wrapLeaf` 行数）         |
| 6    | 摊平 | `flatten.ts`   | Box 树摊平成 `ContentRow[]`（含折叠、裁剪与截断）           |
| 7    | 组装 | `rows.ts`      | 内容行 + 面板 + 行带装配成帧行，回填行带表与 `ContentRow`   |

`pipeline/frame.ts` 是第 1 段与后六段的接缝：把节缓存渲染成会话区与回合区两 pane 的 `ContentRow[]`，并给出**段的键与行数**（`dialogueCounts` / `dialogueKeys` / `activityCounts` / `activityKeys`）供滚动定位；`dropped` 表示有更早内容未物化（调用方据此插「更早回复已折叠」占位行）。

**渐进窗口按回合丢弃**：窗口初值物化 `DIALOGUE_KEEP_REPLIES` 个尾部回合组，更早的节不参与排版；近顶滚动时按步扩窗（最多 4 轮）。丢弃粒度是「组」而不是行，保证滚动锚点在窗口变化时仍稳定。

## 3. 折行与字符宽度

### 3.1 折行（`wrapLeaf`）

- 可用宽：叶内第 0 行 = `width - prefixW`；其余行 = `width - hanging`（悬挂缩进在基准宽里已减）。
- 先按 `\n` 切物理行：空物理行保留为空行；空输入产出一行空段；行数即渲染高度。
- 超宽单字符（字符宽 > 可用宽）强制放下，不丢字符。
- 相邻同样式段合并后再输出（样式段不因折行而增多）。
- `balance: true`（仅在无 `\n` 时生效）：行数不变，收窄列宽让各行尽量等宽（标题、短条目用）。
- 提示行不走 `wrapLeaf`：`frame-rows.ts` 的 `wrapHintLine` 先按 `·` 边界折行，单条目超宽再按显示宽度硬折，最多 2 行（见 §5.7）。

### 3.2 字符宽度

- 字宽口径：`app/layout/markdown.ts` 的 `displayWidth`；East Asian Width 精确表在 `app/layout/eaw-table.ts`（零宽区间表为模块常量）。
- 代码块内制表符固定展开为 4 列空格（`CODE_TAB_WIDTH`，不按终端 tab stop 推进）；宽度未知的字符落到「按需实测」通道。
- 按需实测：首帧后与每次按键、每秒节拍各取一批待测字符，经 `renderer.probeSymbolWidths` 用 CPR 应答实测，值变化即整帧重绘。
- 实测开关：`TUI_WIDTH_PROBE=0` 只读静态表、不实测、不写列表（排查静态表基线时用）。
- 列表落盘：宿主 `profileContext.dir` 下 `tui-width-symbols.json`（缺目录只留内存）。
- 诊断落盘：`TUI_WIDTH_DUMP=<文件>` 把每批实测写入文件（0600），行形制三类：`U+XXXX <char> measured=N effective=M`、`REJECT …`、`VOID reason=…`；未设开关零开销。

## 4. Box 模型与布局算法

- 尺寸声明：Box 声明宽、高、伸缩与对齐（`app/layout/box.ts`）；声明可以只给一维。
- 测量：**宽先于高、交替细化**，`measure` 自底向上汇总（`pipeline/measure.ts`）。
- 分配：`allocate` 自顶向下按声明切分，**越精确的指定优先级越高**；父未声明时按默认分布给子（`fit` 语义）。
- 填充：`fill` 阶段按叶子摊平、必要时折叠或裁剪（`app/layout/fill.ts`）；不允许出现「测量高度 ≠ 填充行数」。
- 表格：解析、列宽、网格三段都走同一套 Box 与 `grid.ts`，不新增块类型。

## 5. 帧几何与各区域规格

### 5.1 帧几何（`geometry.ts` + `frame-rows.ts`）

- 纵向：`topHeight = rows - statusHeight - footerHeight - hintHeight - SEPARATOR_ROWS`；`SEPARATOR_ROWS = 2`（上/中/下三区之间的两条横线）。
- 状态行可多行溢出（按实际行数压顶部区域）；按键提示行 1 至 2 行，空文案也占位 1 行。
- 横向：状态列宽 `statusColWidth = cols / layout.statusColumnDivisor`（缺省 3 ≈ 1/3，最低 20 列，含右缘分隔竖线）；`historyWidth = cols - statusColWidth`。
- `TITLE_BAR_ROWS`、`FRAME_LEFT_COLS` / `FRAME_RIGHT_COLS` 为帧左右留白常量；行带表由 `FrameGeometry` 纯推导，供渲染层做段级增量。

### 5.2 标题栏

段序（从左到右）：

1. 预设段：预设符号 + 预设名（无预设则整段省略）。
2. 环境 / 行为组：沙箱、审批策略、符号统一、声音提醒、任务靶子（目标 + 心跳，始终显示）、定时（待接定时条目，当前恒灰）、Agent Teams（空格分隔，颜色即语义）。
3. 分隔符 `•`。
4. 工作流组：plan 段位、flow-track（服务未读到则整项省略）。
5. 会话别名 `@别名`（`cSync.aliasList` 有该会话条目才显示）。
6. 标题（独占剩余宽度）。

让位顺序（窄终端）：① 去预设段 → ② 去别名段 → ③ 去整组符号 → ④ 标题截断（至少保留 8 列）。新代**不显示详略符号**（`/collapse` 与 `/verbose` 仍可用，只是无符号指示）。

靶子颜色：有目标且 `cPush.status().mode === "automatic"`（心跳开）绿 / 有目标但 `paused`（心跳停）黄 / 无目标或读不到推进状态灰。定时符号：2026-12-24 起与 c-push 解绑，保留位置且恒灰，定时能力另立条目。

### 5.3 状态列（左列，`components/StatusColumn.ts` + `runtime/status-column.ts`）

- 六块：Goal / Todo / Jobs / Agents / Task / Memory；Pin / Daemon / Group 因本仓无服务面整块省略。
- Todo：数据源是 c-flow 的「当前节点 + 同父兄弟」——同一层并列，当前节点标 `●` 且 active，其余兄弟按节点状态取 `○` / `✓` / `✗` / `□`，标题 `Todo 完成数/总数` 按这批兄弟算；宿主 `todo/write` 不再进状态列（事件与状态字段保留）。
- Task：取 `cFlow.status({ sessionId })` 回执的「根 → 当前节点」路径，纵向排列、末位为当前帧，标题给未完成数 / 整树节点数；「整树完成」时保留末节点完成态，不出现空态。
- Memory：取 `cMemory.recall()` 的 C 级保持项（每 owner 一条，正文取首行），块头 `Memory`（不带计数），条目行带 `•`、owner 与正文首行；空列表去块，读失败保留既有快照，缺面整块省略。
- 保鲜：随状态行 1 秒节拍各读一次快照（Memory 走独立探针），值变化才落状态（不误清空既有快照、不阻塞出帧）。
- 折叠四级：L0 不折叠 → L1 隐藏已完成 → L2 只留进行中 → L3 进行中压 1 行；按帧高自动选级。L3 下 Task / Todo 的标题与条目同样只占 1 行（超宽截断）。
- 隐藏态：`Ctrl+S` 收起后列宽归 0、右缘竖线不画；状态列快照不再读取，但标题栏靶子（`cFlow.status` + `cPush.status().mode`）与 flow-track 符号仍由同一路轻量探针刷新。
- 交互：`Ctrl+S` 聚焦 / 收起两态；聚焦时 `↑/↓` 与 `PgUp/PgDn` 滚该列。

### 5.4 会话区

- 锚点模型：滚动位置 = **段键 + 段内行**；段键失效回落「距底偏移」，故底部新增、窗口 resize、向上扩窗都不移动锚定内容。
- 翻页单位：整 Turn（`PgUp/PgDn` 与 `Home` 按回合跳）。
- 近顶扩窗：滚到窗口顶部附近时先扩窗（物化更多回合组）再位移，最多 4 轮。
- 半屏：`Ctrl+↑/↓` 半屏滚动；`Ctrl+E` 聚焦会话区（同区再按收起）。
- 顶部占位：`dropped > 0` 时插一行「更早回复已折叠」。

### 5.5 回合区

- 内容生命周期：随事件流增量生长（step 头 + 条目行），回合结束后定型。
- 显示开关：`/verbose` 按类别显隐（think / tool / reply / all），`/collapse` 按类别压 1 行；两者共用同一套六开关。
- 翻页单位：按 Step（`PgUp/PgDn`），`Home` 一次到顶；`Ctrl+T` 聚焦回合区。
- 排列：按视觉宽高比与黄金分割比自动选上下 / 左右（`layout.activityPlacement: auto`，可强制 `vertical` / `horizontal`）。
- 运行指示闪烁：`virt-tick` 驱动的运行中指示只在必要时重绘对应行（不整帧重绘）。

### 5.6 输入区

- 模式前缀：光标在输入开头时 `<` / `!` / `$` 切模式（followup / 打断 / 本地 shell），提交后回落默认 `>`；提示行同步显示模式。
- 多行输入是一块：`Enter` 提交、`Ctrl+J` 换行；内容按显示宽度折行，宽度随区域。
- 左右交错留白：对话正文按 `messageGutter` 交错留白，用户块与模型块不同侧。

### 5.7 提示行

- 位于输入区下方、独立占位（不画横线），1 至 2 行；空文案占 1 行。
- 折行：优先 `·` 边界；单条目超宽按显示宽度硬折；超过 2 行截断，不吞正文区。
- 文案由 `layout/hints.ts` 单一来源产出；面板态提示行显示该面板当前实际键位（`commandPanelHint` 等），面板内容区不再重复画提示。

### 5.8 面板

- 面板是框内窗口，有自己的按键焦点（`layout/focus-frame.ts`）；面板态按键整键被面板接管，不落入输入区。
- 共享列表面板：`/task` `/guard` `/agents` `/memory` `/files` `/jobs` `/skills` `/tools` `/search`；`↑/↓` 移行、`PgUp/PgDn` 整页、`Enter` 主操作（`/jobs` 取消、`/skills` `/tools` 取详情、`/search` 展示链接、其余详情；带 `blockedReason` 的行先关面板再提示）、`/task` 空格展开/折叠、`r` 手动重拉（支持刷新的列表）、`Esc` 关闭；打开期间 2 秒保鲜重拉（`/task` 保留用户折叠选择），关闭即退场。
- `/tools` 经 rc.4 `tools.getAll(agent)` / `tools.get(name, agent)` 读取当前 Agent 可见工具面；PTC 根下只列 `run_code` 程序入口，其余面板不受影响。
- 面板与输入区同高（不随面板开合变化），面板关闭后输入区内容仍在。

### 5.9 符号归一（渲染管线）

- 入口：App 的 `#normalizeText()` 在 `/symbol-unify` on 且 `symbolNormalizer` 服务可用时返回
  `(text) => string`，否则返回 `undefined`；经 `FrameLoopOptions.normalize → buildFrame →
buildTopRegion → pipelineContent → structure` 传入（`app/index.ts`、`runtime/frame.ts`、
  `layout/frame-build.ts`、`layout/top-region.ts`、`layout/pipeline/frame.ts`）。
- 作用面：`structure.ts` 的 `normalizedText` 对**正文段落**（顶层段落、引用 / 列表内段落、表格单元格）
  应用替换（保留分段样式）；用户块与代码块跳过。替换在测量 / 折行之前完成，故折行、宽度与行数按
  归一后的文本计算；不修改节缓存与原始缓冲。
- 缓存：`rows.ts` 的行缓存键加入归一开 / 关态（`n0` / `n1`），`/symbol-unify` 切换后历史行不复用
  旧归一结果；关闭后重新渲染原文。
- 与审查共用同一别名表（`app/symbol-normalizer.ts`）；展示层归一不掩码代码段，审查侧另行掩码
  围栏与内联代码。

## 6. 排版输出契约

`FrameRow` / `FrameSegment` / `FrameStyle` 定义在 `renderer/screen.ts`（`TUI/src/renderer/screen.ts`）：

- `FrameRow = { segments: FrameSegment[] }`，一行一屏行。
- `FrameSegment = { text: string; style?: FrameStyle }`，`text` 不含 ANSI。
- `FrameStyle`：`fg` / `bg`（`ColorName` 或 `#RRGGBB`）+ `bold` / `italic` / `underline` / `strike`。

不变量（排版层义务，渲染层据此当纯字节通道）：

1. 段内 `text` 绝不含 ANSI 序列。
2. 每行显示宽度等于该区域宽（回合区行不补齐到整宽属允许的例外：行尾不留空格）。
3. 帧行数等于终端高（`rows`），不得少行或多行。
4. caret 位置随帧一起给渲染层，参与「行是否变化」的比较。

## 7. 渲染层

- 唯一字节出口：`renderer/index.ts` 组装报文，`renderer/screen.ts` 定义行与段、写出报文；`renderer/input.ts` 解码键序列；`renderer/terminal.ts` 管 raw mode 与备用屏。
- 先擦后写：每行写前发 `ESC[K`（行首擦到行尾），**不写行尾 `ESC[K`**——回合区行不补齐整行，行尾擦会吃掉整宽行的末字。
- 清屏只在首帧一次；后续全帧（resize / 主题切换 / `Ctrl+L`）改为绝对定位 + 逐行覆盖重写，帧下方残留用「定位到帧下一行行首 + `ESC[J`」清除。
- 同步输出：整帧与区间报文首尾包 `ESC[?2026h` / `ESC[?2026l`（DEC 2026），不支持的终端无损忽略。
- 光标管理：报文期间 `ESC[?25l` 隐藏，末尾定位 caret 后 `ESC[?25h`；`reset()` 兜底恢复。
- 段级 SGR：每个样式段以主题基底前景 / 背景收尾，不用 chalk 的 `39m` / `49m`（浅色主题会回到终端默认色）。
- 增量：逐行比较新旧帧（按主题序列化文本，caret 参与），把**连续变化行**切成若干区间（`changedRuns`），段表一致时先按帧段收敛（`changedIntervals`），段表变化则退化为整帧游程比较；增量帧绝不 `ESC[2J`。
- 合帧：`paint()` 只标脏并排队一个 microtask，同一 tick 多次标脏只出一帧；`flushPaint()` 同步冲刷，`paintNow()` 立即出帧（首帧、测试、即时可见路径）；跨回合帧率上限由 `frameIntervalMs` 给（真实接线默认 100ms ≈ 10Hz，0 = 不限）；`dispose()` 丢弃待处理帧。

## 8. 主题契约

- 语义色名由 `renderer/theme.ts` 的 `ColorName` 定义（如 `red` / `yellow` / `blue` / `gray`…），主题给每个语义名一个 `#RRGGBB`。
- 主题来源：`tui.config.json` 的 `theme` 段与 profile patch 的 `colorschema` 段；插件 config 顶层 `theme`（`dark` / `light`）优先于 `colorschema.active`；非法色值告警后逐级回退，不抛错。
- 解析与校验在 `renderer/theme-config.ts`：色值须 `#RRGGBB`，ansi / bright 组须 8 项。
- 切换主题只改渲染层的解析表并请求整帧重绘，排版层不感知主题。

## 9. 与旧代的口径差异

| 编号 | 项         | 旧代                                | 新代                                                                                                                                                   |
| ---- | ---------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | 本地命令   | 21 条                               | 40 条（含 6 个别名），且不登记进 `cCommand`                                                                                                            |
| 2    | 标题栏     | 含详略符号                          | 无详略符号；定时符号与 c-push 解绑（待接定时条目，恒灰），flow 符号接 pipeline8；靶子始终显示（目标 + 心跳）                                           |
| 3    | 状态列     | 九块                                | 六块（含 Memory 块；Pin / Daemon / Group 无服务面，整块省略；Todo 与 Task 改取 c-flow 任务树）                                                         |
| 4    | 模型面工具 | `tui_local_log` / `notice_history`  | 单工具 `c_log`（来源 shell / notice）                                                                                                                  |
| 5    | 宽度实测   | 单一开关                            | `TUI_WIDTH_PROBE` 管实测与落盘、`TUI_WIDTH_DUMP` 管诊断落盘                                                                                            |
| 6    | 列表 Enter | 详情 / 策略 / 中断三动作按面板      | 主操作按命令分派（`/jobs` 取消任务、`/skills` `/tools` 取详情、`/search` 展示链接）                                                                    |
| 7    | 配置       | `localLog`、`provider`/`model` 回落 | 移除 `localLog` 与旧模型回落；新增顶层 `theme`、`messageGutter`、`/settings` `/config` 与热更新                                                        |
| 8    | 符号统一   | 接 symbol-normalizer                | TUI 自带（旧代 symbol-normalizer 并入）：开关 / 图标 / 快照保留；on 时展示层归一 + 回合审查提示 / 反馈，指南段经 `systemPrompt.section` 注册，off 原样 |

## 10. 已知边界与已评估未采用

边界：

1. 宽字符跨界：折行按显示宽度逐字符判，不做字素簇（组合字符）级切分。
2. 极窄终端：状态列最低 20 列、提示行最多 2 行、标题栏四级降级之外不再保证可读。
3. 回合区行不补齐整宽，故渲染层必须依赖「先擦后写」。
4. 符号统一：展示层归一作用于正文段落（含引用 / 列表 / 表格；用户块与代码块跳过），不重写会话正文、不阻断回合；回合审查、逐符号冷却与 `followup` 注入在 `app/symbol-normalizer.ts` 与 `main.ts`，标点 / 间距只做指南引导；`/symbol-unify` off 或服务缺失时原文透传。

已评估未采用（代码未变，结论仍适用；重新评估的触发条件是帧行数 / 宽度出现数量级增长，或真机卡顿定位到终端写入量）：

1. 列级（单元格）局部重写：收益仅每行右半段，代价是自行处理宽字符跨界与残留清理。
2. 行序列化结果缓存：收益上限约 0.03 ms/帧，且行对象每帧新建，缓存命中率低。
3. 滚动区（DECSTBM）「只移动不重画」：JS 侧已非瓶颈，且引入终端状态污染风险（子进程泄漏 DECSTBM / DECOM 会把视口整体下移）。
