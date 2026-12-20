# TUI `/fork` 子会话在册期间可经 `/session` 切换（接取条目：`docs/BACKLOG.md`「TUI `/fork` 子会话在册期间 `/session` 无法切换」）

状态：关闭　　开启：2026-12-20　　关闭：2026-12-20
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. `/fork` 后，`/session` 选中在册 live 子会话可按用户 2026-12-20 选定的方案 A 直接切换：采纳本 TUI 已持有的子 Agent 句柄，释放旧活跃句柄与其余在册 fork 句柄，不重复 `agents.resume`。
2. 当前活跃行与外部分 live 会话给出准确提示；外部 live 会话仍不可切换。
3. 补单测覆盖切换成功、当前行、外部 live、忙时拒绝与句柄释放；同步 TUI 文档与追踪记录。

## 调研 （来源：本仓源码、宿主安装树源码、2026-12-20 真机验收现象）

1. **真机现象**：`/fork` 成功创建子会话并提示「已分叉新会话 X（切换其它会话后可在 `/session` 中切回）」；随后 `/session` 选中新子会话（或当前活跃行）时提示「live 会话不可切换（已是当前活跃或仍在内存在线）」。
2. **原因**：`TUI/src/app/runtime/history-panel.ts:421-428` 对 `rec.live` 一律拦截；`/fork` 子会话由 `agents.createFromData` 创建后以 live 句柄登记在 `App.#forkHandles`（`TUI/src/app/index.ts:407,1699`），`sessionQuery.listSessions()` 将其标为 `live: true` 且非 current（`current` 只标活跃会话）。选中它即命中拦截；选中较早的非 live 会话可正常切换，切换成功会释放 fork 子句柄（`session-switch.ts:103,133` → `#releaseForkHandles`）。
3. **旧语义限制**：2026-12-19 适配 `/fork` 时，为保持「只建并登记 live 子会话、不切活跃」旧语义，未改 `history-panel.ts`，并在追踪文档记录「在册期间 `/session` 仅可查看，切走释放后可 resume」。用户 2026-12-20 真机验收后裁定改为方案 A（直接切换）。
4. **宿主读面**：`dsh-session-query` 的 `readSurface` / `readSession` 走 `SessionCorpus.load`，已知 live 目标优先 `ctx.sessions.get(id)` 取 detached live 快照（`dsh-session-query/src/corpus.ts:90-102`），故切换到 live fork 子会话后 `readHistoryMessages` / 标题读取无需落盘即可工作；宿主 `agents.resume` 对 live 会话则不适用，采纳已持有句柄是正路。
5. **句柄关系**：本 TUI 任一时刻只持有一个活跃句柄（`session-switch.ts` 头注释）；在册 fork 子句柄与活跃句柄分离。采纳子句柄必须先从 `#forkHandles` 取出，否则后续 `releaseForkHandles` 会把刚采纳的活跃句柄一并释放；其余在册 fork 子句柄按既有「切换即释放」口径释放。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. `/fork` 子会话切换方式：
   - a 选定：**方案 A——`/session` 选中在册 fork 子会话时采纳其已持有句柄切换**：先从 `App.#forkHandles` 取出子句柄，`adoptHandle` 采纳（换 agent、提交通道、事件作用域），释放旧活跃句柄，再释放其余在册 fork 子句柄；不调 `agents.resume`。
   - b 改 `/fork` 立即释放子句柄，`/session` 走 resume；
   - c 保持限制，仅改提示文案。
   - 理由：用户 2026-12-20 明确选择方案 a；保留「fork 后子 Agent 常驻 live」的既有语义与句柄生命周期口径，且宿主 `readSurface` 对 live 会话可读；b 改变此前批准的旧语义并让子 Agent 不常驻，c 不能解决用户验收问题。
2. 当前活跃行与外部分 live 会话：
   - a 选定：**当前活跃行提示「已是当前活跃会话」（info）；非本 TUI 在册的 live 会话提示「live 会话不可切换（仍由其它进程或本 TUI 之外持有）」（warn）**；
   - b 保留原统一文案。
   - 理由：原「已是当前活跃或仍在内存在线」无法区分两种情形；a 让用户知道该做什么，并保留外部 live 会话不可接管的安全边界。
3. 范围：
   - 选定：**只改 TUI 包（runtime/history-panel.ts、controller/panels.ts、controller/session-switch.ts、index.ts、README.md、docs/DESIGN.md 及测试）与本追踪文档；不改 profiles、不主动同步真实 profile、不重启宿主、不 commit（待用户确认）。**
4. 通知文案：
   - 选定：**`/fork` 成功 notice 改为「已分叉新会话 X（可用 /session 查看或切换）」**，与修复后实际能力一致；同步测试断言与 README/DESIGN。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务               | 做法                                                                                                                                                                                                                               | 涉及文件                                                                                                                                                                            | 验收                                                                                         |
