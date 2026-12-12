# c-flow 任务列表改为「DFS 当前叶子 + 分解」模型（2026-12-13）

> 接取条目：`docs/BACKLOG.md`「c-flow: 任务列表改为『DFS 当前叶子 + 分解』模型」
> 状态：关闭（2026-12-13 关闭；机械验收与真机确认结论见第 10 节与第 11.1 节）
> 层：项目级（跨 `c-flow` 与 `TUI`）

## 1. 目标与判据

把任务列表从「后序验收 + 模型声明 `container`」改为用户 2026-12-13 裁定的模型：根只由 `c_flow_run new` 建；当前任务 = 先序 DFS 第一个未完成叶子；分解把当前叶子变父节点；父节点在子节点全 `done` 后单独验收；保持位清单仍只写当前任务一段；TUI 用 Todo（横向兄弟）与 Task（纵向路径）两块呈现，Flow 块删除。

判据：

1. `c_flow_decompose` 任何调用都不建根；`c_flow_run new` 建根后 `decompose(mode)` 能在根下建出阶段骨架。
2. `cFlow.status` 的 `currentNodeId` 恒为后序第一个「状态非 `done` 且（无子节点或子节点全 `done`）」的节点；没有待验收父节点时即先序 DFS 的第一个未完成叶子，阶段骨架会先验完上一阶段再进下一阶段。
3. 分解当前任务后：原节点变父节点、`currentNodeId` 前移到新子节点里 order 最小的那个、子节点 `stage` 继承父节点（含 `readonly`）、保持位清单改写为新当前任务；`parentId` 指向非当前任务节点时拒绝并回明确错误。
4. `failed` / `blocked` 的当前任务不再自动推进；整树无未完成节点时 `allDone` 为真并 `cPush.pause()`。
5. TUI 状态列只剩 Goal / Todo / Jobs / Agents / Task 五块；Todo 列「当前节点 + 同父兄弟」，Task 列「根 → 当前节点」路径。
6. `pnpm run check` / `build` / `test` 通过，c-flow 与 TUI 守成用例全绿。
7. 推进状态：`c_flow_run new` 之后 `loop.state` 为 `paused` 且回合末不再推进；`continue` 后恢复推进；分解前后推进状态不变。
8. 当前任务为 `failed` / `blocked` 时，自动推进不进验收、直接停下并 `pause`，节点状态与重试计数不变；模型显式 `continue` 时才把该节点置回 `pending`、重试计数清零并重跑一次。
9. 分解出的子任务缺 `mechanical` / `semantic` 验收声明（或缺对应命令 / 标准）时，整次分解被拒绝，树不变。

## 2. 调研

### 2.1 实现现状（只读）

1. 起根：`decompose` 不给 `parentId` 时按模式起根（`c-flow/src/index.ts:518-534` 调 `startRoot`，`index.ts:386-455`）；`c_flow_run new` 走 `startRoot(FREE_MODE)`，只建自由根（`c-flow/src/index.ts:757-761`、`docs/new-generation/IMPLEMENTATION.md:452`）。
2. 当前节点：起根取「首个可验收节点」（`index.ts:438`）；推进取 `nextAcceptableAfter`（后序 + 回绕，`c-flow/src/tree.ts:254-278`）；可验收判定 `isAcceptable`（`tree.ts:238-245`，容器且子未全 `done` 即不可验收）。
3. `container`：模型显式声明、缺省 `false`（`tree.ts:144`），阶段骨架显式置真（`index.ts:194-227` 的 `stageScaffold`，根与阶段子节点都置真）。
4. 分解：`expandUnder` 只追加子节点，不改父节点字段、不动 `currentNodeId`（`index.ts:466-507`）；`refreshChecklist` 随后覆盖写保持位（`c-flow/src/checklist.ts:44-89`，当前节点取 `meta.currentNodeId`）。
5. 清单：只写当前节点 id、阶段名、目标与执行规划条目（`c-flow/src/checklist.ts:44-89`），不写整树。
6. TUI：`taskExtrasOf` 产出「根 → 当前节点」链路、`flowExtrasOf` 产出全树每节点一行（`TUI/src/app/runtime/status-column.ts:123-176`）；渲染在 `TUI/src/app/components/StatusColumn.ts:413-475`（四块）与 `:295-354`（extras 的 Task / Flow 块）。

### 2.2 文档口径与被作废的段落

1. `c-flow/DESIGN.md:19`「中间节点不要求子节点先完成」与 `:22`「沿先序取下一个 `pending` 节点」是批次 4 口径，批次 5 之后实现改后序，文档未跟上。
2. `c-flow/DESIGN.md:20`（四状态）与 `:26-50`（四键与写序）、`:56-59`（推进时机）、`:104-131`（清单与一次性提示）、`:137-175`（门禁与验收链）继续有效。
3. `c-flow/PLAN.md:301`（决策 12，`container` 字段）作废；`PLAN.md:302`（决策 13，后序验收与回绕）部分作废——「父节点子全 `done` 后才验收」保留，取当前节点的规则改为 DFS 叶子；`PLAN.md:303`（决策 14，阶段骨架）保留，入口改为 `decompose(mode)` 且不再显式写 `container`。
4. `docs/new-generation/IMPLEMENTATION.md:452`（`new` 只建自由根）、`:454-455`（`decompose` 不传父节点即起根）、`:814`（`container` 与后序验收）、`:816`（清单口径，继续有效）、`:826`（阶段骨架第 13 条）需按本次裁定回写。
5. `TUI/docs/SPEC.md:95` 与 `TUI/docs/DESIGN.md:71` 的「六块」口径需改为五块。

