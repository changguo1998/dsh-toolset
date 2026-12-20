# c-flow 非正常结束归类、logger 告警出口与 side 会话排除（接取条目：`docs/BACKLOG.md`「c-flow：执行后端非正常结束被按成功继续」；「logger：c-boundary / c-constrain 的告警出口未走真宿主 logger，固定回落 stderr」；「side / rewind：TUI 历史、`-c` 与根会话候选排除 side」）

状态：关闭　　开启：2026-12-20　　关闭：2026-12-20
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 修复 c-flow 执行后端对宿主非正常结束的归类：workflow 的 `stopReason !== "completed"`（含 `error` / `cancelled`）与 subagent 的非 `completed` 结果统一按 `failed` 处理，写阶段记录与日志并停住（不进入验收）；workflow 成功路径读取 `WorkflowResult.value` 作摘要。
2. 修复 c-boundary / c-constrain 的告警出口，并核对同口径的 c-run / c-tool：告警优先经真宿主 `ctx.logger`（Cordis `LoggerService` 为可调用函数对象）输出，stderr 仅作兜底；同步类型与用例。
3. 按用户 2026-12-20 选定方案，仅把 `origin: "side"` 排除出 TUI 历史列表、`-c` 与 c-flow / c-push / c-channel 的根 / 顶层候选；`origin: "rewind"` 保持普通会话不排除；补齐用例并回写相关文档。

## 调研 （来源：本仓源码、宿主安装树 `@deepseek-ai/dsh@0.3.0-rc.4` 源码、2026-12-20 隔离真宿主验证记录）

### 1. c-flow 执行后端与宿主结果面

1. 宿主 `WorkflowResult`（`@deepseek-ai/dsh-workflow/src/types.ts:73-91`）为 `{ value, stopReason: 'completed' | 'cancelled' | 'error', error?, errorCode?, agentsStarted }`；非 `completed` 时失败说明在 `error`，`value` 只在 `completed` 有意义（脚本无返回值时为 `null`）。`WorkflowRun.result` 不拒绝（`src/runtime-types.ts:40-47`）。
2. 宿主 `SubagentResult`（`@deepseek-ai/dsh-subagent/src/types.ts:232-260`）为 `{ output, structured?, diagnostic?, stopReason }`；`stopReason` 可扩展，已知值 `completed` / `aborted` / `error` / `max-tokens` / `refusal`，非 `completed` 时正文可能只有部分输出，失败说明在 `diagnostic`。
3. 现状：`c-flow/src/hosts.ts:275-291` 的 `awaitActivation` 已带出 `stopReason` / `diagnostic` / `outputLength`，但未读 workflow 的 `error` / `value`；`readResultText`（`hosts.ts:238-267`）的字段表不含 `value`。`c-flow/src/executor.ts:128-129`（subagent）与 `:170-171`（workflow）无条件返回 `done`，未检查 `stopReason`；`engine.ts:630-690` 的失败出口已完整处理阶段记录、变更日志、节点 `failed`、清单刷新、`cPush.pause()`，且不进入验收。
4. 现有用例：`c-flow/tests/executor.test.ts:214-233` 的假 workflow 只回 `{ text }`；`c-flow/tests/fake-host.ts:585-601` 的 `FakeWorkflow` 未模拟 `stopReason` / `error` / `value`；`engine.test.ts:266-281` 只覆盖 command 后端的运行失败。

### 2. logger 告警出口

1. Cordis `LoggerService`（`@deepseek-ai/cordis/src/logger.ts:180-190,252-260`）是可调用函数对象：`ctx.logger(scope)` 返回具名 `Logger`（带 `.warn` / `.info` 等方法），`ctx.logger.warn` 也可直接调用；真宿主 `ctx.logger` 为函数，`typeof logger === "object"` 恒为假。
2. 现状：`c-boundary/src/index.ts:91-113`、`c-constrain/src/index.ts:100-122`、`c-run/src/faces.ts:38-57`、`c-tool/src/diagnostics.ts:68-110` 都只在对象形态取 `.warn`，真宿主下恒回落 stderr；`c-boundary/src/host.ts:50` 的类型也按对象形态声明。
3. 各包测试替身均为对象形 logger（`c-boundary/tests/fake-ctx.ts:37-42`、`c-constrain/tests/fake-ctx.ts:64-69`、`c-run/tests/fake-ctx.ts:220-247`、`c-tool/tests/fake-ctx.ts:413-418`），未覆盖真宿主形态。仓内其它包（c-flow / c-push / c-channel / TUI）按可调用函数形态调用 `ctx.logger(scope).info` / `.warn`。

