# c-push 注入载荷修复与旧会话日志修复（接取条目：`docs/BACKLOG.md`「c-push：注入用纯字符串调宿主 `followup`，回合起手即崩、并把会话日志写成不可加载」）

状态：完成　　开启：2026-12-12　　关闭：2026-12-12
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. c-push 的推进注入改成宿主认的结构型用户消息，不再产生「回合起手抛 `reading 'kind'`」与「日志不合 v4 格式」两类后果。
2. `turn/end` 的 `reason.kind === "error"` 时不再注入推进消息，去掉错误回合的自我循环。
3. 修掉已损坏会话 `tui-mxkgc1lj-bbtwyzri` 里的 7 条非法 `agent/inbox/spliced` 载荷，使该会话重新可加载（用户数据，先备份后替换）。

## 调研

来源：官方包源码（本机 `@deepseek-ai/dsh@0.2.2-rc.5`）、会话日志实测、本仓既有实现。

1. 会话日志实测（`~/.dsh/sessions/--home-guochang-Projects-dsh-toolset--/tui-mxkgc1lj-bbtwyzri/session.v4.jsonl.zstd`）：965 条记录 JSON 全合法、zstd 完整；6 个回合在 `turn/start` 之后**没有 `step/start`** 就 `turn/end` 记 `error: Cannot read properties of undefined (reading 'kind')`；每次崩塌之前都有一条 `agent/inbox/spliced { target: "next-turn", inserted: ["继续当前任务：查询并完成正在进行的任务"] }`，随后同一队列 `removedCount: 1` 把队首那条认领掉。
2. 宿主消费路径：`ReactLoopInbox.claim`（`dsh-agent-loop/lib/index.js:100-109`）把入队项原样交给回合，`step()` 首步读 `message.source.kind === "runtime-context"`（同文件 `:873`）——纯字符串没有 `source`，抛出的正是实测错误。
3. 宿主契约：`Agent.followup(message: UserMessage)`（`dsh-agent/lib/types/runtime-types.d.ts:220`）；`UserMessage` 需带唯一 `id`（`dsh-session/lib/index.js:1244` 的 identified 校验）与 `source.kind`（同文件 `:1246-1248`）。
4. 日志格式校验：v4 解码时 `assertV4MessageSources` → `mapEventMessages` 要求 `agent/inbox/spliced.inserted` 每项是消息对象（`dsh-session-format-v3-to-v4/lib/index.js:38-39`），非对象即整份日志判损坏（`SessionPersistenceCorruptionError … SessionFormatError: agent/inbox/spliced requires message objects`）。
5. 加载失败已在隔离副本上复现：`DSH_HOME` 指向项目内临时目录、只挂 `dsh-base` + `@dsh-toolset/tui`，调宿主 `agents.resume({ resumeSessionId })`，得到上述 `SessionPersistenceCorruptionError`；同一探测下文件完整性、JSON 合法性均通过，故不是文件损坏。
6. 影响面：全机 31 个会话归档只有该会话含非法条目（7 条，均为 c-push 注入），其余 30 个干净；本仓其他投递方 `c-guide/src/deliver.ts:176-183` 已构造结构型消息（`source.kind = c-guide:<规则id>`），只有 c-push 违规。
7. 漏测原因：`c-push/tests/fake-host.ts:91` 的假 agent 照抄了 `followup(text: string)`，用例断言的是「正文逐字透传」，契约错误因此不可见。

## 决策

1. 注入载荷形状
   - a 保持纯字符串（现状）：宿主契约不符，已证会造成回合崩与日志损坏 → 不取。
   - b 在 c-push 内构造结构型消息，`source.kind` 写 `c-push`（对齐 c-guide 的 `c-guide:<规则id>` 写法）→ **选定 b**：与宿主契约一致，来源可辨；导出一个纯函数便于用例直接断言形状。
   - c 复用 c-guide 的 `buildMessage`：c-push 不依赖 c-guide（PLAN 第 2 节边界），引入跨包依赖不划算 → 不取。