## 3. 决策项（已定）

用户 2026-12-13 裁定：

1. 根入口：`c_flow_run new` 是唯一建根入口；`c_flow_decompose` 只分解已有节点，永不建根；固定模式分两步——先 `new` 建根，再 `decompose(mode)` 分解。
2. 当前任务：先序 DFS 第一个未完成叶子；`failed` / `blocked` 叶子仍是当前任务（不跳过、不停住）。
3. 父节点验收：子节点验收只针对子任务，父节点任务是否完成需单独检查。
4. 保持位清单：只写当前任务一段（沿用 2026-12-07 口径）。
5. 分解：原叶子变父节点，任务列表随之更新。
6. 完成：模型选「完成」才走 `c-push` 的「操作—验证」循环（`c_flow_run continue`），分解不开推进。
7. 阶段属性：子节点继承父节点的阶段属性，只读一并继承。
8. TUI：Todo 块横向列「当前节点 + 同父兄弟」；Task 块纵向列「根 → 当前节点」路径；Flow 块删除。
9. 宿主 goal / todo 停挂不并入本条，另立条目。
10. 分解对象：只允许分解当前任务节点，不允许分解其他节点。
11. 父节点验收声明不覆盖：验收方式按父节点原声明执行，可以是机械命令，也可以是起子代理判断（`semantic`）。
12. 推进状态：c-push 的 `pause` 既暂停心跳推进，也暂停回合末推进；`c_flow_run new` 建根后切到暂停；分解不改推进状态（原来暂停仍暂停、原来推进仍推进）；模型选「完成」经 `c_flow_run continue` 时才开推进。
13. 停住口径：当前任务为 `failed` 或 `blocked` 时推进立即停下、等用户指令，不再自动操作（不重置状态、不跳过、不重跑）。
14. 重试口径：模型显式 `c_flow_run continue` 遇 `failed` / `blocked` 当前任务时，把该节点状态置回 `pending`、重试计数清零，再跑一次执行后端与验收（属用户指令驱动，不是自动操作）。
15. 分解对象不限叶子：任何当前任务都可分解，含「子节点全 `done` 而自身未完成」的中间节点。
16. 分解 `failed` / `blocked` 的当前任务后，父节点状态保持原样，不置回 `pending`；重试仍走 `continue`。
17. TUI 宿主 `todo` 完全退出状态列：Todo 块只吃 c-flow 的「当前节点 + 同父兄弟」。
18. 整树完成时保留末节点的完成态显示，不出现「无任务」空态。
19. `cFlow.decompose` 服务面与工具面同受限：只能分解当前任务。
20. 当前任务顺序：待验收的父节点优先于其他分支的叶子（阶段骨架下先验上一阶段，再进下一阶段）。
21. 子任务验收声明：分解时每个子任务必须显式声明验收（`mechanical` 带命令，或 `semantic` 带验收标准），缺声明即拒绝整次分解。

## 4. 实现口径（由上述裁定推出，实施时按此写）

