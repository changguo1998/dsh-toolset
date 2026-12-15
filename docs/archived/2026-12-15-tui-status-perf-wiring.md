# TUI 状态行 TTFB 与解码速率（`t/s`）采集接线

> 接取条目：`docs/BACKLOG.md`「TUI：状态行 TTFB 与解码速率（`t/s`）未接入采集端」
> 状态：关闭　　开启：2026-12-15　　关闭：2026-12-15
> 本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 1. 目标与判据

按旧代口径恢复新代 TUI 状态行性能槽位的采集端，使「最近一步的首字节延时 + 解码速率（`t/s`）」随宿主事件实时显示、收尾归零，不再恒为占位 `0ms 0 t/s`。

判据（机械）：

1. 宿主 `step/start` 记本步起点（TTFB 起点）；`agent/assistant-stream` 首个输出 chunk 记首块时刻（帧 `time`，缺省当前时刻），首块到达即投递 `performance` 事件。
2. TTFB = 首块时刻 − 本 step 起点（负值钳 0；起点缺失记 0）；速率 = 上一采样以来的估算 token 增量 ÷ 时间增量（1s 窗口采样），计算随每条输出内容累积、投递与采样节流到 1s。
3. 估算 token 计入正文、思考、工具调用参数（流内 `tool-call-delta` 与 `tool/call.arguments`）与工具结果（`tool/result` 的详情）；`usage` / `finish` 控制块不算首块。
4. 该步 `assistant/message` 收尾即删除本步采集状态并投递一次归零读数（`ttfbMs: 0` / `avgTokensPerSec: 0`）；非流式步骤同样在收尾归零。
5. 会话切换（`setActiveSession`）清空采集状态；非活跃会话与未登记 attempt 的流帧不采集。
6. `pnpm -C TUI run check`、`pnpm run test:tui`、`pnpm run check`、`pnpm run build`、`pnpm run test`、`pnpm run check:docs` 全绿。

## 2. 调研（只读，2026-12-15）

| 编号 | 事项                     | 现状与证据                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 显示链路完整、采集端缺失 | `performance` 事件类型（`TUI/src/app/adapter/types/events.ts:69`）、action（`state/actions.ts:257`）、reducer（`state/reducer-tool.ts:123`）、runtime 转发（`runtime/events.ts:563`）、状态行槽位（`layout/status-line.ts:72`、`layout/geometry.ts:361`）均在；`TUI/src/app/adapter/` 无 `perf.ts`，`host-events.ts` 无 `performance` 发射                                                                                                                            |
| 2    | 旧代实现                 | 旧代 `perf.ts`：`LIVE_PERF_MIN_MS = 1000`、`StepPerf`（`start` / `firstChunkTime` / `estTokens` / `lastPerfEmit` / `lastSampleAt` / `lastSampleTokens`）与 `perfReadingOf`；`dsh-events.ts` 在 `step/start` 记起点、`onAssistantFrame` 记首块并累计正文 / 思考 / `tool-call-delta` 估算 token、`tool/call` 与 `tool/result` 补计内容、`assistant/message` 删除条目并投零；`tmp/old-tui/TUI/src/app/adapter/dsh-events.ts:198-310`、`:444-520`、`:693-775`、`:900-935` |
| 3    | 旧代口径文档             | `docs/archived/2026-11-14-tui-model-performance.md`（TTFB 起点近似、内容范围裁定）；`docs/archived/2026-11-15-tui-perf-display-cadence.md`（1s 窗口采样 + 投递节流每秒一次）；旧用例 `tmp/old-tui/TUI/tests/adapter.dsh.test.ts:7436-7600`（B1/B2）                                                                                                                                                                                                                   |
| 4    | 新代事件数据面           | `onSessionEvent` 已把事件信封 `time` 传给 `step` 归一事件（`host-events.ts:296`、`:507-530`）；`HostStreamFrameLike` 已含 `time`（`:33-40`）；`StreamChunk` 含 `text-delta` / `reasoning-delta` / `tool-call-delta` / `usage` / `finish` 等（`adapter/types/session-events.ts:63-83`）；`tool/call` 的 `arguments` 与 `tool/result` 的 `detail` 已在归一化中取出（`host-events.ts:534-540`、`:165-188`）                                                              |
| 5    | 新代缺口稿               | 旧代适配层 `bac4883b` 删除后，`perf.ts` 与 `dsh-events.ts` 的采集逻辑未随批次 7 迁回；旧代 `estimateOutputTokens` 位于 `TUI/src/app/layout/run-virt.ts:73`，新代仍在（且 `adapter/history-normalize.ts` 等已有 adapter → layout 引用先例）                                                                                                                                                                                                                            |
| 6    | 会话切换与回放           | 状态层在 `history-resume-ok` / `session-switch` 清 `performance`（`state/reducer-session.ts:76`、`:126`）；`HostEventNormalizer.setActiveSession` 清 attempt / 正文累计（`host-events.ts:266-271`，本任务一并清性能采集）；历史回放走 `runtime/session-replay.ts`，不经过归一化器，不投历史性能读数                                                                                                                                                                   |
| 7    | 既有用例影响             | `TUI/tests/host-stream.test.ts` 与 `TUI/tests/host-events.test.ts` 对「无 `step/start` 的裸流帧」断言精确事件数组（如 `[{ type: "stream", … }]`）；按旧代口径首块会另投 `performance` 事件，这两处断言需同步调整（内容断言不变）                                                                                                                                                                                                                                      |

