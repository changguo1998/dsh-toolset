# 新代实现 批次 7: 业务级（TUI 与偏好骨架）（接取条目：docs/BACKLOG.md「新代实现 批次 7: 业务级（TUI 与偏好骨架）」）

状态：决策　　开启：2026-12-07　　关闭：-

本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。关闭后归档于 `docs/archived/`。
工作树：`.worktree/new-gen`（分支 `next`）。方案依据：`docs/new-generation/IMPLEMENTATION.md` 第 4 节批次表第 7 行、5.20（偏好骨架）、5.21（TUI，含第 11 条复用边界与第 12 条 7a/7b/7c 交付分段）；`PACKAGES.md` 第 20、21 节。

## 目标

1. 重建 `TUI` 包（`@dsh-toolset/tui`，目录 `TUI`），按 5.21 分三段交付：7a 输入 / 流式渲染 / 工具区 / 审批面板 / 状态行；7b 命令 / 面板 / 主题；7c cache 段 / 标题 / 用量统计。
2. 建 `preference-analysis` 骨架（已落地，见执行记录 2）。

批次判据：7a 在临时 profile 完成最小交互；7b 命令与面板可用；7c cache 段、标题与用量统计可用；重启后恢复会话；偏好骨架 `check` / `build` / `test` 通过。

## 计划改动文件清单

1. 新增包目录 `TUI/`：`package.json`（`bin` / `dsh.bundle` / 依赖）、`tsconfig.json`、`cordis.patch.yml`、`LICENSE`、`README.md`、`PLAN.md`、`TASKS.md`、`DESIGN.md`。
2. `TUI/src/renderer/`（从 `main` 原样复制 6 个文件）与 `TUI/src/app/layout/`（含 `pipeline/`，41 个文件）、`TUI/src/app/layout.ts`（复制），`TUI/src/app/components/{TextInput,ApprovalPrompt}.ts`（复制）。
3. `TUI/src/app/state/`（类型底座，范围按决策 2）、`TUI/src/app/adapter/`（按新架构重写的事件归一化子集）、`TUI/src/app/runtime/`（装配与生命周期，重写）、`TUI/src/app/{keys,status,app-deps,index}.ts`、`TUI/src/main.ts`（重写）。
4. `TUI/bin/tui.js`（启动器，范围按决策 3）、`TUI/demo/`（按 7a 需要取舍）。
5. `TUI/tests/`：从 `main` 复制纯 renderer / layout 用例，其余按 7a 重写。
6. 已建 `preference-analysis/`（骨架 7 个文件，`PLAN.md` / `TASKS.md` 待补）。
7. 文档：`docs/BACKLOG.md`（已登记进行中）、`docs/new-generation/IMPLEMENTATION.md`（5.20 / 5.21 按实现回写）、`docs/new-generation/PACKAGES.md`（第 21 节如需）、本文件。
8. 不动：批次 1–6 的 19 个包（除 7a 需要的只读面调用，不改它们）、根脚本与根清单、`docs/host/`、`docs/STATUS.md`、`docs/ROADMAP.md`。

## 调研（源：`main` 分支 `TUI/`，只读核对）

1. 入口形态：`TUI/src/main.ts`（1316 行）是 cordis 插件，导出 `name = "tui"`、`inject = ["agents"]`、`apply(ctx, config)`；`apply` 内用宿主 `agents.create` / `agents.resume` 建会话再装配 App。`bin/tui.js`（92 行）是双态启动器：profile 里包就绪时委托 `dsh --profile …`，否则退化为 mock demo。`package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`。
2. 目录规模（`src` 140 文件 42710 行）：`renderer/` 6 件 1880；`app/` 顶层 20 件 3513；`app/adapter/` 34 件 9185；`app/state/` 15 件 3816；`app/layout/`（含 `pipeline/`）41 件 12931；`app/runtime/` 13 件 7490；`app/components/` 10 件 2579；`main.ts` 1316。
3. 耦合面：`renderer/`、`app/layout*`、`app/components/` 的外部 import 为零（只有 `node:*` 与包内相对 import），可原样复制；真耦合是内部状态类型 —— layout 的 20 个文件与 components 的 7 处 import `../state.ts` 的 `AppState` / `HistoryRow` / `PickerState` / `InputStatus` / `ActivitySwitches` / `GoalEntry` / `QuestionPanelState` 等。
4. 事件与状态：旧适配层 `runtime.on` 订阅 `session/event`、`goal/activation-changed`、`agent/assistant-stream`、`agent/status`、`subagent/start|end`、`approval/request`、`user-questions/request`，另 `jobs.events.subscribe`；`session/event` 内部再按 turn / step / tool / approval 等分派，归一化为约 45 个事件类型。状态模型 15 件 3816 行，`App` 持一个 59 字段的 `AppContext`。
5. 测试规模：`tests` 159 文件 56889 行；按依赖分桶 —— 纯 renderer / layout 可复制 26 件 5098 行，依赖状态类型 49 件 13377 行，依赖旧适配层 69 件 34827 行（需重写）。两件用例引用旧包名，两件用冻结夹具（`focus-frame-legacy.json`、`status-column-old.ts` 524 行旧实现副本）。
6. 7a 复制体量约 1.53 万行（`renderer` 1880 + `app/layout` 12931 + `layout.ts` 129 + 两个组件 342，占 `src` 的 36%）；7a 需重写约 0.35–0.5 万行（入口、事件归一化子集、工具区状态、审批面板、状态行、输入与装配）与约 15 件用例。
7. 风险：状态类型是隐式契约（改字段会一次爆出数十处编译错）；适配层是事件契约薄处（旧 `adapter.dsh.test.ts` 7590 行整体作废）；两件夹具/冻结帧与旧实现耦合，复制后会先在这些地方失败。

## 决策

用户 2026-12-07 裁定后逐项填「选定」。分组：复制边界（1–2）、入口与事件（3–4）、7a 界面范围（5–6）、测试与提交（7–8）。

