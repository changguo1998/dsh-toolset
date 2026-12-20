# c-tool：重启后补投已揭示工具完整 schema（接取条目：`docs/BACKLOG.md`「c-tool：重启后已揭示工具没有完整 schema」）

状态：关闭　　开启：2026-12-20　　关闭：2026-12-20
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

重启后从 S 级读回已揭示工具授权时，按当前 catalog 重新生成并投递揭示全文（提示行 + `description` 与 `input_schema` JSON）到 cMemory C 级保持位，使模型在重启后的会话首请求即拿到完整 schema；覆盖 catalog 尚未就绪的启动竞态，重复查询与既有权口径保持不变。

## 调研 （来源：本仓源码、2026-12-20 真机重启现场、`tui-mxvjm9t0-rg36tg31` 会话日志与 S 级库）

### 1. 真机现场（2026-12-20 16:06 重启）

1. `dsh --profile fff -c` 于 16:06:53 启动并恢复会话 `tui-mxvjm9t0-rg36tg31`；16:06:54 记 `session/end-seed`，16:07:07 首批请求 `request/header` 中 `bash` 参数为宽松占位 `{ "type": "object", "properties": {}, "additionalProperties": true, "description": "完整参数 schema 经 c_tool_query 查询" }`，无完整 `input_schema`。
2. S 级库 `~/.dsh/sessions/--home-guochang-Projects-dsh-toolset--/tui-mxvjm9t0-rg36tg31/c-memory/session.db` 的 `entries` 表有 `('c-tool', 'revealed-tools', '["bash"]')`；重启后直接调用 `bash` 通过门禁（授权已读回，命令返回 `gate-ok`）。
3. 重启后会话日志无 `runtime-context` 保持位注入（`[c-memory] 跨压缩保持项` 只在 16:01:22 重启前揭示 `bash` 后出现一次）。

### 2. 根因

1. `c-tool/src/reveal.ts:323-344` 的 `loadGrants` 只把 S 级工具名写回 `RevealGrants`，不重建 C 级保持位；`revealTool`（`:178-214`）只在首次揭示时调 `deliver`，`already-revealed` 分支返回 `delivered:false` 且不投递。
2. C 级保持位是进程内表（`c-memory/src/retain.ts:1-8`），重启即空；授权在 S 级、全文只在 C 级，故重启后出现「可调用但无完整 schema」。
3. 触发时序：`c-tool/src/index.ts:690-707` 在首见会话的 `session/event` 调 `loadGrants`；catalog 由接管时已有根代理（`c-tool/src/host.ts:745-769`）与 `agent/created` 延后 `admit`（`index.ts:725-751`、`host.ts:783-799`）写入，启动恢复时 `session/event` 可能早于 `admit`，补投需处理 catalog 尚未就绪的竞态。

### 3. 既有用例与文档

1. `c-tool/tests/reveal-persist.test.ts:235-277` 的「重启：首见会话时读回授权」只断言再查同一工具回 `already-revealed`，未断言保持位补投；`reveal.test.ts:93-101` 断言重复查询不重复投递（应保留）。
2. `c-tool/README.md:22,48`、`c-tool/DESIGN.md:106-112,142`、`c-tool/PLAN.md:110-113` 只写「首见会话读回授权」，未写全文补投与竞态重试。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 重启后完整 schema 的恢复方式：
   - a 选定：读回授权后按当前 catalog 重新生成并投递揭示全文（`redeliverGrants`）；不落盘全文。
   - b 只在模型再次查 `c_tool_query` 时补投；
   - c 把揭示全文也写入 S 级、重启后原样恢复。
   - 理由：a 让模型无需额外查询即拿到当前最新 schema，且不引入冗余持久化；b 若模型直接调用已揭示工具仍缺 schema；c 存冗余且工具定义升级后可能过期。
2. 待补投重试时机：
   - a 选定：读回后立即尝试；未补投的名字记进程内待补投表，在 `admit`（`agent/created` 定时与收件/认领兜底）、接管成功及后续 `session/event` 重试；会话释放与卸载清空待补投表；catalog 缺条目时不告警。
   - b 未就绪即告警并放弃；
   - c 用定时器轮询重试。
   - 理由：a 覆盖启动时 catalog 尚未就绪的竞态，事件驱动、无定时器；b 会漏投；c 引入额外定时器与清理面。