## 3. 决策项

1. **采集落点**
   - a：放在 `adapter/host-events.ts` 归一化器内，纯计算抽到 `adapter/perf.ts`。归一化器同时持有 `step/start` 事件信封 `time` 与流帧 `frame.time`，与旧代 `dsh-events.ts` 同构，可用宿主时间戳做确定性测试；`performance` 事件类型与 runtime 分支本就为 adapter 发射而建。
   - b：放在 `runtime/events.ts` 事件桥内。`stream` / `thinking` 归一事件不带时间戳，只能用墙上时钟；且与既有 `performance` 事件类型的设计相悖。
   - 选定 **a**。理由：口径可测、与旧代同构、改动集中。

2. **读数口径**
   - a：原样沿用旧代口径（TTFB = 首块 − step 起点；1s 窗口速率；1s 投递节流；内容含正文 / 思考 / 工具参数与结果；收尾归零）。
   - b：简化为仅按累计平均速率显示（丢弃实时窗口与节流）。
   - 选定 **a**。理由：用户要求恢复「原来的显示」；旧代口径有成文裁定与用例可对照。

3. **无 `step/start` 的裸流帧**
   - a：按旧代口径，首个 chunk 也建立采集条目并投 `ttfbMs: 0` 读数；若 `step/start` 随后到达，补记起点并沿用已记的首块时刻。
   - b：只在 `step/start` 之后采集（未登记步的流帧不建条目）。
   - 选定 **a**。理由：忠实旧代；`step/start` 晚到时不丢首块时刻。代价：两处既有裸帧用例的精确断言需过滤 `performance` 事件（见第 2 节第 7 行）。

4. **零/负时间间隔**
   - a：沿用旧代公式（`now - lastSampleAt === 0` 时速率会得 `Infinity`）。
   - b：`dt <= 0` 时速率记 0（负值原本已由 `Math.max(0, …)` 钳 0）。
   - 选定 **b**。理由：仅防御病态时钟输入，不改变正常口径与旧用例期望。

## 4. 规划

### 4.1 任务拆分