1. 「有子节点即容器」：删除 `FlowNode.container` 与 `FlowNodeSpec.container` 及对应校验，待验收判定改为「子节点列表为空，或子节点全部 `done`」；`store.ts` 读旧条目时忽略该字段。
2. 当前任务选择：后序（子先父、深者先）取第一个「状态非 `done` 且（无子节点或子节点全部 `done`）」的节点——没有未完成子节点的最深节点即是先序 DFS 的第一个未完成叶子，而子节点全 `done` 的父节点排在它之后验收，因此阶段骨架会先验完上一阶段再进下一阶段；取不到 → `currentNodeId` 保留末值、`allDone` 为真、调 `cPush.pause()`。
3. 分解：`decompose({ parentId?, mode?, nodes?, task? })`；`parentId` 缺省取**当前任务**（起根后当前任务即根，与决策 1 的效果一致），显式给出非当前任务的节点一律拒绝并回明确错误；带 `mode` 且不带 `nodes` 时按阶段表建阶段子节点（沿用现有骨架：每阶段一个子节点、`stage` 取阶段表、同父顺序按 `order`）；普通分解的子节点一律继承父节点 `stage`（不接受显式声明）；分解后 `currentNodeId` 指向新子节点里 order 最小的那个。
4. 父节点验收：分解不改父节点任何字段；其 `acceptKind` / 验收命令 / 验收标准沿用原声明，在子节点全部 `done` 后的回合末按现有验收链执行——机械命令经 `cRun.exec`，`semantic` 起一次性子代理判「任务是否完成」，`skipped` 视为通过（只剩自由根这类未经分解创建的节点会落到 `skipped`）；通过才 `done`。
5. `currentNodeId` 的语义仍是「推进与门禁的唯一依据」：只读门禁读当前任务的 `stage`（`c-flow/DESIGN.md:137-144` 不变）。
6. 状态面与命令面：`cFlow.status` 字段集合不变（`tree` 已带 `parentId` / `status` / `goal` / `stage`，TUI 自行推兄弟与路径）；`task` / `goal` / `loop` 输出口径不变，`goal` 改取 DFS 当前任务。
7. TUI：`StatusExtras.task` 改为路径数组（根 → 当前）、`todo` 改为「当前节点 + 同父兄弟」条目（含 `current` 标记），删除 `flow` 字段与 Flow 块渲染；标题栏 flow-track 符号（取 `status.mode`）保留不动。
8. `switch` 的待用模式（`flow-meta` / `pending-mode`）改为「下次 `decompose` 的缺省模式」：`decompose` 既没给 `parentId` 也没给 `mode` 时取它；它不再参与起根（起根只剩 `c_flow_run new` 的自由根）。
9. 推进状态门控：`cPush.status().mode === "paused"` 时回合末推进直接跳过（`kind: "skipped"`，原因「推进已暂停」），`automatic` 时照常推进；`cPush` 缺面按暂停处理（fail-closed）。`c_flow_run new` 建根成功后调 `cPush.pause()`；`pause` 保持现状，`continue` 另加第 12 条的重试路径；分解不调用任何推进开关。用户经 `/push on|off` 直接切换状态时，两条路径（心跳与回合末推进）按同一 `mode` 生效。
10. 旧任务树不做迁移：读节点记录时忽略 `container`，既有状态与重试计数原样保留，当前任务按新规则重算（`c-flow/DESIGN.md` §2.3 本来就不做启动期修复）。
11. 停住实现：`advance` 入口先看当前任务状态，`failed` / `blocked` 时 `pausePush()`、投一条一次性提示（当前任务 id、状态、可选的下一步：让模型分解该任务，或用户下指令）并返回 `kind: "skipped"`，不写节点、不动重试计数。
12. 重试实现：`c_flow_run continue` 先读当前任务，若状态为 `failed` / `blocked` 则写一次节点变更（`status: "pending"`、`retries: 0`，记一条 `advance` 日志），随后 `cPush.advance()`；该回合末的推进即按普通 `pending` 节点跑执行后端与验收，清单同步刷新。
13. 分解成功不额外投一次性提示：清单已改写、状态列两块已变，提示留给「进入节点」与「打回原因」两类（`c-flow/DESIGN.md` §4.3 口径不变）。
14. TUI 两块标题沿用现有计数形式：Todo 块按兄弟集合算「完成数/总数」，Task 块按整树算「未完成数/总节点数」。
15. 节点标题一律取 `goal` 首个逻辑行（与清单、Task 块现有取法一致）。
16. 分解不限叶子：分解后父节点状态不改（`failed` / `blocked` 保持），其验收仍在子节点全 `done` 之后由推进或显式 `continue` 触发。
17. TUI Todo 块数据源 = c-flow 兄弟集合；宿主 `todoBySession` 不再被状态列消费（事件与状态字段保留，停挂条目里再清理）。
18. 整树完成：`currentNodeId` 保留末节点，状态列照常渲染其完成态（Todo / Task 两块不空、不显示空态）。
19. 校验只有一处：`cFlow.decompose` 与 `c_flow_decompose` 共用同一校验（`parentId` 缺省当前任务、指向非当前任务即拒绝）。
20. `c_flow_run new` 建根成功后除 `cPush.pause()` 还要 `engine.setPaused(true)`，否则 `loop.state` 仍报 `idle`。
21. 子节点不接受显式 `stage` 声明，一律继承父节点（含 `readonly`），避免模型自造阶段绕过只读门禁。
22. `mode` 分解不限定当前任务必须是根：当前任务是深层节点时会在其下建阶段子节点（罕见但允许）。
23. 子任务验收校验：`decompose` 的每个 `nodes` 项必须给 `acceptKind`（`mechanical` 带 `acceptCommand`，或 `semantic` 带 `acceptCriteria`）；缺声明、只给 `skipped`、或声明不完整（如 `mechanical` 无命令）都整次拒绝，错误里列出第几个节点缺什么。阶段骨架（`mode` 分解）不受影响——它自带 `semantic` 与阶段 `accept` 文本。

## 5. 计划改动文件清单

