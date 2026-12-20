# 真宿主验证结果回写与 c-flow 缺陷登记（接取条目：`docs/BACKLOG.md`「文档：回写 2026-12-20 真宿主验证结果并登记 c-flow 缺陷」；新登记：`docs/BACKLOG.md`「c-flow：执行后端非正常结束被按成功继续」）

状态：关闭　　开启：2026-12-20　　关闭：2026-12-20
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 将 2026-12-20 隔离真宿主验证（6 项验证 + TUI 界面复测）的结果回写现行文档：`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/host/HOST-PACKAGES.md`、6 个包 `TASKS.md`、完成索引、`docs/BACKLOG.md` 基线与历史。
2. 按用户指示在 `docs/BACKLOG.md` §1 登记 c-flow 缺陷（仅登记，不修代码）。
3. 对 side/rewind 与 logger 两个观察项，只在对话中向用户解释并记入本追踪文档的遗留项，不登记 BACKLOG、不改代码。

## 调研 （来源：2026-12-20 隔离真宿主验证 / 本仓与宿主 rc.4 源码只读核对）

### 1. 验证结果

环境：隔离临时 `DSH_HOME` + `profile-boot` 真宿主 + 真实模型 `tg/ds41f`（本机网关 `127.0.0.1:8787`）；真实 `fff` 配置未改、未重启真实宿主；验证阶段临时目录、探针进程与 Redis DB 11–15 已于 2026-12-20 清理。

1. c-flow 正常路径：subagent 后端 + 语义验收 25/25 断言通过；workflow 后端（含 `agent()` 子级）+ 机械验收 27/27 通过；均真实拉起并等待结束，节点 `done`、阶段记录 / 变更日志 / c-memory SQLite 落盘，c-push 门闸等待与整树完成零收尾回合通过。
2. c-flow 失败路径（缺陷，已复现两次，探针退出码 1，主代理复核）：workflow 脚本抛错时宿主 `workflow/end` 为 `stopReason=error`，c-flow 仍按成功执行机械验收，把 `root/a1` 置 `done`、阶段记录 `passed`、验收命令照跑且未 `cPush.pause()`；按 `c-flow/DESIGN.md:20,215` 与 `c-flow/PLAN.md:200` 应为 `failed` 并停住。定位：`c-flow/src/executor.ts:170-171` 未检查 `outcome.stopReason`；`c-flow/src/hosts.ts:238-267` 未读取 `WorkflowResult.value`，`:275-291` 读 `diagnostic` 而未读 workflow 宿主失败说明所在的 `error`。同源：`c-flow/src/executor.ts:128-129` 的 subagent 后端也未检查 `stopReason` / `diagnostic`（未单独实测）。
3. c-push：7 场景 94/94 断言通过；回合末默认推进消息（`source.kind=c-push`，正文逐字「继续当前任务：查询并完成正在进行的任务」）注入且 `/push off` 停住；非终态注入一次并起推进回合（门闸等 2s 慢后端后约 2022ms 判定）；整树完成、executor `exit 3` failed、异常叶子 blocked、用户回合触发整树完成均在当回合 pause，终态判定回调 0 次，无收尾 c-push 消息、无额外回合，观测门闸确认 `automatic→paused`；`/heartbeat on 2` 真实命令路径约 2023ms 注入并发起新回合，回合活跃中 `/heartbeat on 1` 定时到点 14 次均不调用判定、不注入。
4. c-constrain 与 c-boundary 执行后送审：c-constrain 13/13（临时登记禁用探针工具，被拦 `isError=true`、固定提示逐字一致、工具体未执行；名单外与注销后放行）；c-boundary post-execute `review` 14/14（按拦下处理，`isError=true`、原因进 `error.message`；告警恰一次，文案 `[c-boundary] warn: 判别者 c-verify:post-review 在执行后返回送审, 已按拦下处理（执行后无审批通道）`；二次调用不重复告警，注销后放行）。
5. c-boundary 审批时否决与 signal 取消：33/33；真实 `ApprovalService`（手动 `turn/start` 构造 open turn）与真实 `c_run` ask 路径均回 `rejected`、不调 `next`，审计对 `approval/asked` + `approval/decided{rejected}` 一致；已中断 signal 与判定期间中断均回 `cancelled`，观察者 / 判别者 / next 均 0。覆盖边界：open turn 为手动 `turn/start` 而非完整模型回合；已中断 signal 首查经真实 `ctx.waterfall("approval/request", …)` 投递（真实 `ApprovalService` 会先短路）；未覆盖真实 UI 应答者与真实模型回合。
6. c-cascade 18 事件：18/18 全部经真实宿主操作触发（`agents.create` / dispose、真实回合、工具调用、`/compact`、`c_run` ask 审批、`agentTeams.setEnabled` 触发 `developer/message` 等），订阅命中与 raw 旁路逐项相等，hook 返回值被宿主采用，无告警。
7. origin: side / rewind：76/76 断言。sidechat 为官方 opt-in Web 实验包 `@deepseek-ai/dsh-client-ui-sidechat@0.3.0-rc.4`；临时 Web profile 真启用后 `ctx.sidechat.fork` 产出 `origin=side`、`parentSession=root`、`isSeeded=true`、标题「侧会话」，来源写 `plugin:client-ui-sidechat/forked`；真 TUI `-c` 可恢复该真实侧会话。`client-ui-rewind` 在 rc.4 已移除（无新生产者；`origin: "rewind"` 仍被宿主识别），只对旧日志 / `SessionData.fork` API 构造验证。TUI 历史与 `-c` 均不读 `origin`、不排除 side/rewind（subagent 也进列表）；c-flow / c-push 把 side/rewind 当非子代理 / 根候选（side 回合可抢占 c-flow 根会话，`c-push.findRootSession` 可认 side）；c-channel 同口径当顶层会话，多顶层时告警 `multiple-roots` 并取创建最早者。
8. TUI 界面复测（`99cf8f98`，临时 `new-gen-batch7` profile PTY）：首帧正常；`c_tool_query` 揭示后 `c_log(source=notice)` 经 live 会话回 `ok:true`（新会话 `count=0`「无 notice 记录」）；模型回复正常；`/session` 打开「历史会话 [当前目录]（1/1）」，当前 live 会话行带 `[当前] [不可续]`（120 列下显示为 `[当]`）。说明：新会话无真实 notice 记录；真实 notice 原文解析已由前次真宿主探针覆盖。

