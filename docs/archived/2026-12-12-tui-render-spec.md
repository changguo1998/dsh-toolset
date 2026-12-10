# 补 TUI 渲染规格篇（接取条目：`docs/BACKLOG.md`「TUI 渲染规格篇待补（`TUI/docs/SPEC.md`）」）

状态：关闭　　开启：2026-12-12　　关闭：2026-12-12

本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

按新代实现补一份 `TUI/docs/SPEC.md`（渲染与排版的逐条算法规格），补齐 `DESIGN.md` 只管架构、旧代 894 行规格未随新代复制留下的空白；同时把根 `README.md` / `README.zh.md` 的文档索引与各文档指针改到新位置。

完成判据：

1. `TUI/docs/SPEC.md` 覆盖排版七段管线、折行与字符宽度、Box 布局、区域几何与各区域规格、排版输出契约、渲染层抗闪烁机制、主题契约、与旧代差异。
2. 规格与代码一致：每条规则都指明代码文件与函数；与旧代口径不同处显式标注并给依据。
3. `pnpm run check:docs` 全绿；相关索引指针（根 README 双语、`TUI/README.md`、`TUI/docs/DESIGN.md`）同步。

## 调研

1. 旧代码与旧规格：排版 / 渲染代码从 `main` 原样复制（`TUI/src/app/layout/` 与 `layout/pipeline/`、`TUI/src/renderer/`），旧代规格在 `tmp/oldgen/TUI/docs/SPEC.md`（894 行，含 §15.9.1「已评估未采用」）。
2. 新代差异（需按现状校准，不能照抄）：本地命令 36 条、标题栏去掉详略符号、状态列六块、新增 `c_log` 模型工具、宽度实测两开关 `TUI_WIDTH_PROBE` / `TUI_WIDTH_DUMP`。
3. 现实现证据点：`pipeline/frame.ts`（节 → 行、渐进窗口按回合、段键）、`pipeline/wrap.ts`（唯一折行入口 `wrapLeaf`、prefixW / hanging / balance）、`layout/geometry.ts`（帧几何唯一来源）、`layout/frame-rows.ts`（分隔行、提示行折行）、`renderer/screen.ts`（先擦后写、同步输出、光标隐藏、段级 SGR）。

## 决策

1. 规格的形态
   - (a) 把旧代 SPEC 894 行整体复制后逐条改
   - (b) 按新代代码重写一份精简规格（约 300 行），规则级描述 + 代码位置，历史实测数据只留有决策价值的部分
   - 选定 **(b)**：旧文含大量已过时的段落（命令数、九块状态列、详略符号、已删路径），整体复制会制造大面积错误信息。
2. 与 `DESIGN.md` 的分工
   - (a) 全部并入 `DESIGN.md`
   - (b) `DESIGN.md` 管分层 / 事件 / 状态 / 边界，`SPEC.md` 管排版与渲染算法
   - 选定 **(b)**：沿用旧代分工，`DESIGN.md` 已有指针。
3. 旧代「已评估未采用」的处置
   - (a) 全部照抄
   - (b) 保留仍适用于现实现的三项结论与触发条件，其余省略
   - 选定 **(b)**：结论仍有效（代码未变），但旧文里的临时脚本名不必进新规格。

## 规划

阶段 1：写 `TUI/docs/SPEC.md`（新文件）。
阶段 2：改指针与索引（根 `README.md` / `README.zh.md`、`TUI/README.md`、`TUI/docs/DESIGN.md`）。
阶段 3：清理 BACKLOG 条目、归档本文件、跑 `check:docs`。

### 计划改动文件清单

1. `TUI/docs/SPEC.md`（新建）。
2. `TUI/README.md`、`TUI/docs/DESIGN.md`：规格篇指针。
3. `README.md`、`README.zh.md`：文档索引里 TUI 规格篇由「待写」改为已补。
4. `docs/BACKLOG.md`：条目清理并登记。
5. 本文件（关闭后归档到 `docs/archived/`）。

## 明确不做的部分

1. 不改任何代码与测试；发现规格与实现不一致时只登记 BACKLOG，不就地改代码。
2. 不复制旧 SPEC 的历史排查脚本与量化表格。
3. 不写 `STATUS.md`。

## 阶段与项目验收命令

| 编号 | 验收     | 命令                                                     |
| ---- | -------- | -------------------------------------------------------- |
| 1    | 文档标准 | `pnpm run check:docs`（改动文档后必跑）                  |
| 2    | 索引一致 | `grep -rn "SPEC.md" README.md README.zh.md TUI` 目视核对 |
| 3    | 全树门禁 | `pnpm run check && pnpm run check:docs`                  |

## 实现记录

1. 新建 `TUI/docs/SPEC.md`（约 200 行）：总原则五条、数据流与七段流水线（分节 / 解析 / 分流 / 结构 / 测量 / 摊平 / 组装，逐段给 `pipeline/*.ts` 位置）、折行与字符宽度（`wrapLeaf` 口径、EAW 表、按需实测与 `TUI_WIDTH_PROBE` / `TUI_WIDTH_DUMP`、列表落盘）、Box 模型与布局算法、帧几何（`SEPARATOR_ROWS` / 状态列宽 / 提示行 1 至 2 行）、六类区域规格（标题栏段序与四级让位、状态列六块与折叠四级、会话区段键锚点与渐进窗口、回合区六开关与 Step 翻页、输入区模式前缀、提示行折行、面板焦点）、排版输出契约与四条不变量、渲染层（先擦后写、首帧清屏一次、覆盖式全帧、DEC 2026、光标管理、段级 SGR、游程与帧段增量、合帧节流）、主题契约、与旧代六项口径差异、已知边界与三项「已评估未采用」。
2. 指针回写：`TUI/docs/DESIGN.md` 的职责行改为指向 `TUI/docs/SPEC.md`；`TUI/README.md` 目录段注明 `layout/` 与 `renderer/` 的规格篇位置；根 `README.md` / `README.zh.md` 的模块级索引由「渲染规格篇待补」改为指向 `TUI/docs/SPEC.md`。
3. 规格内容按现实现校准：命令 36 条、标题栏无详略符号、状态列六块、`c_log` 单工具、宽度两开关，均与代码一致；旧文的排查脚本与量化表格未收录。

## 偏差

1. 规格为规则级描述 + 代码位置（约 200 行），不是旧代 894 行逐条算法全文；逐字符边界细节以代码为准（`wrap-core.ts` / `measure.ts` / `fill.ts`）。
2. 旧代「已评估未采用」保留三项结论与触发条件，省略当时测量脚本与数值明细。

## 测试与证据

1. `pnpm run check:docs`：97 篇现行 Markdown / 644 个 .ts，0 错 0 警（首轮两条 `落点` 术语告警已改文案后复跑通过）。
2. 索引核对：`README.md` / `README.zh.md` / `TUI/README.md` / `TUI/docs/DESIGN.md` 均指向 `TUI/docs/SPEC.md`。
3. `pnpm run check`：21 包全 OK（纯文档改动，无代码变更）。
4. 真机视觉核对：未单独执行；规格与现有实现一致，行为未变。

## 收尾

BACKLOG 条目清理并登记到 §1 第 17 行；本文件归档到 `docs/archived/`。