### 3. side / rewind 会话

1. 宿主 `SessionOrigin = 'subagent' | 'side' | 'rewind'`（`@deepseek-ai/dsh-session/src/types.ts:124-154`）：`side` 是侧边对话，宿主会话检索同时排除 `subagent` 与 `side`（`@deepseek-ai/dsh-api-session-controller/src/list.ts:181-184`）；`rewind` 是普通会话（`client-ui-rewind` 在 rc.4 已移除）。
2. 现状：TUI `listSessionRecords`（`TUI/src/app/adapter/session-records.ts:104-176`）与 `-c` 的 `recentSessionIdFromQuery`（`TUI/src/main.ts:687-720`）都不读 `origin`；`TUI/src/app/adapter/types/session.ts:174-181` 的 `SessionQueryLike` 会话头未声明 `origin`；`-c` 的 `cPath` 回落（`TUI/src/main.ts:727-744`）只拿到 `sessionId`（真 `cPath.listSessions` 还带 `dir`、`mtimeMs`，见 `c-path/src/index.ts:63-71`）。`/session` 面板、`/continue` 与空会话清理共用 `listSessionRecords`。
3. c-flow `isSubagentSession`（`c-flow/src/hosts.ts:123-131`）只排除 `origin === "subagent"` 或 `delegationDepth > 0`，`engine.ts:796-816` 据此放行/锁定根会话；c-push `isSubagentSession` + `resolveRootSession`（`c-push/src/session.ts:35-43,60-96`）与 `findRootSession`（`c-push/src/inject.ts:166-191`）同口径；c-channel `isTopLevel`（`c-channel/src/session.ts:22-30`）与 `pickRootSession`（`:75-91`）同口径，且顶层为空时会回落到全部 `listed`。
4. `-c` 的 `cPath` 回落要判 `origin`，需读会话目录里的日志首行：宿主会话日志为 `session.v<版本>.jsonl` 或 `.jsonl.zstd`（`dsh-session-persistence-jsonl/src/format.ts:59-61`），首行是含 `origin` 的 `session` 头（2026-12-20 真会话 `session.v4.jsonl.zstd` 核对）；Node 26 的 `node:zlib` 提供 `zstdDecompressSync`，TUI 的 `engines` 含 `^24.22.3 || >=26.13.1` 且 `@types/node` 已声明该函数。
5. 现有用例：`TUI/tests/main-continue.test.ts`、`TUI/tests/app-history-panel.test.ts` 的会话记录均无 `origin`；`c-push/tests/turn.test.ts:82-95` 与 `c-channel/tests/session.test.ts` 只覆盖 `subagent`；`c-flow/tests/engine.test.ts:155-165` 只覆盖子代理回合末跳过。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. c-flow 执行后端非正常结束归类：
   - a 选定：`awaitActivation` 增带 workflow 的 `error` / `value`（仅结果对象自有 `value` 字段时带出，保留 `null`）；`runWorkflow` 与 `runSubagent` 在 `stopReason` 存在且不等于 `"completed"` 时回 `failed`（`stopReason` 缺省按正常完成兼容旧替身）；失败摘要带 `stopReason` 与宿主 `error` / `diagnostic`（缺失时回落回执文本）；`runWorkflow` 成功摘要优先取 `WorkflowResult.value`（字符串原样、其他 JSON 序列化、`null` 记「（无返回值）」），无 `value` 字段时回落 `text`；`runSubagent` 成功摘要仍取 `text`。`accept.ts` 的语义验收判词逻辑不改。
   - b 只改 workflow，不改 subagent；
   - c 同时改语义验收，把非 `completed` 的验收子代理也判失败 / 阻塞。
   - 理由：a 与本条期望（两类后端统一按 `failed`、不进入验收）一致，直接复用 `engine.ts:630-690` 的既有失败出口（阶段记录、日志、`failed`、`cPush.pause()`）；b 留同源缺陷；c 超出条目范围、改变验收判词语义。
