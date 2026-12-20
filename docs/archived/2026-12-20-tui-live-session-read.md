# TUI 历史与日志读取改用 live `Session.readEvents()`（接取条目：`docs/BACKLOG.md`「TUI 历史与日志读取仍假设 live `Session` 有公开 `events`」）

状态：关闭　　开启：2026-12-20　　关闭：2026-12-20
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 把 `readHistoryMessages` 与 `readSessionEventLog` 的 live 快路径从旧 `Session.events` 属性迁到 rc.4 `Session.readEvents()`（异步不可变事件快照），保留「live 原文优先 → 持久读取面回落」的读取语义。
2. 补 live 路径用例：替身不提供 `events`、只提供 `readEvents()`；`readEvents()` 抛错或为空时回落持久读取面；旧 `events` 字段若被访问即失败。
3. 同步类型注释、TUI README / DESIGN 与宿主升级记录；关闭 BACKLOG 条目并清理遗留注记。

## 调研 （来源：本仓源码、宿主安装树 `@deepseek-ai/dsh-session@0.3.0-rc.4` / `dsh-session-store` / `dsh-session-data` / `dsh-session-query`、既有文档）

1. **现状**：`TUI/src/app/adapter/host-history.ts:140-151` 的 live 快路径读 `live.events`；`TUI/src/app/adapter/c-log.ts:272-285` 同样读 `live.events`；`TUI/src/app/adapter/types/session.ts:156-164` 的 `LiveSessionLike` 已注明 rc.4 `Session` 没有 `events`，`events` 只是旧读面可选字段。因 `live.events` 恒为 `undefined`，两条快路径恒不命中，实际走 `readSurface` / `readSession`（`host-history.ts`）或 `readSession` / `readSurface`（`c-log.ts`）。
2. **宿主 live 读面**：`@deepseek-ai/dsh-session` 的 `Session` 没有公开 `events` 属性；提供 `readEvents(fromSeq?, toSeqExclusive?)`（返回冻结事件数组的 Promise，`src/session.ts:92-99`）、`readonlyView(): ReadonlySessionData`（`src/session.ts:325-335`）；`ReadonlySessionData` 同样提供 `readEvents()`（`dsh-session-data/src/data.ts:160-190`）。同步 `snapshotEvents` / `eventAt` / `ownEvents` 自 rc.2 起标 `@deprecated`，`docs/host/DSH-CTX-API.md:44-45` 明确新代码用 `readEvents()` 或投影。
3. **宿主 `sessionQuery` 读面**：`dsh-session-query/src/corpus.ts:90-112` 的 `load` 对 live 目标优先 `ctx.sessions.get` 取 detached live 快照（内部使用旧同步 `snapshotEvents`）；`readSurface` 经 `currentSurfaceEvents` 折**当前模型面**，`readSession` 做全量校验并返回原始日志。模型面会滤掉被 compaction 替换/折叠掉的事件（宿主 `dsh-session/src/surface.ts:78-81` 注明 surface 不是人类转录的合适来源）；notice 原文（含被折叠出上下文的一次性事件）与人类历史转录应以原始日志为准，故保留 live `readEvents()` 路径有价值。
4. **调用面**：`host-history.ts` 的 `sessionStore` 由 `TUI/src/app/controller/panels.ts:765-780` 与 `TUI/src/app/controller/lifecycle.ts:262-273` 传入；`c-log.ts` 的 `sessionStore` 由 `TUI/src/app/adapter/c-log-tool.ts:235-239` 传入。方案 A 保持这些签名与调用不变，只替换 live 读取实现。
5. **现有测试**：`TUI/tests/host-history-boundaries.test.ts:122-129` 用 `{ id: "s1", events: [] }` 假 live；`TUI/tests/c-log.test.ts:241-250` 用 `{ id, events: liveEvents }` 假 live；两处都未锁定 rc.4 读面，也没有「live 读取失败 / 为空回落持久面」用例。
6. **其它读面**：`readSessionModelSelection`、`readSessionBootState`（`host-history.ts:187-228,320-443`）只走 `sessionQuery.readSession` / `readSurface`，不读 `live.events`；`deleteHistorySession` 只用 `sessionStore.get` 判 live，不受影响。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. live 快路径处理方式：
   - a 选定（用户 2026-12-20 选定方案 A）：**两处 live 快路径改调 `live.readEvents()`**，`LiveSessionLike` 删 `events`、增可选 `readEvents()`；失败或为空回落原有持久读取链。
   - b 移除失效快路径与 `sessionStore` 传参，统一走 `sessionQuery.readSurface` / `readSession`。
   - 理由：a 符合宿主新读面指引，保留 live 内存最新原始事件（人类转录与 notice 原文不被模型面折叠滤掉），`c-log` 在只有 `sessions` 时仍可读；b 删除 live 原文路径且扩大调用方改动面。
