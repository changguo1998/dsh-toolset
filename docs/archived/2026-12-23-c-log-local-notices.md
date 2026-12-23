# c_log 新增 tui / runtime 内存缓冲来源（接取条目：`docs/BACKLOG.md`「c_log 新增 tui / runtime 内存缓冲来源」）

状态：已关闭　　开启：2026-12-23　　关闭：2026-12-23
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. `c_log` 新增 `tui` 与 `runtime` 两个来源：`tui` 读 TUI 本地提示（操作回执、`/help`、配置告警等 `#notice` / `#noticeLines`），`runtime` 读运行期 stderr 桥接的宿主或插件外部日志行；两者与现有 `shell`、`notice` 并列且相互区分。
2. 两类内容只进内存缓冲，不落盘、不写 `shell.log`；重启即清空，空结果注明“仅当前进程”；沿用 `limit` / `since`。
3. 规划阶段只登记条目并建追踪文档（用户 2026-12-23 指示）；同日用户指令建 c-flow 树并继续任务后进入实现。

## 调研 （来源：源码 / 实测）

1. 现状链路：`TUI/src/app/index.ts:1970` 的运行期 stderr 桥把完整行交 `#notice(line, tone)`；`#notice`（`TUI/src/app/index.ts:1564`）与 `#noticeLines`（`TUI/src/app/index.ts:1580`）只写状态层与会话区，不落盘、不写会话事件。回合区开头的 hmr 报错即经此路径显示。
2. `c_log` 当前两来源：`TUI/src/app/adapter/c-log.ts:17` 的 `CLOG_SOURCES = ["shell", "notice"]`；`shell` 读会话目录 `shell.log`（含 `.1` 轮转副本），`notice` 经宿主读取面抽 `source.form='notice'` 的事件（`TUI/src/app/adapter/c-log.ts:221` 的 `parseNoticeEvents`）。工具 schema 与说明在 `TUI/src/app/adapter/c-log-tool.ts:47-68`，执行分派在 `TUI/src/app/adapter/c-log-tool.ts:173`，登记在 `TUI/src/main.ts:528`；App 创建在 `TUI/src/main.ts:372`，两处当前没有共享缓冲实例。
3. 实测（2026-12-23 重启后的 hmr 报错）：报错只出现在回合区开头；`c_log` 查 `notice` 与 `shell` 均 0 条（当前会话无 `source.form='notice'` 事件，会话目录无 `shell.log`）；`~/.dsh/logs` 无本次启动日志。回合区里的本地提示与外部日志行不在会话事件中，故 `c_log` 读不到。
4. 既有约定：`c_log` 参数只有来源 / 条数 / 起始时间三项（`IMPLEMENTATION.md` 5.21）；回执为 `{ ok, source, sessionId, count, text, error }`；`shell.log` 为 `$` 模式专用（1 MiB 轮转）；stderr 桥的 `externalLogTone` 已给出 `log` / `warn` / `error` 分级；TUI 本地提示有 `#notice` 与 `#noticeLines` 两条入口。
5. 相关测试与文档：`TUI/tests/c-log.test.ts`（来源、schema、执行与登记）、`TUI/tests/stderr-bridge.test.ts`（桥的按行交付 / 回调 / 还原）；`TUI/README.md:371-381` 的 `c_log` 说明、`TUI/docs/DESIGN.md:58-62,88` 的 4.1 节与口径条目。

## 决策 （决策项 = 数字、选项 = abcd；用户 2026-12-23 选定）

1. 落点与读取方式：
   - a 新增会话目录日志文件 + `c_log` 新来源；
   - b 并入 `shell.log`，沿用 `source=shell`；
   - c 写入宿主 notice 事件，沿用 `source=notice`；
   - d 选定：**不落盘，`c_log` 读内存缓冲**。
   - 理由：改动最小，不新增磁盘文件与会话事件；代价是重启后记录消失，用空结果提示说明。
