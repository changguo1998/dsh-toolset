# TUI 恢复 herdr 面板状态显示（旧版 herdr-integration 功能）（接取条目：`docs/BACKLOG.md`「TUI：恢复 herdr 面板状态显示（旧版 herdr-integration 功能）」）

状态：关闭　　开启：2026-12-23　　关闭：2026-12-23
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

在 TUI 包内恢复旧版 `herdr-integration` 的完整功能：dsh 在 herdr 面板内运行时，向当前 herdr pane 上报 `working` / `blocked` / `idle` 与阻塞文案，桥接审批、提问、turn 阻塞三类等待，压缩期间上报 `working`（`compacting context`），上报会话引用，退出时发 `pane.release_agent`；保留 seq 闸门、短连接发送重试与状态队列、周期补发、环境变量握手与四项配置。不新增包，不改 21 包清单与 bundle 顺序。

## 调研

1. 旧版实现（git `724af742^:herdr-integration/`，只读导出对照，临时文件收尾已清理）由 `src/herdr.ts`（协议客户端）、`src/state.ts`（BlockTracker 与 desiredState）、`src/index.ts`（事件订阅、会话 / 状态上报、退出释放）组成；行为与边界见旧 README「能力」「边界」两节。
2. 当前新代 TUI 已直接订阅 `session/event`、`agent/status`、`approval/request`、`user-questions/request`（`TUI/src/main.ts:441-490`），自身即审批与问答应答者；退出链经 `process.once("exit")` 与 `finishExit` 收尾（`TUI/src/main.ts:869-891`、`TUI/src/app/controller/lifecycle.ts:438-478`）；`inject` 已含 `agents`（`TUI/src/main.ts:63`）。旧版 blocked 观察者「必须先于 TUI 注册」的约束可改为在 TUI 订阅处直接包住应答者调用，不再依赖 bundle 顺序。
3. 宿主 rc.4 契约：`ctx.agents.list()` 返回全部活跃 agent（`AgentRegistry.list()`）；rc.4 的 `SessionHeader` 明确 `parentSession` 也用于 `side` / `rewind` 子会话，不能据此判子代理，应排除 `origin === "subagent"` 或 `delegationDepth > 0`（`rewind` / `side` 按普通会话列出与使用）；`turn/end.reason` 为 `{ kind: "blocked" }` 结构化联合（旧版已兼容字符串）；`compaction/start` / `compaction/end` 在 `session/event`；`approval/request` / `user-questions/request` 为 waterfall（TUI 已是应答者）。见 `docs/host/DSH-CTX-API.md` §3–§6 与宿主 `@deepseek-ai/dsh-session` 类型。
4. herdr 0.9.5（protocol 22）活 schema 核对：`pane.report_agent`、`pane.report_agent_session`、`pane.release_agent` 三个 method 字段与旧版报文一致（`herdr api schema --json` 临时导出核对后已清理）；当前会话握手环境变量齐全（`HERDR_ENV=1` / `HERDR_SOCKET_PATH` / `HERDR_PANE_ID=w18X:p1`），`herdr api snapshot` 中本 pane 的 `agent_status` 为 `unknown`，即缺失状态上报。
5. 新代迁移表（`docs/new-generation/IMPLEMENTATION.md` §7 组 4）未承接 `herdr-integration`；`docs/new-generation/PACKAGES.md` 的 `c-spawn` 虽提「面板桥为内部实现」，但 `profiles/example` 未挂 `c-spawn`，且 `c-spawn` 硬依赖 `cSync` / `cTool`（`c-spawn/src/index.ts:29`）；放 TUI 可让所有挂 TUI 的 profile 自动生效。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 实现位置（用户 2026-12-23 选定）：
   - a 选定：并入 TUI 包（不改 21 包清单与 bundle 顺序；环境握手决定是否启用）。
   - b 并入 `c-spawn`；
   - c 新增 / 恢复独立包 `herdr-integration` 或 `c-herdr`。
   - 理由：TUI 已持有全部所需事件、应答链与退出链，且 `profiles/example` 只挂 TUI；b 会让 `example` 等未挂 `c-spawn` 的 profile 失效并引入 bundle 顺序约束；c 改动面遍及 21 包清单、脚本与文档。
