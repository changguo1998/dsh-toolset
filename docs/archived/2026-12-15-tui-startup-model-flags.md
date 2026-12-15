# TUI: 缺旧代 CLI 启动模型参数（--provider / --model / --effort）（接取条目：`docs/BACKLOG.md`「TUI: 缺旧代 CLI 启动模型参数（--provider / --model / --effort）」）

状态：关闭　　开启：2026-12-15　　关闭：2026-12-15
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

> c-flow 任务树（2026-12-15，用户要求用 c-flow 规划任务）：根 `root`「把旧代 TUI CLI 启动模型参数（--provider / --model / --effort）迁回新代：解析、初始路由与首请求预置、启动后目录校验落地、测试与文档；机械验收全过并完成流程收尾」，子节点 `root/a1`–`root/a7` 逐节点机械验收（a1 登记条目与追踪文档、a2 解析与路由纯函数、a3 入口与 App 接线、a4 文档更新、a5 构建与门禁、a6 测试回归、a7 收尾归档）。

## 目标

把旧代已支持、新代重建后缺失的三个 TUI CLI 启动参数 `--provider`、`--model`、`--effort` 按旧代口径迁回新代（行为与旧代一致）：

1. 解析：支持 `--flag value` 与 `--flag=value` 两种写法；缺值、空值、以 `-` 开头的值忽略；重复取最后一个；未知参数仍忽略；`--resume` 优先于 `-c`。
2. 初始路由：命令行 > 基线路由（宿主 `agentDefaultModel`）；`--model` 支持 `<provider>/<model>[:<effort>]` 与裸 `<model>[:<effort>]`；`--provider` 单给保留基线 model / effort；`--effort` 单给保留基线 provider / model；`--model` 拆分失败（如 `p:`）不覆盖。
3. 首请求生效：会话创建 / 恢复前把合并路由作为 `agentOptions` 传入；句柄就绪后、App 启动前，按当前选择补齐缺字段并同步 `Agent.model.select`（恢复会话的记录选择会压过 `agentOptions`，必须显式预置）。
4. 启动后校验：App 启动后按宿主模型目录校验并落地——组合不存在 → 告警并保留命令行路由（不回退默认）；effort 未命中 → 回退该模型最低等级并告警；`--model` 拆分失败 → 告警 `invalid --model`；无当前路由 → 告警；成功后写宿主 `Agent.model.select` 并回显状态行与 notice。
5. 文档与测试：`TUI/README.md` 参数表与行为说明、`TUI/docs/DESIGN.md` 机制段同步；解析、路由规划、入口装配与落地校验均有测试覆盖。

## 调研 （来源：旧代源码与提交、新代源码与测试、基线测试，2026-12-15）

### 1. 旧代实现（`tmp/old-tui/TUI/src`，只作历史对照）

| 编号 | 位置                                                        | 内容                                                                                                                                                                                                    |
| ---- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `tmp/old-tui/TUI/src/main.ts:475-541`                       | `TuiStartupArgs` 与 `parseTuiStartupArgs`：`--resume` / `-c` / `--continue` 之外识别 `--provider` / `--model` / `--effort`，两种写法、空值忽略、trim、未知参数忽略                                      |
| 2    | `tmp/old-tui/TUI/src/main.ts:546-665`                       | `planStartupRoute`（命令行 > 基线、`--model` 拆三段、拆分失败不覆盖）、`planStartupSelection`（显式字段优先、缺字段按当前选择补齐、补不齐不预置）、`readAgentModelSelection` / `setAgentModelSelection` |
| 3    | `tmp/old-tui/TUI/src/main.ts:786-820, 926-943`              | 基线取 `agentDefaultModel.currentSelection()`；合并路由传给 `agents.create` / `agents.resume`；句柄就绪后同步 `planStartupSelection` + `setAgentModelSelection`（提交 `df6b33a6` 修「首请求即生效」）   |
| 4    | `tmp/old-tui/TUI/src/app/runtime/commands-model.ts:170-235` | `applyStartupModel`：adapter 就绪后按目录校验；`current = pinned ?? catalog.current`；组合不存在告警并保留命令行路由；effort 未命中回退最低等级；`pinned` 优先避免恢复会话被默认值盖掉                  |
| 5    | `tmp/old-tui/TUI/src/app/runtime/panels.ts:145-190`         | `applyModelSelection`：`Agent.model.select` → 状态行 model / modelThinking → `model-selection` 状态 → 成功 notice `current model -> <label>`                                                            |
| 6    | 旧提交                                                      | `8efc96b0`（2026-10-28，模型命令带参切换与启动模型参数）、`df6b33a6`（2026-11-09，启动参数模型在首个请求即生效）；旧代 `TUI/README.md:241` 已写明三参数行为                                             |
| 7    | 旧代测试                                                    | `tmp/old-tui/TUI/tests/main.config.test.ts`：`parseTuiStartupArgs` 三参数、`planStartupRoute`、`planStartupSelection`、`readAgentModelSelection` / `setAgentModelSelection` 用例可直接迁移              |

