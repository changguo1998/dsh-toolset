# c-flow：节点顺序约束写入常驻清单与进入提示（接取条目：`docs/BACKLOG.md`「流程：c-flow 节点未验收通过时仍并行实现后续批次」）

状态：关闭　　开启：2026-12-17　　关闭：2026-12-17
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 把「当前节点未验收通过前不得实施后续节点」的约束写进 c-flow 的常驻提示（保持位任务清单）与进入节点的一次性提示，两处同源同文案。
2. 同步 c-flow 包文档与测试；不改 `AGENTS.md`、`docs/WORKFLOW-STANDARD.md` 等项目流程文档与 `docs/new-generation/`。

## 调研 （来源：代码 / 文档 / 归档记录，2026-12-17）

1. 事件回顾：2026-12-16 TUI 旧代漏迁修复任务中，c-flow 树 `root5` 停在 `a2` 时工作区已并行完成批 2–5，后续批测试的类型错误导致 `a2` 自动验收失败两次（`docs/archived/2026-12-16-tui-parity-repair.md` 偏差 1）。
2. 机制：c-flow 的验收与前移只在回合末发生——`c-flow/src/engine.ts:739-786` 的 `onTurnEnd` 启动 `runOnce`，验收后经 `applyAccept` 写阶段记录并前移；若同一回合实施多个节点或提前实施后续节点，树停留在当前节点，当前节点的验收命令还会连同后续改动一起执行，可能被后续批错误连坐。
3. 现有提示：`c-flow/src/checklist.ts:46-67` 的 `buildChecklist` 只输出「当前任务 / 当前节点 / 执行规划」，没有节点顺序约束；`c-flow/src/engine.ts:175-195` 的 `enterNote` 只输出目标、阶段文案、验收口径与分支行，也没有顺序约束。
4. 现提示性质：清单经 `cMemory.memorize("c-flow", …)` 写入 C 级保持位，每步在场、压缩后重注（`c-flow/DESIGN.md:140`）；进入提示经 `cGuide.register` 一次性投递（`c-flow/DESIGN.md:144-151`）。
5. 工具级硬拦可行性：c-flow 阶段门禁（`c-flow/src/gate.ts:70-107`）只按只读阶段拦写工具，无法判断一次写盘属于哪个节点；硬拦需新增显式节点完成信号或重设计，本任务不做。
6. 用户裁定（2026-12-17）：只在 c-flow 常驻提示文案里加要求，不改 `AGENTS.md` 等文档；补充「进入提示也加上，更新包文档（选项 2）」。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 约束落点：
   - a 项目文档（`AGENTS.md` / `docs/WORKFLOW-STANDARD.md`）+ c-flow 进入提示；
   - b 仅项目文档；
   - c 仅 c-flow 常驻清单（保持位）；
   - d 选定：**c-flow 常驻清单（保持位）+ 进入提示**，并同步 c-flow 包文档；不改 `AGENTS.md` / `docs/WORKFLOW-STANDARD.md` 等项目文档与 `docs/new-generation/`。
   - 理由：清单每步在场、压缩后重注，进入提示在进入节点时复述；两处统一文案覆盖「每步可见」与「进入即提醒」，改动不触及项目级流程文档。
2. 文案与同源：
   - 选定：新增共享常量 `NODE_ORDER_LINE`，文案为「推进顺序：一次只实施当前节点；当前节点验收通过并推进到下一节点后，再实施下一节点；不得提前实施后续节点；发现已越过节点时先停下按序补验收或回退，不得直接提交。」；`buildChecklist` 末尾追加该行，`enterNote` 末尾追加该行，避免两处口径漂移。
3. 包文档同步：
   - 选定：更新 `c-flow/README.md`、`c-flow/DESIGN.md`、`c-flow/PLAN.md`、`c-flow/TASKS.md` 中描述清单与进入提示的对应内容；不改 `docs/new-generation/`。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

1. 任务拆分：
   1. 登记：`docs/BACKLOG.md` 条目标〔进行中〕，建本追踪文档；
   2. 实现：`c-flow/src/checklist.ts` 新增共享常量并在清单末尾追加；`c-flow/src/engine.ts` 进入提示末尾追加；
   3. 测试：更新 `c-flow/tests/checklist.test.ts`、`c-flow/tests/entry-note.test.ts` 既有断言，补两处同文案断言；
   4. 文档：同步 `c-flow/README.md`、`c-flow/DESIGN.md`、`c-flow/PLAN.md`、`c-flow/TASKS.md`；
   5. 验证与收尾：跑 c-flow 与全仓检查/测试，归档追踪文档、清理 BACKLOG 条目并追加完成索引。