2. 功能范围（用户 2026-12-23 选定）：
   - a 选定：完整旧功能 —— 三态上报 + 三类 blocked 桥 + 压缩期 working + 会话上报 + 退出 release + seq 闸门 + 短连接重试与状态队列 + 周期补发 + env 握手 + 四项配置。
   - b 仅上报 working / idle（含会话上报与退出 release）。
   - 理由：需求即「旧版 `herdr-integration` 的功能」，a 与旧行为对齐。
3. 配置面：沿用旧版四项键，放在 TUI 插件配置的 `herdr` 段（`- id: tui` 下 `config.herdr`：`source` / `agent` / `attemptTimeoutMs` / `refreshIntervalMs`）；缺省值沿用旧版（`dsh` / `dsh` / `500` / `20000`，`0` 关闭补发）；非法值告警一次并回退缺省；env 握手与旧版一致（`HERDR_ENV=1` + 非空 `HERDR_SOCKET_PATH` + 非空 `HERDR_PANE_ID`，缺一空转）。
4. blocked 观察方式：在 TUI 订阅 `approval/request` / `user-questions/request` 处用 `trackBlocked(key, message, () => app.*Answerer(...))` 包住应答者调用（`begin` 同步、`finally` 解除），不认领请求、不影响 TUI 面板；turn 阻塞与压缩仍在独立 `session/event` 订阅里处理。
5. 退出释放路径：上报器自挂 `process.once("exit")` 做同步 `releaseSync()`（进程退出路径），`dispose()` 移除该监听并做异步 `release()`；TUI 的 `apply` 退出钩子与卸载路径调用 `assembly.dispose` → 上报器 `dispose()`。这样正常退出（`/quit` → `process.exit`）由 exit 监听送达 release，卸载 / HMR 由异步 release 送达，单次触发不重复。
6. 测试与验证：新增协议、状态纯函数、上报器、TUI 装配四组用例；既有调用 `assemble` / `apply` 的测试文件顶部清空 `HERDR_*` 环境变量，避免在 herdr 内跑测时外发状态；`e2e/harness.ts` 同样清空子进程 `HERDR_*`；真机面板效果留待用户同步 profile 后确认。
7. 根代理判定（独立审计后修正）：排除 `origin === "subagent"` 或 `delegationDepth > 0`；`rewind` / `side` / 普通会话均算根，避免 `--resume` rewind / side 会话时面板失跟。
8. 会话切换即时同步（独立审计后补）：App 活跃会话变化时经 `onSessionChange` 回调通知上报器（`onActiveSession`），并以 `app.state.activeSessionId` 读取面兜底同步；切换时清上一会话的 turn 阻塞与在途压缩、即时上报新会话、按根列表重算活跃度，且旧会话迟到事件不改回会话引用；`/compact` 紧跟切换不再因会话 id 不匹配被丢弃。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务               | 做法                                                                                                                                                                                                                        | 涉及文件                                                                                                         | 验收                                                |
| ---- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| 1    | 协议客户端与纯状态 | 移植旧 `herdr.ts` / `state.ts`：握手、三 method、seq、重试、状态队列、releaseSync、BlockTracker、desiredState；`now` / 定时器可注入                                                                                         | `TUI/src/app/adapter/herdr-client.ts`、`herdr-state.ts`、`TUI/tests/herdr-client.test.ts`、`herdr-state.test.ts` | 两文件用例全过（真 unix socket 临时服务端）         |
| 2    | 状态上报器         | 移植旧 `index.ts` 为 `createHerdrStatusReporter`：启动同步、`agent/status` 根代理判定、`session/event`（turn blocked、compaction）、`trackBlocked`、周期补发、process exit release、`dispose`；默认从 `ctx.agents` 读根代理 | `TUI/src/app/adapter/herdr-status.ts`、`TUI/tests/herdr-status.test.ts`                                          | 上报器用例全过，行为覆盖旧 main 用例                |
| 3    | TUI 接线           | `main.ts` 建上报器、包住审批 / 问答应答、转发 `agent/status` 与 `session/event`、`dispose` 释放；`TuiPluginConfig` 增 `herdr` 段；`AssembleOptions` 增 `env` 测试注入                                                       | `TUI/src/main.ts`、`TUI/tests/main-herdr.test.ts`、既有 3 个装配测试                                             | 装配用例通过；既有用例在带 `HERDR_*` 环境下不受影响 |
| 4    | 文档与收尾         | 回写 TUI README / DESIGN、示例 profile 迁移注记、根 README 双语、e2e 子进程 env 隔离；跑 `format`、`check`、`build`、`test`、`check:docs`；补追踪文档证据                                                                   | 见下清单                                                                                                         | 全仓门禁通过，diff 仅含计划文件                     |