### 2. side / rewind 宿主口径与现状

1. 宿主 rc.4 定义 `SessionOrigin = 'subagent' | 'side' | 'rewind'`（`packages/core/session/src/types.ts:124-154`）：`side` 是侧边对话，左侧栏不列出（`packages/experimental/client-ui-sidechat/README.zh.md`；`packages/api/session-controller/src/list.ts:181-184` 把 `subagent` 与 `side` 从会话检索结果中排除）；`rewind` 是撤回后的替代会话，宿主明确「a rewind child is listed and used like an ordinary Session」（`types.ts:128-130`），且 `client-ui-rewind` 已在 rc.4 移除（移除指南见 `docs/upgrade-guide/v0.3.0-alpha.1/client-ui-rewind-removed/guide.zh.md`）。
2. 本仓不读 `origin` 的位置：TUI `listSessionRecords`（`TUI/src/app/adapter/session-records.ts:104-175`）与 `-c` 的 `recentSessionIdFromQuery`（`TUI/src/main.ts:687-719`）只按 cwd / persisted / 非 live / 编辑时间选择；c-flow（`c-flow/src/hosts.ts:123-131`、`engine.ts:796-816`）、c-push（`c-push/src/session.ts:35-43,72-93`、`inject.ts:166-191`）、c-channel（`c-channel/src/session.ts:22-30`）只排除 `subagent` / `delegationDepth > 0`。
3. 待裁定：是否把 `side` 排除出 TUI 历史 / `-c` 与 c-flow / c-push / c-channel 的根会话候选；`rewind` 按宿主口径属普通会话，是否仅做展示标记。当前 TUI profile 未挂载 sidechat（Web 界面插件，本次仅 Web profile 真启用）；风险主要在 Web profile 同挂 c-flow / c-push / c-channel，或共享会话目录里已存在 side 会话。

### 3. logger 观察

1. Cordis rc.4 的 `ctx.logger` 是 `LoggerService` 函数对象：既可调用 `ctx.logger(scope)` 取具名 logger，也带 `.warn` / `.info` / `.error` / `.debug` 方法（`vendor/cordis/src/logger.ts:180-190,256-260`）。
2. `c-boundary/src/index.ts:92-113` 与 `c-constrain/src/index.ts:101-122` 的 `makeWarn` 只在 `typeof logger === "object"` 时读 `.warn`；真宿主 `ctx.logger` 为函数，故始终回退 `process.stderr.write`。`c-boundary/src/host.ts:50` 的 `logger?: { warn? }` 类型同样按对象形态声明。
3. 同口径还出现在 `c-run/src/faces.ts:41-55` 与 `c-tool/src/diagnostics.ts:80-89`；`c-flow` / `c-push` / `c-channel` / `c-group` / `c-spawn` / `c-sync` / TUI 按函数形态调用 `ctx.logger(scope).info/warn`。
4. 影响：规则判定与拦截行为正常，只影响告警通道（绕过宿主 logger exporter，固定写 stderr）；单测使用对象 logger 假面，故未暴露。待用户裁定是否登记或修复。