1. 复制边界（5.21 第 11 条落地）
   - (a) 按调研第 6 条原样复制 `renderer/` 全 6 件、`app/layout/` 41 件、`app/layout.ts`、`components/{TextInput,ApprovalPrompt}.ts`（约 1.53 万行），其余按新架构重写
   - (b) 只复制 `renderer/` 与 `app/layout/`，两个组件也重写
   - (c) 完全不复制，7a 自研精简渲染与布局
   - 选定 **(a)**（用户 2026-12-07 按推荐裁定）。理由：这些文件外部依赖为零，且正是 5.21 所述「未改」部分；自研等于把旧代 41 个布局文件重写一遍，风险与工作量都更大。

- 补充（2026-12-07 实测）：(a) 的 50 件自身不构成编译闭环，须连同 import 闭包一起复制；实测复制面为 110 件 / 30936 行，逐件见下文「复制清单」节。

2. 状态类型子集的取法（复制 layout 的前置）
   - (a) 先整份复制 `app/state/types.ts`（791 行）作类型底座，新事件只做映射写入
   - (b) 自建精简类型面，改 layout 与 components 的 23 处 `../state.ts` import
   - (c) 整份复制后按 7a 用例逐步裁剪字段
   - 选定 **(a)**（用户 2026-12-07 按推荐裁定）。理由：改 import 面等于动 1.5 万行复制体的边界；(a) 让复制体零改动，状态模型的裁剪留到 7b/7c。
3. 入口与启动器
   - (a) 沿用旧代形态：cordis 插件（`inject: ["agents"]` + `apply` 内建会话）+ `bin/tui.js` 双态启动器（含 mock demo）
   - (b) 只做插件，不做 bin（profile 里用 `dsh` 直接起）
   - (c) 插件 + 简化启动器（只委托 `dsh`，不保留 mock demo）
   - 选定 **(b)**（用户 2026-12-07 裁定）：只做 cordis 插件，不声明 `bin`，用户经 `dsh --profile <p>` 起界面；自定义参数照旧可用（声明 `inject: ["cmdlineArgs"]`，用自己的 commander program 调 `@deepseek-ai/dsh-cmdline` 的 `parseCmdline`）。理由：`tui` 命令名可由后续需要时再加，插件形态已满足宿主装配契约。
4. 事件接入方式
   - (a) 直接订阅宿主事件（`ctx.get("agents")` 的 runtime 事件 + `session/event`），与旧代同形
   - (b) 一律经 `cCascade.subscribe` 取事件
   - 选定 **(a)**（用户 2026-12-07 按推荐裁定）。理由：TUI 需要 `agent/assistant-stream` 与 `approval/request` 这类高频 / 应答型事件，`c-cascade` 的事件面是给插件消费的归一化面，接进来反而多一层；5.21 第 3 条也写的是「直接订阅宿主会话 / 回合 / 工具 / 审批事件」。
5. 审批面板接入
   - (a) 以 `cBoundary` 观察者身份注册在 `approval` 时机，只缓存会话历史上下文；面板数据另从 `approval/request` 事件取
   - (b) 观察者注册在 `pre-execute` 时机
   - (c) 不走 `cBoundary`，只用宿主 `approval/request` 事件
   - 选定 **(a)**（用户 2026-12-07 按推荐裁定）。理由：5.21 第 3 条定的就是「观察者 + 只缓存历史上下文」；(b) 的时机在审批之前，拿不到审批记录。
6. 7a 的界面范围
   - (a) 只做五件事：输入区、流式渲染（会话区）、工具区、审批面板、状态行；状态列与提示行留 7b
   - (b) 追加状态列（旧代 `StatusColumn` 666 行 + 相关 reducer）
   - (c) 追加提示行与命令补全
   - 选定 **(a)**（用户 2026-12-07 按推荐裁定）。理由：5.21 第 12 条把 7a 定为「输入 / 流式渲染 / 工具区 / 审批面板 / 状态行」，范围越大越难在本段收敛。
7. 测试策略
   - (a) 复制纯 renderer / layout 的 26 件用例（5098 行），7a 新写约 15 件覆盖入口装配、事件子集、工具区、审批面板、状态行、输入
   - (b) 复制 26 件并另外重写全部状态 / 适配用例
   - 选定 **(a)**（用户 2026-12-07 按推荐裁定）。理由：状态与适配用例依赖旧契约，重写等于重做 3.5 万行；本段只保证「复制体不改、新代码有覆盖」。
8. 提交分段
   - (a) 7a / 7b / 7c 各一次提交（三次），每次过后按批次判据验收
   - (b) 三段合成一次提交
   - 选定 **(a)**（用户 2026-12-07 按推荐裁定）。理由：5.21 第 12 条要求 7a 是「最小闭环」并依次验收，分开提交才能让每次提交对应一个可运行状态。

9. 状态层的取法（7a 第二步前置）
   - (a) 保留复制来的 `app/state/`（`types.ts` / `initial.ts` / `actions.ts` / `reducer.ts` / 9 件 `reducer-*.ts` / `updates.ts` / `panels.ts`）作 7a 状态层，新控制器只负责「事件归一化 → action → dispatch」，个别字段按键位与界面范围重构
   - (b) 按分类表整份重写状态层，只留 7a 需要的七类 action
   - 选定 **(a)**（用户 2026-12-07 裁定「可以留着，但部分内容可能需要重构」）。理由：这批文件是纯函数、无宿主依赖、类型完整，复用后 7a 只需新写控制器与事件子集；重写会先花一遍工量，7b 接线时还要再改一遍。

## 旧代功能分类与复制 / 实现分工

依据 `main` 分支 `TUI/docs/DESIGN.md`（584 行）、`TUI/docs/SPEC.md`、`TUI/docs/COMMANDS-SPEC.md` 与 `TUI/src` 的 import 闭包整理。
「处置」列口径：`复制` 表示逐字节复制并保留；`重写` 表示只借设计、代码按新架构重写；`不复制` 表示不进本包。

