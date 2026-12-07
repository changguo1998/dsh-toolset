# 新代实现 批次 5: 固定模式（接取条目：docs/BACKLOG.md「新代实现 批次 5: 固定模式」）

状态：完成　　开启：2026-12-07　　关闭：2026-12-07

本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。关闭后归档于 `docs/archived/`，只作批次 5 的过程记录与验收依据。
工作树：`.worktree/new-gen`（分支 `next`）。方案依据：`docs/new-generation/IMPLEMENTATION.md` 第 4 节批次表第 5 行、第 4.1 节批次内流程、5.0.1（`cFlow.register`）、5.16 与 5.17；包边界见 `docs/new-generation/PACKAGES.md` 第 16、17 节；上游 `c-flow` 的接口见 `c-flow/src/types.ts`。

## 目标

建固定模式两个包：`c-flow-plan`（三段，模式名 `plan`）与 `c-flow-pipeline8`（八段，模式名 `pipeline8`）。两包只经 `cFlow.register` 注册模式骨架，不承担推进与验收；批次验收判据为「两模式可按参数起根」「`switch` 后按新模式推进」。

## 计划改动文件清单

1. 新增包目录 `c-flow-plan/`：`package.json`、`tsconfig.json`、`cordis.patch.yml`、`LICENSE`、`src/index.ts`、`tests/`、`README.md`（骨架已落）。
1. 新增包目录 `c-flow-pipeline8/`：同上（骨架已落）。
1. 两包的 `PLAN.md`、`TASKS.md`（轻量包，按 `docs/PACKAGES.md` 口径不写 `DESIGN.md`）。
1. 上游改动（若决策 1 取「由 c-flow 生成阶段节点」）：`c-flow/src/index.ts`（起根路径）、`c-flow/src/types.ts`（如需增字段）、`c-flow/tests/*`（新增阶段骨架用例，回退批次 4 重验）、`c-flow/PLAN.md` 偏差表、`c-flow/README.md`。
1. 文档：`docs/BACKLOG.md`（本批次条目与完成登记）、`docs/new-generation/IMPLEMENTATION.md`（5.15 / 5.16 / 5.17 回写）、`docs/new-generation/PACKAGES.md`（第 16、17 节如需）、本文件。
1. 不动：批次 1–4 其余 15 个包（`c-flow` 只按决策作最小改动）、根脚本与根清单、`docs/host/`、`docs/STATUS.md`、`docs/ROADMAP.md`、在用 profile。

## 调研

来源：`c-flow` 实现（`next` 分支只读核对）、`IMPLEMENTATION.md` 5.16 / 5.17、`PACKAGES.md` 第 16 / 17 节。

1. `cFlow.register` 的入参是 `{ name, description?, stages?, build? }`；`stages` 每项 `{ name, order, readonly?, gate?, accept? }`；`build({ task, mode, stages })` 返回**一个** `FlowNodeSpec`（根节点声明）。
1. 起根路径（`c-flow/src/index.ts` 的 `startRoot`）目前只建**一个**根节点：`build` 给了就用它的返回值，没给就用 `{ goal: 任务或「当前任务」, stage: stages[0] }`；提交时 `nodes` 只含这一个节点，`meta.mode` 记模式名。即当前「阶段骨架」只体现为根节点挂第一段阶段属性，**不会为每个阶段建节点**。
1. 推进是按先序取下一个 `pending` 节点（`c-flow/src/tree.ts`），没有「子节点全通过才验收父节点」的 join 语义；阶段门禁（`c-flow/src/gate.ts`）从节点自身的 `stage.readonly` 现读，所以阶段属性必须落到节点上才有效。
1. `switch` 只写 `flow-meta` / `pending-mode`，下次起根时若省略模式即用它（批次 4 决策 12），两模式包不需要改动 `switch`。
1. 两个新包除 `@dsh-toolset/c-flow` 外无其它依赖；骨架已建：`package.json`（`link:../c-flow`）、`tsconfig.json`、`cordis.patch.yml`（`- insert:` 一条）、`src/index.ts`（占位入口）、`tests/skeleton.test.ts`（2 项）、已装依赖，`check` / `build` / `test` 各两包全绿。

## 决策

用户 2026-12-07 裁定：1 取 (a)、2 取 (b)、3 取 (a)+(b)、4 取 (b)（阶段语义验收，即本条 (d)），5–10 按推荐。决策项按主题分组：推进与验收（1–4）、阶段表（5–7）、包形态（8–9）、回写与重验（10）。

1. 阶段骨架怎么落
   - (a) 由 `c-flow` 生成：模式只声明阶段表，起根时先建记录最终任务目标的根，再走展开路径为每段建 `root/aN` 子节点
   - (b) 扩展 `cFlow.register` 的 `build`，允许返回根加阶段子节点
   - (c) 模式只声明阶段元数据，节点由模型用 `c_flow_decompose` 展开
   - 选定 **(a)** 并强化为：根记录最终任务目标，阶段是经 `decompose` 建出的子节点（用户 2026-12-07 口径）。理由：`build` 保持「一个根」原形状，改动只在起根路径并复用展开逻辑；两包成为纯数据声明。`IMPLEMENTATION.md` 5.15 与 `c-flow/PLAN.md` 偏差表回写。