2. logger 告警出口：
   - a 选定：四个包统一支持两种宿主 logger 形态——优先调用 `ctx.logger(scope)` 取得具名 logger 并调用其 `.warn`；取不到或抛错时再尝试 `logger.warn`（对象或函数对象）；都不可用或调用抛错时回落 stderr。保留各包现有消息文案与 stderr 行格式（c-boundary / c-constrain 带 `[包名]` 前缀，c-run 由调用方带前缀，c-tool 带 `[c-tool]` 前缀），scope 分别为包名。
   - b 只支持可调用函数形态，删除对象 `.warn` 分支；
   - c 只改 c-boundary / c-constrain，c-run / c-tool 另立条目。
   - 理由：a 覆盖真宿主形态并兼容既有对象替身，四包同口径，无新增依赖；b 破坏旧对象替身与降级环境；c 留同源缺陷，且条目明确要求「核对同口径包」。
3. side 排除范围与行为：
   - a 选定：只排除 `origin === "side"`，`rewind` 与普通会话维持原样，`subagent` 规则不变。TUI 在 `listSessionRecords` 与 `-c` 查询路径过滤 side（`/continue` 与空会话清理随历史列表同源生效）；`--resume <id>` 显式指定不受限。c-flow 回合末跳过 side 且不锁定根会话；c-push 回合 / 定时触发与 `findRootSession` 跳过 side；c-channel `isTopLevel` 排除 side 且 `pickRootSession` 不再回落到被排除会话（全部候选被排除时回 `undefined`，由调用方按既有缺根路径处理）。
   - b 同时排除 `side` 与 `rewind`；
   - c 只在 TUI 排除，c-flow / c-push / c-channel 维持现状。
   - 理由：a 严格按用户 2026-12-20 选定方案（仅 side、rewind 保持普通会话）；b 与宿主口径相悖；c 留 side 抢占根会话的风险。
4. TUI `-c` 的 `cPath` 回落路径判定 side：
   - a 选定：best-effort 读取会话目录首行判定——`cPath.listSessions` 条目带 `dir` 时扫描 `session.v<版本>.jsonl[.zstd]`，解压（如为 zstd）后解析首行 JSON，`origin === "side"` 即跳过该候选；缺 `dir`、目录 / 文件不可读或解析失败时按非 side 保留（保持旧回落行为）；不修改 `c-path` 包。
   - b 回落路径不判定 side，只过滤 `sessionQuery` 路径，并在追踪文档记录残留风险。
   - 理由：a 让 `-c` 在索引不可用回落时也满足「不选 side」，仅依赖 rc.4 已核对的日志首行，失败保守放行；b 留真实边角缺陷。
5. 范围与验证：
   - 选定：不改 profiles / 真实 `~/.dsh`、不同步、不重启真实宿主；按包执行 `check` / `build` / `test`，全仓执行 `check` / `build` / `test`，文档改动跑 `format`、`check:docs:strict`、`git diff --check`；完成时回写相关包 README / DESIGN / PLAN / TASKS 与宿主升级记录，清理 BACKLOG、补完成索引并归档本追踪文档；未获用户明确同意不 commit / push。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务                                  | 做法                                                                                                                                                                                                                                                                                                                                                                                | 涉及文件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 验收                                                                                                                                       |