2. 错误回合防循环的判定位置
   - a 放进 `cycle.ts`：cycle 拿不到事件实参，需要新增入参，扩大改动面 → 不取。
   - b 放进 `turn.ts` 的 `turn/end` 订阅处，读 `event.data.reason.kind`，`error` 时告警一次并跳过 → **选定 b**：事件形状只在这一处分派，与 `session.ts` 的结构读取边界一致。
   - c 放进 `inject.ts`：注入层不知道回合原因，无法判 → 不取。
3. 旧会话日志修法
   - a 删除 7 条非法记录：会造成 `seq` 断裂与后续 splice 语义错位，且 v4 校验按 seq 连续 → 不取。
   - b 就地改写这 7 条 `inserted` 元素为结构型消息（`id` 新生成、`content` 保留原文、`source.kind = c-push`），其余记录逐字保留 → **选定 b**。
   - c 放弃该会话：用户明确要修（「1+2+3」含 2） → 不取。
4. 修完是否清投影缓存
   - a 不清：`~/.dsh/storages/session_projcache/sessions/<id>.json` 可能按旧文件指纹命中，读到旧内容 → 不取。
   - b 删除该会话的单项缓存，让宿主重建 → **选定 b**：缓存是派生数据，删一项即可重建，风险最低。

## 规划

任务拆分（按序执行；1 与 2 同一批，3 可并行，4 收尾）：

1. 代码：`c-push/src/inject.ts` 增 `OutgoingMessage` / `PUSH_SOURCE_KIND` / `buildPushMessage`，`AgentLike.followup` 改收消息对象，`injectText` 改交 `buildPushMessage(text)`。
2. 代码：`c-push/src/turn.ts` 读 `turn/end` 的 `reason.kind`，`error` 时告警一次并跳过本轮推进。
3. 用例：`c-push/tests/fake-host.ts` 的 `FakeAgent` 改收消息对象（`messages` 保留原文，`texts` 由消息内容派生，旧断言不动）、`turnEnd` 支持自定义 `data`（供 error 用例）；`c-push/tests/inject.test.ts` 补消息形状断言；`c-push/tests/turn.test.ts` 补「error 回合不注入」用例。
4. 文档：`c-push/PLAN.md` 第 2 节「注入实现」第 1 条与「两个触发时机」、第 6 节验收口径；`c-push/TASKS.md` 任务 5 / 7 行；`c-push/README.md` 行为段。
5. 用户数据：备份原日志到项目 `tmp/`，在副本上加隔离 `DSH_HOME` 复跑 `agents.resume` 验证可加载，替换真文件，删该项投影缓存，再验证一次。
6. 门禁：`pnpm -C c-push run test`、`pnpm run check`、`pnpm run build`、`pnpm run test`，文档改动后 `pnpm run check:docs`。

计划改动文件清单：

1. `c-push/src/inject.ts`
2. `c-push/src/turn.ts`
3. `c-push/tests/fake-host.ts`
4. `c-push/tests/inject.test.ts`
5. `c-push/tests/turn.test.ts`
6. `c-push/PLAN.md`
7. `c-push/TASKS.md`
8. `c-push/README.md`
9. `docs/BACKLOG.md`
10. 本追踪文档
11. 用户数据（清单外，用户已批准）：`~/.dsh/sessions/--home-guochang-Projects-dsh-toolset--/tui-mxkgc1lj-bbtwyzri/session.v4.jsonl.zstd`、`~/.dsh/storages/session_projcache/sessions/tui-mxkgc1lj-bbtwyzri.json`

明确不做：

1. 不改宿主包与宿主契约文档（`docs/host/` 只读参考）。
2. 不改 c-guide 与其他包的投递实现（已核对合规）。
3. 不改 c-push 的其他行为（判定链、定时、命令、状态机）。
4. 不把 `turn/end` 的其他 `reason.kind`（`aborted` / `interrupted` / `blocked` 等）纳入跳过范围——本次只按用户批准的范围处理 `error`；其余留作后续观察。
5. 不重冻冻结基线、不动 `STATUS.md`。

## 实现记录