1. 起根的落盘方式
   - (a) 两次提交：先 `create` 写根，再 `expand` 写阶段子节点，变更日志各一条
   - (b) 一次提交：根与阶段子节点同批写，日志只记一条 `create`
   - 选定 **(b)**：起根一次 `commit` 写根与 N 个阶段子节点, 只记一条 `create` 日志。理由: 一次落盘避免「有根无阶段」的半成品状态; 与「阶段是起根的一部分」一致。
1. 节点完成顺序与容器语义（两项一起定）
   - (a) 容器语义：容器不验收，子全 `done` 后自动 `done`
   - (b) 后序验收：父节点在子节点全部通过后才进入待验收
   - 选定 **(a)+(b)**（用户 2026-12-07 更正）：节点新增 `container` 标记表示「要不要等子节点」，与「怎么验收」正交 —— `container: true` 的节点在子节点全部 `done` 后才进入待验收；它的验收方式仍由 `acceptKind` 决定（`skipped` 即自动通过、`semantic` 即起子代理）。理由：先序推进会让父节点在子任务之前被验收，必须改成后序；把「等子」与「验收」拆成两个属性，才容得下「根既等子又做最终核验」。
1. 根节点与阶段节点的验收方式
   - (a) 容器：`acceptKind` 取 `skipped`，立即通过
   - (b) 最终验收点：子节点全部通过后按 `semantic` 起一次性子代理核验
   - (c) 阶段节点全部 `skipped`
   - (d) 阶段节点全部 `semantic`，按阶段 `accept` 文本判
   - 选定 **根的 (a)+(b)、阶段的 (d)**（用户 2026-12-07 裁定）：根 = 容器（不派工作、只等子）+ 最终验收点（子全通过后起一次性子代理核「最终任务目标是否达成」，判据取根的 `goal`）；阶段节点 = `container: true` + `semantic`，判据取模式的阶段 `accept` 文本。理由：阶段骨架带验收口径才有意义，根记录最终目标才有验收点；子代理缺面时按批次 4 决策 9 记 `blocked`。
1. 两模式的阶段名与顺序
   - (a) `plan` 取 规划 / 执行 / 验收；`pipeline8` 取 目标 / 调研 / 决策 / 规划 / 任务 / 执行 / 验收 / 收尾（按 `IMPLEMENTATION.md` 5.16 / 5.17）
   - (b) `pipeline8` 沿用旧代 `flow-track` 的 目标 / 调研 / 决策 / 规划 / 实现 / 测试 / 审查 / 收尾
   - 选定 **(a)**：新代规划文档已按 (a) 定名，不必与旧代口径对齐。
1. 哪些阶段只读
   - (a) `plan`：规划段只读，执行与验收段可写；`pipeline8`：目标 / 调研 / 决策 / 规划 四段只读，任务 / 执行 / 验收 / 收尾 四段可写
   - (b) 两模式都只把「规划」段设为只读
   - (c) 全部可写
   - 选定 **(a)**：与旧代「探索 / 计划只读、实施可写」同向，能让阶段门禁在真实流程里被触发；只读段整体拦 `bash` 与 `c_run` 的代价见批次 4 决策 10 与 BACKLOG 条目「只读阶段逐步放开只读类命令」。
1. 阶段节点的目标文案与执行规划
   - (a) 目标取 `<任务> / <阶段名>`，执行规划留空由模型展开
   - (b) 目标只写阶段名，执行规划给固定条目模板
   - 选定 **(a)**：任务原话加流程位置在清单里最可读；固定模板与具体任务无关。
1. 两包是否要配置项
   - (a) 无配置（纯静态模式声明）
   - (b) 给 `enabled` 开关或阶段文案覆盖
   - 选定 **(a)**：模式是常量，装配即注册。
1. 两包是否写 `DESIGN.md`
   - (a) 不写（轻量包）
   - (b) 各写一份
   - 选定 **(a)**：每包只有一份阶段表加一次 `register`，机制都在 `c-flow`。
1. 上游改动与回退重验
   - (a) 允许改 `c-flow` 的推进规则与起根路径，回退批次 4 全部用例重验，补后序验收与阶段骨架用例，回写 `IMPLEMENTATION.md` 5.15 / 5.16 / 5.17 与 `c-flow/PLAN.md`
   - (b) 不动 `c-flow`
   - 选定 **(a)**：决策 1 与 3 都要求改推进规则，改动点集中在 `tree.ts` 的可验收判定、`engine.ts` 的前移与 `index.ts` 的起根三处，回退重验由 `c-flow` 现成的 137 项用例兜底。

## 执行记录