| 编号 | 任务                                     | 依赖 | 涉及文件                                     |
| ---- | ---------------------------------------- | ---- | -------------------------------------------- |
| 1    | 新增 `adapter/perf.ts`（旧代口径纯函数） | 无   | `TUI/src/app/adapter/perf.ts`                |
| 2    | 归一化器接入采集与 `performance` 发射    | 1    | `TUI/src/app/adapter/host-events.ts`         |
| 3    | 新增性能采集用例 + 调整两处既有裸帧断言  | 2    | `TUI/tests/host-perf.test.ts` 等             |
| 4    | 文档回写、条目关闭、追踪文档归档         | 3    | `TUI/README.md`、`docs/BACKLOG.md`、本文件等 |

### 4.2 计划改动文件清单

| 编号 | 文件                                                          | 改动                                                                                            |
| ---- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 1    | `docs/BACKLOG.md`                                             | 登记条目并标〔进行中〕；关闭时移除并更新完成登记注记                                            |
| 2    | `docs/implementation/2026-12-15-tui-status-perf-wiring.md`    | 本追踪文档                                                                                      |
| 3    | `TUI/src/app/adapter/perf.ts`                                 | 新增：`LIVE_PERF_MIN_MS`、`StepPerf`、`perfReadingOf`（旧代口径，零间隔防御）                   |
| 4    | `TUI/src/app/adapter/host-events.ts`                          | 采集接线：`step/start`、流帧 chunk、`tool/call`、`tool/result`、`assistant/message`、切会话清理 |
| 5    | `TUI/tests/host-perf.test.ts`                                 | 新增：B1/B2、非流式归零、工具内容计入、边界与 App 状态行接线用例                                |
| 6    | `TUI/tests/host-stream.test.ts`                               | 裸流帧断言过滤新增的 `performance` 事件（内容断言不变）                                         |
| 7    | `TUI/tests/host-events.test.ts`                               | 同上（`assistant/message` 补后缀用例）                                                          |
| 8    | `TUI/README.md`                                               | 状态行段与事件列表补 TTFB / 速率口径说明（关闭前回写）                                          |
| 9    | `TUI/docs/DESIGN.md`                                          | 事件接入段补性能采集数据流一行（按本文件「过期条件：分层或数据流改动时随代码维护」）            |
| 10   | `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` | 关闭时登记本次完成条目                                                                          |

### 4.3 明确不做

1. 不改 `runtime/events.ts`、`state/reducer-tool.ts`、`layout/status-line.ts`——显示链路已完整。
2. 不改 `assistant/attempt` 历史回放路径（不投历史性能读数，与旧代一致）。
3. 不改状态行既有文案与宽度策略（`0ms 0 t/s` 占位、`t/s` 单位、窄宽让位均不变）。
4. 不在本任务内做真机人工验收以外的额外真机验证；登记文档不自动改 `STATUS.md`。

## 5. 实现记录

| 编号 | 改动             | 落地位置                                                                                                                                                                                                                                                                                                                                                                                               | 结论                                                      |
| ---- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| 1    | `perf.ts` 纯函数 | `TUI/src/app/adapter/perf.ts:9`（`LIVE_PERF_MIN_MS = 1000`）、`:12-24`（`StepPerf`）、`:28-44`（`perfReadingOf`，`dt <= 0` 速率记 0）                                                                                                                                                                                                                                                                  | ✓ 与旧代 `tmp/old-tui/TUI/src/app/adapter/perf.ts` 同口径 |
| 2    | 归一化器采集接线 | `TUI/src/app/adapter/host-events.ts:233`（`perfTimeOf`）、`:253`（`#stepPerf`）、`:269`（切会话清空）、`:346-370`（流帧首块 / 累计 / 投递，`performance` 先于内容事件）、`:404-469`（归属键、节流、窗口写回、工具内容计入）、`:507-525`（`step/start` 记起点）、`:534-586`（`tool/call` 与 `tool/result`）、`:588-620`（`assistant/message` 归零；顺序 `usage` → `performance` → `stream` → `notice`） | ✓                                                         |
| 3    | 用例             | 新增 `TUI/tests/host-perf.test.ts` 15 例（B1/B2、非流式、工具首块、block-start / tool-call-delta / tool-result、裸流帧与晚到起点、切会话、纯函数边界、App 状态行与切会话、usage/finish、多步独立、无条目、缺省 turn/step、非法时间）；`host-stream.test.ts`、`host-events.test.ts` 裸帧断言过滤 `performance`（内容断言不变）                                                                          | ✓                                                         |
| 4    | 文档回写         | `TUI/README.md` 状态行段与事件列表；`TUI/docs/DESIGN.md` 事件接入段                                                                                                                                                                                                                                                                                                                                    | ✓                                                         |
| 5    | 独立核对后加固   | `perf-verifier` 只读核对旧代口径与新代接线；采纳其建议：`perfTimeOf` 对 `0` / `NaN` / `Infinity` 回落当前时刻，并补 6 例（usage/finish 首块、多步独立、无条目、缺省 turn/step、非法时间、App 切会话清读数）                                                                                                                                                                                            | ✓ 未发现阻断性缺陷                                        |