1. 2026-12-12 22:07 `c-push/src/inject.ts`：新增 `PUSH_SOURCE_KIND`、`OutgoingMessage`、`buildPushMessage(text)`；`AgentLike.followup` 改收 `OutgoingMessage`；`injectText` 改为 `agent.followup(buildPushMessage(text))`；文件头补载荷形状说明与事故背景。
2. 2026-12-12 22:07 `c-push/src/turn.ts`：新增 `turnEndReasonOf(args)`（结构面读 `event.data.reason.kind`）；`subscribeTurnEnd` 在 `reason.kind === "error"` 时 `warnOnce("turn-end-error", …)` 并跳过本轮推进。
3. 2026-12-12 22:08 用例：`c-push/tests/fake-host.ts` 的 `FakeAgent` 改存 `messages`（`texts` 由 `text` 块派生，旧断言不动）、`followup(message)` 收对象；`turnEnd(session?, data?)` 支持自定义事件载荷。`c-push/tests/inject.test.ts` 新增 2 例（载荷形状、消息 id 唯一）；`c-push/tests/turn.test.ts` 新增 1 例（错误回合不推进、正常回合照常推进）。用例 69 → 72。
4. 2026-12-12 22:08 文档：`c-push/PLAN.md`（第 2 节「两个触发时机」第 1 条、注入实现第 1 条、第 6 节验收口径第 1、5、6 条与后续编号、第 8 节偏差 10）、`c-push/TASKS.md`（任务 5 / 7 行与结论列）、`c-push/README.md`（口径第 7 条改写、新增第 8 条）。
5. 2026-12-12 22:09 门禁：`format` 改动文件；`pnpm -C c-push run test`（72 例全过）、`pnpm run check`、`pnpm run build`、`pnpm run test`（21 包全绿，TUI 1161）、`pnpm run check:docs`（错误 0 / 警告 0）。
6. 2026-12-12 22:10 旧会话日志：原文件备份到 `tmp/tui-mxkgc1lj-bbtwyzri.session.v4.jsonl.zstd.broken.bak`（sha256 `cf8f9e28…`）；先整文件重压一版，宿主解码报 `corrupt Zstandard session log: first frame is not exactly one header line`（该日志是 485 个 zstd 帧，首帧只装 header 行）→ 改为逐帧改压：只重压含非法 `inserted` 的 7 帧，其余 478 帧原样保留，帧数与首帧结构不变（脚本 `tmp/repair-session-zstd.mjs`），产物 `tmp/repaired-v2.session.v4.jsonl.zstd`（485 帧、965 行、`zstd -t` 通过）。
7. 2026-12-12 22:11 副本验证：把修复版放进隔离 `DSH_HOME`（`tmp/dshhome`，profile 只挂 `dsh-base` + `@dsh-toolset/tui`）调宿主 `agents.resume`，输出 `RESUME OK session: tui-mxkgc1lj-bbtwyzri`；同一探测在修复前报 `SessionPersistenceCorruptionError … SessionFormatError: agent/inbox/spliced requires message objects`。
8. 2026-12-12 22:12 首次落盘被拒：`install … ~/.dsh/sessions/…/session.v4.jsonl.zstd` 报沙箱只读（工作区外），按审批升级为 `danger-full-access` 时用户拒绝，真文件未动（sha256 仍为 `cf8f9e28…`，与备份一致）。
9. 2026-12-12 22:29 用户指示「分批提交，然后继续修复」：先按模块分三批提交（`9289f27e` c-flow、`8f666189` TUI、`8dfdd6b3` c-push），再重试落盘。
10. 2026-12-12 22:30 落盘完成（用户放行审批）：`install -m 600 tmp/repaired-v2.session.v4.jsonl.zstd` 覆盖真文件，真文件 sha256 = `13f24b97…`（与修复版一致），`zstd -t` 通过；`rm -f ~/.dsh/storages/session_projcache/sessions/tui-mxkgc1lj-bbtwyzri.json` 清掉该项投影缓存。
11. 2026-12-12 22:31 落盘后复验：把**真文件**复制到隔离 `DSH_HOME` 的同一路径再调 `agents.resume`，输出 `RESUME OK tui-mxkgc1lj-bbtwyzri tui-mxkgc1lj-bbtwyzri`。