### 2. 新代现状

| 编号 | 位置                                          | 现状                                                                                                                                                                                 |
| ---- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | `TUI/src/app/runtime/lifecycle.ts:9-53`       | `StartupArgs` 只有 `resume` / `continueLatest`；`parseStartupArgs` 只识别 `--resume` / `-c` / `--continue`，其余 `default: break` 忽略                                               |
| 2    | `TUI/src/main.ts:230-237, 170-204`            | 只消费 `resume` / `continueLatest`；初始路由 `resolveModelRoute` 只取宿主 `agentDefaultModel.currentSelection()`（profile 的 `agent-default-model`）                                 |
| 3    | `TUI/tests/startup-args.test.ts:44-58`        | 明确断言 `--model deepseek/deepseek-flash` 属未知参数被忽略（本次需改）                                                                                                              |
| 4    | `TUI/src/app/command-actions.ts` / `index.ts` | 有 `/model` 带参直切（`selectModelSpec`，`commands.ts:204` `resolveModelSpec`）与模型面板落地（`model-panel.ts:260` `confirmModelPicker`），无启动模型校验落地入口                   |
| 5    | `TUI/dist/`                                   | 残留旧代编译产物 `dist/src/app/runtime/commands-model.js`（11-19）与旧测试 `dist/tests/main.config.test.js`；`dist` 被 `.gitignore:3` 忽略，曾造成「看起来支持」的误判               |
| 6    | 宿主 `dsh` 启动器                             | `allowUnknownOption` + `passThroughOptions`（安装树 `bin-CwxESKe-.js:104`）：`--model` 等原样经 `ctx.cmdlineArgs` 交给 app；TUI 不解析则不报错也不生效；`---provider` 三横线同理无效 |
| 7    | 关联：`c-spawn/src/launch.ts:139`             | `coagent` / `c_group` 的 `model` 参数拼为 `<launchCommand> --model <m>`（默认命令 `dsh`）；迁回后自动生效，无需改 c-spawn                                                            |

### 3. 基线测试（改动前）

1. `pnpm run test:tui`：1242 通过 / 0 失败，耗时 10s（`/tmp/tui-baseline-test.log`）。
2. `pnpm run test`（全量）：14s，失败来自 `c-spawn/tests/live.test.ts:101`（`herdr socket 不在（/home/guochang/herdr/herdr.sock）`，环境缺 herdr 服务，基线已有），其余包通过；本次验证时需区分基线失败与新增失败。

## 决策