| 编号 | 逻辑分类           | 旧代规模                                                                                                          | 已实现的能力                                                                                                    | 处置                                    | 落段   |
| ---- | ------------------ | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------ |
| 1    | 终端渲染基座       | `renderer/` 6 件 1880 行                                                                                          | 帧缓冲与变化行游程重写、DEC 2026 同步输出、ANSI 键解码、truecolor 主题与槽位、宽度实测、raw mode 与退出恢复     | 复制                                    | 7a     |
| 2    | 排版基础件         | `app/layout/` 25 件 7143 行                                                                                       | Box 代数类型、宽高分配与摊平、框线网格、表格列宽求解、markdown 行内解析、焦点框整帧覆写、折行与排版缓存         | 复制                                    | 7a     |
| 3    | 内容管线           | `app/layout/pipeline/` 16 件 5788 行                                                                              | 七段流水线：分节、解析、分流、结构、测量、摊平、组装，段间以显式 IR 交接                                        | 复制                                    | 7a     |
| 4    | 帧几何与顶层装配   | `layout.ts` 129 + `geometry.ts` 465 + `frame-build.ts` 440                                                        | 四区域高度分配、黄金分割比自动排列、视口定位、滚动上限回填                                                      | 复制（`layout.ts` 是纯重导出）          | 7a     |
| 5    | 内容渲染规则       | `content-rules`、`tool-line`、`notice-line`、`run-virt`、`width-symbols`、`eaw-table` 6 件 692 行                 | 工具三类行（名字、参数、结果）、notice 分级着色、运行中相位符号、字符宽度表                                     | 复制                                    | 7a     |
| 6    | 输入区             | `components/TextInput.ts` 122 + 输入历史 reducer                                                                  | 多行按显示宽度折行编辑、光标跟随滚动、Ctrl+P 与 Ctrl+N 输入历史                                                 | 复制组件，按键接线重写                  | 7a     |
| 7    | 状态行             | `status-line.ts` 347 + `status.ts` 198                                                                            | 模型、用量、缓存命中、git 分支、沙箱段，1 秒合并节流查询                                                        | 渲染复制，查询器重写                    | 7a     |
| 8    | 会话区             | 内容管线产物、排队块、用户块符号                                                                                  | 渐进窗口物化、语义位置滚动、右对齐用户块、终态符号与排队块钉底                                                  | 复制                                    | 7a     |
| 9    | 回合区             | 内容管线产物 + `markFinalSummary`                                                                                 | 固定高度、底部对齐、详略两态与 think、tool、step 三档                                                           | 复制                                    | 7a     |
| 10   | 审批面板           | `components/ApprovalPrompt.ts` 220 + `adapter/dsh-approval.ts` 178 + 交互族                                       | 两窗滚动、拒绝倒计时、y/n 与数字直答、无效键提示                                                                | 复制组件，应答链重写                    | 7a     |
| 11   | 状态模型           | `app/state/` 15 件 3816 行                                                                                        | 59 字段 `AppState`、9 组纯 reducer、按会话隔离的 goal 与 todo 与模型与策略                                      | 保留作 7a 状态层，按需重构              | 7a     |
| 12   | 宿主适配层         | `app/adapter/` 34 件 9185 行                                                                                      | 59 类宿主事件归一化、seq 守卫、非流式补发、历史回放、jobs 订阅、搜索聚合、锚定工具引导                          | 重写，7a 只接会话与回合与工具与审批子集 | 7a、7b |
| 13   | 运行时装配         | `runtime/` 13 件 7490 + `index.ts` 154 + `main.ts` 1316                                                           | App 壳、绘制节律合帧、按键分派、生命周期、退出与重启契约、清理空会话                                            | 重写                                    | 7a     |
| 14   | 配置               | `config.ts` 335 + `theme-config.ts` 195                                                                           | `tui.config.json` 归一化、主题段解析、非法值回退                                                                | 复制                                    | 7a     |
| 15   | 提示行             | `hints.ts` 164                                                                                                    | 按键提示文案按状态切换，冷门键提示                                                                              | 复制                                    | 7b     |
| 16   | 标题栏             | `layout/title-bar.ts` 269                                                                                         | Nerd Font 状态符号组、plan 四态、窄宽四级让位                                                                   | 复制                                    | 7b     |
| 17   | 状态列             | `components/StatusColumn.ts` 666                                                                                  | Goal、Todo、Jobs、Agents、Task、Flow、Pin、Daemon、Group 九块、四级折叠、Ctrl+S 收起                            | 复制                                    | 7b     |
| 18   | 问答面板           | `components/QuestionPrompt.ts` 531 + `question-transition.ts` 157                                                 | 两窗滚动、Tab 切窗、面板内编辑光标、多题标识                                                                    | 复制                                    | 7b     |
| 19   | 模型选择           | `components/ModelPicker.ts` 290 + `picker-filter.ts` 132 + `model-transition.ts` 142                              | provider、model、effort 三列联动、匹配度排序筛选、星号预选                                                      | 复制                                    | 7b     |
| 20   | 状态选项面板       | `components/StatusPanel.ts` 82                                                                                    | `/policy` 与 `/permission` 的选项面板与写回                                                                     | 复制                                    | 7b     |
| 21   | 列表面板族         | `components/CommandListPanel.ts` 132 + 面板保鲜                                                                   | `/skills`、`/agents`、`/tools`、`/task`、`/guard`、`/loop`、`/workflows`、`/search`、`/jobs` 共用面板与定时重拉 | 复制                                    | 7b     |
| 22   | 历史会话面板       | `components/HistoryPanel.ts` 297                                                                                  | 十阶段状态机、切换、删除、批量标记、清理确认链                                                                  | 复制                                    | 7b     |
| 23   | 命令面             | `commands.ts` 617（40 项目录）+ `runtime/commands*.ts` 1918                                                       | 本地命令路由、宿主注册表转发、帮助与补全同源目录                                                                | 目录复制，分派重写                      | 7b     |
| 24   | 命令补全与文件提及 | `components/CommandCompletion.ts` 139 + `file-mention.ts` 98                                                      | 前缀匹配候选、`@` 路径提及、去抖与在途取消                                                                      | 复制                                    | 7b     |
| 25   | 会话恢复与快照     | `session-ui-state.ts` 139 + `history-normalize.ts` 461 + `session-records.ts` 303                                 | `tui-state.json` 快照、历史事件折叠、会话列表排序                                                               | 重写                                    | 7c     |
| 26   | 诊断与旁路         | `perf.ts` 45 + `pipeline/memlog.ts` 113 + `local-log*.ts` 398 + `notice-history*.ts` 556 + `stderr-bridge.ts` 128 | 性能日志、旁路 jsonl、notice 历史查询工具、stderr 改道回合区                                                    | 按需实现                                | 7c     |
| 27   | 基准与脚本         | `bench/` 1 件 + `scripts/` 4 件                                                                                   | 排版性能基准、宽度表生成、PTY 冒烟                                                                              | 不复制                                  | -      |