## 偏差

1. 旧会话日志落盘曾一次被拒（2026-12-12 22:12）：写入路径在会话工作区之外（`~/.dsh/sessions/…`），沙箱以只读拒绝，审批升级被用户拒绝；当日 22:30 用户放行后完成落盘与复验，偏差已消除，真文件 sha256 = `13f24b97…`。
2. 修法比决策 3 多一步：决策 3 定「就地改写 7 条 `inserted` 元素」，实现时发现整文件重压会丢掉宿主要求的「首帧只装 header 行」帧结构（宿主解码报错见实现记录第 6 条），故改为逐帧改压、只重压含非法条目的帧。语义与决策 3 一致，压缩产物结构按宿主既有形态对齐。
3. 用例基线订正：PLAN 第 8 节偏差 7 记的「63 例」是初版数字，本次改动前实测 69 例、改动后 72 例（本次 +3）。

## 测试与证据

1. `pnpm -C c-push run test` → `tests 72 / pass 72 / fail 0`（新增 3 例：载荷形状、消息 id 唯一、错误回合不推进）。
2. `pnpm -C c-push run check` → 退出码 0（`tsc --noEmit` 无输出）。
3. `pnpm -C c-push run build` → 退出码 0。
4. `pnpm run check` → 21 包 `OK`，退出码 0。
5. `pnpm run build` → 21 包 `OK`，退出码 0。
6. `pnpm run test` → 21 包 `fail 0`（c-push `pass 72`、c-flow `pass 170`、TUI `pass 1161`），退出码 0。
7. `pnpm run check:docs` → `✓ check:docs 通过: 97 篇现行 Markdown / 656 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
8. 修复版日志：`zstd -t` 通过；485 帧（与原文件一致）；`zstd -dc | wc -l` = 965（与原文件一致）；非法 `inserted` 计数 0；宿主 `agents.resume` 副本验证 `RESUME OK session: tui-mxkgc1lj-bbtwyzri`。
9. 修复前对照：同一探测（隔离 `DSH_HOME` + 同一 profile）报 `SessionPersistenceCorruptionError: session "tui-mxkgc1lj-bbtwyzri": stored log is corrupt: SessionFormatError: agent/inbox/spliced requires message objects`。
10. 真文件落盘后：sha256 `13f24b97…` = 修复版，`zstd -t` 通过；投影缓存 `storages/session_projcache/sessions/tui-mxkgc1lj-bbtwyzri.json` 已删除（`ls | grep` 计数 0）；用真文件副本在同款隔离环境复验 `RESUME OK`。
11. 提交：`9289f27e`（c-flow）、`8f666189`（TUI）、`8dfdd6b3`（c-push，含本任务的条目与本追踪文档）。工作区在三次提交后对上述范围无残留。

## 收尾

1. 回写文档：本追踪文档、`docs/BACKLOG.md`（条目完成并清理）、`c-push/PLAN.md`、`c-push/TASKS.md`、`c-push/README.md`。
2. 归档：本文件从 `docs/implementation/` 移入 `docs/archived/`，关闭日期 2026-12-12。
3. 用户数据：真会话日志已替换（备份保留 `tmp/tui-mxkgc1lj-bbtwyzri.session.v4.jsonl.zstd.broken.bak`，sha256 `cf8f9e28…`）；回退方式是把该备份复制回 `~/.dsh/sessions/--home-guochang-Projects-dsh-toolset--/tui-mxkgc1lj-bbtwyzri/session.v4.jsonl.zstd`。
4. 临时文件：隔离 `DSH_HOME`、探测脚本、中间 jsonl、已部署的修复版副本与逐帧改压脚本均已删除；仅留上述备份供回退，用户确认会话可正常打开后可删。
5. 遗留：真机侧的最终确认（用户重启 TUI 用 `-c` 或 `/session` 打开 `tui-mxkgc1lj-bbtwyzri`）由用户执行；若出现新问题，按新任务另开 BACKLOG 条目，不在本文件之后追加提交。
