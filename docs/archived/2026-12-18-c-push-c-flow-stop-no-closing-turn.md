# c-push / c-flow：停住与完成即停，消除收尾回合（接取条目：`docs/BACKLOG.md`「c-push / c-flow：停住或完成回合仍可能多推一次收尾回合」）

状态：关闭　　开启：2026-12-18　　关闭：2026-12-18
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 终态零收尾回合：整树完成、节点 / 当前任务 `blocked` / `failed` 时，c-flow 先完成本轮判定并 `pause`，c-push 随后不再推出收尾回合。
2. c-push 回合末注入等待 c-flow 本轮验收 / 推进结算后再决定：非终态时在下一步 / 打回提示登记完成后注入推进消息；终态 `pause` 时跳过注入。
3. 停住 / 完成提示改走 c-memory 保持位（追加进任务清单，下一用户回合模型可见）与 TUI 状态（`cFlow.status` 的树 / 循环状态），不再经 c-guide 一次性提示靠 `PUSH_TEXT` 匹配送达；非终态的进入节点 / 打回提示仍走 c-guide 一次性提示。
4. 统一终态停住出口：执行后端 `blocked` 也调 `cPush.pause()`（现状漏调；零收尾回合下必须停住）。

## 调研 （来源：源码 / 2026-12-15 真机日志 / 现有用例）

1. 现行链路：`turn/end` 时 c-push 的订阅先过模式闸，`await askJudges` 后等 `Agent.whenIdle()` 即 `followup` 注入（`c-push/src/cycle.ts:72-114`、`c-push/src/inject.ts:245-281`）；c-flow 的 `engine.onTurnEnd` 独立异步跑 `runOnce`（`c-flow/src/engine.ts:741-804`），终态调 `pausePush()` 并经 `c-guide` 登记一次性提示（`c-flow/src/engine.ts:291-317`），该提示靠匹配 `PUSH_TEXT`（`config.pushMessage`）在下一推送消息的 `user/message` 事件命中（`c-guide/src/match.ts:139-143`）。
2. 收尾回合成因：c-flow 先 `pause` 时 c-push 已过模式闸且等待后不复查模式（`c-push/src/cycle.ts:99-108` 注释、`c-push/README.md` 口径 8），仍会注入一条推进消息启动收尾回合；该回合用于让 c-guide 把停住 / 完成提示带进模型回合。旧 2026-12-15 日志（`tmp/backup-real-sessions/tui-mxo7ldmf-zmjjfo25`）里还出现队列积压导致多出下一回合，那是 `whenIdle` 修复（2026-12-16）前的注入竞态；现行机制常规无排队时最多一次收尾回合。
3. 连带竞态：c-push 不等 c-flow 验收结算。验收耗时超过 `whenIdle` 窗口时（证据命令、语义子代理、较长机械命令；`c-flow` 命令超时缺省 60 秒，`c-flow/src/config.ts:18-22`），下一回合在验收判定前启动；c-flow 随后登记的下一步 / 打回 / 停住提示可能错过推送文本匹配（漏投），旧的一次性规则也可能被再次匹配。
4. 终态出口现状：`applyAccept` 的通过终态 / `blocked` / 达上限 `failed`、`runOnce` 的当前任务已 `failed` / `blocked`、异常叶子、执行后端 `failed` 均调 `pausePush()`；**执行后端 `blocked` 分支未调 `pausePush()`**（`c-flow/src/engine.ts:622-628`），且异常叶子与后端 `blocked` 分支调用顺序不一致（`pausePush` 与 `deliverNote` 先后不同）。
5. 保持位现状：`refreshChecklist` 在有活跃树时写当前任务清单，无活跃树（无树或整树完成）写 `NO_TREE_CHECKLIST`（「开始任务时优先建任务树」）；终态无停住 / 完成说明落进保持位（`c-flow/src/checklist.ts:60-117`）。
6. 现有测试：c-push `turn.test.ts` 有「等待空闲期间 c-flow 暂停：本次已触发的注入仍投出」用例；c-flow `engine.test.ts`、`integration.test.ts`、`entry-note.test.ts` 等按停住提示进 c-guide 一次性规则断言。

## 决策 （决策项 = 数字、选项 = abcd；用户 2026-12-18 选定）

1. 终态收尾回合策略：
   - a 全部零收尾回合（完成即停）：整树完成与 `blocked` / `failed` 都不再推收尾回合；停住 / 完成提示改走保持位（下一用户回合模型可见）与 TUI 状态，不再即时进模型回合。
   - b 保留一次确定性收尾回合：等 c-flow 结算后，终态由 c-push 直接注入停住 / 完成提示作为唯一收尾回合。
   - c 分类处理：整树完成零收尾回合，`blocked` / `failed` 保留一次收尾回合。
   - d 保留现状并关闭条目。
   - 选定：**a**。
   - 理由：用户要求完成即停、无多余回合；停住 / 完成原因仍可由保持位在下一用户回合交给模型，TUI 状态照常展示。