明确不做（口径同旧代 DESIGN「规划与边界」）：多会话并行、thinking 展开与收起、flex 与 grid 自动布局引擎、样式继承、嵌套滚动、可复用 Panel 基类、Overlay 覆盖层构造子、renderer 承担排版。
旧代已评估暂缓：feedback 评价、嵌套 markdown、`compaction/summary` 持久化、`request/header` 等调试向事件、`team/*`。

## 复制清单（7a 第一步：110 件 / 30936 行）

清单由 `main` 分支 `TUI/src` 的 import 闭包算出，闭包自洽、外部 import 为零（只 import `node:*` 与包内相对路径）。
起点是 7a 要原样留用的 50 件（`renderer/` 6 件、`app/layout/` 41 件、`app/layout.ts`、`components/{TextInput,ApprovalPrompt}.ts`，15282 行），
闭包把它们依赖的 60 件一并带入（15654 行）。带入的主因是决策 2a：`app/state/types.ts`（791 行）要整份作类型底座，
而它自身 import 了 `adapter/dsh.ts`、`commands.ts`、`config.ts`、`file-mention.ts`、`layout.ts`、`pipeline/{rows,sections}.ts`、`renderer/theme.ts`，
其闭包即 108 件 / 30649 行。

「处置」列的口径：`原样留用` 表示本段与后续都不改；`编译所需` 表示本段只为通过类型检查而复制；
`第二步重写` 表示 7a 第二步按新架构改写；`7b 才用` 表示本段只挂靠编译，7b 才接线。

### 1 `TUI/src/renderer/`（6 件 / 1880 行）

| 编号 | 文件                       | 行数 | 处置     |
| ---- | -------------------------- | ---- | -------- |
| 1    | `renderer/index.ts`        | 611  | 原样留用 |
| 2    | `renderer/input.ts`        | 402  | 原样留用 |
| 3    | `renderer/screen.ts`       | 392  | 原样留用 |
| 4    | `renderer/terminal.ts`     | 110  | 原样留用 |
| 5    | `renderer/theme-config.ts` | 195  | 原样留用 |
| 6    | `renderer/theme.ts`        | 170  | 原样留用 |

### 2 `TUI/src/app/layout/`（不含 `pipeline/`）（25 件 / 7143 行）

| 编号 | 文件                          | 行数 | 处置     |
| ---- | ----------------------------- | ---- | -------- |
| 1    | `app/layout/box.ts`           | 199  | 原样留用 |
| 2    | `app/layout/cache.ts`         | 80   | 原样留用 |
| 3    | `app/layout/content-rules.ts` | 122  | 原样留用 |
| 4    | `app/layout/eaw-table.ts`     | 147  | 原样留用 |
| 5    | `app/layout/fill.ts`          | 545  | 原样留用 |
| 6    | `app/layout/focus-frame.ts`   | 259  | 原样留用 |
| 7    | `app/layout/frame-build.ts`   | 440  | 原样留用 |
| 8    | `app/layout/frame-rows.ts`    | 202  | 原样留用 |
| 9    | `app/layout/geometry.ts`      | 465  | 原样留用 |
| 10   | `app/layout/grid.ts`          | 55   | 原样留用 |
| 11   | `app/layout/help.ts`          | 113  | 原样留用 |
| 12   | `app/layout/hints.ts`         | 164  | 原样留用 |
| 13   | `app/layout/markdown.ts`      | 950  | 原样留用 |
| 14   | `app/layout/measure.ts`       | 542  | 原样留用 |
| 15   | `app/layout/notice-line.ts`   | 29   | 原样留用 |
| 16   | `app/layout/panel.ts`         | 192  | 原样留用 |
| 17   | `app/layout/primitives.ts`    | 115  | 原样留用 |
| 18   | `app/layout/run-virt.ts`      | 325  | 原样留用 |
| 19   | `app/layout/status-line.ts`   | 347  | 原样留用 |
| 20   | `app/layout/table.ts`         | 228  | 原样留用 |
| 21   | `app/layout/title-bar.ts`     | 269  | 原样留用 |
| 22   | `app/layout/tool-line.ts`     | 169  | 原样留用 |
| 23   | `app/layout/top-region.ts`    | 610  | 原样留用 |
| 24   | `app/layout/width-symbols.ts` | 92   | 原样留用 |
| 25   | `app/layout/wrap-core.ts`     | 484  | 原样留用 |

### 3 `TUI/src/app/layout/pipeline/`（16 件 / 5788 行）