## 6. 偏差

1. 计划外改 `TUI/docs/DESIGN.md`（已补列第 4.2 节）：数据流改动后按该文件「过期条件：分层或数据流改动时随代码维护」回写事件接入段；若用户不认可可回退该行。
2. `setActiveSession` 额外清空 `#stepPerf`：旧代切会话不清该表（键含 `sessionId`，不串会话），新代随切会话一并清空，避免旧步残留，与状态层 `performance: undefined` 同步。
3. 归属回落口径与旧代不同：`#eventScope` 在显式 `turn` 缺 `step` 时回落当前 `#scope.step`，`step/start` 与 `assistant/message` 缺字段时回落 `#scope`；旧代分别固定回落 `0`。理由：新代 `#scope` 由 `turn/start`、`step/start` 与 attempt `start` 推进，回落它能命中当前步；正常载荷无差异（`tool/call` / `tool/result` 不带 turn/step；`step/start` 带齐）。缺省时旧代不归零、新代归零，已用「缺省 turn/step 的收尾按当前作用域归零」用例固化。
4. 零 / 负时间间隔（决策 4 选 b）：`dt <= 0` 速率记 0；旧代 `dt = 0` 会得 `Infinity`。
5. 非流式口径以旧代最终代码为准：`docs/archived/2026-11-14-tui-model-performance.md` 决策 5 与 `2026-11-15` 文档所称「非流式回落平均速率」在旧代最终代码中不存在，实际只有 `step/start` 建条目 + `assistant/message` 投 0/0；本实现同旧代码（独立核对确认）。
6. 新代既有差异（未改，非本任务引入）：corrective `assistant/message` 无旧代的跳过语义；`assistant/attempt` 不采集；空 `attemptId` 的流帧丢弃。
7. 工具参数双路计入不去重（流内 `tool-call-delta` 与 `tool/call.arguments` 都计）：沿用旧代口径。

## 7. 测试与证据

### 7.1 机械验证

| 编号 | 范围     | 命令                    | 结果                                                                                                     |
| ---- | -------- | ----------------------- | -------------------------------------------------------------------------------------------------------- |
| 1    | TUI 类型 | `pnpm -C TUI run check` | ✓ 退出码 0                                                                                               |
| 2    | TUI 测试 | `pnpm -C TUI run test`  | ✓ `tests 1242` / `pass 1242` / `fail 0`（基线 1227，新增 15 例）                                         |
| 3    | 项目检查 | `pnpm run check`        | ✓ 21 个包全部 OK                                                                                         |
| 4    | 项目构建 | `pnpm run build`        | ✓ 21 个包全部 OK                                                                                         |
| 5    | 项目测试 | `pnpm run test`         | ✓ 21 个包 `fail 0`（TUI 1242）                                                                           |
| 6    | 文档     | `pnpm run check:docs`   | ✓ 通过，错误 0 / 警告 0                                                                                  |
| 7    | 格式化   | `format <9 个改动文件>` | ✓ 已执行（prettier 重排 `host-events.ts` 与 `host-perf.test.ts`；其余 unchanged），格式化后复跑 1–6 全绿 |