| ---- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | c-flow 失败归类与 side 跳过           | `hosts.ts` 增带 workflow `error` / `value`（保留 `null`）与 side 判定；`executor.ts` 对 workflow / subagent 非 `completed` 回 `failed`、workflow 成功摘要读 `value`；`engine.ts` 回合末跳过 side 且不锁根会话；更新假 workflow 为宿主结果形态，补 executor 与 engine 用例（含失败不进入验收、`cPush.pause`、`value` 摘要、side 跳过）                                               | `c-flow/src/hosts.ts`、`c-flow/src/executor.ts`、`c-flow/src/engine.ts`、`c-flow/tests/fake-host.ts`、`c-flow/tests/executor.test.ts`、`c-flow/tests/engine.test.ts`                                                                                                                                                                                                                                                                                                                                  | `pnpm -C c-flow run check` / `build` / `test` 均退出码 0；新增断言覆盖上述路径                                                             |
| 2    | logger 告警出口（四包）               | c-boundary / c-constrain / c-run / c-tool 的告警出口改为可调用 logger 与对象 `.warn` 双形态解析，宿主 logger 优先、stderr 兜底；同步结构类型注释；测试替身增加可调用 logger 形态用例（真宿主形态）并保留对象 / 缺面兜底断言                                                                                                                                                         | `c-boundary/src/index.ts`、`c-boundary/src/host.ts`、`c-boundary/tests/fake-ctx.ts`、`c-boundary/tests/host.test.ts`、`c-constrain/src/index.ts`、`c-constrain/tests/fake-ctx.ts`、`c-constrain/tests/apply.test.ts`、`c-run/src/faces.ts`、`c-run/tests/fake-ctx.ts`、`c-run/tests/apply.test.ts`、`c-tool/src/diagnostics.ts`、`c-tool/tests/fake-ctx.ts`、`c-tool/tests/apply.test.ts`                                                                                                             | 四包 `pnpm -C <包> run check` / `build` / `test` 均退出码 0；真宿主形态假 logger 收到告警且不写 stderr；缺 logger / logger 抛错回落 stderr |
| 3    | side 排除（TUI / c-push / c-channel） | TUI：`SessionQueryLike` 头类型加 `origin`，`listSessionRecords` 与 `recentSessionIdFromQuery` 过滤 side，`-c` 的 `cPath` 回落 best-effort 读首行判 side（helper 放 `session-paths.ts`）；c-push：`resolveRootSession` 与 `findRootSession` 跳过 side；c-channel：`isTopLevel` 排除 side，`pickRootSession` 不回落到被排除项；补对应用例（含 rewind 仍普通、显式 `--resume` 不受限） | `TUI/src/app/adapter/types/session.ts`、`TUI/src/app/adapter/session-records.ts`、`TUI/src/app/adapter/session-paths.ts`、`TUI/src/main.ts`、`TUI/tests/main-continue.test.ts`、`TUI/tests/app-history-panel.test.ts`、`c-push/src/session.ts`、`c-push/src/inject.ts`、`c-push/tests/fake-host.ts`、`c-push/tests/turn.test.ts`、`c-push/tests/inject.test.ts`、`c-channel/src/session.ts`、`c-channel/tests/helpers/fakes.ts`、`c-channel/tests/session.test.ts`、`c-channel/tests/receive.test.ts` | `pnpm -C TUI/c-push/c-channel run check` / `build` / `test` 均退出码 0；side 被排除、rewind 保留、`--resume` 不受限                        |
| 4    | 文档回写、全仓验证与收尾              | 回写三组包的 README / DESIGN / PLAN / TASKS 与 `HOST-UPGRADE`、`HOST-PACKAGES`；关闭三条 BACKLOG 条目、完成索引补登记、追踪文档归档；跑 `format`、全仓 `check` / `build` / `test`、`check:docs:strict`、`git diff --check`；按 §5 询问提交与关闭                                                                                                                                    | `c-flow/README.md`、`c-flow/DESIGN.md`、`c-flow/PLAN.md`、`c-flow/TASKS.md`、`c-push/README.md`、`c-push/PLAN.md`、`c-push/TASKS.md`、`c-channel/PLAN.md`、`c-channel/TASKS.md`、`TUI/README.md`、`TUI/docs/DESIGN.md`、`c-constrain/PLAN.md`、`c-run/README.md`、`c-run/PLAN.md`、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/host/HOST-PACKAGES.md`、`docs/BACKLOG.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`、本文件                                                     | 全仓检查与测试通过；文档检查 `0 错误 0 警告`；diff 仅含计划内文件；关闭时获用户确认                                                        |

### 计划改动文件清单

1. `c-flow/src/hosts.ts`
2. `c-flow/src/executor.ts`
3. `c-flow/src/engine.ts`
4. `c-flow/tests/fake-host.ts`
5. `c-flow/tests/executor.test.ts`
6. `c-flow/tests/engine.test.ts`
7. `c-boundary/src/index.ts`
8. `c-boundary/src/host.ts`
9. `c-boundary/tests/fake-ctx.ts`
10. `c-boundary/tests/host.test.ts`
11. `c-constrain/src/index.ts`
12. `c-constrain/tests/fake-ctx.ts`
13. `c-constrain/tests/apply.test.ts`
14. `c-run/src/faces.ts`
15. `c-run/tests/fake-ctx.ts`
16. `c-run/tests/apply.test.ts`
17. `c-tool/src/diagnostics.ts`
18. `c-tool/tests/fake-ctx.ts`
19. `c-tool/tests/apply.test.ts`
20. `TUI/src/app/adapter/types/session.ts`
21. `TUI/src/app/adapter/session-records.ts`
22. `TUI/src/app/adapter/session-paths.ts`
23. `TUI/src/main.ts`
24. `TUI/tests/main-continue.test.ts`
25. `TUI/tests/app-history-panel.test.ts`
26. `c-push/src/session.ts`
27. `c-push/src/inject.ts`
28. `c-push/tests/fake-host.ts`
29. `c-push/tests/turn.test.ts`
30. `c-push/tests/inject.test.ts`
31. `c-channel/src/session.ts`
32. `c-channel/tests/helpers/fakes.ts`
33. `c-channel/tests/session.test.ts`
34. `c-channel/tests/receive.test.ts`
35. `c-flow/README.md`
36. `c-flow/DESIGN.md`
37. `c-flow/PLAN.md`
38. `c-flow/TASKS.md`
39. `c-push/README.md`
40. `c-push/PLAN.md`
41. `c-push/TASKS.md`
42. `c-channel/PLAN.md`
43. `c-channel/TASKS.md`
44. `TUI/README.md`
45. `TUI/docs/DESIGN.md`
46. `c-constrain/PLAN.md`
47. `c-run/README.md`
48. `c-run/PLAN.md`
49. `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`
50. `docs/host/HOST-PACKAGES.md`
51. `docs/BACKLOG.md`
52. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`
53. `docs/implementation/2026-12-20-cflow-logger-side-fixes.md`（本文件；关闭时移入 `docs/archived/`）