3. 初始工具与重复查询口径：
   - a 选定：`already-revealed` 维持「不重复投递」；补投跳过当前已是初始工具的名字（初始工具保留完整定义，无需揭示全文）；授权清单照旧读回。
   - b 每次 `already-revealed` 都重投；
   - c 读回时把初始工具名从授权清单剔除并重写 S 级。
   - 理由：a 保持既有契约与最小改动；b 破坏「不重复投递」且产生冗余写入；c 扩大行为范围、改动 S 级清单无必要。
4. 范围与验证：
   - 选定：不改 `c-memory` 的 C 级进程内语义、不改 `TUI` 状态列 Memory 块过滤（已提交 `72849a8b`）、不改请求头占位呈现、不自动清理下架工具的授权；本地按包与全仓跑 `check` / `build` / `test`、文档跑 `format` 与 `check:docs:strict`；实现后由用户同步真实 profile 并重启确认（重启后会话首请求的 `[c-memory]` 块含 `c-tool:revealed:<会话>:bash` 的完整 `description` + `input_schema`），确认后再按 `docs/WORKFLOW-STANDARD.md` §5 询问提交。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务                 | 做法                                                                                                                                                                                                                                               | 涉及文件                                                                                                                                                              | 验收                                                                             |
| ---- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 1    | 补投函数与待补投重试 | `reveal.ts` 增 `redeliverGrants(deps, sessionId, names?)`（按 catalog 生成正文并 `deliver`，返回未补投名字；跳过 `isInitial`）；`index.ts` 读回授权后调用并记待补投表，在接管成功、`admit`（定时与首条收件/认领）及后续会话事件重试，释放/卸载清理 | `c-tool/src/reveal.ts`、`c-tool/src/index.ts`                                                                                                                         | `pnpm -C c-tool run check` / `test` 退出码 0；补投与重试断言通过                 |
| 2    | 用例补齐             | 补 `redeliverGrants` 单测（补投、缺 catalog、初始工具跳过、投递失败回待补投）；补装配面「重启后首见会话读回并补投全文」与「catalog 未就绪 → `agent/created` 后补投」                                                                               | `c-tool/tests/reveal-persist.test.ts`                                                                                                                                 | `pnpm -C c-tool run test` 全过，新增用例覆盖上述路径                             |
| 3    | 文档回写与收尾       | 回写 `c-tool/README.md`、`c-tool/DESIGN.md`、`c-tool/PLAN.md`、`c-tool/TASKS.md`；关闭条目并从 `docs/BACKLOG.md` 清理；完成索引补登记；追踪文档归档；跑全仓验证与文档检查                                                                          | `c-tool/README.md`、`c-tool/DESIGN.md`、`c-tool/PLAN.md`、`c-tool/TASKS.md`、`docs/BACKLOG.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`、本文件 | 全仓 `check` / `build` / `test` 与 `check:docs:strict` 通过；diff 仅含计划内文件 |

### 计划改动文件清单