2. 协调方式：
   - X 等 c-flow 结算后再注入：c-push 新增回合末前置门闸，c-flow 登记本轮推进结算等待；c-push 等结算后再统一判定注入或跳过。
   - Y 只做终态局部协同，不改非终态时序。
   - Z 复用现有 judge 通道并调大超时。
   - 选定：**X**。
   - 理由：同时解决终态多推、慢验收提前开下一回合与提示漏投 / 旧提示重投；代价是下一回合延后到验收结束（受验收命令 60 秒超时与语义子代理耗时影响），可接受。
3. 变更流程：标准流程（跨 c-push / c-flow 两包且含接口变更，不适用快速流程）。
4. 决策文档提交点（2026-12-18）：用户选「否，合并到关闭后提交」。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

1. 任务拆分：
   1. 登记：BACKLOG 条目标〔进行中〕并挂本追踪文档（已完成）；
   2. c-push 协调面：`CPush` 增 `registerTurnEndGate(gate)`（`types.ts`），新增门闸登记表（新文件 `gate.ts`）；`turn.ts` 回合末回调延后一拍微任务让同事件其它订阅者先登记本轮待决工作；`runCycle` 的 `turn-end` 分支在模式闸与重入闸后等全部门闸，再复查模式；`injectText` 增 `shouldInject` 并在等 `whenIdle` 后复查模式，暂停即跳过；定时触发不等门闸；`index.ts` 装配门闸表、服务面方法、卸载清理；
   3. c-flow 结算与门闸：`FlowEngine` 增 `whenSettled()`（跟踪当前推进 Promise，`onTurnEnd` 与 `advance` 都登记）；`index.ts` 装配时向 `cPush.registerTurnEndGate` 登记 `() => engine.whenSettled()`（旧 cPush 缺面静默跳过，保持兼容）；
   4. c-flow 终态提示与停住：`refreshChecklist` 增可选 `notice`（有活跃树写「清单 + 空行 + 提示」，无活跃树写「提示 + 空行 + `NO_TREE_CHECKLIST`」）；终态分支改 `dropNote()` + 带提示刷新保持位 + `pausePush()`，不再 `deliverNote`；「执行后端 `blocked`」补 `pausePush()`；非终态进入节点 / 打回仍 `deliverNote`；
   5. 测试：c-push 补门闸等待 / 顺序 / 关闸 / 抛错 / 定时不等 / 等空闲后暂停跳过用例，改写旧「等待期间暂停仍投出」用例；c-flow 补 `whenSettled`、门闸登记、保持位终态提示、后端 blocked 暂停用例，更新既有终态提示断言（c-guide → 保持位）与清单用例；
   6. 文档：`c-push` 与 `c-flow` 的 README / PLAN / TASKS、`c-flow/DESIGN.md`、`docs/new-generation/IMPLEMENTATION.md`（5.13 / 5.15）、必要时 `docs/PACKAGES.md` 同步；
   7. 验证：两包 `check` / `build` / `test`、全仓 `pnpm run check` / `build` / `test`、`pnpm run check:docs`、`format`、`git diff --check`；真机或隔离副本验证；
   8. 收尾：BACKLOG 清理条目并更新完成范围、完成索引追加、回写文档、追踪文档归档、清理临时物、按检查点询问提交。
2. 计划改动文件清单：
   1. `docs/BACKLOG.md`、`docs/implementation/2026-12-18-c-push-c-flow-stop-no-closing-turn.md`；
   2. `c-push/src/types.ts`、`c-push/src/gate.ts`（新）、`c-push/src/cycle.ts`、`c-push/src/inject.ts`、`c-push/src/turn.ts`、`c-push/src/index.ts`；
   3. `c-push/tests/turn.test.ts`（必要时新增 `c-push/tests/gate.test.ts`，必要时改 `fake-host.ts`）；
   4. `c-flow/src/checklist.ts`、`c-flow/src/engine.ts`、`c-flow/src/index.ts`；
   5. `c-flow/tests/checklist.test.ts`、`c-flow/tests/engine.test.ts`、`c-flow/tests/integration.test.ts`、`c-flow/tests/entry-note.test.ts`、`c-flow/tests/fake-host.ts`、`c-flow/tests/coordination.test.ts`（新增）及其它受影响用例；
   6. `c-push/README.md`、`c-push/PLAN.md`、`c-push/TASKS.md`；`c-flow/README.md`、`c-flow/DESIGN.md`、`c-flow/PLAN.md`、`c-flow/TASKS.md`；`docs/new-generation/IMPLEMENTATION.md`、`docs/PACKAGES.md`、`docs/new-generation/PACKAGES.md`（偏差补记，见「偏差」第 1 条）；
   7. 收尾时 `docs/archived/2026-12-18-c-push-c-flow-stop-no-closing-turn.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`。