2. 记录范围：
   - a 仅 stderr 桥接行；
   - b 选定：**stderr 桥接行 + TUI 本地提示**（含 `#noticeLines` 多行提示）；
   - c stderr 桥接行 + 启动期直写 stderr（桥安装前）。
   - 理由：覆盖回合区里显示的两类提示；启动期直写 stderr 不进入回合区，不纳入。
3. 来源形态与命名：
   - a 并入 `source=notice`（宿主 notice 事件与本地缓冲合并按时间排序）；
   - b 新增 `source=local`；
   - c 新增 `source=tui`；
   - d 新增 `source=runtime`；
   - 选定：**c + d**：新增两个来源并区分——`tui` 读 TUI 本地提示，`runtime` 读 stderr 桥接的外部日志行；`notice` 保持宿主事件语义不变。
   - 理由：不同来源分开，避免本地提示与宿主 notice 事件、外部日志混在一起。
4. 缓冲口径（规划项，实现前落定）：内存环形缓冲，按条数与总字节双上限淘汰最旧记录；读取沿用 `limit` / `since`；重启清空，空结果注明“仅当前进程”。
5. 流程：标准流程；用户 2026-12-23 指示本次只登记条目并建追踪文档，不实现。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务                         | 做法                                                                                                                                                                                      | 涉及文件                                            | 验收                                                     |
| ---- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------- |
| 1    | 登记与追踪文档（本次已完成） | `docs/BACKLOG.md` §1 新增条目并置〔进行中〕；建本追踪文档（调研 / 决策 / 规划），先写计划改动文件清单                                                                                     | `docs/BACKLOG.md`、本文件                           | 条目状态与分区正确；`pnpm run check:docs` 通过           |
| 2    | 内存缓冲模块                 | 新增本地提示缓冲：记录 `{ ts, source, tone, text }`，条数与总字节双上限淘汰最旧；提供按 `since` / `limit` 取最近记录                                                                      | 新模块（如 `TUI/src/app/adapter/local-notices.ts`） | 单测覆盖容量淘汰、取最近与时间过滤                       |
| 3    | App 接线                     | 创建共享缓冲实例（`main.ts`）并交 App 与 `c_log` 登记使用；`#notice` / `#noticeLines` 记 `tui`，stderr 桥接行记 `runtime` 且不重复记 `tui`                                                | `TUI/src/app/index.ts`、`TUI/src/main.ts`           | 两类记录归属正确、不重复                                 |
| 4    | `c_log` 新来源               | `CLOG_SOURCES`、schema 枚举与说明加 `tui` / `runtime`；执行分派读缓冲、截取并渲染；空结果注明“仅当前进程”                                                                                 | `TUI/src/app/adapter/c-log.ts`、`c-log-tool.ts`     | `TUI/tests/c-log.test.ts` 覆盖来源、schema、读取、空结果 |
| 5    | 文档回写                     | 更新 `c_log` 来源表与说明、4.1 节口径、与 `shell.log` 的边界说明                                                                                                                          | `TUI/README.md`、`TUI/docs/DESIGN.md`               | `pnpm run check:docs` 通过                               |
| 6    | 验证与收尾                   | 跑 `check` / `build` / `test` / `check:docs` / `format` / `git diff --check`；人工确认真宿主（需用户批准同步 profile 并重启）；关闭时清理条目、归档追踪文档、补完成索引；按检查点询问提交 | 见清单                                              | 机械检查通过；真机验收通过                               |

### 计划改动文件清单