1. 2026-12-07: 接取条目并建本追踪文档；`docs/BACKLOG.md` §2 登记批次 5 条目为「进行中」。
1. 2026-12-07: 建两包最小骨架（`package.json` / `tsconfig.json` / `cordis.patch.yml` / `LICENSE` / `src/index.ts` 占位入口 / `tests/skeleton.test.ts` / 待补 README），`pnpm install --ignore-workspace --store-dir ../.pnpm-store` 通过；两包 `check` / `build` / `test` 全绿（各 2 项用例）。
1. 2026-12-07: 只读核对 `c-flow` 的模式注册面与起根路径，结论写入上节「调研」；据此汇总 10 条决策项待用户裁定。
1. 2026-12-07: 用户裁定 1(a) / 2(a) / 3(a)+(b) / 4(阶段语义验收) / 5–10 按推荐；据此改 `c-flow`（后序验收、`container` 标记、起根生成阶段骨架）与两包（纯声明）。
1. 2026-12-07: 两个实现子代理并行：`c-flow` 新增 `scaffold.test.ts`（7 例）并改写 `tree.test.ts` / `engine.test.ts` / `store.test.ts`，`pass 147`；两包各 12 例。两包 `package.json` 的 description 由「只注册模式骨架」改为「只声明阶段表与说明」。
1. 2026-12-07: 批次验收与全量复跑：17 个包 `test` 全 `OK`；根 `check` / `build` / `check:docs` 通过（85 篇 Markdown / 312 个 `.ts`）。

## 验收

按 `IMPLEMENTATION.md` 第 4 节批次表第 5 行与第 9 节「验收口径」执行，实测结果如下（全部通过）。

| 编号 | 判据 | 实测 |
| ---- | ---- | ---- |
| 1 | 两包 `check` / `build` / `test` | 两包三条命令退出码均 0；`c-flow-plan` 12 例、`c-flow-pipeline8` 12 例，`fail 0` |
| 2 | 两模式可按参数起根 | `c-flow/tests/scaffold.test.ts` 7 例：起根一次建成「根 + N 个阶段子节点」、阶段目标与验收口径、只读属性、单条 `create` 日志 |
| 3 | `switch` 后按新模式推进 | 批次 4 的待用模式路径未改；`c-flow` 端到端用例与两包注册用例均通过 |
| 4 | 上游 `c-flow` 回退重验 | `c-flow` 147 例全绿（新增后序验收与容器用例；既有「当前节点前移」用例按后序改写） |
| 5 | 两包注册入参 | `plan` 3 段（规划只读）、`pipeline8` 8 段（前四段只读），`accept` 文本逐字照规划表；不给 `build` |
| 6 | 根 `check` / `build` / `check:docs` | 三条命令退出码 0；`check:docs` 输出「85 篇现行 Markdown / 312 个 `.ts, 规则 0 项, 错误 0 / 警告 0」 | | 7 | 全量回归 | 17 个包 `pnpm run test`全`OK`，`fail 0\` |

## 偏差

1. 起根落盘按决策 2 的 (b) 落地：一次 `commit` 写根与 N 个阶段子节点，只记一条 `create` 日志（决策节第 2 项已同步为 (b)）。理由：一次落盘避免「有根无阶段」的半成品状态。
1. `container` 按决策 3 的 (a)+(b) 落地为单一字段：`container: true` 表示等子节点全部 `done` 后才可验收，验收方式仍由 `acceptKind` 决定。
1. 根与阶段节点均取 `semantic` 验收（决策 4）：根的判据取目标文本，阶段节点判据取阶段 `accept` 文本；子代理缺面时按批次 4 决策 9 记 `blocked`。
1. 两包删除骨架期 `tests/skeleton.test.ts`，判据由 `stages.test.ts` 与 `apply.test.ts` 覆盖，同一条断言不重复保留。
1. 同名模式重复登记是覆盖写（`c-flow/src/index.ts` 的 `modes.set`）：他包再登记 `plan` / `pipeline8` 时以最后登记者为准；本批不处理，记为风险。
1. 两包 `dist/` 里旧骨架用例的编译残留已清掉。

## 收尾

1. 回写文档：`docs/new-generation/IMPLEMENTATION.md`（5.15 任务树模型与新增第 13 条、5.16、5.17）、`docs/new-generation/PACKAGES.md`（第 15、16、17 节）、两包与 `c-flow` 的 `PLAN.md` / `README.md` / `TASKS.md`；`docs/STATUS.md` 未改。
1. BACKLOG：本条目在 §1 登记为批次 5 完成，并从 §2 清理移除。
1. 追踪文档：本文件移入 `docs/archived/2026-12-07-new-gen-batch5.md`。
1. 遗留项：`c-flow` 任务 15 的真机联调仍未执行（需真宿主 `subagents` / `workflowEngine`）；同名模式覆盖写风险未处理。
1. 提交：待用户确认后按 `docs/WORKFLOW-STANDARD.md` §5 第 4 点提交。