### 明确不做

1. 不改语义验收 `accept.ts` 的判词与重试口径；不改 c-flow 的 subagent / workflow 超时与取消设计。
2. 不把 `rewind` 纳入排除；不改 c-path 包与宿主会话检索；不改 `--resume <id>` 的显式恢复语义。
3. 不改四包告警的消息文案与去重键（只改出口选择与兜底）；不改 `c-group` / `c-spawn` / `c-sync` 等已按可调用形态实现的包。
4. 不改 profiles、真实 `fff` / `fff-test`，不同步、不重启真实宿主，不做真机复验（关闭前由用户确认是否以机械验证关闭）。
5. 不改历史归档追踪文档；不 commit / push（待用户明确同意）。

## 实现记录

1. 2026-12-20：三条 BACKLOG 条目标〔进行中〕，新建本追踪文档并完成调研 / 决策 / 规划；按用户 2026-12-20「开工做这三个条目」指示开始实现，拆成三条并行工作流（task-7 c-flow、task-8 logger、task-9 TUI/c-push/c-channel），由 lead 统一复核、验证与回写文档。
2. **c-flow（task-7，完成）**：`hosts.ts` 的 `awaitActivation` 增带 workflow `error` / `value`（仅结果对象自有 `value` 字段时带出并保留 `null`），新增 `isSideSession`（仅 `origin === "side"`）；`executor.ts` 的 `runWorkflow` / `runSubagent` 在 `stopReason` 存在且非 `completed` 时回 `failed`（摘要带 `stopReason` 与 `error` / `diagnostic`，缺失回落回执文本），workflow 成功摘要取 `WorkflowResult.value`（字符串原样、其他 JSON 序列化、`null` 记「（无返回值）」，无字段回落回执文本）；`engine.ts` 回合末在子代理判定后、锁定根会话前跳过 side（不锁根会话）。`fake-host.ts` 的 `FakeWorkflow` 改为宿主结果形态并加 side / rewind 夹具；`executor.test.ts` 新增 8 例、`engine.test.ts` 新增 3 例（含 workflow `stopReason=error` → 节点 `failed`、阶段记录 / 日志落盘、`cPush.pause()` 1 次、机械验收命令不执行、停住提示写保持位）。c-flow 全包 219 → 230 例。
3. **logger（task-8，完成）**：c-boundary / c-constrain / c-run / c-tool 各自新增 `resolveLoggerWarn`：优先 `ctx.logger(scope).warn`（真宿主可调用 `LoggerService` 形态），工厂缺失 / 返回无 `warn` / 抛错时退回 `logger.warn`（对象或函数对象），均不可用或调用抛错回落 stderr；保留各包现有消息文案与 stderr 行格式（scope 用包名）；`c-boundary/src/host.ts` 的 `logger` 类型改为可调用函数对象 / 对象双形态；四包 `tests/fake-ctx.ts` 增 `loggerMode` 与 `loggerScopes`，各包测试补 5 例（可调用 logger 优先且不写 stderr、工厂抛错 / 无 scoped warn 回退函数对象 `.warn`、对象兼容、无 logger 回落 stderr、`logger.warn` 抛错回落 stderr）。四包基线 66 / 62 / 128 / 102 → 71 / 67 / 133 / 107 例。
4. **side（task-9，完成）**：TUI `SessionQueryLike` 会话头加 `origin`；`listSessionRecords` 在取 id 与探针前过滤 `origin === "side"`（`rewind` 保留）；`main.ts` 的 `recentSessionIdFromQuery` 跳过 side；`session-paths.ts` 新增 `isSideSessionDir`（读 `session[.vN].jsonl[.zstd]` 首行；64 KiB 前缀探测，失败整文件兜底，读不出保守按非 side），`recentSessionIdFromDir` 对带 `dir` 的条目 best-effort 跳过 side；`--resume` 不经过滤。c-push `session.ts` 增 `isSideSession`，`resolveRootSession` 对 side 返回 `{ kind: "skip", reason: "side" }`（不锁根、不告警），`inject.ts` 的 `findRootSession` 跳过 side / 子代理。c-channel `isTopLevel` 排除 side，`pickRootSession` 只从顶层候选取（全部被排除时回 `undefined`，不再回落被排除会话）。用例：TUI 新增 10 例（含 `/session` 列表、`/continue`、`-c` 查询 / `cPath` 回落、zstd 多帧首行、`--resume` 显式恢复）、c-push 新增 5 例、c-channel 新增 5 例；TUI 1365 → 1375、c-push 92 → 97、c-channel 95 → 100 例。
5. **复核与集成**：lead 复核三组源码 / 测试 diff；全部改动 TS 文件 `format` 均 `unchanged`；全仓 `TEST_CACHE=0 pnpm run check` / `build` 21 包 OK；干净环境全仓测试 21 包全过（`pass 2961 / fail 0`）；回写包文档与宿主升级记录、清理 BACKLOG 三条条目、完成索引补第 102 条；本追踪文档归档至 `docs/archived/2026-12-20-cflow-logger-side-fixes.md`，`docs/implementation/` 空目录删除。