1. `docs/BACKLOG.md`
2. `docs/implementation/2026-12-23-c-log-local-notices.md`（本文件，关闭后移入 `docs/archived/`）
3. `TUI/src/app/adapter/local-notices.ts`（新模块，名称实现时定）
4. `TUI/src/app/adapter/c-log.ts`
5. `TUI/src/app/adapter/c-log-tool.ts`
6. `TUI/src/app/index.ts`
7. `TUI/src/main.ts`
8. `TUI/tests/c-log.test.ts`
9. `TUI/tests/local-notices.test.ts`（新）或 `TUI/tests/stderr-bridge.test.ts`
10. `TUI/README.md`
11. `TUI/docs/DESIGN.md`
12. 收尾时：`docs/archived/2026-12-23-c-log-local-notices.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`

### 明确不做

1. 不落盘、不写 `shell.log`、不新增会话目录文件。
2. 不改 `notice` 来源语义（仍只读宿主 `source.form='notice'` 事件）与 `shell` 来源。
3. 不捕获 stderr 桥安装前的启动期直写（如装配失败直写 stderr）。
4. 不改真实 `~/.dsh/profiles/fff` / `fff-test`，不自动同步 profile、不自动重启。
5. 不提交、不推送（按检查点询问）。
6. 规划阶段曾限定“本次不实现代码、测试与文档回写”；2026-12-23 用户后续指令建树并继续任务后已放开，本条不再适用。

## 实现记录

1. 2026-12-23：登记 `docs/BACKLOG.md` §1 条目并置〔进行中〕；建本追踪文档（状态：规划）。未改代码、未跑测试、未同步 profile。用户指示只登记条目 + 开工建追踪文档，不做实现。
2. `root2/a1/b1`（内存缓冲模块；c-flow 子节点 c1 模块文件、c2 单测文件）：新增 `TUI/src/app/adapter/local-notices.ts`（记录 `{ ts, source, tone, text }`；条数 500 / 总字节 256 KiB 双上限淘汰最旧，单条超字节上限保留最新；`record` / `read` / `clear`）；新增 `TUI/tests/local-notices.test.ts`（8 用例）。验收命令 `pnpm -C TUI run check && pnpm -C TUI exec node --test tests/local-notices.test.ts` 退出码 0。
3. `root2/a1/b2`（App 接线；c-flow 子节点 c1 `index.ts`、c2 `c-log-tool.ts` 依赖透传、c3 `main.ts`、c4 接线单测）：`TUI/src/app/index.ts` 的 `AppDependencies` 增加 `localNotices?: LocalNoticeRecorder`；`#notice` / `#noticeLines` 记 `tui`（同一时钟 `ts`），stderr 桥接回调传 `source=runtime` 且不重复记 `tui`，未传缓冲时不记录；`TUI/src/app/adapter/c-log-tool.ts` 的 `CLogDeps` 与 `registerCLogTool` 选项增加 `localNotices` 透传；`TUI/src/main.ts` 创建共享 `LocalNoticeBuffer` 并传给 App 与 `registerCLogTool`；`TUI/tests/local-notices.test.ts` 增 4 个 App 接线用例。验收命令 `pnpm -C TUI run check && pnpm run test:tui` 退出码 0。
4. `root2/a1/b3`（`c_log` 新来源；c-flow 子节点 c1 `c-log.ts`、c2 `c-log-tool.ts`、c3 单测）：`CLOG_SOURCES` / `CLogSource` 扩为 `shell / notice / tui / runtime`，新增 `renderLocalNoticeLog`（空结果注明“仅当前进程”，有记录按 `#n [HH:mm:ss] tone=…` 加正文渲染）；`CLOG_PARAMETERS` 来源枚举改为 `CLOG_SOURCES`，短说明与完整说明补 `tui` / `runtime`（仅当前进程、重启清空）；`executeCLog` 的 `tui` / `runtime` 读 `deps.localNotices`、按来源过滤后经 `since` / `limit` 截取并渲染，缺缓冲回明确失败；`TUI/tests/c-log.test.ts` 更新既有断言并补相关用例。验收命令 `pnpm -C TUI run check && pnpm -C TUI exec node --test tests/c-log.test.ts` 退出码 0。
5. `root2/a1/b4`（文档回写；c-flow 子节点 c1 `TUI/README.md`、c2 `TUI/docs/DESIGN.md`）：`TUI/README.md` 的 `c_log` 来源表增 `tui` / `runtime` 两行（进程内内存缓冲、仅当前进程、重启清空），参数与读取面补四来源、`adapter/local-notices.ts` 共享缓冲（500 条 / 256 KiB 双上限）、不落盘 / 不写 `shell.log` 边界与空结果“仅当前进程”，目录说明补 `local-notices`；`TUI/docs/DESIGN.md` 4.1 节补四来源与本地提示缓冲机制条，已知边界第 4 条改为四来源按需读取。验收命令 `pnpm run check:docs` 退出码 0。
6. `root2/a1/b5`（验证与收尾；c-flow 子节点 c1 全仓检查、c2 真机验收、c3 收尾归档、c4 提交检查点）：`format`、全仓 `check` / `build` / `test` / `check:docs` / `git diff --check` 全部通过；用户自行同步真实 profile 并 23:34 重启，真机实测 `c_log` 四来源（见测试与证据第 13 条）；清理 `docs/BACKLOG.md` 条目并重排、归档本文件、补完成索引第 110 条。