3. 明确不做：
   1. 不改 `c-guide` / `c-memory` / `c-cascade` 源码（保持位写入仍走 c-flow 既有 `memorize`）；
   2. 不改 c-push judge 判定链与 5 秒超时；门闸不设超时，依赖 c-flow 本轮推进自身结算（命令超时缺省 60 秒、语义子代理自身结束）；
   3. 不改 TUI 源码（停住 / 完成状态已由 `cFlow.status` 在状态列与 `/task` 体现，不新增 notice 通道）；
   4. 不改 `PUSH_TEXT` 与 `config.pushMessage` 的同步口径（非终态一次性提示仍靠匹配推送文本送达）；
   5. 不改 `/push on|off`、`/heartbeat`、`c_flow_run` 命令面行为；
   6. 不提交、不推送（按检查点询问）。

## 实现记录

1. 2026-12-18 登记：`docs/BACKLOG.md` 条目标〔进行中〕并挂本追踪文档；建 `docs/implementation/` 与本文档；用户选定 a + X，决策文档提交点选「否，合并到关闭后提交」。
2. c-push 协调面：`c-push/src/types.ts` 增 `TurnEndGate` 与 `CPush.registerTurnEndGate`；新增 `c-push/src/gate.ts`（`GateRegistry` 注册序 / 幂等注销、`runTurnEndGates` 单个抛错告警一次后继续）；`c-push/src/cycle.ts` 回合末在模式闸与重入闸后等门闸并复查模式，注入传 `shouldInject`；`c-push/src/inject.ts` 等 `whenIdle` 后复查 `shouldInject`；`c-push/src/turn.ts` 回合末周期延后一拍微任务；`c-push/src/index.ts` 装配门闸表、服务面方法与卸载清理。
3. c-flow 结算与终态：`c-flow/src/engine.ts` 增 `whenSettled()` 与 `trackWork`（`onTurnEnd` / `advance` 都登记），终态分支改 `dropNote()` + 带 `notice` 刷新保持位 + `pausePush()` 并删除终态 `deliverNote`，执行后端 `blocked` 补 `pausePush()`；`c-flow/src/checklist.ts` 增 `composeChecklist` 与 `refreshChecklist(..., notice?)`；`c-flow/src/index.ts` 向 `cPush.registerTurnEndGate` 登记 `() => engine.whenSettled()`，装配时 cPush 未就绪则在首次回合末补登记，卸载注销。
4. 测试：新增 `c-push/tests/gate.test.ts`（6 例）；`c-push/tests/turn.test.ts` 改「等待期间暂停 → 本次跳过」；`c-flow/tests/coordination.test.ts`（5 例）；`c-flow/tests/checklist.test.ts` 增终态提示写保持位；`c-flow/tests/engine.test.ts` 增 `whenSettled` 并更新 blocked 暂停 / 终态提示断言；`c-flow/tests/entry-note.test.ts` 异常叶子改断言保持位；`c-flow/tests/fake-host.ts` 的 `FakePush` 收回合末门闸。
5. 文档：`c-push/README.md`、`c-push/PLAN.md`、`c-push/TASKS.md`、`c-flow/README.md`、`c-flow/DESIGN.md`、`c-flow/PLAN.md`、`c-flow/TASKS.md`、`docs/new-generation/IMPLEMENTATION.md`、`docs/PACKAGES.md`、`docs/new-generation/PACKAGES.md` 同步；`docs/BACKLOG.md` 条目状态更新。
6. 跨包实装验证（临时脚本，已删除）：用真实 `c-push/src/index.ts` + 真实 `c-flow/src/index.ts` + 假 ctx / cMemory / cCascade / cGuide / cRun / cTool 装配，驱动「执行后端 failed」「整树完成」两条链路；首次运行（故意先 c-flow 后 c-push 装配）暴露门闸登记依赖装配顺序，随后补「首次回合末补登记」并复验通过（见「偏差」与「测试与证据」）。
7. 验证：全仓 `pnpm run check` / `build` / `test`、`pnpm run check:docs`、`format`、`git diff --check` 全过（见「测试与证据」）。

## 偏差