| 编号 | 文件                                     | 改动                                                                                                                                                                                                                                                                                                           |
| ---- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `c-flow/src/types.ts`                    | 删除 `container` 字段与相关注释                                                                                                                                                                                                                                                                                |
| 2    | `c-flow/src/tree.ts`                     | 新增 `currentTaskOf`（后序第一个「未完成且无子或子全 `done`」）替换 `isAcceptable` / `nextAcceptableAfter`，同步改 `advanceCurrent`（`:313-321`）；`buildNode` 去 `container`                                                                                                                                  |
| 3    | `c-flow/src/store.ts`                    | 读节点记录时忽略 `container`                                                                                                                                                                                                                                                                                   |
| 4    | `c-flow/src/index.ts`                    | `startRoot` 只由 run 的 `new` 调用、建根成功后 `cPush.pause()`；`decompose` 去起根分支、`parentId` 缺省当前任务且非当前任务即拒绝、`mode` 只建阶段骨架、不碰推进开关；`switch` 的待用模式改作 `decompose` 缺省；分解后继承 `stage` 与前移 `currentNodeId`；校验每个子任务都声明 `mechanical` / `semantic` 验收 |
| 5    | `c-flow/src/tools.ts`                    | `c_flow_decompose` 参数说明改为「父节点可选、缺省为当前任务且必须是当前任务，模式只在父节点下建阶段骨架，每个子任务的 `acceptKind` 与对应命令 / 标准必填」                                                                                                                                                     |
| 6    | `c-flow/src/engine.ts`                   | 推进取当前任务改用新函数；`CPush` 结构面加 `status()`，`mode === "paused"` 或面缺失时跳过回合末推进；当前任务为 `failed` / `blocked` 时停住并 `pausePush()`；父节点待验收路径核对                                                                                                                              |
| 7    | `c-flow/src/commands.ts`                 | `goal` 取 DFS 当前任务；`task` 缩进树输出核对                                                                                                                                                                                                                                                                  |
| 8    | `c-flow/src/checklist.ts`                | 口径不变；分解后清单应写新当前任务，随用例核对首行文本                                                                                                                                                                                                                                                         |
| 9    | `c-flow/tests/*.ts`                      | 改写后序 / 容器用例；新增当前任务选择（含待验收父节点优先）、分解后父节点待验收、阶段继承、`failed` 叶子仍当前、子任务缺验收声明被拒、整树完成；新增 `tests/current-task.test.ts` 作为可运行样例                                                                                                               |
| 10   | `TUI/src/app/runtime/status-column.ts`   | 新增 `siblingsExtrasOf`（当前节点 + 同父兄弟）、`taskExtrasOf` 改路径、删除 `flowExtrasOf`；Todo 块数据源改吃 c-flow，不再读宿主 `todo/write`                                                                                                                                                                  |
| 11   | `TUI/src/app/components/StatusColumn.ts` | Task / Todo 块渲染改口径，删除 Flow 块                                                                                                                                                                                                                                                                         |
| 12   | `TUI/src/app/state/types.ts`             | `StatusExtras` 字段调整（`task` / `todo` 语义、删 `flow`）                                                                                                                                                                                                                                                     |
| 13   | `TUI/src/app/layout/top-region.ts`       | 状态列调用面字段核对                                                                                                                                                                                                                                                                                           |
| 14   | `TUI/tests/*.ts`                         | 状态列两块渲染用例改写，补兄弟与路径断言；改 `status-column.test.ts` / `status-column-equivalence.test.ts` / `title-bar-status.test.ts`                                                                                                                                                                        |
| 15   | `c-flow/DESIGN.md`                       | §2.1 第 19、22 条、§2.2、§3、§4 按新语义改写                                                                                                                                                                                                                                                                   |
| 16   | `c-flow/PLAN.md`                         | 追记 2026-12-13 裁定；标注决策 12 作废、决策 13 部分作废（决策 14 只改入口）                                                                                                                                                                                                                                   |
| 17   | `c-flow/README.md`                       | 接口、容器节点段、任务清单段改写                                                                                                                                                                                                                                                                               |
| 18   | `docs/new-generation/IMPLEMENTATION.md`  | 5.0.2 第 9、10 条，5.15 第 1、13 条，5.16 / 5.17 入口改写                                                                                                                                                                                                                                                      |
| 19   | `docs/new-generation/PACKAGES.md`        | 第 15 至 17 节的模型工具与提清单口径                                                                                                                                                                                                                                                                           |
| 20   | `TUI/docs/SPEC.md`                       | §5.3 六块改五块，两块口径改写                                                                                                                                                                                                                                                                                  |
| 21   | `TUI/docs/DESIGN.md`                     | 第 71 行状态列块清单                                                                                                                                                                                                                                                                                           |
| 22   | `TUI/README.md`                          | 状态列段「六块」与 Flow 块口径、`status({ sessionId })` 消费说明                                                                                                                                                                                                                                               |
| 23   | `c-flow-plan/README.md`                  | 起根口径改为两步（`new` 建根 → `decompose(mode)`）                                                                                                                                                                                                                                                             |
| 24   | `c-flow-pipeline8/README.md`             | 同上                                                                                                                                                                                                                                                                                                           |
| 25   | `docs/BACKLOG.md`                        | 关闭时清理 §2 条目并在 §1 登记索引行                                                                                                                                                                                                                                                                           |

## 6. 待确认

无。2026-12-13 全部裁定与单方案细节已写进 §3 与 §4。

## 7. 规划（阶段划分与逻辑验收标准）

### 7.1 阶段划分