## 决策

1. c-flow 缺陷处理：**仅登记，不修代码**；登记为 P1，写明 workflow 已复现路径与 subagent 同源风险（未单独实测）；修复留待用户另行指示。
2. 验证回写范围：**按现行文档回写事实**——`HOST-UPGRADE`（§3.2 第 10/13 行、§3.3 新增第 6 条、§5.2 状态、§5.3 第 18 行与新增第 22 行、§8 第 4/6 项）、`HOST-PACKAGES:1124`、6 个包 `TASKS.md`、完成索引第 101 条、`docs/BACKLOG.md` 基线 / 历史 / §1；历史归档追踪文档不改。
3. side/rewind 与 logger：**本轮只记录事实与待裁定，不登记 BACKLOG、不改代码、不改设计文档口径**；等用户看解释后决定。
4. 本轮为文档回写任务，按标准流程建条目与本追踪文档；关闭时移除已完成的回写条目，仅保留 c-flow 缺陷条目。

## 规划

### 任务拆分

| 编号 | 任务             | 做法                                                                                                                                                                                      | 涉及文件                                                                                                                        | 验收                                                             |
| ---- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 1    | 登记 c-flow 缺陷 | 在 `docs/BACKLOG.md` §1 新增 P1 缺陷条目（现象 / 期望 / 来源），不写修复位置与验收；不改代码                                                                                              | `docs/BACKLOG.md`                                                                                                               | 条目在 §1，编号与标题稳定；修复前保持未完成                      |
| 2    | 回写升级记录     | 更新 `HOST-UPGRADE` 头部、§3.2 第 10/13 行、§3.3 第 6 条、§5.2 状态、§5.3 第 18 行与新增第 22 行、§8 第 4/6 项；更新 `HOST-PACKAGES:1124` 的 §1 状态句                                    | `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/host/HOST-PACKAGES.md`                                                            | 现行表述与本轮验证结论一致；无「待验证」旧句残留（待裁定项除外） |
| 3    | 回写各包 TASKS   | 更新 `c-flow/TASKS.md` 任务 15 与真机验证节；为 `c-push` / `c-boundary` / `c-constrain` / `c-cascade` 的「真机验证」节补 2026-12-20 追记；为 `c-channel/TASKS.md` 补 side/rewind 复核追记 | `c-flow/TASKS.md`、`c-push/TASKS.md`、`c-boundary/TASKS.md`、`c-constrain/TASKS.md`、`c-cascade/TASKS.md`、`c-channel/TASKS.md` | 各节记录结果与覆盖边界；不写历史归档文档改动                     |
| 4    | 收尾与验证       | 更新 `docs/BACKLOG.md` 基线 / 历史并移除回写条目；完成索引补第 101 条；追踪文档归档；跑 `format`、`check:docs:strict`、`git diff --check`；核对 `git status` 与临时物清理                 | `docs/BACKLOG.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`、本文件                                        | 文档检查通过；diff 仅含计划内文档；`tmp/` 为空                   |

### 计划改动文件清单