| 编号 | 文件                                | 行数 | 处置     |
| ---- | ----------------------------------- | ---- | -------- |
| 1    | `app/layout/pipeline/flatten.ts`    | 236  | 原样留用 |
| 2    | `app/layout/pipeline/frame.ts`      | 276  | 原样留用 |
| 3    | `app/layout/pipeline/ir.ts`         | 430  | 原样留用 |
| 4    | `app/layout/pipeline/measure.ts`    | 437  | 原样留用 |
| 5    | `app/layout/pipeline/memlog.ts`     | 113  | 原样留用 |
| 6    | `app/layout/pipeline/parse.ts`      | 677  | 原样留用 |
| 7    | `app/layout/pipeline/replay.ts`     | 332  | 原样留用 |
| 8    | `app/layout/pipeline/route.ts`      | 187  | 原样留用 |
| 9    | `app/layout/pipeline/routeTable.ts` | 100  | 原样留用 |
| 10   | `app/layout/pipeline/rows.ts`       | 615  | 原样留用 |
| 11   | `app/layout/pipeline/sections.ts`   | 890  | 原样留用 |
| 12   | `app/layout/pipeline/split.ts`      | 262  | 原样留用 |
| 13   | `app/layout/pipeline/structure.ts`  | 770  | 原样留用 |
| 14   | `app/layout/pipeline/tool-units.ts` | 107  | 原样留用 |
| 15   | `app/layout/pipeline/types.ts`      | 236  | 原样留用 |
| 16   | `app/layout/pipeline/wrap.ts`       | 120  | 原样留用 |

### 4 `TUI/src/app/layout.ts`（1 件 / 129 行）

| 编号 | 文件            | 行数 | 处置               |
| ---- | --------------- | ---- | ------------------ |
| 1    | `app/layout.ts` | 129  | 第二步按新装配重写 |

### 5 `TUI/src/app/components/`（10 件 / 2579 行）

| 编号 | 文件                                  | 行数 | 处置                      |
| ---- | ------------------------------------- | ---- | ------------------------- |
| 1    | `app/components/ApprovalPrompt.ts`    | 220  | 原样留用                  |
| 2    | `app/components/CommandCompletion.ts` | 139  | 7b 才用, 本段仅作编译挂靠 |
| 3    | `app/components/CommandListPanel.ts`  | 132  | 7b 才用, 本段仅作编译挂靠 |
| 4    | `app/components/HistoryPanel.ts`      | 297  | 7b 才用, 本段仅作编译挂靠 |
| 5    | `app/components/JobsPanel.ts`         | 100  | 7b 才用, 本段仅作编译挂靠 |
| 6    | `app/components/ModelPicker.ts`       | 290  | 7b 才用, 本段仅作编译挂靠 |
| 7    | `app/components/QuestionPrompt.ts`    | 531  | 7b 才用, 本段仅作编译挂靠 |
| 8    | `app/components/StatusColumn.ts`      | 666  | 7b 才用, 本段仅作编译挂靠 |
| 9    | `app/components/StatusPanel.ts`       | 82   | 7b 才用, 本段仅作编译挂靠 |
| 10   | `app/components/TextInput.ts`         | 122  | 原样留用                  |

### 6 `TUI/src/app/state/`（15 件 / 3816 行）

| 编号 | 文件                           | 行数 | 处置                   |
| ---- | ------------------------------ | ---- | ---------------------- |
| 1    | `app/state/actions.ts`         | 419  | 留用作状态层, 按需重构 |
| 2    | `app/state/initial.ts`         | 146  | 留用作状态层, 按需重构 |
| 3    | `app/state/panels.ts`          | 644  | 留用作状态层, 按需重构 |
| 4    | `app/state/reducer-goal.ts`    | 108  | 留用作状态层, 按需重构 |
| 5    | `app/state/reducer-history.ts` | 196  | 留用作状态层, 按需重构 |
| 6    | `app/state/reducer-input.ts`   | 47   | 留用作状态层, 按需重构 |
| 7    | `app/state/reducer-panel.ts`   | 218  | 留用作状态层, 按需重构 |
| 8    | `app/state/reducer-session.ts` | 242  | 留用作状态层, 按需重构 |
| 9    | `app/state/reducer-stream.ts`  | 98   | 留用作状态层, 按需重构 |
| 10   | `app/state/reducer-tool.ts`    | 245  | 留用作状态层, 按需重构 |
| 11   | `app/state/reducer-turn.ts`    | 78   | 留用作状态层, 按需重构 |
| 12   | `app/state/reducer-view.ts`    | 162  | 留用作状态层, 按需重构 |
| 13   | `app/state/reducer.ts`         | 68   | 留用作状态层, 按需重构 |
| 14   | `app/state/types.ts`           | 791  | 留用作状态层, 按需重构 |
| 15   | `app/state/updates.ts`         | 354  | 留用作状态层, 按需重构 |

### 7 `TUI/src/app/adapter/`（30 件 / 8231 行）