1. **迁移范围**：a) 完整迁回三参数 + 解析 + 路由合并 + 首请求预置 + 启动后目录校验（选定）；b) 只解析并并入 `agentOptions`，不做启动后校验；c) 仅迁 `--model`。选 a：与旧代行为一致，用户明确要求「旧代支持、新代加上」；b 丢失 effort 回退与目录校验告警，用户会遇到静默错配。
2. **实现落点**：a) 新增 `TUI/src/app/runtime/startup-model.ts` 放纯函数与预置 helper，`main.ts` 做合并与预置，`App` / `controller/command-actions.ts` 增加 `applyStartupModel` 做启动后校验落地（选定）；b) 全部塞进 `main.ts`；c) 全部塞进 `command-actions.ts`。选 a：纯函数可独立单测，异步落地复用 `command-actions` 既有的 `readModelCatalog` / `readModelReasoning` / `selectAgentModel` / `modelLabel` / `dispatch` / `notice`，与旧代 `commands-model.ts` 职责对应。
3. **首请求生效**：a) 句柄就绪后、App 启动前同步 `Agent.model.select` + 合并 `agentOptions`（选定）；b) 等 App 启动后异步切换。选 a：沿用旧代 `df6b33a6` 结论——会话开局 `session-start` 的 steer 注入会立刻起回合并发请求，异步切换只对第二个请求生效。
4. **失败口径**：a) 完全沿用旧代——组合不存在告警并保留命令行路由、effort 未命中回退最低等级、`invalid --model` 告警、无当前路由告警（选定）；b) 组合不存在回退默认路由；c) 启动失败退出。选 a：用户要求与旧代一致；c 会把提示性参数错误升级为启动失败。
5. **范围外（本次不做）**：slash `/provider <名>`、`/effort <级>` 带参直切（现状均走 `/model` 的 spec 解析，疑似退化，另记遗留）；c-spawn 改动（迁回后自动生效）；`TUI/dist` 旧残留清理（构建产物、被忽略，不影响新构建加载）；`TUI/config` 显式模型字段（新代无此配置面）。

## 规划

1. 阶段 1：登记条目与追踪文档（c-flow `root/a1`）。
2. 阶段 2：扩展 `parseStartupArgs`；新增 `startup-model.ts`（`StartupModelFlags` / `StartupModelRoute` / `StartupModelOverride` / `StartupModelApplyArgs`、`planStartupRoute`、`planStartupSelection`、`presetAgentModel`）；补解析与纯函数测试（`root/a2`）。
3. 阶段 3：`main.ts` 接入合并路由、同步预置与启动后落地；`index.ts` 暴露 `App.applyStartupModel`；`command-actions.ts` 实现校验、effort 回退与显示/notice 回写；补装配集成与 App 落地测试（`root/a3`）。
4. 阶段 4：同步 `TUI/README.md`、`TUI/docs/DESIGN.md` 与本追踪文档（`root/a4`）。
5. 阶段 5：`format`、`pnpm run check`、`pnpm run build`、`pnpm run check:docs`（`root/a5`）。
6. 阶段 6：`pnpm run test:tui` 与全量 `pnpm run test`（区分基线失败），写入证据（`root/a6`）。
7. 阶段 7：关闭并归档追踪文档、清理 BACKLOG 条目、追加完成索引第 69 条、diff 自查（`root/a7`）。

逻辑验收：三参数两种写法可解析且不破坏 `--resume` / `-c`；合并路由符合「命令行 > 宿主默认」；句柄就绪后 `Agent.model.select` 收到补齐后的选择；启动后目录校验按旧代口径告警/回退/回显；原有 1242 例 TUI 测试全绿。

## 计划改动文件清单