1. 计划外文件：`docs/new-generation/PACKAGES.md`（原计划文件清单未列，只列了 `docs/PACKAGES.md`）。原因：该文件第 13 节 c-push 功能边界仍写「等待后不复查模式」、接口工具未列 `registerTurnEndGate`，第 15 节 c-flow 仍写「停住给一次性提示」；不同步会与新接口及现行口径矛盾。影响：仅文档同步，无代码影响。已回写并在此补记。
2. 实现增补：`c-flow/src/index.ts` 除装配时登记门闸外，增加「装配时 cPush 尚未就绪则首次回合末补登记」。原因：跨包实装验证首次运行按「先 c-flow 后 c-push」装配时门闸被静默跳过，c-push 在终态仍注入一次；真实 profile 顺序是 c-push 在前，但装配顺序不应成为隐含前提。证据：补登记后同一「先 c-flow 后 c-push」验证脚本通过，并新增 `coordination.test.ts` 用例覆盖。同步更新 `c-flow` README / DESIGN / PLAN / TASKS 与 `IMPLEMENTATION.md`。
3. 未做真实宿主内模型回合验证：当前环境未跑真实模型对话；改动效果由单包/全仓自动用例与跨包实装验证覆盖，真机行为留待人工确认（见「测试与证据」第 7 条）。

## 测试与证据

1. `pnpm -C c-push run check` / `build` / `test` → 退出码 0；`tests 92 / pass 92 / fail 0`（新增 `gate.test.ts` 6 例，改 1 例）。
2. `pnpm -C c-flow run check` / `build` / `test` → 退出码 0；`tests 219 / pass 219 / fail 0`（新增 `coordination.test.ts` 5 例、`checklist.test.ts` 1 例、`engine.test.ts` 1 例，更新终态断言）。
3. `pnpm run check` → 21 包全部 `OK`；`pnpm run build` → 21 包全部 `OK`；`pnpm run test` → 21 包全部 `OK`（`c-push pass 92 fail 0`、`c-flow pass 219 fail 0`、`TUI pass 1337 fail 0`，其余包 `fail 0`）。
4. `pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 710 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
5. `format` 对改动文件执行；`git diff --check` → 退出码 0。
6. 跨包实装验证（临时脚本 `tmp/verify-cpush-cflow/verify.ts`，运行后已删除；真实 `c-push` / `c-flow` 源码，假宿主面，先 c-flow 后 c-push 装配）：
   - 场景 1「执行后端 failed」：`runCalls=1`、`cPush.mode=paused`、`texts.length=0`（零收尾回合）、`guide.active().length=0`（终态无一次性提示）、保持位末尾含「节点 root/a1（root/a1）执行失败，推进已暂停：command 退出码 3: 后端挂了」。
   - 场景 2「整树完成」：第一次回合末非终态注入 1 次固定推进消息且一次性提示为「进入节点 root…」；第二次回合末整树完成，注入仍为 1 次（无收尾回合）、`guide.active().length=0`、保持位含「整树推进完成」与「开始任务时优先建任务树」。
   - 输出：`✓ 场景 1 执行后端 failed：真实 c-push + c-flow 零收尾回合与保持位提示通过`、`✓ 场景 2 整树完成：非终态注入一次、终态零收尾回合与保持位完成提示通过`、`全部跨包验证通过`（退出码 0）。
7. 尚未做：真实宿主 + 真实模型回合的真机验证（见「偏差」第 3 条）；待人工确认。

## 收尾

1. 回写文档：`c-push/README.md`、`c-push/PLAN.md`、`c-push/TASKS.md`；`c-flow/README.md`、`c-flow/DESIGN.md`、`c-flow/PLAN.md`、`c-flow/TASKS.md`；`docs/new-generation/IMPLEMENTATION.md`（5.0.1 / 5.13 / 5.15）、`docs/PACKAGES.md`、`docs/new-generation/PACKAGES.md`（偏差补记）；`docs/BACKLOG.md` 条目状态更新。
2. 条目：`docs/BACKLOG.md` §1 移除已完成条目（当前无未完成项），完成范围更新为第 61–99 行；完成登记追加到 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 80 条。
3. 追踪文档移入 `docs/archived/2026-12-18-c-push-c-flow-stop-no-closing-turn.md`；`docs/implementation/` 清空。
4. 人工确认（2026-12-18）：用户认可单包 / 全仓自动用例与跨包实装验证作为变更效果确认；未做真实宿主模型回合验证，留待后续使用观察。
5. 临时物：`tmp/verify-cpush-cflow/`（跨包验证脚本）已删除；未改动 `~/.dsh` 与其它仓外路径；无其它临时物。
6. 提交：测试点用户选「否，合并到关闭后提交」；关闭点按询问结果执行，该提交为本次变更最后一次提交（提交范围含代码、测试、同步文档、归档与 BACKLOG / 索引收尾）。