| ---- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 1    | 采纳在册 fork 句柄 | `session-switch.ts` 增 `adoptForkHostSession`（assertIdle → takeForkHandle → adoptHandle → dispose 旧活跃 → releaseForkHandles）；`SessionSwitchDeps` 增取/还句柄面；`index.ts` 接线并让 `#resumeHostSession` 命中在册句柄时走采纳 | `TUI/src/app/controller/session-switch.ts`、`TUI/src/app/index.ts`                                                                                                                  | `fork` 后 `/session` 选中子会话切换成功，旧活跃释放、其余子句柄释放、不调 resume、不重复释放 |
| 2    | 历史面板放行与提示 | `HistoryPanelHost` 增 `canAdoptLive(id)`；`Enter` 区分 current / 可采纳 fork 子会话 / 外部 live；`panels.ts` 与 `PanelDeps.hasForkHandle` 接线；fork notice 改文案                                                                 | `TUI/src/app/runtime/history-panel.ts`、`TUI/src/app/controller/panels.ts`                                                                                                          | 当前行、外部 live、在册子句柄三种路径分别有提示或切换                                        |
| 3    | 测试               | `app-fork-lifecycle.test.ts` 增采纳切换与句柄释放用例；`app-history-panel.test.ts` 增当前行/外部 live 用例；`settings-fork.test.ts` 更新 notice 断言                                                                               | `TUI/tests/app-fork-lifecycle.test.ts`、`TUI/tests/app-history-panel.test.ts`、`TUI/tests/settings-fork.test.ts`                                                                    | TUI 相关测试与全量通过（含忙时拒绝与失败不释放句柄）                                         |
| 4    | 文档与收尾         | 更新 TUI README/DESIGN 的 `/fork` 说明；追踪文档归档、BACKLOG 清理、完成索引登记；`format`、`check`、`build`、`test`、`check:docs:strict`、`git diff --check`                                                                      | 本文件、`TUI/README.md`、`TUI/docs/DESIGN.md`、`docs/BACKLOG.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`、`docs/archived/2026-12-20-tui-fork-live-switch.md` | 文档检查与全仓验证通过                                                                       |

### 计划改动文件清单

1. `TUI/src/app/controller/session-switch.ts`
2. `TUI/src/app/index.ts`
3. `TUI/src/app/runtime/history-panel.ts`
4. `TUI/src/app/controller/panels.ts`
5. `TUI/tests/app-fork-lifecycle.test.ts`
6. `TUI/tests/app-history-panel.test.ts`
7. `TUI/tests/session-switch-guard.test.ts`（实现中补充；见偏差 1）
8. `TUI/tests/settings-fork.test.ts`
9. `TUI/README.md`
10. `TUI/docs/DESIGN.md`
11. `docs/BACKLOG.md`
12. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`
13. `docs/archived/2026-12-20-tui-fork-live-switch.md`（本文件；关闭时由 `docs/implementation/` 移入）
14. `docs/archived/2026-12-19-tui-fork-rc4.md`（补后续修正注记，不改原记录）

### 明确不做

1. 不改 `/fork` 创建路径、`at` 取值、错误码映射与 `agents.createFromData` 参数。
2. 不支持切换到外部进程持有的 live 会话（不接管未知句柄）。
3. 不改 profiles / 真实 `fff` / `fff-test` 同步、不重启宿主、不 commit（待用户确认）。
4. 不处理 `docs/BACKLOG.md` 另一条 `Session.events` 读取面条目。

## 实现记录

1. 2026-12-20：登记新条目为〔进行中〕，建本追踪文档并完成调研 / 决策 / 规划；确认真机现象来自 `history-panel.ts` 的 `rec.live` 拦截与 `#forkHandles` 在册句柄。
2. `TUI/src/app/controller/session-switch.ts`：`SessionSwitchDeps` 增 `takeForkHandle` / `putForkHandle`；新增 `adoptForkHostSession(deps, id)`：`assertIdle` → `takeForkHandle(id)`（**不调 `agents.resume`**）→ `adoptHandle` → 释放旧活跃句柄 → `releaseForkHandles` 释放其余在册子句柄；目标不在册抛错并保留原状态，采纳异常时把句柄放回在册表；头注释与 `adoptHandle` 说明同步。
3. `TUI/src/app/index.ts`：`#sessionSwitchDeps` 接线 `takeForkHandle` / `putForkHandle`；`#panelDeps` 增 `hasForkHandle`；`#resumeHostSession` 命中 `#forkHandles` 时改走 `adoptForkHostSession`，否则维持 `resumeHostSession`；注释更新。
4. `TUI/src/app/runtime/history-panel.ts`：`HistoryPanelHost` 增 `canAdoptLive(id)`；`Enter` 下 `rec.live` 分流为「当前活跃 → `已是当前活跃会话`（info）」「不在册外部 live → `live 会话不可切换（仍由其它进程或本 TUI 之外持有）`（warn）」「在册 fork 子会话 → 继续走 `resumeToSession`」；`resumeTo` 注释同步。
5. `TUI/src/app/controller/panels.ts`：`PanelDeps` 增 `hasForkHandle`；`historyPanelHost` 实现 `canAdoptLive`；`/fork` 成功 notice 改为 `已分叉新会话 X（可用 /session 查看或切换）`；`forkCurrentSession` 注释补采纳切换口径。
6. 测试：`session-switch-guard.test.ts` 增 3 例（采纳/忙时拒绝/不在册）；`app-history-panel.test.ts` 增 2 例（当前活跃行、外部 live）；`app-fork-lifecycle.test.ts` 增 1 例（/fork 两次后 `/session` 选中首个在册子会话采纳切换、旧活跃与其余子句柄释放、退出不重复释放）；`settings-fork.test.ts` notice 断言更新。
7. 文档：`TUI/README.md`（`/fork` 行、分叉段、列表族段）与 `TUI/docs/DESIGN.md`（`/fork` 条）改为「在册 fork 子会话可直接经 `/session` 采纳切换，外部 live 仍不可切」；归档 `2026-12-19-tui-fork-rc4.md` 追加后续修正注记。
8. 清理与验证：`tmp/` 无本轮临时物；`/tmp/tui-restart-verify*.txt` 验证后清理。