1. `TUI/src/app/runtime/lifecycle.ts`：`StartupArgs` 扩三字段；`parseStartupArgs` 解析 `--provider` / `--model` / `--effort`。
2. `TUI/src/app/runtime/startup-model.ts`（新增）：`StartupModelFlags` / `StartupModelRoute` / `StartupModelOverride` / `StartupModelApplyArgs` 类型；`planStartupRoute`、`planStartupSelection`、`presetAgentModel`。
3. `TUI/src/main.ts`：基线读取与 `planStartupRoute` 合并；`resolveModelRoute` 返回类型收窄；句柄就绪同步 `planStartupSelection` + `presetAgentModel`；`app.start()` 后按启动参数调用 `app.applyStartupModel`；缺路由告警改为按合并后路由判定。
4. `TUI/src/app/index.ts`：`App.applyStartupModel(args)` 公共方法（委托 `#actions`）。
5. `TUI/src/app/controller/command-actions.ts`：`CommandActions.applyStartupModel` 实现（目录校验、effort 回退、`selectAgentModel`、状态行与 `model-selection` 回显、notice）。
6. `TUI/tests/startup-args.test.ts`：三参数解析用例；原「未知参数」示例改用 `--profile` / `--theme`。
7. `TUI/tests/startup-model.test.ts`（新增）：`planStartupRoute` / `planStartupSelection` / `presetAgentModel` 用例。
8. `TUI/tests/startup-model-apply.test.ts`（新增）：`assemble` 集成（路由合并、`--resume` + `--provider` 预置、告警）与 `App.applyStartupModel` 落地校验用例。
9. `TUI/README.md`：参数表新增三行、行为说明与用法示例。
10. `TUI/docs/DESIGN.md`：启动恢复 / 装配段补启动模型参数机制。
11. `docs/BACKLOG.md`：本条登记（进行中）与收尾清理、完成登记行号。
12. `docs/implementation/2026-12-15-tui-startup-model-flags.md`：本追踪文档（归档后移入 `docs/archived/`）。
13. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`：追加第 69 条。

## 明确不做

1. 不改 slash `/provider`、`/effort` 带参逻辑（遗留：与 `/model` 共用 spec 解析，另记跟进）。
2. 不改 c-spawn（`--model` 拼接已存在，迁回后生效）；不改 `TUI/dist` 旧残留文件。
3. 不改 `docs/host/`、其他包与 `STATUS.md`；不提交（等用户确认）。

## 实现记录

1. **c-flow 规划**：`c_flow_run new` 建根 `root`；`c_flow_decompose` 挂 `root/a1`–`root/a7` 七个机械验收节点（登记、解析与路由、接线、文档、门禁、测试、收尾）；默认 `command` 后端无脚本（执行后端直接判完成），每节点以 `acceptCommand` 机械验收。
2. **`root/a1` 登记**：`docs/BACKLOG.md` §1 置顶新增本条（〔进行中: 2026-12-15〕）；建本追踪文档（调研、决策、规划、计划改动文件清单、明确不做）。
3. **`root/a2` 解析与纯函数**：
   - `TUI/src/app/runtime/lifecycle.ts:10-78`：`StartupArgs` 扩 `provider` / `model` / `effort`；`parseStartupArgs`（`:25`）解析三参数（`--flag value` 与 `--flag=value`、空值/缺值/以 `-` 开头忽略、trim、重复取最后、未知参数忽略、`--resume` 优先于 `-c` 不变）。
   - `TUI/src/app/runtime/startup-model.ts`（新增，`:53` `planStartupRoute`、`:93` `planStartupSelection`、`:113` `presetAgentModel`）：`StartupModelFlags` / `StartupModelRoute` / `StartupModelOverride` / `StartupModelApplyArgs` 类型；`planStartupRoute`（命令行 > 基线、`--model` 拆三段、拆分失败不覆盖、基线不全不猜）、`planStartupSelection`（显式字段优先、缺字段按当前选择补齐、补不齐不预置）、`presetAgentModel`（写 `Agent.model.select`，失败只告警不阻断）。
   - `TUI/tests/startup-args.test.ts`：新增三参数用例；原「未知参数」示例由 `--model` 改为 `--profile` / `--theme`。`TUI/tests/startup-model.test.ts`（新增）：迁移旧代路由规划与选择补齐用例 + `presetAgentModel` 用例。
4. **`root/a3` 入口与 App 接线**：
   - `TUI/src/main.ts:177-206`（`resolveModelRoute` 返回 `StartupModelRoute`）、`:243-263`（`hasStartupModel`、基线 `resolveModelRoute`、`planStartupRoute` 合并、缺路由按合并后判定告警）、`:299-303`（句柄就绪同步 `planStartupSelection` + `presetAgentModel`）、`:433-441`（`app.start()` 后按启动参数调用 `app.applyStartupModel`）。
   - `TUI/src/app/controller/command-actions.ts:108, 233, 474`：`CommandActions.applyStartupModel`（目录校验、`invalid --model`、组合不存在保留命令行路由、effort 未命中回退最低、`selectAgentModel`、状态行与 `model-selection` 回显、`current model ->` notice、异常兜底 `startup model failed`）。
   - `TUI/src/app/index.ts:700`：`App.applyStartupModel(args)` 委托 `#actions`。
   - `TUI/tests/startup-model-apply.test.ts`（新增）：5 个 `assemble` 集成用例（`--model` 合并/预置/回显、`--resume` + `--provider` 按记录补齐并压过记录、`--effort` 未命中回退、拆分失败与目录失配、缺完整路由告警）+ 4 个 `App.applyStartupModel` 用例（成功、`--provider` 保留、effort 回退、三类失败告警）。