| 编号 | 文件                                    | 行数 | 处置                         |
| ---- | --------------------------------------- | ---- | ---------------------------- |
| 1    | `app/adapter/approval-tool-calls.ts`    | 60   | 第二步改写成宿主事件订阅子集 |
| 2    | `app/adapter/context.ts`                | 212  | 第二步改写成宿主事件订阅子集 |
| 3    | `app/adapter/contracts.ts`              | 179  | 第二步改写成宿主事件订阅子集 |
| 4    | `app/adapter/dsh-approval.ts`           | 178  | 第二步改写成宿主事件订阅子集 |
| 5    | `app/adapter/dsh-events.ts`             | 1286 | 第二步改写成宿主事件订阅子集 |
| 6    | `app/adapter/dsh-panels.ts`             | 995  | 第二步改写成宿主事件订阅子集 |
| 7    | `app/adapter/dsh-session.ts`            | 795  | 第二步改写成宿主事件订阅子集 |
| 8    | `app/adapter/dsh.ts`                    | 474  | 第二步改写成宿主事件订阅子集 |
| 9    | `app/adapter/history-normalize.ts`      | 461  | 第二步改写成宿主事件订阅子集 |
| 10   | `app/adapter/normalize.ts`              | 247  | 第二步改写成宿主事件订阅子集 |
| 11   | `app/adapter/perf.ts`                   | 45   | 第二步改写成宿主事件订阅子集 |
| 12   | `app/adapter/search-aggregate.ts`       | 133  | 第二步改写成宿主事件订阅子集 |
| 13   | `app/adapter/session-paths.ts`          | 76   | 第二步改写成宿主事件订阅子集 |
| 14   | `app/adapter/session-records.ts`        | 303  | 第二步改写成宿主事件订阅子集 |
| 15   | `app/adapter/session-ui-state.ts`       | 139  | 第二步改写成宿主事件订阅子集 |
| 16   | `app/adapter/tool-bootstrap.ts`         | 593  | 第二步改写成宿主事件订阅子集 |
| 17   | `app/adapter/types.ts`                  | 128  | 第二步改写成宿主事件订阅子集 |
| 18   | `app/adapter/types/adapter-contract.ts` | 265  | 第二步改写成宿主事件订阅子集 |
| 19   | `app/adapter/types/adapter-options.ts`  | 145  | 第二步改写成宿主事件订阅子集 |
| 20   | `app/adapter/types/agent.ts`            | 165  | 第二步改写成宿主事件订阅子集 |
| 21   | `app/adapter/types/channel.ts`          | 146  | 第二步改写成宿主事件订阅子集 |
| 22   | `app/adapter/types/core.ts`             | 133  | 第二步改写成宿主事件订阅子集 |
| 23   | `app/adapter/types/events.ts`           | 226  | 第二步改写成宿主事件订阅子集 |
| 24   | `app/adapter/types/memory.ts`           | 95   | 第二步改写成宿主事件订阅子集 |
| 25   | `app/adapter/types/model.ts`            | 42   | 第二步改写成宿主事件订阅子集 |
| 26   | `app/adapter/types/runtime.ts`          | 100  | 第二步改写成宿主事件订阅子集 |
| 27   | `app/adapter/types/services.ts`         | 100  | 第二步改写成宿主事件订阅子集 |
| 28   | `app/adapter/types/session-events.ts`   | 290  | 第二步改写成宿主事件订阅子集 |
| 29   | `app/adapter/types/session.ts`          | 141  | 第二步改写成宿主事件订阅子集 |
| 30   | `app/adapter/types/tools.ts`            | 79   | 第二步改写成宿主事件订阅子集 |

### 8 `TUI/src/app/` 顶层零散件（7 件 / 1370 行）

| 编号 | 文件                   | 行数 | 处置               |
| ---- | ---------------------- | ---- | ------------------ |
| 1    | `app/clock.ts`         | 13   | 编译所需, 原样留用 |
| 2    | `app/commands.ts`      | 617  | 第二步按新装配重写 |
| 3    | `app/config.ts`        | 335  | 编译所需, 原样留用 |
| 4    | `app/file-mention.ts`  | 98   | 第二步按新装配重写 |
| 5    | `app/picker-filter.ts` | 132  | 编译所需, 原样留用 |
| 6    | `app/sanitize.ts`      | 78   | 编译所需, 原样留用 |
| 7    | `app/state.ts`         | 97   | 第二步按新装配重写 |

合计 110 件 / 30936 行。

### 不进复制面的 30 件（11774 行）

这 30 件全是旧代装配与生命周期层，7a 第二步按新架构重写，因此第一步不复制。

| 编号 | 文件                                 | 行数 |
| ---- | ------------------------------------ | ---- |
| 1    | `app/adapter/local-log-tool.ts`      | 175  |
| 2    | `app/adapter/local-log.ts`           | 223  |
| 3    | `app/adapter/notice-history-tool.ts` | 182  |
| 4    | `app/adapter/notice-history.ts`      | 374  |
| 5    | `app/app-deps.ts`                    | 175  |
| 6    | `app/config-edit.ts`                 | 406  |
| 7    | `app/exit-guards.ts`                 | 39   |
| 8    | `app/index.ts`                       | 154  |
| 9    | `app/keys.ts`                        | 203  |
| 10   | `app/local-shell.ts`                 | 319  |
| 11   | `app/model-transition.ts`            | 142  |
| 12   | `app/notice-format.ts`               | 41   |
| 13   | `app/question-transition.ts`         | 157  |
| 14   | `app/runtime/commands-config.ts`     | 280  |
| 15   | `app/runtime/commands-host.ts`       | 205  |
| 16   | `app/runtime/commands-memory.ts`     | 345  |
| 17   | `app/runtime/commands-model.ts`      | 244  |
| 18   | `app/runtime/commands.ts`            | 644  |
| 19   | `app/runtime/context.ts`             | 369  |
| 20   | `app/runtime/frame.ts`               | 703  |
| 21   | `app/runtime/interaction.ts`         | 1386 |
| 22   | `app/runtime/lifecycle.ts`           | 654  |
| 23   | `app/runtime/panels.ts`              | 423  |
| 24   | `app/runtime/session.ts`             | 1099 |
| 25   | `app/runtime/task-status.ts`         | 132  |
| 26   | `app/runtime/wiring.ts`              | 1006 |
| 27   | `app/scroll-helpers.ts`              | 52   |
| 28   | `app/status.ts`                      | 198  |
| 29   | `app/stderr-bridge.ts`               | 128  |
| 30   | `main.ts`                            | 1316 |

## 执行记录