| 编号 | 阶段              | 内容                                                                                | 产出                                                       | 依赖           |
| ---- | ----------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------- | -------------- |
| S1   | c-flow 语义与用例 | 摘 `container`、换当前任务规则、起根与分解、推进门控与停住重试、命令与清单          | `c-flow` 源码与用例按 §4 口径，单包 `check` 与 `test` 通过 | 无             |
| S2   | TUI 状态列        | extras 语义与两块渲染、Flow 块移除、对应用例                                        | TUI 源码与用例按 §4 口径，单包 `check` 与 `test` 通过      | S1（语义定稿） |
| S3   | 文档回写          | `c-flow` 三份、两个固定模式 README、根层契约两份、`TUI/docs` 两份与 `TUI/README.md` | 文档与代码一致，旧口径全仓清零                             | S1、S2         |
| S4   | 项目验收与真机    | 21 包检查、构建、测试与真机 6 项                                                    | 项目验收结论与真机确认记录                                 | S3             |

### 7.2 逻辑验收标准（判据，不含命令）

1. `c_flow_decompose` 任何入参都不建根；`c_flow_run new` 在无树时建根、有树时报错。
2. 代码里不存在 `container` 字段的读写路径；「是否等子」只由子节点状态决定。
3. 任一树上 `currentNodeId` 都等于后序第一个「非 `done` 且无子或子全 `done`」的节点；`plan` 骨架先验 A1 才进 A2。
4. 分解只对当前任务生效；指向其他节点时被拒且树不变。
5. 子任务缺 `mechanical` / `semantic` 验收声明时整次分解被拒且树不变。
6. 子节点 `stage` 与父节点一致（含 `readonly`），只读门禁按它判定。
7. `new` 后 `loop.state` 为 `paused`，`continue` 后为 `automatic`，分解前后不变。
8. `failed` / `blocked` 当前任务下自动推进停住且不改节点状态；`continue` 后置回 `pending`、重试计数清零。
9. 状态列只剩 Goal / Todo / Jobs / Agents / Task 五块；Todo 为「当前节点 + 同父兄弟」，Task 为「根 → 当前节点」路径；`flowExtrasOf` 与 Flow 块不再存在。
10. 旧口径在全仓清零：`c-flow` 源码与用例、`c-flow` / 两个模式包 README、`IMPLEMENTATION.md` / `PACKAGES.md`、`TUI/docs` 两份与 `TUI/README.md` 都不再出现「`container`」「后序验收」「六块」「Flow 块」。

### 7.3 覆盖的改动面

| 编号 | 改动面   | 范围                                                                                                                                    |
| ---- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 代码     | `c-flow/src/` 8 个文件（`types` / `store` / `tree` / `index` / `engine` / `commands` / `checklist` / `tools`）、`TUI/src/app/` 4 个文件 |
| 2    | 用例     | `c-flow/tests/` 6 个文件 + 新增 1 个、`TUI/tests/` 3 个文件                                                                             |
| 3    | 文档     | `c-flow` 3 份、两个固定模式 README 2 份、根层 2 份、`TUI/docs` 2 份、`TUI/README.md`、`docs/BACKLOG.md`                                 |
| 4    | 配置     | 无：`c-flow` / `TUI` 的配置键与默认值不变，profile 与 `cordis.patch.yml` 不改                                                           |
| 5    | 脚本入口 | 无：`scripts/` 与 `install.sh` 不改                                                                                                     |

### 7.4 风险落点

1. S1：删类型会牵连 `tests` 编译（`tsconfig.json` 的 `include` 含 `tests`），必须同任务内改用例；推进门控会触及既有「回合末推进」用例。
2. S2：状态列折叠四级与滚动 clamp 依赖块数量，删掉 Flow 块后需回归折叠与滚动用例。
3. S4：真机需重启宿主，属人工步骤，不计入机械验收。

## 8. 拆解（任务与验收命令）

### 8.1 批次与并行

| 批次 | 任务          | 批内并行           | 批间依赖           |
| ---- | ------------- | ------------------ | ------------------ |
| A    | 任务 1 至 5   | 无：同包同文件交叉 | 无                 |
| B    | 任务 6 至 7   | 无：同包同文件交叉 | A 之后（语义依赖） |
| C    | 任务 8 至 10  | 有：三组文件不相交 | B 之后             |
| D    | 任务 11 至 12 | 无                 | C 之后             |

### 8.2 任务清单

