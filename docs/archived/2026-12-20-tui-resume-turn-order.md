# TUI 恢复旧会话后新输入位于回合分隔线上方（用户 2026-12-20 报告缺陷）

状态：关闭　　开启：2026-12-20　　关闭：2026-12-20
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 修复重启加载旧会话后，新输入出现在会话区回合分隔线上方的问题，使用户块位于对应回合分隔线下方。
2. 保持实时回合预测、恢复重放与排队认领路径行为不变，补回归用例锁定修复。
3. 关闭时回写文档、归档追踪记录并提交。

## 调研 （来源：本仓源码、真实旧会话日志 `tui-mxv5bkjh-jhsm40he`、修复前后真实事件流驱动 App 的帧对照）

1. **真实现象与日志证据**：旧会话 `tui-mxv5bkjh-jhsm40he` 末回合为 75（seq 22974 `agent/inbox/spliced` 用户输入 → 22975 `turn/start` turn=75 → 22978 `user/message` → 23018 `turn/end`）；重启恢复该会话后提交新输入，宿主开回合 76。修复前用全量真实事件流驱动 App，帧中 `✓ 新输入验证` 位于 `╌╌ 14:21:09 ⇆76 ╌╌…` 上方；修复后 `⇆76` 在上、输入在下。纯回放（不提交新输入）4176 个节回合号单调不减，无同类错序。
2. **根因**：`TUI/src/app/runtime/events.ts` 的事件桥 scope 初始为 `{turn:0, step:0}`，`onUserSubmit` 用 `scope.turn + 1` 预测回合号；启动恢复（`runtime/session-replay.ts` → App `#replayRows`）只把历史行重放成节缓存，未把宿主末回合号同步给事件桥；`/session`、`/continue`、fork 采纳与 `/new` 也未同步或复位桥 scope。旧会话末回合 75 时新输入被交付为 turn=1；`TUI/src/app/layout/pipeline/route.ts:106-135` 按 `turnMeta` 升序发分隔线，预测 turn 1 被 `firstTurn` 守卫吞掉（或与历史回合 1 重合），宿主 turn 76 的分隔线只在其后组前发出，故落在用户块下方。
3. **现有测试缺口**：`TUI/tests/runtime-events.test.ts:314` 只覆盖桥内 `scope.turn + 1`；`TUI/tests/app-session-replay.test.ts` 只验重放内容；无恢复后新输入与分隔线顺序的断言。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 修复方案：
   - a 选定：恢复历史后把宿主末回合号同步给事件桥（`syncTurn` + `lastHostTurn`），会话切换/新建时复位为 0；重放同步取单调上界，避免重放期间抢先到达的宿主事件被回退。
   - b 在 `route.ts` 检测并重排预测回合号不匹配的用户块：破坏按到达顺序路由，且难区分合法乱序 / 注入块。
   - c 提交时按 `state.turnMeta` 最大回合 +1 预测：需把 App 状态注入桥，改动面更大，且重放未完成时仍无数据。
   - 理由：a 直接修复「本地预测起点与宿主末回合号失配」这一根因，改动集中在桥 / 重放 / 接线三处，并同时覆盖 `/new` 的旧作用域残留。
2. 是否同步 `HostEventNormalizer.#scope`：选定不同步。归一化器只处理宿主事件，`turn/start` / `step/start` 自带回合号，切换时已由 `setActiveSession()` 复位；事件桥的预测 scope 独立维护。
3. 验证口径：选定——单元 / 集成用例覆盖启动恢复（回合 1..2 与 74..75 两种形态）、`/new` 首输入与 `syncTurn`；全仓 `check` / `build` / `TEST_CACHE=0 test`；真实旧会话事件流驱动 App 对照修复前后帧；真实 profile 同步与重启后由用户检查确认。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务         | 做法                                                                                 | 涉及文件                                                                                                                   | 验收                                                       |
| ---- | ------------ | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| 1    | 同步桥回合号 | 事件桥增 `syncTurn`；重放模块增 `lastHostTurn`；`#replayRows` 同步、会话切换分支复位 | `TUI/src/app/runtime/events.ts`、`TUI/src/app/layout/pipeline/replay.ts`、`TUI/src/app/index.ts`                           | 恢复旧会话后新输入位于 `⇆N` 分隔线下方；删改前回归用例失败 |
| 2    | 回归用例     | 补启动恢复两种形态、`syncTurn` 单元与 `/new` 首输入用例                              | `TUI/tests/app-session-replay.test.ts`、`TUI/tests/runtime-events.test.ts`、`TUI/tests/app-session-switch-content.test.ts` | 目标用例全过，覆盖 1..2 与 74..75 形                       |
| 3    | 验证与收尾   | 真实日志对照、全仓检查 / 构建 / 测试、文档回写与归档、提交                           | 清单 7–9 及全部改动文件                                                                                                    | 全仓命令通过；用户重启检查确认；获用户同意后提交           |

### 计划改动文件清单

