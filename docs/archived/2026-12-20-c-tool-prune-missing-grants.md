# c-tool：重启补投时告警并清理未提供的已授权工具（接取条目：`docs/BACKLOG.md`「c-tool：重启补投时告警并清理未提供的已授权工具」）

状态：关闭　　开启：2026-12-20　　关闭：2026-12-20
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

重启后从 S 级读回授权清单时，对当前 catalog 已不再提供（且非初始工具）的已授权工具：告警一次，并从进程内授权集与 S 级 `c-tool/revealed-tools` 清单移除、重写 S 级清单；删除按工具名待补投与投递失败重试，保留「接管 / 根代理 `admit` 就绪前按会话挂起」的简单延后，避免启动竞态误移有效授权。

## 调研 （来源：本仓源码、c-tool 用例、宿主源码与既有文档）

### 1. 现状

1. `c-tool/src/reveal.ts:354-375` 的 `redeliverGrants` 在 `catalog.get(name) === undefined` 时把工具名加入返回的待补投清单，不告警、不改授权集、不重写 S 级；投递失败同样回待补投；跳过当前初始工具。
2. `c-tool/src/index.ts:564-584` 的 `pendingRedeliveries` / `queuePendingRedeliveries` / `retryPendingRedeliveries` 保留按工具名的待补投名单；首见会话读回授权后入表（`:723-731`），并在接管成功（`:658`）、后续 `session/event`（`:733`）、`admit` 定时（`:772`）与收件 / 认领兜底（`:787`）重试；会话释放（`:746`）与卸载（`:872`）清空。工具长期缺失时授权名会一直留在 S 级 `c-tool/revealed-tools` 与进程内待补投表。
3. `c-tool/src/reveal.ts:63-104` 的 `RevealGrants` 只有 `grant` / `has` / `names` / `sessions` / `clearSession` / `clear`，没有单项移除接口；`persistGrants`（`:256-292`）按当前授权集重写 S 级，缺写口或写入失败只告警一次。
4. 告警统一经 `diagnostics.warnOnce`（写宿主 logger，缺面回落 stderr）。

### 2. 启动就绪与竞态

1. catalog 由接管时已存在的根代理（`c-tool/src/host.ts:745-769`）与后续 `agent/created` 延后到宏任务末的 `admit`（`c-tool/src/index.ts:765-776`）收编宿主工具；仓内 `cTool.register` 登记的工具在接管态直接进 catalog。根代理尚未创建时接管成功但 catalog 为空，`HostSurfaces.targets` 为空。
2. 宿主恢复会话时，`inbox.restoreInterrupted()` 可能早于 `agent/created` 向会话追加事件（`dsh-agent-loop/lib/index.js:1425-1435`），因此 `session/event` 可能早于 c-tool 的 `admit` 定时器到达；`c-tool/tests/reveal-persist.test.ts:387-426` 已覆盖该时序。
3. 若在 catalog 未就绪时直接把缺条目判为「未提供」告警并移除，会把仍有效的授权误移；故保留按会话挂起，待 `HostSurfaces.targets` 非空（已有根代理接入）后判定。

### 3. 既有用例与文档

1. `c-tool/tests/reveal-persist.test.ts:94-145` 单测断言缺 catalog 回待补投、catalog 后到可重试补投；`:343-385` 覆盖重启读回补投且重复查询不重投；`:387-426` 覆盖 catalog 未就绪挂起、`agent/created` 的 `admit` 后补投。
2. `c-tool/README.md:48,53`、`c-tool/DESIGN.md:71,110,143`、`c-tool/PLAN.md:114`、`c-tool/TASKS.md:45` 写明「缺 catalog 挂起等待重试、不告警」与按工具名重试口径，需随实现回写。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 未提供授权工具的处理：
   - a 选定：catalog 就绪后仍缺条目即判定本次未提供；按会话聚合告警一次（列出工具名），从进程内授权集与 S 级清单移除，并调 `persistGrants` 重写 S 级。
   - b 只告警不移除；
   - c 维持待补投不清理。
   - 理由：用户 2026-12-20 指示「打印个警告然后从清单里去掉」；避免每次重启重复告警与清单残留。
2. 启动早期 catalog 未就绪：
   - a 选定（用户 2026-12-20 选定 B）：按会话暂挂，待接管成功且已有已接入根代理（`HostSurfaces.targets` 非空）后判定；就绪后按会话补投并判定一次，不再按工具名重试。
   - b 未就绪即按未提供告警并移除；
   - c 保留按工具名待补投表与多处重试。
   - 理由：避免宿主恢复中断收件等时序下误移有效授权；同时去掉按工具名重试与投递失败重试的复杂度。