2. 计划改动文件清单：
   1. `docs/BACKLOG.md`、`docs/implementation/2026-12-17-cflow-node-order-prompt.md`；
   2. `c-flow/src/checklist.ts`、`c-flow/src/engine.ts`；
   3. `c-flow/tests/checklist.test.ts`、`c-flow/tests/entry-note.test.ts`；
   4. `c-flow/README.md`、`c-flow/DESIGN.md`、`c-flow/PLAN.md`、`c-flow/TASKS.md`；
   5. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`（收尾追加完成条目）。
3. 明确不做：
   1. 不改 `AGENTS.md`、`docs/WORKFLOW-STANDARD.md`、`docs/WORKFLOW-FAST.md`；
   2. 不改 `docs/new-generation/` 下的方案与契约描述（按用户指示只同步 c-flow 包文档）；
   3. 不做工具级硬拦截，不新增接口、配置键、命令或门禁规则；
   4. 不另建 c-flow 任务树；不提交、不推送（按检查点询问）。

## 实现记录

1. 2026-12-17：登记 `docs/BACKLOG.md` 条目为〔进行中〕；建本追踪文档；完成调研与决策。
2. 2026-12-17：决策检查点询问，用户选「暂不提交，继续实现」；进入实现。
3. `c-flow/src/checklist.ts:45` 新增共享常量 `NODE_ORDER_LINE`（推进顺序约束全文）；`buildChecklist` 末尾追加该行（`:78`），清单与进入提示共用同一文案。
4. `c-flow/src/engine.ts:17` 引入 `NODE_ORDER_LINE`；`enterNote` 末尾追加该行（`:168-188`），叶子与父节点验收轮提示均带顺序约束。
5. 测试：`c-flow/tests/checklist.test.ts` 更新既有行数与行位断言，新增「顺序约束」用例（清单用例 11 → 12 例）；`c-flow/tests/entry-note.test.ts` 更新叶子 / 父节点 / 无阶段三段断言，末行统一为 `NODE_ORDER_LINE`。
6. 包文档同步：`c-flow/README.md`（任务清单、进入提示）、`c-flow/DESIGN.md`（§4.1、§4.3）、`c-flow/PLAN.md`（§6 第 7 条、§7.5、§9.7）、`c-flow/TASKS.md` 第 5 行；`format` 已执行（`TASKS.md` 表格重排，其余文件无变化）。
7. 收尾：`docs/BACKLOG.md` 清理该已完成条目（未完成项剩 3 条，§5 挂起 1 条）；完成索引追加第 74 条、完成范围更新为第 61–93 行；本文件移入 `docs/archived/`。

## 偏差

1. 按用户裁定未改 `AGENTS.md`、`docs/WORKFLOW-STANDARD.md`、`docs/WORKFLOW-FAST.md` 与 `docs/new-generation/`；因此 `docs/new-generation/IMPLEMENTATION.md:820`、`docs/new-generation/PACKAGES.md:352` 仍描述旧清单与进入提示文本（未含 `NODE_ORDER_LINE`），属已知文档陈旧，留待用户决定是否另开条目。
2. 未做工具级硬阻止：c-flow 无法判断一次写盘属于哪个节点；本任务只在常驻清单与进入提示文案层加约束，模型不按提示执行时仍可能越过节点。
3. 未做真实宿主人工确认：本改动影响模型面注入的保持位与进入提示，需重新安装 / 重启 c-flow 后观察；2026-12-17 用户在提交选择中选「直接收尾并提交全部改动」，按用户指示直接收尾，未另跑真机确认；当前以 c-flow 用例与集成测试证明文本。

## 测试与证据

1. `pnpm -C c-flow run check` → 退出码 0（`tsc -p tsconfig.json --noEmit` 无报错）。
2. `pnpm -C c-flow run build` → 退出码 0（`tsc -p tsconfig.json`）。
3. `pnpm -C c-flow run test` → `tests 202 / pass 202 / fail 0`；新增 / 更新用例输出含：
   - `✔ 只拼当前任务: 先序第一个未完成叶子 + 执行规划编号 + 顺序约束行`
   - `✔ 顺序约束: 清单末尾写明一次只做当前节点、不得提前实施后续节点`
   - `✔ 叶子形态: 目标 + 阶段文案 + 验收口径 + 先判断能否拆分 + 顺序约束`
   - `✔ 父节点验收轮: 分支行换成做验收, 不问拆分, 末行仍带顺序约束`
4. `pnpm run check` → 21 包全部 `OK`；`pnpm run build` → 21 包全部 `OK`。
5. `pnpm run test` → 21 包全部 `OK`（c-flow `pass 202 fail 0`、TUI `pass 1335 fail 0`，其余 19 包均 `fail 0`）。
6. `pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 706 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`git diff --check` 通过。
7. 清单实际文本样例（`buildChecklist`，无阶段自由树）：
   ```text
   当前任务（根 root，模式 free）
   当前节点 root/a1: 实现存续层
   执行规划:
     1. 写 store.ts
   推进顺序：一次只实施当前节点；当前节点验收通过并推进到下一节点后，再实施下一节点；不得提前实施后续节点；发现已越过节点时先停下按序补验收或回退，不得直接提交。
   ```
8. 真机确认：未执行（用户 2026-12-17 选择直接收尾并提交全部改动）；模型面注入效果需重装并重启 c-flow 后观察，当前以单测与集成测试覆盖文案。

## 收尾

1. 已回写：`c-flow/README.md`、`c-flow/DESIGN.md`、`c-flow/PLAN.md`、`c-flow/TASKS.md`；按用户裁定未改 `AGENTS.md`、`docs/WORKFLOW-STANDARD.md`、`docs/WORKFLOW-FAST.md` 与 `docs/new-generation/`（偏差见上）。
2. 已归档：本追踪文档移入 `docs/archived/2026-12-17-cflow-node-order-prompt.md`；`docs/BACKLOG.md` 移除已完成条目，完成索引追加第 74 条（第 93 行），第 23 行完成范围更新为第 61–93 行。
3. 已提交：本次提交 `feat(c-flow): 在常驻清单与进入提示加入节点推进顺序约束`（含源码、测试、包文档、追踪文档、BACKLOG 与完成索引）。
4. 遗留：`docs/new-generation/IMPLEMENTATION.md:820`、`docs/new-generation/PACKAGES.md:352` 仍为旧提示/清单描述；本约束仅为提示文案层，无工具级硬拦；真机确认待重装重启后观察。