1. `TUI/src/app/runtime/events.ts`
2. `TUI/src/app/layout/pipeline/replay.ts`
3. `TUI/src/app/index.ts`
4. `TUI/tests/app-session-replay.test.ts`
5. `TUI/tests/runtime-events.test.ts`
6. `TUI/tests/app-session-switch-content.test.ts`
7. `docs/BACKLOG.md`
8. `docs/implementation/2026-12-20-tui-resume-turn-order.md`（本文件，关闭时移入 `docs/archived/`）
9. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`

### 明确不做

1. 不改 `route.ts` 的分隔线发放与 `firstTurn` 守卫，不改 `HostEventNormalizer` 作用域，不重构回合预测机制。
2. 不处理重放未完成时立即提交、历史读取失败等无法获知宿主回合号的边界（列为遗留风险）。
3. 不改真实 profile（用户已同步并重启）；不 push。

## 实现记录

1. 2026-12-20：接用户报告缺陷，完成调研与复现（旧会话回合 1..2 与 74..75 两种形态均复现），实现并验证修复；用户同步真实 profile 并重启后确认检查通过，指示关闭任务并提交。
2. `TUI/src/app/runtime/events.ts:735,774`：`EventBridge` 增 `syncTurn(turn)`，将作用域置为 `{ turn: max(0, trunc(turn)), step: 0 }`，作为 `onUserSubmit` 预测起点（`turn = scope.turn + 1`）。
3. `TUI/src/app/layout/pipeline/replay.ts:339`：新增 `lastHostTurn(state)`，取 `turnMeta` 最大编号，无回合元数据时回退节序最大回合；无回合回 `undefined`。
4. `TUI/src/app/index.ts:832`：`dispatch` 会话切换分支将桥作用域复位为 0（覆盖 `/new` 与切换后无历史场景）；`TUI/src/app/index.ts:1848-1851`：`#replayRows` 用 `Math.max(lastTurn, bridge.scope.turn)` 同步，取单调上界避免重放期间抢先宿主事件被回退。
5. 测试：`app-session-replay.test.ts:179,197` 覆盖旧回合 1..2 → 新 `⇆3`、74..75 → 新 `⇆76` 时输入位于分隔线下方；`runtime-events.test.ts:337` 覆盖 `syncTurn(75)` → 预测 76、`syncTurn(0)` → 预测 1；`app-session-switch-content.test.ts:126` 覆盖 `/new` 后首输入按回合 1 预测。
6. 真实 profile 核对：`~/.dsh/profiles/fff/node_modules/@dsh-toolset/tui/dist` 的 `index.js` / `events.js` / `replay.js` 与仓库 `TUI/dist` 对应文件 `diff -q` 均无差异；用户重启恢复本会话后于 14:52:06 提交「重启了,这句话是检查.」，宿主 `turn/start` turn=2（旧会话末回合 1），用户确认界面显示正常。
7. 子代理只读复核：`real-repro-verifier` 用真实日志对照修复前后帧并核对纯回放无错序；`scope-path-scout` 审计启动恢复、`/session`、`/continue`、fork 采纳、`/new` 与归一化器路径，确认方案覆盖范围与边界，其提出的重放期间宿主事件竞态已用单调上界加固。

## 偏差

1. 任务由用户直接报告，未先登记 BACKLOG 条目；关闭时按流程补完成索引第 104 条与归档记录。
2. 未单独做「改前旧实现运行新断言」的负向对照；由真实日志修复前后帧对照与断言语义替代。
3. 重放未完成时立即提交、历史读取失败等边界未覆盖（见遗留风险）；这些场景无法从历史可靠获知宿主下一回合号。

## 测试与证据

1. TUI 检查与测试：`pnpm -C TUI run check` 退出码 0；`pnpm -C TUI run test` → `tests 1383 / pass 1383 / fail 0`（新增 4 例）。
2. 全仓：`TEST_CACHE=0 pnpm run check` 21 包全 `OK`；`TEST_CACHE=0 pnpm run build` 21 包全 `OK`；干净环境 `env -u DSH_RESTART_FILE -u DSH_TUI_RESTART_FILE TEST_CACHE=0 pnpm run test` 21 包全 `OK`（TUI `pass 1383 / fail 0`，合计 `pass 2973 / fail 0`）。
3. 真实旧会话事件流驱动 App（全量 23026 行日志）：修复前帧行序为 `✓ 新输入验证` → `╌╌ 14:21:09 ⇆76 ╌╌…` → `┃新答复验证`，修复后为 `╌╌ 14:21:37 ⇆76 ╌╌…` → `✓ 新输入验证` → `┃新答复验证`；纯回放无错序。
4. 文档与格式：`format` 作用于改动源码、测试与本文档；`pnpm run check:docs:strict` 通过（0 错误 / 0 警告）；`git diff --check` 退出码 0。
5. 残留检查：`tmp/` 已清空（本轮临时复现脚本与子代理临时文件均已删除）；未创建临时 `DSH_HOME`；未新增 worktree。

## 收尾

1. 文档回写：`docs/BACKLOG.md` 基线与完成摘要补第 104 条；`docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 追加第 104 条；本追踪文档关闭时移入 `docs/archived/2026-12-20-tui-resume-turn-order.md`。不改 TUI README / DESIGN（未改用法与配置）。
2. 条目清理：§1 无未完成条目。
3. 遗留风险：恢复重放尚未完成时立即提交、历史读取失败，或宿主下一回合号并非「末回合 +1」时，本地预测仍可能与宿主错位。
4. 临时物：本轮无残留临时文件；真实 profile 由用户同步并重启验证。