5. **`root/a4` 文档**：`TUI/README.md:15, 29-31, 36`（示例新增 `--model` 用法；参数表新增 `--provider` / `--model` / `--effort` 三行并重编号 config 行；表后「启动模型参数口径」四条）；`TUI/docs/DESIGN.md:59, 65`（第 5 节新增启动模型参数机制；第 6 节 `inject` 列表修正为实际四项）。
6. **`root/a5` 构建与门禁**：`format` 改动文件；`pnpm run check`（全包 OK，TUI 2452ms）；`pnpm run build`（全包 OK，TUI 2799ms；更新 `TUI/dist`）；`pnpm run check:docs`（96 篇现行 Markdown / 694 个 .ts，0 错 0 警）；合计 12s。
7. **`root/a6` 测试回归**：`pnpm run test:tui`（1255 通过 / 0 失败，10s）；全量 `pnpm run test`（13s，21 包通过，`c-spawn` 98 例中 1 例既有失败：`真会话: spawn 拉起后 read 通道可读, kill 关掉 tab 并清本地登记` 因 `herdr socket 不在（/home/guochang/herdr/herdr.sock）` fail-closed；改动前基线同报此失败，`c-spawn` 未改）。

## 偏差

1. **`TUI/docs/DESIGN.md:65` 顺带修正 `inject` 列表**：原写 `["agents", "cmdlineArgs"]`，与 `TUI/src/main.ts:48` 实际四项（`agents` / `cmdlineArgs` / `sessionTitle` / `llm`）不符；a4 更新同文件启动/入口段时一并修正。文件在计划清单内、内容属启动入口口径，未扩大范围。
2. **`startup-args.test.ts` 的未知参数示例调整**：原用例以 `--model deepseek/deepseek-flash` 演示「未知参数忽略」；迁回后 `--model` 为已知参数，示例改为 `--profile` / `--theme`，并新增三参数专项用例（覆盖未减）。
3. **命名与包装**：旧代 `setAgentModelSelection` 在新代落地为 `presetAgentModel`（复用 `adapter/host-model.ts` 的 `selectAgentModel`，异常转 `warnOnce` 告警并返回 `false`）；旧代 `TuiStartupArgs` 的模型字段抽出为 `StartupModelFlags`，`StartupArgs` 扩展它。行为与旧代一致。
4. **成功回显文案**：启动后校验成功统一给 `current model -> <provider>/<model>[:<effort>]`（与旧代 `applyModelSelection` 成功分支及新代模型面板一致）；旧代在「与当前相同」时可能给 `already on current model`，新代启动路径不复刻该分支（仅提示文案差异，不影响选择结果与宿主写入）。
5. **未做 / 遗留**：
   - slash `/provider <名>`、`/effort <级>` 带参直切（现状与 `/model` 共用 spec 解析，疑似退化；不属本次 CLI 参数范围，未改）。
   - `TUI/dist/src/app/runtime/commands-model.js` 旧代残留未清（构建产物、被忽略，不被新代码引用；`pnpm run build` 已更新 `TUI/dist/src/main.js` 等新产物）。
   - 全量 `pnpm run test` 的 `c-spawn` 既有失败（`herdr socket` 缺失，环境问题，改动前基线同报）未处理。
   - 真机人工确认未执行（TUI 交互需人工；`sh scripts/run-new-gen.sh`，待用户验证）；未提交（等用户确认）。

## 测试与证据