## 偏差

1. 计划外新增 `TUI/tests/session-switch-guard.test.ts` 3 例：采纳切换的忙时守门、目标不在册与句柄释放顺序在单元层直接验证更稳；属计划补充，实现后回填计划清单。
2. 原统一提示「live 会话不可切换（已是当前活跃或仍在内存在线）」拆为两条：当前活跃行 info「已是当前活跃会话」，外部 live warn「live 会话不可切换（仍由其它进程或本 TUI 之外持有）」；旧文案不再出现。相关 README/DESIGN 已同步。
3. `SessionSwitchDeps.adopt` 旧未用字段、`#releaseForkHandles` 的既有实现未改；本轮仅新增采纳路径与在册句柄取/还口。
4. 范围外未做：未改 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`（其 §5.3 第 13 行未记录该限制，不存在错误）；未同步真实 `fff` / `fff-test`、未重启宿主、未 commit（待用户确认）；未做真机复验（需重新构建 + 同步 + 重启后由用户在 `/session` 复测）。
5. 未重跑 e2e（该用例组不覆盖 `/fork` 切换交互；本轮无 CLI / e2e 相关改动）。

## 测试与证据

1. 目标 4 文件：`node --test tests/session-switch-guard.test.ts tests/app-history-panel.test.ts tests/app-fork-lifecycle.test.ts tests/settings-fork.test.ts` → `tests 33 / pass 33 / fail 0`。
2. TUI 全量（干净环境，`env -u DSH_RESTART_FILE -u DSH_TUI_RESTART_FILE pnpm -C TUI run test`）→ `tests 1359 / pass 1359 / fail 0 / skipped 0`（新增 6 例）。
3. TUI 全量（带 `DSH_RESTART_FILE` + `DSH_TUI_RESTART_FILE`）→ `tests 1359 / pass 1359 / fail 0`。
4. 全仓：`TEST_CACHE=0 pnpm run check` / `build` 21 包全 `OK`；干净环境 `env -u DSH_RESTART_FILE -u DSH_TUI_RESTART_FILE XDG_CONFIG_HOME=/tmp/dsh-test-no-herdr TEST_CACHE=0 pnpm run test` 21 包全 `OK`（`pass 2904 / fail 0 / skipped 1`，TUI 1359）。
5. 文档与格式：`format` 作用于本次改动文件；`pnpm run check:docs:strict` 通过；`git diff --check` 退出码 0。
6. 宿主读面依据：`dsh-session-query/src/corpus.ts:90-102` 的 `SessionCorpus.load` 对 live 目标优先 `ctx.sessions.get` 取 detached live 快照，故采纳切换后 `readSurface` 可读子会话历史；`dsh-agent/src/index.ts:489-503` 的 `agents.createFromData` 返回的句柄即 `App.#forkHandles` 所持句柄，可直接采纳。

## 收尾

1. 文档回写：`TUI/README.md`、`TUI/docs/DESIGN.md`、`docs/BACKLOG.md`（条目清理）、完成索引第 94 条、`docs/archived/2026-12-19-tui-fork-rc4.md` 追记、本追踪文档归档至 `docs/archived/2026-12-20-tui-fork-live-switch.md`。
2. 遗留风险：
   - 真实 `fff` / `fff-test` 仍是本轮修复前的构建；需在用户批准后重新构建 / 同步并重启，才能真机复验 `/fork` → `/session` 切换。
   - 外部进程持有的 live 会话仍不可切换（设计边界）；若未来需要跨进程接管需另立条目。
   - 采纳切换后历史读取依赖宿主 `readSurface` 的 live 快照路径；已按宿主源码核对，真机复验时一并确认标题 / 历史重放。
   - `/session` 列表在打开期间为快照；若在面板打开时 `/fork` 或句柄表变化，Enter 命中在册表最新状态（`hasForkHandle` 即时查表），列表行可能略滞后。