3. 初始工具、投递失败与重复查询：
   - a 选定：当前已是初始工具仍跳过且保留授权；`deliver` 失败（cMemory 缺席 / `memorize` 抛错）只告警，不移除授权、不重试；`already-revealed` 仍不重复投递；移除后 S 级写失败沿用 `persistGrants` 告警。
   - b 初始工具也移出清单；
   - c 投递失败重试。
   - 理由：保持既有口径；投递失败不代表工具未提供，重启或重新揭示可恢复。
4. 范围与验证：
   - 选定：只改 `c-tool` 源码、用例与包文档及项目级 BACKLOG / 完成索引 / 追踪文档；不改 `c-memory` C 级语义、`TUI`、`profiles/`、`docs/host/` 与已归档追踪文档；验证跑包级与全仓 `check` / `build` / `test`、`format`、`check:docs:strict`、`git diff --check`，并按 `AGENTS.md` 做人工确认；提交按 `docs/WORKFLOW-STANDARD.md` §5 询问。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务         | 做法                                                                                                                                                                                                                                                                                        | 涉及文件                                                                                                                                                              | 验收                                                                             |
| ---- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 1    | 补投与清理   | `RevealGrants` 增单项移除；`redeliverGrants` 改为在 catalog 就绪时执行：缺条目集中告警一次并移除、重写 S 级，存在则补投，初始工具跳过，不再返回待补投；`index.ts` 以待判会话集合替换按工具名待补投表，`HostSurfaces.targets` 非空才判定，接管成功与 `admit` 后就绪重试一次，释放 / 卸载清理 | `c-tool/src/reveal.ts`、`c-tool/src/index.ts`                                                                                                                         | `pnpm -C c-tool run check` / `test` 退出码 0；补投、清理与竞态断言通过           |
| 2    | 用例补齐     | 改写 `redeliverGrants` 单测（缺条目告警并移出授权集 / S 级、初始工具跳过、存在工具补投）；新增装配面「重启后缺条目告警并清理、保留仍提供工具」；保留重启补投、重复查询不重投与未就绪挂起用例                                                                                                | `c-tool/tests/reveal-persist.test.ts`                                                                                                                                 | `pnpm -C c-tool run test` 全过，新增与改写用例覆盖上述路径                       |
| 3    | 文档回写收尾 | 回写 `c-tool/README.md`、`c-tool/DESIGN.md`、`c-tool/PLAN.md`、`c-tool/TASKS.md`；关闭条目并从 `docs/BACKLOG.md` 清理、更新基线；完成索引补登记；追踪文档归档；跑全仓验证与文档检查                                                                                                         | `c-tool/README.md`、`c-tool/DESIGN.md`、`c-tool/PLAN.md`、`c-tool/TASKS.md`、`docs/BACKLOG.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`、本文件 | 全仓 `check` / `build` / `test` 与 `check:docs:strict` 通过；diff 仅含计划内文件 |

### 计划改动文件清单