2. live 读取失败 / 为空：选定——**捕获异常并回落持久读取面，不新增告警**；`readHistoryMessages` 为 `readSurface` → `readSession`，`readSessionEventLog` 为 `readSession` → `readSurface`，与两处现有回落顺序及「live 读取失败 → 走持久读取面」口径一致。
3. `readEvents` 缺失：选定——**`readEvents` 作为可选方法**，缺失时直接回落持久读取链，兼容旧替身与降级宿主；不再声明、不再读取 `events` 属性。
4. 测试断言：选定——**用「`events` getter 抛错 + 仅提供 `readEvents()`」的 rc.4 形态替身锁死不读旧字段**，并覆盖 `readEvents()` 为空、抛错两种回落与「无 `readEvents` 句柄直接走持久面」。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务           | 做法                                                                                                                                                                                                                                                                                | 涉及文件                                                                                                                                                                                              | 验收                                                                |
| ---- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 1    | 读面与类型迁移 | `LiveSessionLike` 删 `events`、增 `readEvents?()` 并改注释；`host-history.ts` live 快路径改 `await live.readEvents()`（空/异常回落），同步注释；`c-log.ts` 同样改；`adapter-options.ts` 与 `session-replay.ts` 注释同步；`types/session.ts` 的 `readSurface` 旧注释按 rc.4 行为校正 | `TUI/src/app/adapter/types/session.ts`、`host-history.ts`、`c-log.ts`、`adapter-options.ts`、`runtime/session-replay.ts`                                                                              | 代码中不再读取 `live.events`；`readEvents` 缺失/空/抛错均回落持久面 |
| 2    | 用例           | 更新 `host-history-boundaries.test.ts`、`c-log.test.ts` 的 live 替身；新增 live `readEvents` 命中（`events` getter 抛错）、空/异常回落、无 `readEvents` 回落用例                                                                                                                    | `TUI/tests/host-history-boundaries.test.ts`、`TUI/tests/c-log.test.ts`                                                                                                                                | 目标测试文件全过，且旧 `events` 读取会被用例捕获                    |
| 3    | 文档与收尾     | 回写 TUI README / DESIGN 的读口链；`HOST-UPGRADE` §3.3 第 2 项标已解决、§5.3 增本轮进展行；同步 `HOST-PACKAGES:1124` 的「仅余」句、BACKLOG 清理、完成索引第 100 条、本追踪文档归档；`format`、`check:docs:strict`、`git diff --check`                                               | 本文件、`TUI/README.md`、`TUI/docs/DESIGN.md`、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/host/HOST-PACKAGES.md`、`docs/BACKLOG.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md` | 文档检查通过，现行文档不再残留「live.events 未迁」等旧状态          |
| 4    | 验证           | `pnpm -C TUI run check` / `build` / 全量测试；全仓 `pnpm run check` / `build` / 测试；`format`、`check:docs:strict`、`git diff --check`；不主动同步真实 profile、不重启宿主                                                                                                         | 全部计划改动文件                                                                                                                                                                                      | 机械检查与测试全过；提交按 §5 检查点由用户确认                      |

### 计划改动文件清单

1. `TUI/src/app/adapter/types/session.ts`
2. `TUI/src/app/adapter/host-history.ts`
3. `TUI/src/app/adapter/c-log.ts`
4. `TUI/src/app/adapter/types/adapter-options.ts`
5. `TUI/src/app/runtime/session-replay.ts`
6. `TUI/tests/host-history-boundaries.test.ts`
7. `TUI/tests/c-log.test.ts`
8. `TUI/README.md`
9. `TUI/docs/DESIGN.md`
10. `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`
11. `docs/host/HOST-PACKAGES.md`
12. `docs/BACKLOG.md`
13. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`
14. `docs/implementation/2026-12-20-tui-live-session-read.md`（本文件；关闭时移入 `docs/archived/`）