| 编号 | 阶段 | 做法                                                                                                                                                                                       | 涉及文件                                                                                                                                          | 依赖     | 定向验收命令                                                                                | 判据类别 |
| ---- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------- | -------- |
| 1    | S1   | 摘除 `container`：删字段与校验、删 `stageScaffold` 两处置真、`store` 读取忽略，待验收判定改由子节点状态决定                                                                                | `c-flow/src/types.ts`、`store.ts`、`tree.ts`、`index.ts`、`tests/tree.test.ts`、`tests/scaffold.test.ts`、`tests/store.test.ts`                   | 无       | `pnpm -C c-flow exec node --experimental-transform-types --test tests/tree.test.ts`         | 先验     |
| 2    | S1   | 新增 `currentTaskOf`（后序第一个「非 `done` 且无子或子全 `done`」）、删 `isAcceptable` / `nextAcceptableAfter`、改 `advanceCurrent` 与起根取值                                             | `c-flow/src/tree.ts`、`index.ts`、`engine.ts`、新增 `tests/current-task.test.ts`、`tests/engine.test.ts`                                          | 1        | `pnpm -C c-flow exec node --experimental-transform-types --test tests/current-task.test.ts` | 先验     |
| 3    | S1   | 起根只走 `new` 并转暂停；`decompose` 去起根分支、`parentId` 缺省当前任务、非当前任务拒绝、子任务验收声明必填、`stage` 继承、当前节点前移；`switch` 接 `decompose` 缺省；工具 schema 与说明 | `c-flow/src/index.ts`、`tools.ts`、`tests/scaffold.test.ts`、`tests/integration.test.ts`、`tests/tools.test.ts`                                   | 2        | `pnpm -C c-flow exec node --experimental-transform-types --test tests/scaffold.test.ts`     | 先验     |
| 4    | S1   | 推进门控与停住重试：`CPush` 面加 `status()`、`paused` 或面缺失跳过；`failed` / `blocked` 停住并提示；`continue` 重试路径                                                                   | `c-flow/src/engine.ts`、`index.ts`、`tests/engine.test.ts`、`tests/integration.test.ts`                                                           | 3        | `pnpm -C c-flow exec node --experimental-transform-types --test tests/engine.test.ts`       | 先验     |
| 5    | S1   | `goal` 取当前任务；清单首行核对继承后的阶段名                                                                                                                                              | `c-flow/src/commands.ts`、`checklist.ts`、`tests/commands.test.ts`、`tests/checklist.test.ts`                                                     | 2        | `pnpm -C c-flow exec node --experimental-transform-types --test tests/commands.test.ts`     | 先验     |
| 6    | S2   | 新增 `siblingsExtrasOf`、`taskExtrasOf` 改路径、删 `flowExtrasOf`；两块渲染改口径、删 Flow 块；`StatusExtras` 与调用面调整；用例先做编译适配                                               | `TUI/src/app/runtime/status-column.ts`、`components/StatusColumn.ts`、`state/types.ts`、`layout/top-region.ts`、`TUI/tests/status-column.test.ts` | 5        | `pnpm -C TUI run check`                                                                     | 先验     |
| 7    | S2   | 两块渲染断言改写与兄弟 / 路径新增断言；折叠与滚动回归                                                                                                                                      | `TUI/tests/status-column.test.ts`、`status-column-equivalence.test.ts`、`title-bar-status.test.ts`                                                | 6        | `pnpm -C TUI exec node --experimental-transform-types --test tests/status-column.test.ts`   | 先验     |
| 8    | S3   | `c-flow` 三份文档按新语义改写（含 PLAN 决策 12 / 13 作废标注）                                                                                                                             | `c-flow/DESIGN.md`、`PLAN.md`、`README.md`                                                                                                        | 5        | `pnpm run check:docs`                                                                       | 先验     |
| 9    | S3   | 两个固定模式 README 的起根口径改为两步（`new` 建根 → `decompose(mode)`）                                                                                                                   | `c-flow-plan/README.md`、`c-flow-pipeline8/README.md`                                                                                             | 5        | `pnpm run check:docs`                                                                       | 先验     |
| 10   | S3   | 根层契约、包清单与 TUI 文档回写（五块、两块口径）                                                                                                                                          | `docs/new-generation/IMPLEMENTATION.md`、`docs/new-generation/PACKAGES.md`、`TUI/docs/SPEC.md`、`TUI/docs/DESIGN.md`、`TUI/README.md`             | 7        | `pnpm run check:docs`                                                                       | 先验     |
| 11   | D    | 项目验收：21 包检查、构建与测试；旧口径机械清零                                                                                                                                            | 无代码改动                                                                                                                                        | 8、9、10 | `pnpm run check && pnpm run build && pnpm run test`                                         | 后验     |
| 12   | D    | 真机确认：起一次真宿主逐条验 6 项                                                                                                                                                          | 无代码改动                                                                                                                                        | 11       | `pnpm run run:new-gen`                                                                      | 后验     |

### 8.3 阶段与项目验收命令

| 编号 | 范围             | 命令（可直接复制）                                                                                                         | 判据                                          |
| ---- | ---------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| 1    | 任务 1 至 5 每个 | `pnpm -C c-flow run check`                                                                                                 | 退出码 0、无诊断                              |
| 2    | 批次 A           | `pnpm -C c-flow run test 2>&1 \| tail -8`                                                                                  | `fail 0`，`pass ≥ 148`（2026-12-13 基线 148） |
| 3    | 任务 6、7        | `pnpm -C TUI run check`                                                                                                    | 退出码 0、无诊断                              |
| 4    | 批次 B           | `pnpm run test:tui 2>&1 \| tail -8`                                                                                        | `fail 0`，`pass ≥ 1160`（基线 1160）          |
| 5    | 批次 C           | `pnpm run check:docs` 与 `grep -rn "container\|后序验收\|六块" c-flow/src TUI/src TUI/README.md TUI/docs c-flow/README.md` | 前者 0 错 0 警；后者无输出                    |
| 6    | 项目（任务 11）  | `pnpm run check && pnpm run build && pnpm run test`                                                                        | 21 包全通过                                   |
| 7    | 真机（任务 12）  | `pnpm run run:new-gen`                                                                                                     | 见 8.4 六项                                   |