1. `c-tool/src/reveal.ts`
2. `c-tool/src/index.ts`
3. `c-tool/tests/reveal-persist.test.ts`
4. `c-tool/README.md`
5. `c-tool/DESIGN.md`
6. `c-tool/PLAN.md`
7. `c-tool/TASKS.md`
8. `docs/BACKLOG.md`
9. `docs/implementation/2026-12-20-c-tool-prune-missing-grants.md`（关闭时移入 `docs/archived/`）
10. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`

### 明确不做

1. 不改 `c-memory` 的 C 级保持位「进程内、重启即空」语义。
2. 不改 `TUI` 状态列 Memory 块过滤、请求头占位呈现。
3. 不改 `profiles/`、`docs/host/` 与已归档追踪文档的历史内容。
4. 不为投递失败增加重试，不从授权清单移除当前初始工具。
5. 不自动同步真实 profile 或重启宿主；不自动 commit / push。

### 风险与验证口径

1. 就绪判定依赖 `HostSurfaces.targets` 非空；宿主无根代理或 `admit` 失败时补投与清理延后到后续重启，不误移授权。
2. 清理后 S 级写失败沿用 `persistGrants` 告警，残留名字会在下次重启再次告警并重试清理。

## 实现记录

1. 2026-12-20：`c-tool/src/reveal.ts` 的 `RevealGrants` 增 `remove`（`:86` 起，命中返回 `true`，移空后从 `sessions()` 去掉）；`redeliverGrants` 改为 `(deps, sessionId): void`（`:364` 起）：跳过初始工具、存在则补投、缺条目集中入 `missing`；`missing` 非空时按会话聚合告警一次（`redeliver-missing:<会话>`），逐项移出授权集并调 `persistGrants` 重写 S 级清单；投递失败只由 `deliver` 告警，不移除、不返回待补投。
2. 2026-12-20：`c-tool/src/index.ts` 把按工具名待补投表改为按会话待判定集合 `pendingRedeliveries: Set<string>`（`:568` 起）；`isCatalogReady` 以 `state.surfaces !== undefined && state.surfaces.targets.length > 0` 判定；`redeliverOrQueue` 未就绪时挂起会话、就绪后补投并判定；首见会话 `loadGrants` 完成后改调 `redeliverOrQueue`（`:727`）；保留接管成功（`:658`）与 `admit`（`:769`、`:784`）后的 `retryPendingRedeliveries`，去掉后续 `session/event` 重试、按工具名重试与投递失败重试；会话释放（`:743`）与卸载（`:869`）仍清理待判定集合。
3. 2026-12-20：`c-tool/tests/reveal-persist.test.ts` 更新文件头口径；`redeliverGrants` 单测改为断言缺条目告警、移出授权集与 S 级重写、初始工具跳过（`:95`、`:104`），新增投递失败不移出 / 不写 S 级用例（`:158`）与装配面「重启后缺失工具告警并清理、仍提供工具照常补投」用例（`:433`）；未就绪挂起用例（`:474`）保留并改名；c-tool 用例 110 → 113。

## 测试与证据

### 机械验证（2026-12-20）

1. `pnpm -C c-tool run check`：退出码 0（`tsc -p tsconfig.json --noEmit` 无输出）。
2. `pnpm -C c-tool run test`：`tests 113` / `pass 113` / `fail 0`。
3. `pnpm run check`：21 包通过（c-tool / c-file 实测，其余按缓存跳过）；`pnpm run build`：21 包通过。
4. `TEST_CACHE=0 pnpm run test`：21 包全过（c-tool `pass 113`、c-file `pass 43`、TUI `pass 1383`）。
5. `format`（改动文件）、`check:docs:strict`（97 篇现行 Markdown / 713 个 `.ts`，错误 0 / 警告 0）、`git diff --check`：通过。

### 人工确认

1. 用户于 2026-12-20 16:47:38 重启真实 `fff`；profile 内 `@dsh-toolset/c-tool/dist/src/reveal.js`、`index.js` 与仓库构建逐字节一致（`diff -q` 退出码 0，mtime 16:47:36），会话日志 16:47:38.960 记 `session/end-seed`。
2. 首请求 16:47:44.472 起未再追加 `runtime-context` 快照；核对宿主 `dsh-agent-loop/lib/index.js:310-390` 的 `RuntimeContextProjection`：从会话表面最近的 `runtime-context` 事件（16:19:57 seq 1285，3260 字符，含 `[c-memory] 跨压缩保持项（1 条）` 与 `c-tool:revealed:tui-mxvjm9t0-rg36tg31:bash` 的完整 `description` + `input_schema`）恢复已保留快照，仅当本次渲染段不同才追加新快照（不同时为更新快照或清除消息）。16:47:44 未追加任何 `runtime-context` 事件，且 C 级保持位为进程内表、重启即空，说明首请求前补投已把同一 3260 字符段写回保持位；模型继续沿用该快照。
3. S 级 `c-tool/revealed-tools` 仍为 `["bash"]`（`updated_at` 16:01:22，本次重启未重写）；`c_tool_query({ name: "bash" })` 回 `state: "already-revealed"`、`delivered: false`。
4. 缺失工具告警与清单清理路径：真实会话 S 级仅有仍提供的 `bash`，重启不触发该路径；由 `reveal-persist.test.ts` 的单测（`:104`、`:158`）与装配面用例（`:433`）覆盖。

## 偏差

无。

## 收尾

1. 回写 `c-tool/README.md`、`c-tool/DESIGN.md`、`c-tool/PLAN.md`、`c-tool/TASKS.md`；完成条目「c-tool：重启补投时告警并清理未提供的已授权工具」并从 `docs/BACKLOG.md` 清理，更新基线 / 历史注记；完成索引补第 106 条并更新范围到第 61–125 行。
2. 本文件移入 `docs/archived/2026-12-20-c-tool-prune-missing-grants.md`；`format`、`check:docs:strict`、`git diff --check` 通过；无临时物残留。
3. 未改：`c-memory`、`TUI`、`profiles/`、`docs/host/` 与已归档追踪文档；真实 `fff` 的同步与重启由用户执行（16:47:38 已完成）；提交按 `docs/WORKFLOW-STANDARD.md` §5 关闭后询问点由用户确认后一次提交。