1. 2026-12-07: 接取条目，`docs/BACKLOG.md` §2 登记「进行中」；建本追踪文档。
2. 2026-12-07: 建 `preference-analysis` 骨架（7 个文件：`package.json` / `tsconfig.json` / `cordis.patch.yml` / `LICENSE` / `src/index.ts` / `tests/skeleton.test.ts` / `README.md`），`pnpm install` 通过；`check` / `build` / `test` 全绿（2 例）；根 `check` 起 20 个包全 OK。
3. 2026-12-07: 派只读调研子代理核对旧代 TUI 的入口、目录分层、耦合面、事件与状态、测试分桶与 7a 候选清单，结论写入上节「调研」；据此汇总 8 条决策项待用户裁定。
4. 2026-12-07: 7a 第一步落地：从 `main` 复制 110 件 / 30936 行（import 闭包自洽，外部 import 为零），另复制旧代 88 件用例；`check` 退出码 0，`test` 1026 例 1025 过。逐件清单见「复制清单」节，功能分类见「旧代功能分类与复制 / 实现分工」节。
5. 2026-12-07: 7a 第二步落地：新建 10 件 2928 行（插件入口 `src/main.ts`、App 控制器 `src/app/index.ts`、事件归一化子集 `adapter/host-events.ts`、审批应答链 `adapter/host-approval.ts`、运行时 `runtime/{context,events,frame,keys,lifecycle}.ts`）与 15 件 90 例用例；`check` 与 `build` 退出码 0，`test` 1116 例 1115 过，`renderer` / `layout` / `components` / `state` 四层与旧代副本 `diff` 为空。提交 `48992096`。
6. 2026-12-07: 遗留项并入 7b（用户裁定）：`tests/config.test.ts` 缺 `TUI/tui.config.json` 夹具 1 条失败；`check:docs` 42 处复制体注释路径指向不存在的 `TUI/docs/**`。
7. 2026-12-07: 7b-1 落地（主题与界面 chrome）：新增 `app/runtime/probes.ts`（`cFlow.status` 惰读的单飞探针）与中性夹具 `TUI/tui.config.json`（无机器路径，缺夹具用例转绿）；`main.ts` 增主题解析链（内联 `palettes.<id>` → `paletteDir` 文件 → 内置快照），`app/index.ts` 增 `/theme` 本地命令、切主题后全帧重绘；事件桥补 `approval/policy` 与 `agent-preset/selected`；提示行与标题栏符号组接上状态。`test` 1137 例全过。
8. 2026-12-07: 7b-2 落地（命令面与补全）：`app/commands.ts` 由旧代 40 项收缩为 6 条界面命令（`/help`、`/quit`、`/theme`、`/clear`、`/collapse`、`/verbose`），新增 `app/runtime/{local-commands,slash,completion,help}.ts` 与 `app/adapter/host-{command,files}.ts`；slash 行三段路由（本地 → 宿主命令表 → fail-close，未知命令不再发给模型）；命令补全走 `cCommand.completions` 投影；`@` 文件提及经宿主 `fileReferences` 面接通（60ms 去抖 + 在途取消，服务缺失即整特性关闭）。`test` 1158 例全过。
9. 2026-12-07: 7b-3 落地（问答、模型选择、状态选项三个面板）：新增 `app/runtime/{question-panel,model-panel,status-panel}.ts` 与 `app/adapter/host-{question,model,policy}.ts`；问答接 `user-questions/request` 应答链与两窗滚动，模型面板三列 + 匹配度筛选 + `Agent.model.select` 提交，`/policy` 与 `/permission` 面板写回宿主。命令名定为 `/model`、`/provider`、`/effort`、`/policy`、`/permission`。`state/panels.ts:450` 一处收窄：`openQuestion` 只在 `intent.kind === "plan-review"` 时按计划卡片渲染，其余意图按通用选项列表呈现。`test` 1187 例全过。
10. 2026-12-07: 7b-4 落地（列表族、历史会话、排队块）：新增 `app/adapter/host-{agents,history,lists}.ts` 与 `app/runtime/{list-panels,history-panel}.ts`，命令增至 19 条（新增 `/session`、`/new`、`/continue`、`/task`、`/guard`、`/agents`、`/memory`、`/files`）；繁忙排队块复用既有 `state.queued` 与 `renderQueuedBlocks`，`turn/start` 认领一条转正。`test` 1210 例全过。
11. 2026-12-07: 7b-5 落地（左侧状态列）：新增 `app/adapter/host-{jobs,subagents}.ts` 与 `app/runtime/status-column.ts`，九块中 Goal、Todo、Jobs、Agents、Task、Flow 六块接上数据，Pin、Daemon、Group 三块因新代无对应服务面整块省略；四级折叠与 `Ctrl+S` 两态接上。`test` 1220 例全过。
12. 2026-12-07: 7b-6 落地（清理与回写）：无孤儿文件可删（141 个 src 文件全部有引用者，旧代适配层经 `adapter/dsh.ts` 的类型面被排版层引用）；42 处不存在路径的注释就地处置（41 行、35 个文件，删句 22 处、改写 19 处），未新建 `TUI/docs/`；`TUI/README.md` 回写 7b 能力。`check` / `build` / `test` 全绿（1220 例），`check:docs` 首次归零（0 错 0 警）。

## 7c 执行记录

1. 2026-12-07: 7c 第一段落地：cache 段与用量统计接真实 `usage`（`ctx = input + cacheRead`、`cache% = cacheRead / (input + cacheRead)`，分母 0 给 `n/a`，窗口取 `llm.resolveModelInfo` 并按 `provider/model` 缓存）、新增 `/stats` 与 `/rename`；`steer` 提交通道（`>` 走 steer、`<` 走 followup、`!` 打断，宿主无 steer 降级 followup）；会话恢复按真实接口重写（`sessionQuery.listSessions` 与 `agents.resume({ resumeSessionId })`，旧代假设的 `sessionQuery.list()` 不存在已删除）；`tui-state.json` 快照接上主题与状态列显隐（400ms 合并写，切换会话与 `dispose` 前 flush）；列表面板 2 秒保鲜。`state/**` 两处小改：`actions.ts` 新增 `usage-window`、`reducer-tool.ts` 补该分支（只补分母，不重复累加）。`test` 1267 例全过。
2. 2026-12-07: 7c 第二段落地（用户裁定三项）：① 启动历史重放——`readHistoryMessages` 读口链（live 内存事件 → `readSurface` → `readSession`），`surfaceToBuffer` + `history-restore` 逐条还原消息与工具批，thinking 不还原、纯空白丢弃、失败只给 warn notice；② `model/selection` 归一化为 `model-selection`，恢复会话时状态行显示宿主记录的模型；③ `$` 本地 shell 模式——`sh -c` 非交互、30 秒超时（SIGTERM 后 1 秒 SIGKILL）、单流 2 万字符截断、`guard.inspectCommand` 复查 fail-open，结果写会话目录 `shell.log`（同目录 `.1` 轮转，阈值 1 MiB，每条带时间戳 / cwd / stdout / stderr / 退出状态），notice 给绝对路径与本次记录行区间，模型按需读取。`test` 1294 例全过，`check:docs` 0 错 0 警。