### 明确不做

1. 不改 `readHistoryMessages` / `readSessionEventLog` 的持久回落顺序与 `withTurnBoundaries` 规则，不改 `c-log` 的 shell.log 读取。
2. 不改 `/fork` 的 `readonlyView()` 路径，也不改 `readSessionModelSelection` / `readSessionBootState` 的读取面。
3. 不删 `SessionStoreLike.get` 与 `sessionStore` 参数 / 调用方传递（方案 A 保留 live 优先）。
4. 不改 profiles、真实 `fff` / `fff-test`、不同步、不重启宿主、不跑 e2e、不 commit（待用户确认）。

## 实现记录

1. 2026-12-20：登记 BACKLOG 条目为〔进行中〕，建本追踪文档并完成调研 / 决策 / 规划；用户选定方案 A（改读 `Session.readEvents()`）；决策点提交询问选「否，合并到关闭后提交」。
2. `TUI/src/app/adapter/types/session.ts`：`LiveSessionLike` 删除 `events`、新增可选 `readEvents?(): Promise<readonly Record<string, unknown>[]>`；`readSurface` 注释按 rc.4 行为校正（live 与 persisted 均可读，宿主取 live 快照后折当前模型面，会滤掉被 compaction 折叠的原文）。
3. `TUI/src/app/adapter/host-history.ts`：live 快路径改为 `const readEvents = live?.readEvents` → `await readEvents.call(live)`（保留方法接收者）；仅 live 读取调用包 `try/catch`，读取失败 / 为空 / 缺失回落 `readSurface` → `readSession`；`withTurnBoundaries` 与 `normalizeHistoryMessages` 异常不吞；模块头、`withTurnBoundaries` 与 `readHistoryMessages` 注释同步。
4. `TUI/src/app/adapter/c-log.ts`：`readSessionEventLog` 的 live 快路径同样改调 `await readEvents.call(live)`，失败 / 为空 / 缺失回落 `readSession` → `readSurface`；模块头与函数注释同步。
5. 注释与读口链文档：`TUI/src/app/adapter/types/adapter-options.ts:87`、`TUI/src/app/runtime/session-replay.ts:4`、`TUI/README.md:243,330`、`TUI/docs/DESIGN.md:65` 统一为「live `Session.readEvents()` → `readSurface` → `readSession`（c-log 为 readSession → readSurface）」并注明读取失败回落。
6. 测试：`TUI/tests/host-history-boundaries.test.ts` 更新 live 替身并新增 2 例（`events` getter 抛错 + 仅 `readEvents` 命中；`readEvents` 抛错回落 `readSurface`；原「live 为空回落」扩为覆盖为空与无 `readEvents` 两种）；`TUI/tests/c-log.test.ts` 改 live 替身为只读 `readEvents`（`events` getter 抛错）并新增 1 例覆盖 `readEvents` 为空 / 抛错 / 缺失三种回落。
7. 文档回写：`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`（头部、§3.3 第 2 项标已修、§5.2 状态、§5.3 新增第 21 行）、`docs/host/HOST-PACKAGES.md:1124`、`docs/BACKLOG.md`（移除 #1 与相关「仅余」注记、基线补第 100 条）、完成索引第 100 条；追踪文档关闭后归档。

## 偏差