## 偏差

1. 决策点未单独询问提交：用户 2026-12-20 指令「开工做这三个条目」按明确的继续指令直接推进实现与验证；提交与关闭按 `WORKFLOW-STANDARD.md` §5 在收尾询问用户确认，当前未 commit / push。
2. 实现细节均在计划范围内：四包 logger 各自内联 `resolveLoggerWarn`（不抽共享模块，避免新增跨包依赖）；TUI `isSideSessionDir` 采用 64 KiB 前缀探测 + 整文件兜底（有界读取，失败保守保留）；`--resume` 未改代码（原本不经查询路径），只补用例证明不受限；c-channel 去掉「无顶层时回落全部 `listed`」旧逻辑，全部候选被排除时回 `undefined`（决策 3 选定行为，由既有缺根路径告警 / 抛错）。
3. 范围外未做：未改语义验收 `accept.ts` 判词；未改 c-path 包；未改 profiles、未同步真实 `fff` / `fff-test`、未重启真实宿主、未做真机复验与 e2e；未改历史归档追踪文档（`2026-12-20-verification-writeback-and-cflow-defect.md` 保留关闭时点记录）。

## 测试与证据

1. **目标包检查与构建**：c-flow、c-boundary、c-constrain、c-run、c-tool、c-push、c-channel、TUI 的 `pnpm -C <包> run check` 与 `run build` 均退出码 0（TUI 测试在 `env -u DSH_RESTART_FILE -u DSH_TUI_RESTART_FILE` 干净环境运行）。
2. **目标包测试**（原始计数）：c-flow `tests 230 / pass 230 / fail 0`（基线 219，新增 11）；c-boundary `tests 71 / pass 71 / fail 0`（基线 66，新增 5）；c-constrain `tests 67 / pass 67 / fail 0`（基线 62，新增 5）；c-run `tests 133 / pass 133 / fail 0`（基线 128，新增 5）；c-tool `tests 107 / pass 107 / fail 0`（基线 102，新增 5）；c-push `tests 97 / pass 97 / fail 0`（基线 92，新增 5）；c-channel `tests 100 / pass 100 / fail 0`（基线 95，新增 5）；TUI `tests 1375 / pass 1375 / fail 0`（基线 1365，新增 10）。
3. **全仓检查与构建**：`TEST_CACHE=0 pnpm run check` → 21 包全 `OK`（退出码 0）；`TEST_CACHE=0 pnpm run build` → 21 包全 `OK`（退出码 0）。
4. **全仓测试**：`env -u DSH_RESTART_FILE -u DSH_TUI_RESTART_FILE XDG_CONFIG_HOME=/tmp/dsh-test-no-herdr TEST_CACHE=0 pnpm run test` → 21 包全 `OK`，合计 `pass 2961 / fail 0`（新增 51 例；TUI `pass 1375`）。测试后 `/tmp/dsh-test-no-herdr` 不存在，`tmp/` 为空，无 `/tmp/tui-continue-*` 残留。
5. **文档与格式**：`format` 作用于全部改动 Markdown 与 TypeScript 文件（TS 均 `unchanged`，Markdown 按 mdformat 重排）；`pnpm run check:docs:strict` → `✓ check:docs 通过: 97 篇现行 Markdown / 712 个 .ts, 规则 0 项, 错误 0 / 警告 0`，退出码 0；`git diff --check` 退出码 0。
6. **证据要点**：c-flow 新增用例断言 workflow `stopReason=error` 时节点 `failed`、阶段记录 `failed`、变更日志 `advance`、`cPush.pause` 1 次且 `run.calls` 为空（不进入机械验收），side 回合末跳过且不锁根会话、rewind 仍推进；logger 四包用例用可调用 logger 形态锁死告警走宿主 logger 且不写 stderr，并覆盖对象兼容与缺面 / 抛错回落；side 用例覆盖 TUI 历史列表 / `/continue` / `-c` 查询与 `cPath` 回落、c-push `resolveRootSession` / `findRootSession`、c-channel 顶层与 `receive` 缺根路径，均验证 side 排除、rewind 保留、`--resume` 显式指定不受限。
7. **未做**：真实宿主 / 真实模型复验、真实 profile 同步与重启、e2e 未运行（本轮为单元 / 集成级机械验证，关闭前由用户确认）。