1. `c-tool/src/reveal.ts`
2. `c-tool/src/index.ts`
3. `c-tool/tests/reveal-persist.test.ts`
4. `c-tool/README.md`
5. `c-tool/DESIGN.md`
6. `c-tool/PLAN.md`
7. `c-tool/TASKS.md`
8. `docs/BACKLOG.md`
9. `docs/implementation/2026-12-20-c-tool-redeliver-after-restart.md`（关闭时移入 `docs/archived/`）
10. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`

### 明确不做

1. 不改 `c-memory` 的 C 级保持位「进程内、重启即空」语义。
2. 不改 `TUI` 状态列 Memory 块过滤（`72849a8b` 已提交）与请求头占位呈现。
3. 不自动清理已下架工具在 S 级授权清单中的残留名字（保留授权、只跳过补投）。
4. 不自动同步真实 profile 或重启宿主；真机确认由用户执行。

## 实现记录

1. 2026-12-20：`c-tool/src/reveal.ts` 增 `redeliverGrants`（`:354` 起）：按当前 catalog 重建 `revealText` 并 `deliver` 到 C 级保持位；跳过当前初始工具与已不在授权集的名字；catalog 缺条目或投递失败的名字作为待补投清单返回；`loadGrants` 注释标明只恢复授权、补投由调用方随后调。
2. 2026-12-20：`c-tool/src/index.ts` 接线：`pendingRedeliveries` / `queuePendingRedeliveries` / `retryPendingRedeliveries`（`:568` 起）；首见会话 `loadGrants` 完成后调 `redeliverGrants` 入表（`:726`）；在接管成功（`:658`）、`admit` 定时与收件 / 认领兜底（`:772`、`:787`）及后续 `session/event`（`:733`）重试；会话释放（`:746`）与卸载（`:872`）清空。
3. 2026-12-20：`c-tool/tests/reveal-persist.test.ts` 增 3 例（`:94`、`:343`、`:387`）：`redeliverGrants` 单测（补投 / 缺 catalog / 初始工具跳过 / 后到重试）；装配面重启读回并补投全文且重复查询不重投；catalog 未就绪挂起、`agent/created` 的 `admit` 后重试补投。c-tool 用例 107 → 110 例。
4. 2026-12-20：回写 `c-tool/README.md`（模型工具与降级、测试段）、`c-tool/DESIGN.md`（§4 第 4 条、§6 第 5 条、§8 第 7 条）与 `c-tool/PLAN.md`（变更记录第 5 条）。

## 偏差

无。

## 测试与证据

### 机械验证（2026-12-20）

1. `pnpm -C c-tool run check`：退出码 0（`tsc --noEmit` 无输出）。
2. `pnpm -C c-tool run test`：`tests 110` / `pass 110` / `fail 0`（含新增 3 例）。
3. `pnpm run check`：21 包 OK；`pnpm run build`：21 包 OK；`pnpm run test`：c-tool `pass 110 fail 0`、c-file `pass 43 fail 0`、TUI `pass 1383 fail 0`，其余包按缓存跳过。
4. `format` 与 `git diff --check`：通过；`pnpm run check:docs:strict` 见收尾记录。

### 真机确认（2026-12-20 通过）

1. 同步与重启：用户执行同步后，`dsh --profile fff -c` 于 16:17:55 重启（PID 3463195）；profile 内 `c-tool/dist/src/reveal.js`、`index.js` 与仓库构建逐字节一致（`diff -q` 退出码 0）。
2. 重启后注入：16:17:56 记 `session/end-seed`；16:18:03 首请求的 `runtime-context`（`source.kind: "runtime-context"`）含 `[c-memory] 跨压缩保持项（1 条）` 与 `c-tool:revealed:tui-mxvjm9t0-rg36tg31:bash` 的完整 `description` + `input_schema`（与重启前 16:01:22 注入同长 3260 字符）；模型本轮上下文即收到该完整内容。
3. 授权口径：`request/header` 中 `bash` 仍为宽松占位参数；调 `c_tool_query({ name: "bash" })` 回 `state: "already-revealed"`、`delivered: false`（不重复投递）；S 级 `c-tool/revealed-tools` 仍为 `["bash"]`，无重复/残留条目。

## 收尾

1. 回写 `c-tool/README.md`、`c-tool/DESIGN.md`、`c-tool/PLAN.md`、`c-tool/TASKS.md`；`docs/BACKLOG.md` 移除已完成条目「c-tool：重启后已揭示工具没有完整 schema」并更新基线 / 历史注记；完成索引补第 105 条并更新范围到第 61–124 行。
2. 本文件移入 `docs/archived/2026-12-20-c-tool-redeliver-after-restart.md`；`format`、`check:docs:strict`、`git diff --check` 通过；临时物无残留。
3. 未同步 / 未改：`TUI`（显示过滤已于 `72849a8b` 提交，本次未改）、`c-memory`、`profiles/` 与 `docs/host/`；真实 profile 同步与重启由用户执行。