## 偏差

1. `root2/a1/b2` 除计划列出的 `TUI/src/app/index.ts`、`TUI/src/main.ts` 外，还给 `TUI/src/app/adapter/c-log-tool.ts` 增加 `localNotices` 依赖透传（`CLogDeps` 与 `registerCLogTool` 选项），否则 `main.ts` 无法把共享实例传给 `c_log`；该文件在原计划改动文件清单内，读取与渲染逻辑仍留任务 4。
2. 计划外发现 `TUI/docs/SPEC.md:180` 的旧代对照表仍写 `c_log（来源 shell / notice）`；该文件不在本任务计划改动文件清单，按范围限制未改，留待用户裁定是否补一行同步。
3. 真机验收中 `runtime` 的非空记录未在本次重启后自然出现：当前宿主/插件告警走宿主 logger 缓冲，`$ true` 触发的 security-guard 缺失告警也未写 stderr，故 `runtime` 真机只验到空结果与“仅当前进程”文案；stderr 桥接到缓冲再到 `c_log` 的非空读取由单测覆盖（见测试与证据第 13 条）。

## 测试与证据

1. 规划阶段改动仅两份文档：`docs/BACKLOG.md`、`docs/implementation/2026-12-23-c-log-local-notices.md`；未改代码、未同步 profile。
2. `/home/guochang/fff/scripts/format docs/BACKLOG.md docs/implementation/2026-12-23-c-log-local-notices.md` → 退出码 0（`docs/BACKLOG.md` unchanged，追踪文档已格式化）。
3. `pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 719 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
4. `git diff --check` → 退出码 0，无输出。
5. `git status --short` → `M docs/BACKLOG.md`、`?? docs/implementation/`（无其他改动）。
6. `pnpm -C TUI run check` → 退出码 0（新增模块与单测的类型检查）。
7. `pnpm -C TUI exec node --test tests/local-notices.test.ts` → `tests 8 / pass 8 / fail 0`，退出码 0。
8. `pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 721 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`format` 对新增两文件退出码 0。
9. `root2/a1/b2`：`pnpm -C TUI run check` 退出码 0；`pnpm run test:tui` → `tests 1514 / pass 1514 / fail 0`，退出码 0；`tests/local-notices.test.ts` 12 例全过（含 4 个 App 接线用例），`tests/main-assemble.test.ts` 15 例全过；`format` 对改动文件退出码 0。
10. `root2/a1/b3`：`pnpm -C TUI run check` 退出码 0；`pnpm -C TUI exec node --test tests/c-log.test.ts` → `tests 23 / pass 23 / fail 0`，退出码 0；`pnpm run test:tui` → `tests 1518 / pass 1518 / fail 0`，退出码 0；`format` 对改动文件退出码 0。
11. `root2/a1/b4`：`pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 721 个 .ts, 规则 0 项, 错误 0 / 警告 0`，退出码 0；`format` 对 `TUI/README.md`、`TUI/docs/DESIGN.md` 退出码 0（`TUI/docs/DESIGN.md` 无变更）。
12. `root2/a1/b5/c1` 全仓检查：`format` 对全部改动文件退出码 0（均 unchanged）；`pnpm run check`、`pnpm run build`、`pnpm run test`（TUI `pass 1518 / fail 0`，其余未变包按缓存跳过）、`pnpm run check:docs`（`96 篇现行 Markdown / 721 个 .ts, 规则 0 项, 错误 0 / 警告 0`）、`git diff --check` 全部退出码 0。
13. `root2/a1/b5/c2` 真机验收（2026-12-23）：用户选择自行同步并重启；23:34 重启后核对 `~/.dsh/profiles/fff/node_modules/@dsh-toolset/tui/dist/src/app/adapter/local-notices.js` 存在（mtime 23:34），`fff-test` 的 TUI 为指向仓库的 link，当前会话 `c_log` 工具 schema 与说明已含四来源。重启后实测：`c_log({source:"tui"})` → `ok: true, count: 0`，文案「会话 tui-mxzzof3d-9pklt8iy: 无 tui 记录（仅当前进程，重启后清空）」；`c_log({source:"runtime"})` → `ok: true, count: 0`，文案「…无 runtime 记录（仅当前进程，重启后清空）」。用户输入 `/help` 与 `$ true` 后：`c_log({source:"tui"})` → `ok: true, count: 3`（#1 [23:50:36] `自动推进已开启（作用于根会话）`；#2 [23:51:00] `/help` 多行全文；#3 [23:51:07] `$ 输出已写入 …/shell.log（第 1–4 行）`），确认操作回执、多行提示均入 `tui`；`c_log({source:"shell"})` → `count: 1`（仅 `$ true` 记录，含 `→ 未复查（security-guard 不可用，按放行执行）`），`shell.log` 中无 `/help` 等 `tui` 文本（`grep -c` 为 0），确认 `tui` 不写 `shell.log`；`c_log({source:"runtime"})` 仍 `count: 0`（本次重启后宿主/插件未向 stderr 写行，`$ true` 的 guard 告警走 logger，未入 stderr），`runtime` 非空读取由 `TUI/tests/local-notices.test.ts`（12 例，含 stderr 桥 runtime 归属）与 `TUI/tests/c-log.test.ts`（23 例，含 runtime 过滤与渲染）覆盖。

## 收尾

1. `docs/BACKLOG.md`：移除 `c_log 新增 tui / runtime 内存缓冲来源` 条目；其余 4 条按当前顺序重新编号为 #1–#4（term-check / symbol-normalizer / c_file_refs doc-anchor / auto-approve）；§1 说明、基线与完成汇总更新为「已完成并清理」，并指向完成索引第 110 条。
2. 本文件移入 `docs/archived/2026-12-23-c-log-local-notices.md`；`docs/implementation/` 保留其余 3 份进行中追踪文档。
3. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 新增第 110 条。
4. 残留：`TUI/docs/SPEC.md:180` 旧代对照表仍写 `c_log（来源 shell / notice）`（计划外文件，见偏差第 2 条）；`runtime` 非空记录未在真机自然出现（见偏差第 3 条）；真实 `fff` / `fff-test` 已由用户同步并重启，无临时物残留。
5. 提交检查点（2026-12-23）：按流程询问「现在提交？」，用户选择「是：现在提交」；已提交 `feat(tui): c_log 新增 tui / runtime 内存缓冲来源`（含 TUI 代码与测试、README / DESIGN、`docs/BACKLOG.md` 整理、本归档文件、完成索引第 110 条与 a2–a4 三份开工追踪文档；未 push）。