3. 2026-12-07: 临时 profile 实机冒烟（新建 `profiles/new-gen-batch7/`，21 包全 `link:` 装配，`DSH_HOME` 指向 `tmp/dsh-home` 隔离，`script` 造 PTY）：`pnpm run build` 21 包全 OK，`--dump-config` 436 行无跳过；首轮直跑**首帧未出**，诊断探针路径能出帧，判据确认不是宿主启动失败、不是 PTY 不足、不是缺凭据，而是 `agents.create` 撞在宿主 `dsh-agent-loop` 注册 agent 工厂之前的窗口（`no agent factory registered`），且 TUI 的 `ctx.logger` 告警在 boot 期被宿主收进 `startupLogs`、成功启动时不输出，故故障不可见。
4. 2026-12-07: 补装配缺口：`src/main.ts` 加有界重试 `withAgentFactory`（仅对 `no agent factory` 错误按 50ms 轮询至 3000ms，其它错误原样抛），`agents.create` 与 `agents.resume` 都走它；装配失败改为直写 stderr（`[tui] warn: 装配失败…`），避免再被 boot 期日志吞掉。新增两例用例（工厂后到重试成功、失败直写 stderr）。重装 profile 后重跑 PTY：**首帧正常**，标题栏 / 会话区 / 回合区 / 状态行（每秒刷新）/ 输入区 / 提示行齐备。`test` 1296 例全过。
5. 2026-12-07: 同一次冒烟暴露跨包装配缺口（不属本批范围，已登记 `docs/BACKLOG.md` P0 条目）：`c-tool` 取 `ctx.get("tools")` 失败后回退读裸属性抛错；`c-spawn` / `c-run` / `c-channel` / `c-flow` / `c-group` 写的 `inject = { required: [], optional: [...] }` 在 cordis 4.1.0 里被当成两个必需服务名，故永久 pending；`c-guide` 同类 `commands` 问题；`c-command` 报 `command "permission" is already registered`。
6. 2026-12-07: 收尾（用户裁定「批次 7 可以收尾，但总任务不能」）：回写 `IMPLEMENTATION.md` 5.21（接口、12 条落地要点、依赖、完成判据按实际实现改写，未落地项显式标注）与批次表第 7 行、`PACKAGES.md` 第 21 节（技术方案、模型面、21 条命令）；`docs/BACKLOG.md` 批次 7 入 §1 已完成索引并移除 §2 条目，另登记四条新条目（宿主装配缺口 P0、`c_log` 未实现、状态列三块缺数据面、控制器体积与旧工厂链路清理）；本文件归档到 `docs/archived/`。

## 7c 收尾时的已知边界

1. 状态行在窗口未知时省略百分比（渲染层既有行为），要显 `n/a` 须改 `layout/status-line.ts`。
2. `$` 输出文件是会话目录下单一 `shell.log`，轮转只留一份 `.1`。
3. 重放读口实际 live 内存事件优先于 `readSurface`：surface fold 不含 `turn/start` 与 `turn/end`，若严格 surface 先行会让恢复后的用户块终态全变 `?`。
4. 空输入提交现在让所有一次性模式（含 `<` followup）一并回落默认 `>`。
5. 模型回显合并在 App 层（`#mergeModelSelection`），换取 `state/**` 零改动。
6. 控制器 `src/app/index.ts` 已 1751 行，旧代是靠 `runtime/*` 拆开的；拆分与否另立条目。

## 7b 收尾时的已知边界

1. 旧代工厂链路 11 件（`adapter/{approval-tool-calls,context,contracts,perf,search-aggregate,session-ui-state,tool-bootstrap,dsh-events,dsh-session,dsh-panels,dsh-approval}.ts`）生产运行时已不走，但仍被 `adapter/dsh.ts` 的 `createRealDshAdapter` 与 6 个旧测试引用；要删须先拆 `dsh.ts` 的工厂与类型面。
2. `layout/width-symbols.ts` 生产未用，只被自身用例引用；删除须同时删用例。
3. 提交通道只有 `followup`，`<` 前缀的 `steer` 提交未接，排队项恒为 followup。
4. `-c` 与 `--continue` 仍依赖未核实的 `sessionQuery` 结构假设，真机可能不恢复。
5. `Ctrl+S` 收起后的显隐未落 `tui-state.json`，重启回默认；`Ctrl+E` 与 `Ctrl+T` 未接。
6. 列表面板无保鲜定时，只在打开时拉一次。

## 7a 收尾时的已知边界（7b 开工前裁定量）

1. 繁忙排队未做：agent 运行中按 Enter 直接提交，TUI 侧没有排队块登记与显示。
2. 键位口径与旧代不同：本段 `↑/↓` 滚回合区、`PgUp/PgDn` 滚会话区半屏；旧代 `↑/↓` 是输入历史与多行光标。
3. 正文块身份简化：正文增量用固定 `index`、工具调用后 +1，未采用宿主 `chunk.index`。
4. `-c` 与 `--continue` 依赖未核实的结构假设（`ctx.get("sessionQuery").list()`），取不到即静默新建。
5. 状态行只接 `time` / `cwd` 与 `usage`，`git`、缓存判定、上下文窗口等槽位仍为 `—`。
6. 审批超时由本包一条 `setTimeout` 计时，`cBoundary` 观察者只缓存历史上下文，未与宿主审计对对齐。
7. `assistant/attempt` 未接，正文只靠实时帧与 `assistant/message` 后缀补齐。