1. live `readEvents()` 调用的 `try/catch` 只包读取本身（`withTurnBoundaries` / 归一化异常照常抛出）；计划原表述「捕获异常并回落」涵盖 live 读取，实现按更窄范围落盘，避免掩盖归一化缺陷。
2. 范围外未做：未改 `docs/archived/2026-12-19-tui-fork-rc4.md`（历史记录不回改）；未同步真实 `fff` / `fff-test`、未重启宿主、未跑 e2e、未做真机复验；用户 2026-12-20 确认以机械验证关闭并提交。

## 测试与证据

1. 目标 2 文件：`node --test tests/host-history-boundaries.test.ts tests/c-log.test.ts`（TUI 目录）→ `tests 25 / pass 25 / fail 0`（新增 3 例）。
2. TUI 全量（干净环境，`env -u DSH_RESTART_FILE -u DSH_TUI_RESTART_FILE pnpm -C TUI run test`）→ `tests 1365 / pass 1365 / fail 0 / skipped 0`（原 1362，新增 3 例）。
3. TUI 检查与构建：`pnpm -C TUI run check`（`tsc -p tsconfig.json --noEmit`）退出码 0；`pnpm -C TUI run build` 退出码 0。
4. 全仓：`TEST_CACHE=0 pnpm run check` 与 `TEST_CACHE=0 pnpm run build` 21 包全 `OK`；干净环境 `env -u DSH_RESTART_FILE -u DSH_TUI_RESTART_FILE XDG_CONFIG_HOME=/tmp/dsh-test-no-herdr TEST_CACHE=0 pnpm run test` 21 包全 `OK`（`pass 2910 / fail 0`，TUI 1365）。
5. 文档与格式：`format` 作用于本次改动文件（`TUI/README.md`、`TUI/docs/DESIGN.md` 与文档均无额外 diff；`HOST-UPGRADE` 表格按 mdformat 重排）；`pnpm run check:docs:strict` → `97 篇现行 Markdown / 712 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`git diff --check` 退出码 0。
6. 宿主读面依据：`@deepseek-ai/dsh-session` `src/session.ts:92-99` 的 `Session.readEvents()` 与 `src/session.ts:325-335` 的 `readonlyView()`；`@deepseek-ai/dsh-session-store` `src/index.ts:321-335` 实现；`docs/host/DSH-CTX-API.md:44-45`。用例用 `events` getter 抛错锁死不读旧属性，若实现回退读取 `events` 会立即失败。
7. 残留检查：`grep -rn 'live\.events' TUI/src` 无命中；`tmp/` 无本轮临时物；`/tmp/dsh-test-no-herdr` 未残留。

## 收尾

1. 文档回写：`TUI/README.md`、`TUI/docs/DESIGN.md`、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`（头部、§3.3 第 2 项、§5.2 状态、§5.3 第 21 行）、`docs/host/HOST-PACKAGES.md:1124`、`docs/BACKLOG.md`（移除已完成条目 #1 与「仅余」注记、基线补第 100 条）、完成索引第 100 条。
2. 条目清理：`docs/BACKLOG.md` §1 已无未完成条目；本追踪文档移入 `docs/archived/2026-12-20-tui-live-session-read.md`。
3. 遗留风险：
   - 真实 `fff` / `fff-test` 仍是本轮修复前的 TUI 构建；需用户批准 `--sync` 并重启后，live 会话历史浏览与 `c_log notice` 才在真机走 `Session.readEvents()`；本轮以单元测试（rc.4 形态替身）与宿主源码核对验证，未做真机复验。
   - 真机若遇 live `Session` 不提供 `readEvents()`（未来宿主变动），实现会自动回落 `readSurface` / `readSession`，行为退化为修复前路径，不崩。
   - 本轮未跑 e2e（不覆盖 TUI 历史 / notice 读取）。
4. 临时物：`tmp/` 无本轮临时文件；测试用 `/tmp/dsh-test-no-herdr` 未残留；未改仓库外配置、未同步真实 profile、未重启宿主。