### 7.2 独立核对

`perf-verifier`（只读，共享任务 `task-1`）独立核对旧代口径与新代接线：独立运行 `pnpm -C TUI run check`（退出 0）、TUI 全量测试（当时 1236 例全过）、`pnpm run check:docs`（0 错 0 警）均通过；结论为「主链路与旧代最终口径一致，未发现阻断性缺陷」，提出信封 / 帧时间兜底建议与 5 项测试缺口，已采纳并落地（第 5 节第 5 行）；其余差异与风险记入第 6 节与第 9 节。

### 7.3 真机检查（2026-12-15）

用户以 `scripts/install.sh --profile fff --sync && dsh --profile fff -c` 重装并重启；`~/.dsh/profiles/fff/node_modules/@dsh-toolset/tui/dist` 与仓内 `TUI/dist` 一致（`host-events.js` / `perf.js` `diff -q` 无差异）。轮询读取当前 TUI 面板可见状态行（约 100ms 一次，临时文件 `tmp/tui-perf-probe.log` 已删），捕获两次流式步骤：

| 编号 | 观察时刻                  | 状态行性能段                                                                                          | 说明                                        |
| ---- | ------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| 1    | 10:30:47.752–10:30:52.183 | `504 ms 0 t/s` → `504 ms 132 t/s` → `99.8 t/s` → `113 t/s` → `33.5 t/s` → `0 ms 0 t/s`                | 首块即显 TTFB；约 1s 刷新窗口速率；收尾归零 |
| 2    | 10:30:55.070–10:31:02.076 | `809 ms 0 t/s` → `111 t/s` → `142 t/s` → `132 t/s` → `140 t/s` → `145 t/s` → `156 t/s` → `0 ms 0 t/s` | 下一步独立起算；约 1s 刷新；收尾归零        |

补充：两轮均为工具调用生成过程（流内 `tool-call-delta`），速率非零说明工具参数已计入；`ctx` 同步从 `280.2k` 更新到 `285k` / `286.2k`；面板无报错。切会话回零与工具结果计数由单测覆盖，真机未单独复验。用户 2026-12-15 指示「关闭条目，更新文档然后提交」。

## 8. 收尾

1. `docs/BACKLOG.md`：移除本任务条目，更新第 42–86 行完成登记注记。
2. 完成登记：`docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 86 行（第 67 条）。
3. 本文件移入 `docs/archived/2026-12-15-tui-status-perf-wiring.md`。
4. 文档回写：`TUI/README.md` 状态行与事件列表、`TUI/docs/DESIGN.md` 事件接入段（均已随本次提交）。
5. 提交：本次变更合并为一次提交 `feat(tui): 接入状态行 TTFB 与解码速率采集`（代码 + 测试 + 文档 + 关闭记录）。
6. 临时产物：`tmp/tui-perf-probe.log` 已删除；无其他临时改动。

## 9. 遗留与已知行为

1. `turn/end` 不归零（旧代同）：若取消 / 异常路径缺 `assistant/message`，状态行保留最后正读数，条目残留至切会话或同 key 覆盖；是否加 `turn/end` 兜底待用户裁定。
2. `TUI/src/app/adapter/types/events.ts:74-77` 与 `TUI/src/app/state/actions.ts:254-263` 的注释仍写旧口径「正文估算 token ÷ 首块后时长」，与现行 1s 窗口口径（含思考与工具内容）不一致；属计划外文件，未改，建议后续同步。
3. 真机已确认宿主 `agent/assistant-stream` 帧形态可用（两轮均采到非零 TTFB 与速率）；若真机只发 `assistant/attempt` 而无实时流帧，则无正读数（与旧代同）。
4. 历史回放不投性能读数（`runtime/session-replay.ts` 不经过归一化器），本任务未加专门用例，按代码路径固化。