### 计划改动文件清单

1. `TUI/src/app/adapter/herdr-client.ts`（新增）
2. `TUI/src/app/adapter/herdr-state.ts`（新增）
3. `TUI/src/app/adapter/herdr-status.ts`（新增）
4. `TUI/src/main.ts`、`TUI/src/app/index.ts`
5. `TUI/tests/herdr-client.test.ts`（新增）
6. `TUI/tests/herdr-state.test.ts`（新增）
7. `TUI/tests/herdr-status.test.ts`（新增）
8. `TUI/tests/main-herdr.test.ts`（新增）
9. `TUI/tests/main-assemble.test.ts`
10. `TUI/tests/main-continue.test.ts`
11. `TUI/tests/startup-model-apply.test.ts`
12. `TUI/README.md`
13. `TUI/docs/DESIGN.md`
14. `profiles/example/cordis.patch.yml`
15. `README.md`
16. `README.zh.md`
17. `e2e/harness.ts`
18. `docs/PACKAGES.md`
19. `docs/BACKLOG.md`
20. `docs/implementation/2026-12-23-tui-herdr-status.md`（本文件）
21. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`（收尾时登记）

### 明确不做

1. 不新增 / 恢复独立包，不改 21 包清单、`scripts/install.sh`、`scripts/test-parallel.sh` 与 profile 挂载顺序；不改真实 `~/.dsh/profiles/fff`，不自动同步或重启真实宿主。
2. 不启用 herdr 0.9.2 新增的 `resume_argv`、`pane.report_metadata`、`pane.clear_agent_authority` 等旧版未用字段 / method；不新增 `done` 状态。
3. 不改 TUI 现有界面渲染、状态列、命令与面板；不改 `c-spawn`、`c-sync` 等其它包。
4. 不自动 commit / push。

## 实现记录

1. 2026-12-23：登记 `docs/BACKLOG.md` 条目并建本追踪文档；用户选定实现位置 a（并入 TUI）与范围 a（完整旧功能）。
2. 协议与纯状态：
   - 新增 `TUI/src/app/adapter/herdr-client.ts`：`readHerdrEnv` 握手判定、`HerdrClient`（三 method、消息 id、`seq = max(上一条 + 1, now() * 1000)`、id 优先 path、条件字段省略、首档 `attemptTimeoutMs` 失败立即补发一次（上限固定 1500ms）、状态队列串行 drain 与最新覆盖、win32 管道、`releaseSync` 同步子进程）。旧版 `clock-base` 的 `Deadline` 改为可注入 `now` / `scheduleTimeout` / `cancelTimeout`，缺省 `Date.now` / 带 `unref` 的 `setTimeout`。
   - 新增 `TUI/src/app/adapter/herdr-state.ts`：`BlockTracker`、`COMPACTING_MESSAGE`、`desiredState`（`blocked > working > idle`；压缩与 agent 活跃同为 working 输入，仅压缩触发时带 `compacting context`）。
   - 新增 `TUI/tests/herdr-client.test.ts`（20 例）与 `herdr-state.test.ts`（14 例）。
3. 上报器：
   - 新增 `TUI/src/app/adapter/herdr-status.ts`：`createHerdrStatusReporter`。握手未启用返回空转对象（不订阅、不排期、不挂 exit 监听、不连 socket）；配置归一（`source` / `agent` / `attemptTimeoutMs` / `refreshIntervalMs`，非法值告警一次回退）；默认根代理读取走 `ctx.agents.roots()`（rc.1 兼容）或 `list()` 按 rc.4 `origin` / `delegationDepth` 过滤（排除子代理，含 `side` / `rewind`）；启动同步、`onAgentStatus`、`onSessionEvent`（turn blocked / turn start / 当前根会话压缩）、`onActiveSession`（切换即时同步与陈旧状态清理）、`trackBlocked`、周期补发（`unref`，`0` 关闭）、进程 `exit` 同步 `releaseSync`、`dispose` 幂等（移除 exit 监听、停补发、未退出时异步 `release`；`exiting` 标记避免重复）。
   - 新增 `TUI/tests/herdr-status.test.ts`（78 例）：握手空转、配置归一告警、启动同步与默认根读取（rc.4 根过滤）、`agent/status` 投影、`trackBlocked`（含并发来源 / 拒绝 / 同步抛错）、turn 阻塞与压缩（含失败 / 并发 / 子会话过滤 / 重复 start / 未配对 end）、活跃会话切换与陈旧状态修复（即时 session / 清阻塞与压缩 / 旧事件不改回）、周期补发、dispose 与 exit 释放。
4. TUI 接线：
   - `TUI/src/main.ts`：`TuiPluginConfig` 增 `herdr?: TuiHerdrConfig`；`AssembleOptions` 增 `env` 测试注入；`assemble` 在 App 建成后创建上报器（`warn` 经 `warnOnce` 按消息去重；`activeSessionId: () => app.state.activeSessionId`；初始会话调一次 `onActiveSession`；App 的 `onSessionChange` 转交后续切换），`session/event` 与 `agent/status` 在现有订阅里转发给上报器，`approval/request` / `user-questions/request` 在原 TUI 应答者调用外包 `trackBlocked`，`dispose` 在解绑事件后调用上报器 `dispose()`（补上退出钩子路径）。
   - `TUI/src/app/index.ts`：`AppDependencies` 增可选 `onSessionChange?: (sessionId: string | null) => void`；`dispatch` 在 `activeSessionId` 变化块末尾安全调用（旁路回调异常不影响界面与切换）。
   - 新增 `TUI/tests/main-herdr.test.ts`（7 例，真实临时 unix socket 服务端）：启动同步、配置覆盖、审批 / 提问阻塞桥、turn / 压缩事件、`dispose` release 与释放后不再上报、会话切换回调即时上报且旧会话迟到事件不改回、未握手空转。
   - 既有 `main-assemble.test.ts` / `main-continue.test.ts` / `startup-model-apply.test.ts` 顶部清空 `HERDR_*`，避免在 herdr 面板内跑测时外发真实状态；`e2e/harness.ts` 的 `runTui` 子进程同样清空 `HERDR_ENV` / `HERDR_SOCKET_PATH` / `HERDR_PANE_ID`。
5. 文档：`TUI/README.md` 新增「herdr 面板状态显示（旧版 herdr-integration）」一节（握手、能力、配置、边界）并补配置与目录说明；`TUI/docs/DESIGN.md` §2 / §6 / §7 同步；`docs/PACKAGES.md` TUI adapter 描述同步；`profiles/example/cordis.patch.yml` 补注释示例与迁移注记；根 `README.md` / `README.zh.md` TUI 行同步。
6. 2026-12-23 真机协议探针（构建产物，经当前 `HERDR_PANE_ID=w18X:p1`，herdr 0.9.5 / protocol 22）：`reportSession` + `reportState("working")` 后 `herdr api snapshot` 显示本 pane `agent_status: "working"`；`"blocked"` → `"blocked"`；`"idle"` → `"done"`（herdr 对 idle 的展示归一）；`release()` 后 `agent_status: "unknown"` 且本 pane 从 `agents` 列表消失。探针脚本 `tmp/verify-herdr-status.mjs` 收尾已删除。
7. 2026-12-23 独立只读审计（子代理 `reviewer`）报 0 阻断、2 重要、4 建议：重要 1「根代理按 `parentSession` 过滤漏跟踪 rewind / side」与重要 2「`/session` / `/new` 切换不即时上报会话、压缩事件可能被旧会话 id 过滤」已按决策 7 / 8 修复并补用例（`herdr-status.test.ts` 增 15 例、`main-herdr.test.ts` 增 1 例）；建议 1（配置校验口径差异）保留并在偏差 2 说明；建议 2（`c-boundary` prepend 观察者差异，当前 21 包无默认 approval 级 judge）记为已知边界；建议 3（exit / apply 钩子与 win32 覆盖）由 `herdr-status` 退出用例、真机探针与审计子进程复核覆盖，win32 分支仍为环境限制；建议 4（注释 / 文档同步）已修正。

## 偏差

1. 旧版附带的 `scripts/verify-herdr.mjs` 未移植：协议与释放链路由单测（临时 socket 服务端 + 真实子进程）与本次真机探针覆盖；脚本属开发期辅助物，不属 TUI 包契约。
2. 配置校验比旧版严格：旧版对 `source` / `agent` / 超时 / 周期只做 `??` 回退、不校验值；现按 TUI 配置口径在握手启用时对非法值（空串、`herdr:` 前缀、非有限 / 非正数）告警一次并回退缺省；合法值行为不变。
3. `dispose` 后 `publish` 不再发送、`onExit` 具幂等保护；旧版 `dispose` 后在途 `trackBlocked` 的 `finally` 可能再发一次状态。新行为与「dispose 后事件不再上报」一致，不影响正常路径。
4. 旧版依赖 `clock-base` 定时器统一面；新代 TUI 无跨包 / 第三方运行时依赖，改用可注入时钟与 `setTimeout` / `setInterval`（带 `unref`）。
5. `turn/end{blocked}` 与 `turn/start` 沿用旧版口径不按会话过滤，只对压缩按当前根会话过滤；会话切换时 `onActiveSession` 会清一次 turn-blocked，旧会话或子代理迟到的 turn 事件仍可能影响计数（写入 `TUI/docs/DESIGN.md` §7 第 9 条）；无新增回归。
6. 未由本任务执行真实 `~/.dsh/profiles/fff` 同步与重启（按 `AGENTS.md` 由用户决定）：2026-12-23 用户重启后确认 herdr 面板状态显示可见，人工确认通过；本次同时以真机协议探针与 TUI 全量用例（含真实 socket 装配与会话切换回调用例）验证。
7. herdr 0.9.2 新增的 `resume_argv` / `pane.report_metadata` / `pane.clear_agent_authority` 未接入（旧版未用，见「明确不做」）；win32 命名管道分支按旧版保留，本机 Linux 未实测。

## 测试与证据

1. 机械验收（2026-12-23，最终改动后）：
   - `pnpm run check`：21 包通过（20 包 CACHE，`TUI 2258 ms` OK）。
   - `pnpm run build`：21 包通过（20 包 CACHE，`TUI 2833 ms` OK）。
   - `TEST_CACHE=0 pnpm run test`：21 包全过，合计 `pass 3098 / fail 0`（TUI 1502 / 9621 ms；其余 20 包 1596）；修订前单独跑过 `TEST_CACHE=0 pnpm run test:tui`：`tests 1486 / pass 1486 / fail 0`（8.3s）。
   - `pnpm run check:docs:strict`：`✓ check:docs 通过: 97 篇现行 Markdown / 720 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
   - `git diff --check`：通过；改动文件已跑 `format`（`profiles/example/cordis.patch.yml` 按仓库约定不格式化，手工核对注释）。