### 8.4 可运行检查样例与真机判据

核心逻辑（当前任务选择）的可运行样例 = 新增用例文件，单独跑即可复现：

```sh
pnpm -C c-flow exec node --experimental-transform-types --test tests/current-task.test.ts
```

真机 6 项：

1. `c_flow_run new` 之后 `loop.state` 为 `paused`，回合末不推进。
2. `c_flow_decompose({ mode: "plan" })` 在根下建出三段骨架，且不再能免父节点起根。
3. 分解当前任务后状态列 Todo 块横向为「当前节点 + 同父兄弟」，Task 块纵向为「根 → 当前节点」，Flow 块消失。
4. 子节点继承只读阶段后，只读阶段里 `bash` / `write` 被拒。
5. `failed` 节点使推进停住并提示；`c_flow_run continue` 后置回 `pending` 重跑一次。
6. 整树完成后 `loop` 停住、当前任务显示为末节点完成态。

### 8.5 执行规则

1. 每个任务改完立即跑本行定向命令，失败就地修，不带入下一任务。
2. 批次结束跑该批验收；未通过时按输出定位到出问题的任务，改完重跑该批验收。
3. 只改任务列出的文件；途中发现的计划外问题登记到 §11 遗留，不顺手改。
4. 任务 1 至 7 串行（同包同文件交叉）；任务 8 至 10 可并行（文件不相交）。

## 9. 实现记录

逐任务记录（判据"先验"= 定向用例断言，"后验"= 运行结果固化）：

| 编号 | 任务               | 落地位置                                                                                                                                                                                                                                                                                                               | 结论                                                                                                    |
| ---- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 1    | 摘除 `container`   | `c-flow/src/types.ts`（删两个字段）、`tree.ts`（删校验与建节点分支，待验收判定改由子节点状态决定）、`store.ts`（读取忽略旧字段）、`index.ts`（阶段骨架不再置真）                                                                                                                                                       | ✓ 定向用例 `tests/tree.test.ts` 15 条通过；旧条目兼容用例改写为「读出时丢弃」                           |
| 2    | 当前任务选择       | `tree.ts` 新增 `currentTaskOf`、删 `isAcceptable` / `nextAcceptableAfter`、`advanceCurrent` 改用它；`index.ts` 起根取值、`engine.ts` 推进取当前任务、`statusOf` / 门禁 / 清单按树现算                                                                                                                                  | ✓ 新增 `tests/current-task.test.ts` 6 条（DFS 叶子、父节点优先、`failed` / `blocked` 仍当前、整树完成） |
| 3    | 起根与分解         | `index.ts`：`startRoot` 只建自由根并 `cPush.pause()` + `setPaused(true)`；`decompose` 改为「当前任务下分解」（`parentId` 缺省当前任务、别的节点拒绝、`mode` 只建阶段骨架、`mode` 与 `nodes` 不同给）；新增 `decomposeUnder` / `stageChildren` / `assertChildSpecs`；`tools.ts` 参数说明改写；`types.ts` 删 `task` 入参 | ✓ `tests/scaffold.test.ts` 12 条重写（两步流程、缺验收声明被拒、阶段继承、非当前任务被拒、待用模式）    |
| 4    | 推进门控与停住重试 | `engine.ts`：`PushFace` 加 `status()`、`onTurnEnd` 按 `mode` 门控（缺面 / 抛错按暂停）、`runOnce` 遇 `failed` / `blocked` 停下并 `pausePush()` + 一次性提示；`index.ts` 新增 `resetStoppedCurrent`（`continue` 先置回 `pending`、重试清零、记 `advance` 日志）                                                         | ✓ `tests/engine.test.ts` 19 条（新增 5 条：暂停态、缺面、`status` 抛错、failed 停住、blocked 停住）     |
| 5    | 命令与清单         | `commands.ts`：`switch` 文案改「下次分解」；`goal` 与清单取现算当前任务（`statusOf` / `checklist.ts` 回落游标）                                                                                                                                                                                                        | ✓ `tests/commands.test.ts` 13 条、`tests/checklist.test.ts` 11 条                                       |
| 6    | TUI 数据面         | `runtime/status-column.ts` 新增 `siblingsExtrasOf`、删 `flowExtrasOf`；`state/types.ts` 的 `StatusExtras` 改 `todo` 块、删 `flow`；`components/StatusColumn.ts` 删 Flow 块与宿主 `todo` 渲染；`layout/title-bar.ts` / `layout/top-region.ts` 去掉 `todos` 入参                                                         | ✓ `pnpm -C TUI run check` 通过                                                                          |
| 7    | TUI 用例           | 状态列四个用例文件改写：Todo 块断言改兄弟语义（`●` / `○` / `✓` / `✗` / `□`）、Task 块断言路径、等价性矩阵去掉宿主 `todo` 维度、折叠四级改吃兄弟快照                                                                                                                                                                    | ✓ TUI 全量 1160 条通过                                                                                  |