| 编号 | 节点 / 检查      | 命令 / 方式                                                                                                                                              | 结果                                                                                                                                                                                                                                                                                       |
| ---- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | `root/a1` 登记   | `grep -q '缺旧代 CLI 启动模型参数' docs/BACKLOG.md && test -f docs/implementation/2026-12-15-tui-startup-model-flags.md && grep -q '计划改动文件清单' …` | ✓ 通过（条目进行中置顶；追踪文档含调研 / 决策 / 规划 / 清单）                                                                                                                                                                                                                              |
| 2    | `root/a2` 纯函数 | `pnpm -C TUI exec node --experimental-transform-types --test tests/startup-args.test.ts tests/startup-model.test.ts && pnpm -C TUI run check`            | ✓ tests 10 / pass 10 / fail 0；`tsc --noEmit` 通过                                                                                                                                                                                                                                         |
| 3    | `root/a3` 接线   | `pnpm -C TUI exec node --experimental-transform-types --test tests/startup-model-apply.test.ts tests/main-assemble.test.ts && pnpm -C TUI run check`     | ✓ tests 21 / pass 21 / fail 0；`tsc --noEmit` 通过                                                                                                                                                                                                                                         |
| 4    | `root/a4` 文档   | 三参数 grep + `grep -q '启动模型' TUI/docs/DESIGN.md` + `pnpm run check:docs`                                                                            | ✓ 通过：96 篇现行 Markdown / 694 个 .ts，规则 0 项，错误 0 / 警告 0                                                                                                                                                                                                                        |
| 5    | `root/a5` 门禁   | `format <改动文件>`；`pnpm run check`；`pnpm run build`；`pnpm run check:docs`                                                                           | ✓ 全包 check OK（TUI 2452ms）；全包 build OK（TUI 2799ms）；docs 通过；合计 12s                                                                                                                                                                                                            |
| 6    | `root/a6` 测试   | `pnpm run test:tui`；全量 `pnpm run test`                                                                                                                | ✓ TUI：tests 1255 / pass 1255 / fail 0，10s（原 1242 + 新 13 例）；全量 13s：21 包通过，`c-spawn` 98 例中 97 通过 / 1 既有失败（`真会话: spawn 拉起后 read 通道可读, kill 关掉 tab 并清本地登记`，`herdr socket 不在（/home/guochang/herdr/herdr.sock）`；改动前基线同报，`c-spawn` 未改） |
| 7    | 核心逻辑检查样例 | `pnpm -C TUI exec node --experimental-transform-types --test tests/startup-args.test.ts tests/startup-model.test.ts tests/startup-model-apply.test.ts`   | ✓ tests 19 / pass 19 / fail 0（335ms）；覆盖解析、`planStartupRoute` / `planStartupSelection` / `presetAgentModel`、`assemble` 集成与 `App.applyStartupModel`                                                                                                                              |
| 8    | diff 自查        | `git diff --check`                                                                                                                                       | ✓ 退出码 0；改动仅 TUI 源码 / 测试 / 文档与 BACKLOG / 追踪文档（清单内）                                                                                                                                                                                                                   |

## 收尾

1. 条目：`docs/BACKLOG.md` 本条目已从 §1 清理移除（2026-12-15）；完成登记范围由「第 61–87 行」更新为「第 61–88 行」并列入本条；完成索引追加第 69 条（`docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 88 行）。
2. 归档：本文件由 `docs/implementation/` 移入 `docs/archived/2026-12-15-tui-startup-model-flags.md`；`docs/implementation/` 已清空。
3. c-flow 任务树：`root/a1`–`root/a7` 逐节点机械验收通过，根 `root` 随子节点完成收口（7/7）。
4. 回写：`TUI/README.md`、`TUI/docs/DESIGN.md` 已随 a4 同步；BACKLOG 与完成索引已同步；`STATUS.md` 按流程不改。
5. 最终自查：`git diff --check` 退出 0；`pnpm run check:docs` 通过（96 篇现行 Markdown / 694 个 .ts，0 错 0 警）；`git status --short` 共 13 项（9 个已跟踪修改 + 4 个新增：`startup-model.ts`、`startup-model.test.ts`、`startup-model-apply.test.ts`、本归档追踪文档）；`git diff --stat` 已跟踪改动 +266 / −31（9 文件）。未提交。
6. 提交：未提交，等用户确认；人工真机确认可先执行 `sh scripts/run-new-gen.sh --model <provider>/<model>:high`（脚本把未识别参数透传传给 `dsh --profile <p>`），确认启动后状态行与 `current model -> …` 提示符合预期。建议提交信息 `feat(tui): 迁回旧代 CLI 启动模型参数`（含测试与文档）。