2. 新增用例：`herdr-client` 20 + `herdr-state` 14 + `herdr-status` 78 + `main-herdr` 7 = 119 例；既有装配 3 文件 42 例在带 `HERDR_*` 的当前会话环境下通过（env 隔离生效，未外发真实状态）。
3. 真机协议探针（原始输出摘要，见实现记录第 6 条）：
   - `working`: `pane_agent_status: "working"`，`agents` 含 `{"agent":"dsh","agent_status":"working","pane_id":"w18X:p1"}`；
   - `blocked`: `pane_agent_status: "blocked"`，`agent_status: "blocked"`；
   - `idle`: `pane_agent_status: "done"`（herdr 侧归一）；
   - `released`: `pane_agent_status: "unknown"`，本 pane 从 `agents` 列表消失（另一 pane 的 `codex` 不受影响）。
4. 独立只读审计：0 阻断；2 项重要已修复（见实现记录 7 与决策 7 / 8）；4 项建议中 2 项已处理、2 项记为已知边界 / 口径说明。
5. 人工验收：2026-12-23 用户重启后确认 herdr 面板状态显示可见（旧版 herdr-integration 展示恢复）。

## 收尾

1. 回写文档：`TUI/README.md`、`TUI/docs/DESIGN.md`、`docs/PACKAGES.md`、根 `README.md` / `README.zh.md`、`profiles/example/cordis.patch.yml` 注释；改动文件已 `format`。
2. 清理临时物：`tmp/old-herdr-integration/`、`tmp/herdr-schema-0.9.5.json`、`tmp/verify-herdr-status.mjs` 已删除；`/tmp/tui-herdr-*` 与 `/tmp/herdr-test-*` 测试残留无。
3. 关闭任务：`docs/BACKLOG.md` 条目完成并清理，基线 / §1 历史注记同步；本文件移入 `docs/archived/`；`docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 补第 107 条并更新范围到第 61–126 行。
4. 提交：本次提交 `feat(tui): 恢复旧版 herdr 面板状态上报`（代码 + 测试 + 文档 + 收尾），不 push。

遗留风险：`turn/end{blocked}` / `turn/start` 沿用旧版不按会话过滤；审批观察弱于旧版 prepend 观察者（当前 21 包无默认 approval 级 judge）；win32 命名管道分支未实测。