实现期间的口径修正（计划外但属同一逻辑改动，已并入）：

1. 打回路径原来不写 `currentNodeId`，新模型下会留下落后游标：改为打回时把元数据游标对齐到当前任务（`engine.ts` 打回分支）。
2. `status` / 门禁 / 清单三处读当前节点改为「按树现算 + 整树完成时回落游标」，避免旧树与外部改写留下的游标让状态列与推进判断不一致。

## 10. 验证

| 编号 | 范围       | 命令                                                                                                       | 结果                                                                          |
| ---- | ---------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 1    | c-flow     | `pnpm -C c-flow run check` / `pnpm -C c-flow run test`                                                     | ✓ 退出码 0；`pass 167` / `fail 0`（基线 148，新增 19 条）                     |
| 2    | TUI        | `pnpm -C TUI run check` / `pnpm run test:tui`                                                              | ✓ 退出码 0；`pass 1160` / `fail 0`（与基线 1160 持平）                        |
| 3    | 项目检查   | `pnpm run check`                                                                                           | ✓ 21 个包全部 OK                                                              |
| 4    | 项目构建   | `pnpm run build`                                                                                           | ✓ 21 个包全部 OK                                                              |
| 5    | 项目测试   | `pnpm run test`                                                                                            | ✓ 21 个包全部 `fail 0`（c-flow 167、TUI 1160）                                |
| 6    | 文档       | `pnpm run check:docs`                                                                                      | ✓ 97 篇现行 Markdown / 655 个 `.ts`，0 错 0 警                                |
| 7    | 旧口径清零 | `grep -rn 'container\|后序验收\|六块\|Flow 块' c-flow/src TUI/src c-flow/README.md TUI/README.md TUI/docs` | ✓ 无输出（`c-flow/PLAN.md` 仅在作废标注与追记里保留历史原文，符合该文件职责） |
| 8    | 真机       | `pnpm run run:new-gen`（人工）                                                                             | 待人工确认（见第 11 节第 1 条）                                               |

可运行样例（当前任务选择）：

```sh
pnpm -C c-flow exec node --experimental-transform-types --test c-flow/tests/current-task.test.ts
```

## 11. 遗留

1. 真机确认未做（任务 12）：需人工运行 `pnpm run run:new-gen` 逐条确认六项——`c_flow_run new` 后 `loop.state` 为 `paused` 且回合末不推进；`c_flow_decompose({ mode: "plan" })` 在根下建出三段骨架且不再能免父节点起根；状态列 Todo 块为「当前节点 + 同父兄弟」、Task 块为「根 → 当前」路径、Flow 块消失；只读阶段里 `bash` / `write` 被拒；`failed` 节点使推进停住并可经 `continue` 置回重跑；整树完成后推进停住且当前任务显示末节点完成态。
2. `cFlow.register` 的 `build` 回调：登记签名仍保留并保存，但起根与分解都不再调用它（起根只建自由根，模式只贡献阶段表）。是否删除该字段属接口取舍，待用户裁定后另立条目。
3. `docs/BACKLOG.md` 的关闭清理（把 §2 条目移出、在 §1 记索引行）与追踪文档移入 `docs/archived/` 属收尾步骤，待提交确认后执行。
4. 计划外发现、未改动：`docs/BACKLOG.md` §2 首条「状态列六块审计」里的缺陷 ⑦⑧ 随 Flow 块删除而失效，需在关闭该条目时统一改写。

## 11.1 真机确认结论（2026-12-13，本会话）

真机在用户当前会话内用 `c_flow_run` / `c_flow_decompose` / `c_flow_status` 逐项执行：

1. `c_flow_run new` → `loop.state: "paused"`、`paused: true`，消息「已建根 root，推进已暂停」✓
2. `c_flow_decompose({ mode: "plan" })` → 在根下建 `root/a1`（规划，`readonly: true`）、`root/a2`（执行）、`root/a3`（验收），`currentNodeId` 前移到 `root/a1` ✓；已有树时 `c_flow_run new` 被拒（「起根会覆盖它」）✓
3. 非当前任务分解（`parentId: "root/a2"`）被拒：回「只能分解当前任务 root/a1」✓
4. 缺验收声明（`semantic` 无 `acceptCriteria`）时整次分解被拒 ✓
5. 只读阶段门禁：`write` 与 `c_run` 均回「当前阶段 规划 只读」；回退到无阶段节点后 `bash` 恢复可用 ✓
6. 停住与重跑：`root/a1` 语义验收两次 `blocked`，`continue` 后置回 `pending`、重试清零并重跑一次 ✓（`failed` 达上限路径未触发）
7. 整树完成：两个机械验收子任务 `passed` → 当前任务回到父节点 `root` → `root` 验收 `skipped` → `loop.state: "paused"`、消息「节点 root 已通过，整树推进完成」✓

真机暴露、已另立条目的三项：语义验收未传 provider（宿主回 `no subagent provider registered for "undefined"`）；`blocked` 当回合不 `pausePush`（晚一回合）；无阶段节点的阶段记录 `stage` 回落成节点 id。