1. `docs/BACKLOG.md`
2. `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`
3. `docs/host/HOST-PACKAGES.md`
4. `c-flow/TASKS.md`
5. `c-push/TASKS.md`
6. `c-boundary/TASKS.md`
7. `c-constrain/TASKS.md`
8. `c-cascade/TASKS.md`
9. `c-channel/TASKS.md`
10. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`
11. `docs/archived/2026-12-20-verification-writeback-and-cflow-defect.md`（本文件；关闭时由 `docs/implementation/` 移入）

### 明确不做

1. 不修 c-flow 缺陷、不改任何代码或测试。
2. 不登记 side/rewind 与 logger，不改其行为、类型或设计文档。
3. 不碰真实 `~/.dsh` / `profiles/fff` / `fff-test`，不同步 profile、不重启真实宿主。
4. 不改历史归档追踪文档；不 commit / push（待用户确认）。
5. 不复跑本轮已完成且临时物已清理的隔离真宿主验证；文档改动只跑文档类检查。

## 实现记录

1. 2026-12-20：登记回写条目为〔进行中〕，新建本追踪文档并完成调研 / 决策 / 规划；按用户指示新增 c-flow 缺陷条目（`docs/BACKLOG.md` §1，P1）。
2. `docs/BACKLOG.md`：§1 新增 c-flow 缺陷条目与回写条目；基线补完成索引第 101 条与缺陷状态；历史补回写条目完成与 c-flow 缺陷保留，并更新完成索引行范围；关闭时移除回写条目。
3. `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`：头部注记、§3.2 第 10/13 行、§3.3 新增第 6 条、§5.2 状态行、§5.3 第 18 行与新增第 22 行、§8 第 4/6 项按本轮验证结果与缺陷更新；side/rewind 与 logger 记为待裁定观察。
4. `docs/host/HOST-PACKAGES.md:1124`：`§1 现无未完成条目` 改为 `§1 现有 c-flow workflow 失败归类缺陷 1 项` 并指向 `HOST-UPGRADE` §5.3 第 22 行。
5. 各包 `TASKS.md`：`c-flow` 任务 15 结论与真机验证节更新；`c-push` / `c-boundary` / `c-constrain` / `c-cascade` 真机验证节补 2026-12-20 追记；`c-channel` 后续追记补 side / rewind 复核。
6. 完成索引补第 101 条；本追踪文档关闭并归档到 `docs/archived/2026-12-20-verification-writeback-and-cflow-defect.md`。

## 偏差

1. 用户原话「更新文档」按 2026-12-20 报告中的待裁定项 ③ 理解为回写本轮验证结果的现行文档；实际改动文件与计划清单一致（10 个既有文档 + 本追踪文档）。
2. 回写条目在 §1 登记为〔进行中〕，关闭时按标准流程清理；最终 §1 仅保留 c-flow 缺陷 1 项。
3. c-flow 失败路径中「subagent 后端同源未检查 `stopReason` / `diagnostic`」仅按源码判断，未单独实测；条目与本文均已标注。
4. side / rewind 与 logger 未登记 BACKLOG、未改代码；仅在 `HOST-UPGRADE` §5.3 第 22 行、`c-channel/TASKS.md` 追记与本文记录事实与待裁定，等用户看解释后决定。
5. 未重跑本轮隔离真宿主验证（临时脚本、临时 `DSH_HOME`、Redis 键已清理）；本轮只跑文档类检查。

## 测试与证据

1. 本轮真宿主验证结果与覆盖边界见「调研」第 1 节（6 项验证 + TUI 界面复测；关键缺陷经两次复现，探针退出码 1，主代理复核）。
2. `format` 作用于本次改动的 11 个 Markdown 文件：首次运行按 mdformat 重排了 `c-flow/TASKS.md` 任务 15 所在表格与 `HOST-UPGRADE` / 本追踪文档的列填充；末次对全部 11 个文件再跑均为 `unchanged`，退出码 0。
3. `pnpm run check:docs:strict` → `✓ check:docs 通过: 97 篇现行 Markdown / 712 个 .ts, 规则 0 项, 错误 0 / 警告 0`，退出码 0。
4. `git diff --check` 退出码 0；`git status --short` 为计划内 10 个既有文档改动与 `docs/archived/2026-12-20-verification-writeback-and-cflow-defect.md` 新增（`docs/implementation/` 已删除），未提交。
5. 清理与隔离：`tmp/fmt-probe` 探测目录已删除、`tmp/` 为空；Redis DB 11–15 `DBSIZE` 均为 0；无残留探针进程；真实 `fff` 的配置 / `cordis.patch.yml` / `node_modules` 未动（目录 mtime 11:15:26 因运行中的真实 TUI 自动写 `tui-width-symbols.json`）；仓库代码未改、未提交。

## 收尾

1. 回写文档：`docs/BACKLOG.md`、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/host/HOST-PACKAGES.md`、`c-flow/TASKS.md`、`c-push/TASKS.md`、`c-boundary/TASKS.md`、`c-constrain/TASKS.md`、`c-cascade/TASKS.md`、`c-channel/TASKS.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 101 条。
2. 本追踪文档归档至 `docs/archived/2026-12-20-verification-writeback-and-cflow-defect.md`；`docs/implementation/` 空目录删除。
3. 遗留 / 待用户决定：
   - c-flow 执行后端失败归类缺陷（`docs/BACKLOG.md` §1，P1）待决定是否接取修复；建议同时补 workflow 失败用例与 subagent 失败路径。
   - side / rewind：是否把 `side` 排除出 TUI 历史 / `-c` 与 c-flow / c-push / c-channel 根会话候选；`rewind` 按宿主口径为普通会话。
   - logger：`c-boundary` / `c-constrain`（同口径还有 `c-run` / `c-tool`）是否改用宿主 `ctx.logger`。
   - 本轮未提交；待用户确认是否提交。