## 收尾

1. 文档回写：`c-flow/README.md`、`c-flow/DESIGN.md`、`c-flow/PLAN.md`、`c-flow/TASKS.md`；`c-push/README.md`、`c-push/PLAN.md`、`c-push/TASKS.md`；`c-channel/PLAN.md`、`c-channel/TASKS.md`；`TUI/README.md`、`TUI/docs/DESIGN.md`；`c-constrain/PLAN.md`；`c-run/README.md`、`c-run/PLAN.md`；`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/host/HOST-PACKAGES.md`；`docs/BACKLOG.md` 与 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 102 条。
2. 条目清理：三条 BACKLOG 条目已标完成并从 `docs/BACKLOG.md` §1 移除，§1 现无未完成条目；完成索引补第 102 条；本追踪文档归档至 `docs/archived/2026-12-20-cflow-logger-side-fixes.md`，`docs/implementation/` 空目录删除。
3. 遗留风险：
   - 真实 `fff` / `fff-test` 仍是修复前构建；需用户批准构建 / 同步并重启后，三项修复才在真机生效（本轮未同步、未重启、未做真机复验）。
   - TUI `-c` 的 `cPath` 回落路径对 side 的判定为 best-effort：会话目录 / 日志不可读或解析失败时按非 side 保留（保守回退旧行为）；`sessionQuery` 可用时始终过滤 side。
   - 历史列表过滤 side 后，空会话清理（共用 `listSessionRecords`）也不会清理 side 会话；`--resume <id>` 显式指定仍可恢复 side（按用户方案仅排除列表 / `-c` / 根候选）。
   - c-run 无宿主 logger 时 stderr 行保留既有 `[c-run] [c-run] warn:` 双前缀（改动前既有行为，按决策 2「保留现有 stderr 格式」未动）。
4. 临时物：`tmp/` 为空；`/tmp/dsh-test-no-herdr` 与 `/tmp/tui-continue-*` 无残留；未改真实 `~/.dsh` / profiles；未 commit / push（待用户确认）。
