# TUI 旧代功能对齐（接取条目：`docs/BACKLOG.md`「TUI 旧代↔新代功能对照缺口：批次 A 命令面补齐」；「批次 B 面板族接线」；「批次 C 退出与日志链」；「批次 D 状态面与滚动档次」；「TUI 旧代↔新代行为差异待裁定」）

状态：关闭　　开启：2026-12-08　　关闭：2026-12-15
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

> 归档说明（2026-12-15）：本任务分阶段落地，批 A / C / D 已登记完成索引（第 20–22 行），批 B 已接部分见完成索引第 25 行（`/jobs` 等），余项经用户裁定不做并入 `docs/BACKLOG.md` §5 挂起；模型面工具 `c_log` 另立条目完成（完成索引第 28 行）。关闭日为归档整理日，各批实际完成日见各自提交记录。

## 目标

把旧代（`tmp/old-tui/TUI/src`）已有、新代（`TUI/src`）缺失或走样的功能按对照审计补齐，
使同一窗口大小、同一 profile 配置下，新代行为与旧代一致；差异项一律先裁定再实现。
审计明细见 `docs/archived/2026-12-08-old-new-parity-audit.md`（下称「审计」）。

完成判据：

1. 审计表里 ✗ 项全部转为 ✓，或经用户裁定转为「不做」并登记 BACKLOG。
2. △ 项全部按裁定对齐（审计 §6 五项必须逐项定稿）。
3. `pnpm run check` / `pnpm run build` / `pnpm run test` / `pnpm run check:docs` 全绿。
4. 真机冒烟：`sh scripts/run-new-gen.sh` 起一次，逐条核对本文件「测试与证据」列的现场判据。

## 调研 （来源：本仓既有文档 + 三路只读审计 + 实测）

1. 审计三块功能面：命令面 45 条（✓ 15 / △ 9 / ✗ 21）、界面与交互 88 项（✓ 42 / △ 13 / ✗ 33）、
   运行时与适配 34 项（✓ 15 / △ 9 / ✗ 10）。
2. **旧适配器死副本**：`TUI/src/app/adapter/` 下 `dsh.ts`、`dsh-session.ts`、`dsh-panels.ts`、
   `dsh-approval.ts`、`tool-bootstrap.ts`、`context.ts` 与旧代逐字节相同，运行时零引用
   （调用方全在 `tests/`）。面板族与 `/config` 的数据面都只活在这套副本里。
3. **界面层无改动**：`layout/` 26 件、`components/` 10 件、`state/` 15 件、`renderer/` 对旧代
   非注释差异为 0；缺口集中在 `index.ts`、`main.ts`、`commands.ts`、新增 `runtime/*.ts`。
4. **现成材料已具备**：`startupCleanableIds`（空会话判据）、`deleteSessionDir`（文件级删除 +
   路径安全）、`DELETE_SESSION_FOR_EXIT` 契约（`adapter/types/adapter-contract.ts`）、
   `resolveModelSpec`、`buildOsc52`、`INIT_PROMPT`、宽度探针 API（`layout/markdown.ts`、
   `layout/width-symbols.ts`）、jobs/skills/tools/search/council 等读面（死副本内）。
5. **宿主面知识**：`docs/host/DSH-CTX-API.md` 记录 `sessionQuery.listSessions`、`agents.create/resume`、
   `sessionTitle.rename`、`jobs`、`subagents`、`fileReferences`、`user-questions/request` 等已具备；
   `tools.register`（模型面工具）与 `clock-base`（定时器统一面）在新代未使用。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

| 编号 | 决策项                                                       | 选项                                                                                                    | 选定                                                                               |
| ---- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 1    | 旧适配器死副本（约 5.5k 行）如何处置                         | a 删除，读面按需搬到 `adapter/host-*.ts`；b 保留作参考，只在文件头标「未接线」；c 恢复为主数据面        | a：读面在阶段 0 搬迁完成后删除，删除清单先请用户过目                               |
| 2    | 面板族数据面的落地形态                                       | a 新建 `adapter/host-panels.ts` 集中搬迁；b 按面板拆多个 `host-<域>.ts`；c 直接改用宿主服务面（若已有） | a：面板读面同源同形状，集中一处共享形状守卫；宿主侧无现成面板服务面                |
| 3    | 交付节奏                                                     | a 按 A→B→C→D 串行，每批一次提交；b 每批内再拆小批；c 全部做完一次提交                                   | a：每批可独立验收与回滚，批内任务有先后依赖                                        |
| 4    | `Tab` 空输入语义                                             | a 回到旧代裁定（不循环，Tab 只接补全）；b 保留新代三区循环                                              | a：旧代 2026-10-14 用户裁定取消 Tab 焦点循环                                       |
| 5    | `Esc` 语义                                                   | a 回到旧代（只退焦点 / 收面板，不清输入）；b 保留清空输入                                               | a：清空会丢已写正文，旧代空输入 Esc 只退焦点                                       |
| 6    | `Ctrl+C` 双击窗口与 `Ctrl+D` 确认                            | a 全按旧代（750ms + 确认面板）；b 保留 1500ms 但仍加确认面板；c 保留现状                                | a：确认面板是防误触主手段，窗口回到 750ms 与旧代一致                               |
| 7    | 回合区 `PgUp`/`PgDn` 单位                                    | a 回到按 Step 跳（等级错开）；b 保留固定 10 行                                                          | a：会话区整 Turn、回合区整 Step 是旧代的层级错开                                   |
| 8    | Pin / Daemon / Group 三块与标题栏 flow/daemon/team 开关      | a 本仓补服务面；b 登记不做（无服务面时整块省略已属旧代口径）；c 只补标题栏开关                          | b：本仓无 `pin-note` / `background-daemon` / `agentGroup` 服务面，补面等于新增插件 |
| 9    | 模型面工具 `tui_local_log` / `notice_history` 是否纳入本任务 | a 纳入（`tools.register` 接线 + 数据面）；b 拆为独立任务另行接取                                        | b：需新的宿主 `tools` 接线与两套数据面，主题不同，拆开便于独立验收                 |

依赖：决策 4–7 对应审计 §6 五项，未定稿前不动对应代码（任务 22 单独承载）。
决策 1、2 决定阶段 1 的形态；决策 8、9 决定阶段 5 的取舍。

2026-12-08 用户裁定「按推荐方案」：决策 1–7 取 a，决策 8、9 取 b。

2026-12-12 用户裁定新计划：模型面只保留单工具 `c_log`（按来源取 shell / notice），取代旧代 `tui_local_log` / `notice_history` 两个工具；决策 9 的「拆独立任务、逐一移植两个工具」口径作废，任务 29 与「明确不做」第 6 条同步改口径，实现登记在 `docs/BACKLOG.md` 的 `c_log` 条目。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 阶段划分

| 编号 | 阶段                 | 内容                                                                                                                                                                                         | 依赖      | 产出                          |
| ---- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ----------------------------- |
| 0    | 地基                 | 决策定稿；死副本处置；面板读面搬迁骨架                                                                                                                                                       | 决策 1、2 | 目录与接口就位，测试全绿      |
| 1    | 命令面补齐（批 A）   | 别名、带参直切、`copy`、`init`、`symbol-unify`、`detect-char-width`                                                                                                                          | 阶段 0    | 45 条命令全部可达             |
| 2    | 面板族（批 B）       | `/jobs` `/skills` `/tools` `/workflows` `/search` `/group` `/contract` `/council`；列表 Enter 三动作                                                                                         | 阶段 0    | 审计 §2 第 11、14–18 项归 ✓   |
| 3    | 退出与日志链（批 C） | 退出确认面板、`/cleanquit`、`/restart` 与交接文件、空会话清理（启动 + 退出）、stderr 桥、notice 前缀、声音提醒、小终端警告                                                                   | 阶段 0    | 审计 §2.4 第 62–78 项归 ✓     |
| 4    | 滚动与状态面（批 D） | 回合区按 Step 跳与 Home、会话区近顶扩窗、Ctrl+↑↓ 半屏、Backspace 回退模式、virt-tick、cache 判定、宽度自校正与诊断开关                                                                       | 决策 7、8 | 审计 §2.3、§2.4 相关项归 ✓    |
| 5    | 事件面与回填（补遗） | 事件子集补全（`inbox-claim` / `rule-injection` / `subagent-activity` / `ui-flags` / `workflow` / `command` / `hook` / `retry` / `compaction-prune`）、切换与 `/new` 后状态回填、定时器统一面 | 阶段 1–4  | 审计 §3 第 4、8、9、31 项归 ✓ |

### 计划改动文件清单

1. `TUI/src/app/commands.ts`、`TUI/src/app/runtime/local-commands.ts`、`TUI/src/app/runtime/slash.ts`
2. `TUI/src/app/index.ts`、`TUI/src/main.ts`
3. `TUI/src/app/runtime/keys.ts`、`runtime/frame.ts`、`runtime/lifecycle.ts`、`runtime/events.ts`
4. `TUI/src/app/runtime/list-panels.ts`、`runtime/history-panel.ts`、`runtime/status-column.ts`、`runtime/probes.ts`
5. `TUI/src/app/adapter/host-panels.ts`（新建，面板读面搬迁目标）、`host-jobs.ts`、`host-lists.ts`、`host-session.ts`
6. `TUI/src/app/adapter/exit-guards.ts`（新建，交接文件 / 退出码 / 双击窗口常量）
7. `TUI/src/app/adapter/stderr-bridge.ts`（新建）、`TUI/src/app/adapter/notice-format.ts`（新建）
8. `TUI/src/app/state/actions.ts`、`state/reducer-*.ts`（面板态、退出态、状态面 producer 需要的 action）
9. `TUI/tests/*.test.ts`（按任务新增/改写）、`TUI/README.md`、`TUI/docs/DESIGN.md`
10. `docs/BACKLOG.md`、本追踪文档

不在清单内的文件一律不改；确需改动先问用户。

### 拆解

任务验收命令均可在仓库根目录（`.worktree/new-gen`）直接执行；`T` 前缀命令指新增用例文件。

#### 阶段 0 地基

| 编号 | 任务                   | 做法                                                                                                                                                | 涉及文件                 | 验收命令                                                                     |
| ---- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------- |
| 1    | 决策定稿               | 与用户逐项确认决策 1–9，回填本文件「决策」列                                                                                                        | 本文件                   | `grep -c '待定' docs/implementation/2026-12-08-tui-parity-restore.md` 输出 0 |
| 2    | 死副本处置（按决策 1） | a：把 `dsh-panels.ts` 等读面搬到 `host-*.ts` 后删副本；b：仅加头注释；c：反向接线                                                                   | `adapter/*.ts`、`tests/` | `pnpm -C TUI run check && pnpm -C TUI run test`                              |
| 3    | 面板读面搬迁骨架       | 新建 `adapter/host-panels.ts`，逐个导出 `listJobs/listSkills/listTools/listWorkflows/listSearch/listGroup/listContract/listCouncil` 形守卫 + 归一化 | `adapter/host-panels.ts` | `TUI/tests/host-panels.test.ts` 全绿                                         |

#### 阶段 1 命令面（批 A）

| 编号 | 任务                | 做法                                                                                                                                           | 涉及文件                                                             | 验收命令                                                             |
| ---- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 4    | 别名补齐            | `LOCAL_COMMANDS` 增 `cls`→clear、`exit`→quit、`clean`→cleanquit、`thinking`→effort；`/help` 表同步                                             | `commands.ts`                                                        | `TUI/tests/app-commands.test.ts`（含新用例「别名路由到同一处理器」） |
| 5    | 带参直切            | `model <provider>/<model>[:effort]`、`provider <id>`、`effort <level>` 用 `resolveModelSpec` 解析后走 `Agent.model.select`；非法参数只给 usage | `local-commands.ts`、`index.ts`、`adapter/host-model.ts`             | `TUI/tests/app-model-param.test.ts`（新增）                          |
| 6    | `copy`              | `buildOsc52` 输出到 renderer，无正文时提示                                                                                                     | `local-commands.ts`、`index.ts`                                      | `TUI/tests/app-copy.test.ts`（新增，断言 base64 与 `\x1b]52;c;`）    |
| 7    | `init`              | 缺 `AGENTS.md` 时把 `INIT_PROMPT` 作为一轮消息发出；已有则提示跳过                                                                             | `local-commands.ts`                                                  | `TUI/tests/app-init.test.ts`（新增）                                 |
| 8    | `symbol-unify`      | `/symbol-unify [on\|off]` → `symbol-unify` action；无参切换                                                                                    | `local-commands.ts`、`state/actions.ts`                              | `TUI/tests/app-symbol-unify.test.ts`（新增）                         |
| 9    | `detect-char-width` | 调宽度探针重测 → 覆盖表更新 → notice 汇报实测条数                                                                                              | `local-commands.ts`、`layout/markdown.ts`、`layout/width-symbols.ts` | `TUI/tests/app-width-reprobe.test.ts`（新增）                        |

#### 阶段 2 面板族（批 B）

| 编号 | 任务                                                                | 做法                                                                                                    | 涉及文件                                                                     | 验收命令                                      |
| ---- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------- |
| 10   | `/jobs` 面板                                                        | 命令入口 + `jobs-panel-open` action + 键位（↑↓/PgUp/PgDn/Enter 取消/Esc）+ 渲染（`top-region.ts` 已有） | `local-commands.ts`、`runtime/keys.ts`、`state/reducer-panel.ts`、`index.ts` | `TUI/tests/app-jobs-panel.test.ts`（新增）    |
| 11   | `/skills` `/tools` 面板                                             | 复用共享列表面板族，读 `host-panels`                                                                    | `local-commands.ts`、`runtime/list-panels.ts`                                | `TUI/tests/app-list-panels.test.ts`（扩用例） |
| 12   | `/workflows` `/search` `/council` `/group` `/contract` `/loop` 面板 | 同上；`loop` 与既有 c-flow 只读回执二选一按决策                                                         | 同上                                                                         | 同上                                          |
| 13   | 列表 Enter 三动作                                                   | 详情（skills/tools/task/loop）、guard 策略快照、agents 中断子代理                                       | `runtime/list-panels.ts`、`adapter/host-panels.ts`、`index.ts`               | `TUI/tests/app-list-enter.test.ts`（新增）    |

#### 阶段 3 退出与日志链（批 C）

| 编号 | 任务                  | 做法                                                                         | 涉及文件                                                                    | 验收命令                                     |
| ---- | --------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------- |
| 14   | 退出确认面板          | 合成问答面板（取消/退出/清理并退出/[重启]）；`Ctrl+D` 与双击 `Ctrl+C` 改走它 | `adapter/exit-guards.ts`、`runtime/keys.ts`、`index.ts`、`state/actions.ts` | `TUI/tests/app-exit-confirm.test.ts`（新增） |
| 15   | `/cleanquit`          | 面板二次确认 → 删本会话 → 收尾退出；删除发生在句柄释放后、渲染器关闭前       | `local-commands.ts`、`index.ts`、`adapter/host-session.ts`                  | `TUI/tests/app-cleanquit.test.ts`（新增）    |
| 16   | `/restart` 与交接文件 | 读 `DSH_TUI_RESTART_FILE` → 写会话 id（0600）→ 置退出码 75 → 跳过清理        | `adapter/exit-guards.ts`、`local-commands.ts`、`main.ts`                    | `TUI/tests/app-restart.test.ts`（新增）      |
| 17   | 空会话清理接线        | 启动后台跑一次并 notice 汇报；优雅退出前跑一次并等完成（超时兜底）           | `runtime/lifecycle.ts`、`index.ts`、`main.ts`                               | `TUI/tests/app-clean-empty.test.ts`（新增）  |
| 18   | stderr 桥与噪声过滤   | 运行期 `process.stderr.write` 按行进回合区，含噪声行过滤与 tone 分级         | `adapter/stderr-bridge.ts`、`main.ts`                                       | `TUI/tests/stderr-bridge.test.ts`（新增）    |
| 19   | notice 前缀           | `notice-format.ts` 时间与来源前缀，接到所有 notice 出口                      | `adapter/notice-format.ts`、`runtime/frame.ts`、`index.ts`                  | `TUI/tests/notice-format.test.ts`（新增）    |
| 20   | 声音提醒              | 回合结束一声、需交互响铃、超阈值每秒催、按键停铃、小终端警告                 | `runtime/lifecycle.ts`、`runtime/keys.ts`、`renderer/index.ts`              | `TUI/tests/bell.test.ts`（新增）             |

#### 阶段 4 滚动与状态面（批 D）

| 编号 | 任务                   | 做法                                                                                                                        | 涉及文件                                                                | 验收命令                                                         |
| ---- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 21   | 滚动档次对齐           | 回合区按 Step 跳 + Home 到顶、会话区近顶扩窗、`Ctrl+↑/↓` 半屏（按决策 7）                                                   | `runtime/frame.ts`、`runtime/keys.ts`                                   | `TUI/tests/runtime-keys.test.ts`、`TUI/tests/app-scroll.test.ts` |
| 22   | 行为差异对齐           | 决策 4–7 落地：`Tab` / `Esc` / 双击窗口 / `Ctrl+D` / 翻页单位                                                               | `runtime/keys.ts`、`adapter/exit-guards.ts`、`index.ts`                 | 同任务 14、21 用例                                               |
| 23   | 状态面 producer        | 缓存命中率判定与 `virt-tick` 闪烁；Pin / Daemon / Group 三块与标题栏 flow / daemon / team 开关按决策 8 不做（登记 BACKLOG） | `runtime/probes.ts`、`state/reducer-*.ts`、`main.ts`                    | `TUI/tests/status-producers.test.ts`（新增）                     |
| 24   | 宽度自校正             | 首帧预探测 + 帧前 CPR 实测 + 覆盖表落盘 + `TUI_WIDTH_PROBE` / `TUI_WIDTH_DUMP`                                              | `runtime/lifecycle.ts`、`layout/markdown.ts`、`layout/width-symbols.ts` | `TUI/tests/width-probe.test.ts`（新增）                          |
| 25   | Backspace 回退输入模式 | 光标在 0 时 Backspace 把模式退回 `steer`                                                                                    | `runtime/keys.ts`                                                       | `TUI/tests/runtime-keys.test.ts`（扩用例）                       |

#### 阶段 5 事件面与回填（补遗）

| 编号 | 任务                                                                 | 做法                                                                                                                                                                | 涉及文件                                                           | 验收命令                                            |
| ---- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------- |
| 26   | 事件子集补全                                                         | 归一化缺失事件（`inbox-claim` / `rule-injection` / `subagent-activity` / `ui-flags` / `workflow` / `command` / `hook` / `retry` / `compaction-prune`），含 seq 守卫 | `adapter/host-events.ts`、`adapter/types/*.ts`、`state/actions.ts` | `TUI/tests/host-events.test.ts`（扩用例）           |
| 27   | 状态回填                                                             | 切换与 `/new` 后回填 model / mode / goal / todo / policy                                                                                                            | `index.ts`、`adapter/host-history.ts`、`runtime/session-state.ts`  | `TUI/tests/app-session-state.test.ts`（扩用例）     |
| 28   | 定时器统一面                                                         | 若决策要求：接 `clock-base` 或统一 stop 出口；否则登记不做                                                                                                          | `runtime/lifecycle.ts`、`runtime/session-state.ts`                 | `pnpm -C TUI run test`                              |
| 29   | 模型面工具 `c_log`（2026-12-12 裁定：本任务不做，另随 BACKLOG 实现） | 单工具 `c_log` 按来源取 shell 本地输出旁路日志或 notice 历史原文，取代旧代两个工具；登记走 `tools.register`                                                         | `main.ts`、`adapter/local-log.ts`、`adapter/notice-history.ts`     | —（拆出，随 `docs/BACKLOG.md` 的 `c_log` 条目验收） |

### 明确不做

1. 不改 `layout/`、`components/`、`state/`、`renderer/` 的实现算法（对旧代非注释差异须保持 0；
   仅允许在其中加 action 或接线点，且逐行说明）。
2. 不新增用户可见的界面元素或文案；一切以旧代为准。
3. 不复刻旧代已下线的能力（`/init` 之外的启动宏、`agentPresetCatalog` 渲染）。
4. 不在本任务内改 `STATUS.md`、`ROADMAP.md`（由用户择时更新）。
5. 不做 Pin / Daemon / Group 三块与标题栏 flow / daemon / team 开关（决策 8：本仓无对应服务面，
   已登记 BACKLOG 另行处理）。
6. 不在本任务内实现模型面工具：按 2026-12-12 裁定改为单工具 `c_log`（取代旧代两个工具），已登记 BACKLOG 另行接取。

## 阶段与项目验收命令

| 编号 | 验收               | 命令                                                                                                                            |
| ---- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 类型检查（每阶段） | `pnpm -C TUI run check`                                                                                                         |
| 2    | 包测试（每阶段）   | `pnpm -C TUI run test`                                                                                                          |
| 3    | 构建（每阶段末）   | `pnpm -C TUI run build`                                                                                                         |
| 4    | 全树门禁（批次末） | `pnpm run check && pnpm run build && pnpm run test && pnpm run check:docs`                                                      |
| 5    | 真机冒烟（批次末） | `sh scripts/run-new-gen.sh`：命令别名可用、面板可开可关、`/exit` 与 `/cleanquit` 行为正确、状态行有 git 段、状态列宽 = `cols/5` |
| 6    | 审计复检（关闭前） | 对照 `docs/archived/2026-12-08-old-new-parity-audit.md` 逐行确认 ✗ 已转 ✓ 或已登记不做                                           |

## 实现记录

状态：实现（阶段 4 行为对齐与阶段 1 命令面已落地，其余阶段进行中）

1. **阶段 4（部分）· 行为差异对齐（任务 21、22、25）**
   - `Tab`：取消空输入焦点循环，只保留「接受补全候选」（决策 4a）。
   - `Esc`：不再清空输入区；空输入且区域聚焦时退出焦点（决策 5a）。
   - `Ctrl+C` 双击窗口 1500ms → 750ms（决策 6a 的一半，确认面板在阶段 3）。
   - `Ctrl+↑/↓`：恢复半屏档位（`scrollDialogueHalfPage`），回合区聚焦时按 Step 翻页。
   - 回合区 `PgUp/PgDn`：恢复按 Step 跳（`pageActivity` 改为 STEP 语义，含最旧/最新边界）。
   - 回合区 `Home`：恢复一次到顶（`scrollActivityHome`）。
   - 会话区滚动：恢复「近顶自动扩窗」（`scrollDialogue` 先扩窗再位移，最多 4 轮）。
   - `Backspace` 在输入开头：回退输入模式到 `steer`（决策口径同旧代）。
   - 命令：`pnpm -C TUI run check` 通过；`pnpm -C TUI run test` 1314 例全过。
2. **阶段 1 · 命令面补齐（任务 4–9）**
   - 新增别名 `cls` / `exit` / `thinking`（与 `usage` / `context` 一并归入 `LOCAL_ALIASES`，可用但不登记进 `cCommand`）。
   - 新增命令 `/copy`（OSC52 + ANSI 剥离）、`/init`（无 `AGENTS.md` 时注入初始化指令）、
     `/symbol-unify`（on/off/无参切换）、`/detect-char-width`（重测已知覆盖码点并整帧重绘）。
   - `/model`、`/provider`、`/effort` 带参形态：`resolveModelSpec` 解析后 `Agent.model.select` 直切。
   - 用例新增 `tests/app-parity-commands.test.ts`（8 例）；`tests/app-commands.test.ts` 登记清单与
     `tests/focus-frame.test.ts` 基线同步（补全面板行）。
3. **基线重冻**：`tests/fixtures/focus-frame-legacy.json` 的 `panel-completion@w60` 场景按新命令目录
   重冻（14 行 text/ansi）。原因：新增命令改变了补全候选顺序，属预期变化；重冻范围仅该场景。
4. **阶段 3（进行中）· 退出链与空会话清理（任务 14–17）**
   - 新增 `adapter/exit-guards.ts`：合成面板 id 与四项文案、`CTRL_C_DOUBLE_MS`（750ms）、
     `restartHandoffPath()`（`DSH_TUI_RESTART_FILE`）、`writeRestartHandoff()`（0600）、
     `canExitOnCtrlD()`。
   - 退出确认面板：`Ctrl+C` 双击与 `Ctrl+D` 均打开同一面板（取消 / 退出 / 清理并退出 / [重启]）；
     面板是合成面板，不进宿主应答链（`#questionPanelHost().answer/cancel` 拦截合成 id）。
   - `/cleanquit` 打开同一面板；「清理并退出」在句柄释放后 `deleteSessionDir` 再退出。
   - `/restart` 写交接文件后以退出码 75 退出（无交接文件时同样 75）。
   - 空会话清理（启动 + 退出）接到 `#start()` / 退出路径，判据 `startupCleanableIds`，
     删除 `deleteSessionDir`，启动结果走 notice。
   - `session.autoCleanEmpty` 经 `main.ts` 从合并配置传入（缺省 true，与旧代一致）。
   - 用例：`tests/app-ctrl-c.test.ts` 重写为 6 例（含确认面板两条路径与 `Ctrl+D` 判据）、
     新增 `tests/app-exit-commands.test.ts` 3 例。

5. **阶段 2（部分）· 面板族（任务 10–13 的第一批）**
   - 新增 `adapter/host-panels.ts`：`jobs` / `skills` / `tools` / `web` 四个服务面的形状守卫与
     行归一化（`normalizeJobRows` / `normalizeSkillRows` / `normalizeToolRows` /
     `normalizeSearchRows`），以及读面 `readJobRows` / `killJob` / `readSkillRows` /
     `readSkillDetail` / `readToolRows` / `readToolDetail` / `readSearchRows`；
     服务缺失一律抛错（调用方 warn 且不开空面板）。
   - 面板族扩到 9 个命令：`/task` `/guard` `/agents` `/memory` `/files` 之外新增
     `/jobs`（Enter 取消任务）、`/skills`（Enter 取正文）、`/tools`（Enter 取参数 schema）、
     `/search`（Enter 展示链接）；`CommandPanelKind` 增 `jobs`，面板标题与空态同步。
   - `ListPanelHost` 增 `enter` / `currentCommand` 两个出口：Enter 主操作按命令分派（先关面板
     再给提示，与旧代同序）；`App` 侧新增 `#enterListRow` 与 `jobs/skills/tools/web` 四个惰读面
     （`main.ts` 接 `ctx.get`）。
   - 用例：新增 `tests/app-panel-family.test.ts`（7 例：四个归一化 + 缺面 warn + jobs Enter 取消 +
     skills/tools Enter 详情）。

6. **阶段 3（续）· 日志链（任务 18、19）**
   - 新增 `adapter/notice-format.ts`（旧代原样）：单行 notice 统一加 `[HH:MM:SS 来源]` 前缀，
     来源取正文自带 `[来源]`，无则记 `tui`；多行 / 已带前缀 / 空白行原样返回。`App.#notice`
     统一走它。
   - 新增 `adapter/stderr-bridge.ts`（旧代原样）：运行期 `process.stderr.write` 按行进回合区
     （`#start` 装、`#stop` 还原并透传残行），含 tone 判定（error / warn / log）与宿主噪声行
     过滤（`[llm-deepseek-api-key] model listing …` 丢弃）；`console.*` 的回调形态照常接管。
   - 用例：新增 `tests/stderr-bridge.test.ts` 5 例（前缀、tone、噪声过滤、按行交付与残行透传、
     回调形态）。

7. **阶段 4（收尾）· 缓存命中判定与宽度按需实测（任务 23、24）**
   - 新增 `adapter/host-cache.ts`：`cacheJudgeOf` 形状守卫 + `readCacheJudge`；状态行节拍读
     `cacheHitMonitor.summary(sessionId)`，判定值变化才落 `cache-judge`（缺面不着色）。
   - 宽度按需实测：`#start` 尊重 `TUI_WIDTH_PROBE=0`；首帧、按键后与每秒节拍各补一批
     `takePendingWidthProbes()` → `renderer.probeSymbolWidths` → `setWidthOverrides`（值变整帧重绘）；
     `/detect-char-width` 走同一通道（先清尝试次数再取已知覆盖码点）。
   - `state.ts` 补导出 `CacheHitJudge`；`main.ts` 接 `ctx.get("cacheHitMonitor")`。
   - 用例：新增 `tests/host-cache.test.ts` 3 例。

8. **阶段 5（第一批）· 事件子集与恢复回填（任务 26、27）**
   - `adapter/host-events.ts` 补归一化：`subagent/descriptor` → `subagent` 行、
     `subagent/start` · `subagent/end` → `subagent-activity`、`command/run` · `command/done`、
     `hook/invoked` · `hook/result`。
   - `runtime/events.ts` 补映射：`subagent` / `subagent-activity`（新钩子即时刷状态列 Agents 块）/
     `command` / `hook` / `workflow` / `compaction-prune` / `feedback` / `retry-started` /
     `jobs-changed` / `agents-changed`；`inbox-claim` 显式忽略（本地排队块已由认领路径转正）、
     `rule-injection` 落一条 notice。
   - 新增 `readSessionBootState`（`adapter/host-history.ts`）：一次日志读取折叠 model / 模式 /
     策略 / todo / goal 末条值；`#restoreSessionModel` 改用它，恢复会话的标题栏与状态列回填到
     日志末态。
   - 用例：新增 `tests/session-boot-state.test.ts` 2 例。

9. **阶段 4（收尾）· 宽度符号列表落盘（任务 24 续）**
   - `main.ts` 新增 `readProfileDir(ctx)`：取宿主 `ctx.get("profileContext").dir`（与旧代同来源），
     缺失 / 取值异常 → 不落盘；作为 `profileDir` 依赖传入 App。
   - App 启动时按 `profileDir` 与 `TUI_WIDTH_PROBE` 读列表，首帧后先按列表排队实测、再补排版期
     登记的字符；每批实测使覆盖表变化时把新码点经 `mergeWidthSymbols` 并入列表并
     `writeWidthSymbols` 落盘（`TUI_WIDTH_PROBE=0` 不写，`profileDir` 为空只留内存）。
   - 用例：`tests/width-symbols.test.ts` 增 1 例（原有 2 例保留）。

10. **阶段 5（第二批）· 切换会话回填与退出清理上屏（任务 27、28）**
    - 会话切换（`session-switch` / resume / `/new`）后立即重跑宿主日志末态回填：先清掉
      全局显示事实（状态行模型段与思考后缀），再按新会话日志填 model / 模式 / 策略 / todo /
      goal；不等第一条事件。`SystemStatus.modelThinking` 放开 `undefined`（清值需要）。
    - 退出流程改为「先清理、后释放」：新增 `#finishExit({cleanCurrent})`，退出确认面板的
      「退出」与「清理并退出」共用；退出阶段空会话清理的进度与结果改为回合区 notice +
      立即一帧（不再是裸写 stderr），清理完成后才 `dispose` 并退出。
    - 用例：新增 `tests/app-session-switch-backfill.test.ts` 2 例；测试替身补
      `autoCleanEmpty` 与 `profileDir` 两个选项。

11. **阶段 4（收尾）· 宽度实测诊断落盘（任务 24 续）**
    - 新增 `adapter/width-dump.ts`：`widthDumpPath()`（读 `TUI_WIDTH_DUMP`，未设 / 空串 →
      不落盘）、`formatWidthDump()`（实测行 `U+XXXX <char> measured=N effective=M`、
      `REJECT …` 与 `VOID reason=…` 三类）与 `dumpWidthProbe()`（写文件，0600，失败静默）。
    - `#probePendingWidths` 调 `probeSymbolWidths` 时带上 `rejects` / `voids` 两个收集数组，
      探完即 `dumpWidthProbe`；未设开关时零开销。
    - 用例：新增 `tests/width-dump.test.ts` 4 例。

12. **阶段 1 更正 · 本地命令不再登记进宿主命令表（决策 10 = a）**
    - 真机验收时发现启动打一条 `[c-command] warn: host-name-conflict:permission`。根因是新代把
      TUI 本地命令登记进了 `cCommand`，与宿主自带的 `/permission` 撞名；旧代只**读**宿主命令目录
      （`runtime/wiring.ts` 的 `refreshCommandCatalog`），从不登记。
    - 按旧代口径改：删除 `registerLocalCommands` 与 `App.#unregisterCommands` 接线；宿主命令表只读
      （`#syncCommandCatalog` → `state.registryCommands` 供 `/help` 与补全第二来源）；需要宿主的
      形式仍按行转交（`/permission <预设>` → `forwardHostCommand`）。
    - 影响面：TUI 补全与 `/help` 用本地目录 `LOCAL_COMMANDS`，不受影响；其他前端不再看到 TUI 的
      面板类命令（属预期）。
    - 用例：`tests/app-commands.test.ts` 的登记断言改为「不得登记任何本地命令 + 宿主目录并入补全」。

13. **标题栏 team 符号接上真实服务（阶段 5 收尾）**
    - `App` 增 `agentTeams` 依赖与服务字段；`#refreshTeamEnabled()` 随状态行节拍懒读
      `agentTeams.isEnabled(agent)`（agent = 本会话），值变化才落 `team-enabled`；服务未挂载 /
      抛错 → 不动状态（`teamEnabled` 保持 undefined，符号按关灰）。只读展示，不提供切换。
    - `main.ts` 新增 `readAgentTeams(ctx)`（形状守卫：`isEnabled` 可调用才算挂载）。
    - 测试 profile `profiles/new-gen-batch7/cordis.patch.yml` 对齐在用 profile 的**宿主侧**配置：
      `agent-team`（`maxTasks 256` / `defaultEnabled true`）、`subagent`（16 / depth 1）、
      `tool-subagent`（spawn + modelSelection）、`goal`（999）、`task-engine`（300s / 10）、
      `hmr`（root 空）、两条账号链与 `plan-mode` 禁用、`tui` 段补 `approval.timeoutMs` 与
      `session.autoCleanEmpty`；不含 provider / 模型 / 凭据 / 规则表等个人配置。
    - 用例：新增 `tests/title-team-symbol.test.ts` 3 例（true / false / 抛错与未挂载）。

14. **标题栏定时符号改指 c-push 状态（2026-12-12 用户裁定）**
    - 新代没有 `background-daemon` 包：该符号（`fa-clock_o` U+F017）改为显示 **c-push 的定时
      状态**——已设置定时绿、否则灰；位置与「始终显示」口径不变。
    - `c-push` 服务面新增只读 `status(): { scheduled, armed, mode }`（`c-push/src/types.ts` 的
      `PushStatus`；`index.ts` 实现，不读不写状态机）。
    - TUI：`App` 增 `cPush` 依赖与 `#refreshPushScheduled()`（随状态行节拍懒读
      `cPush.status().scheduled`，值变化才派发 `daemon` action）；`main.ts` 接 `ctx.get("cPush")`；
      `daemonEnabled` / `daemon` action / 标题栏与状态类型注释统一切到新语义。
    - 用例：`c-push/tests/assemble.test.ts` 增 1 例（初值 / 排期 / 撤销 / armed）；
      新增 `tests/title-timer-symbol.test.ts` 3 例（真 / 假 / 形状不符与未挂载）。

15. **标题栏 flow-track 符号接上 pipeline8（2026-12-12 用户裁定）**
    - 旧代 `flow-track` 的注入开关在新代对应 `c-flow-pipeline8`（八段固定模式）：符号口径改为
      「当前会话的流程模式是否为 `pipeline8`」——是则绿，否则灰；仍按「未读到来源就整项省略」保留
      （无 `cFlow` 时不渲染）。
    - 数据面复用状态列探针的同一份 `cFlow.status({sessionId})` 快照：`status-column.ts` 增
      `applyFlowTrack` 出口，`mode === "pipeline8"` 时派发 `flow-track` action；`App` 接该出口
      （值变化才派发）。不额外发一次请求。
    - 用例：`tests/app-status-column.test.ts` 增 1 例（pipeline8 → true；无模式名 → false）。

16. **去掉标题栏详略符号（2026-12-12 用户裁定）**
    - `md-text_long`（U+F09AA，`/collapse` 详略态）从标题栏移除：`TITLE_ICON.verbose`、
      `StatusSwitches.verbose` 与渲染行一并删除，`top-region` 不再计算该项。
    - 环境/行为组现为 sandbox / policy / 符号统一 / 声音 / 定时 / 团队；`/collapse` 与 `/verbose`
      命令本身不变，只是不再有符号指示。
    - 夹具：`tests/fixtures/focus-frame-legacy.json` 的 11 个含标题栏场景按新符号组重冻
      （diff 只有标题栏那一行）；`tests/title-bar-status.test.ts` 去掉 verbose 断言。

## 偏差

未完成项（截至本批提交，明细见审计文档）：

1. **阶段 2 面板族（任务 10–13）部分完成**：`/jobs` `/skills` `/tools` `/search` 与列表 Enter
   主操作已接运行时；`/workflows` `/loop` `/group` `/contract` `/council` 未接——它们分别依赖
   `workflow` 事件归一化、`metricLoop`、`agentGroup`、goal-contract 与 `subagents.startActivation`，
   前四项属阶段 5 的事件面，后两项需服务面（本仓无 `agentGroup`）→ 已在 BACKLOG 登记。
2. **阶段 3 余项**：stderr 桥与噪声过滤、notice 时间来源前缀、声音提醒与按键停铃、终端过小
   警告、退出清理的「上屏提示 + 等待完成」**均已完成**（见实现记录第 6、7、10 条）。
3. **阶段 4 余项**：`virt-tick`、缓存命中判定、宽度按需实测、符号列表落盘与 `TUI_WIDTH_DUMP`
   诊断落盘**均已完成**（实现记录第 7、9、11 条）。
4. **阶段 5 部分完成**：事件子集第一批（`subagent` / `subagent-activity` / `command` / `hook` /
   `workflow` / `compaction-prune` / `feedback` / `retry-started` / `jobs-changed` /
   `agents-changed`；`inbox-claim` 显式忽略、`rule-injection` 落 notice）与恢复会话状态回填
   （model / 模式 / 策略 / todo / goal，启动**与切换会话**两处）**已完成**（实现记录第 8、10 条）。
   剩余：`ui-flags`（标题栏开关，服务面变更后跳过）、定时器统一面（时钟基座变更后跳过）。
5. **按「服务面发生变更可暂时跳过」跳过的项**：`/workflows` `/loop` `/group` `/contract`
   `/council` 五个面板（依赖 `workflow` 运行集合、`metricLoop`、`agentGroup`、goal-contract、
   `subagents.startActivation`，本仓无对应服务面）、`ui-flags` 标题栏开关、定时器统一面。
6. **阶段 0 任务 2（死副本删除）未做**：面板族有一半读面仍只存在于副本（跳过的五项），
   删副本会让这些能力彻底不可达；另有 7 个测试文件引用副本。留待面板族补齐后按决策 1a 删。

### 关闭时核对（2026-12-15）

1. 偏差 1 的面板族余项（`/workflows` `/loop` `/group` `/contract` `/council` 与历史面板只读浏览）已按 2026-12-12 用户裁定不做，挂起于 `docs/BACKLOG.md` §5。
2. 偏差 4、5 跳过的 `ui-flags` 与定时器统一面不再单独追：标题栏开关已由 2026-12-12 的标题栏符号组接真实服务（本文件实现记录第 13–16 条），新代无 `clock-base`、排期由 c-sync 承担。
3. 偏差 6 已解决：旧适配层 11 件与 4 份旧用例已于 `bac4883b` 删除。
4. 偏差 2、3 的余项在实现记录中已标「均已完成」，关闭时无需追加。

## 测试与证据

1. 各阶段机械验证：`pnpm -C TUI run check` / `run test` / `run build`、`pnpm run check` / `build` / `test` / `check:docs` 的通过记录见各阶段实现记录与对应提交；完成结论登记在完成索引第 20–22、25、28 行。
2. 真机确认：批 A / C / D 与行为差异五项的真机确认记录见本文件实现记录与后续归档追踪文档（如 `docs/archived/2026-12-14-audit-gap-fixes.md`）；审计表旧代基准不再逐项复检。
3. 2026-12-15 归档整理：本文件只补状态与证据、移动路径，未改代码与测试；复检命令 `pnpm run check:docs` 通过（结果见 `docs/archived/2026-12-15-docs-stale-cleanup.md`）。

## 收尾

1. 接取条目处置：批 A「命令面补齐」、批 C「退出与日志链」、批 D「状态面与滚动档次」已完成（完成索引第 20–22 行）；「TUI 旧代↔新代行为差异待裁定」五项按决策 4–7 定稿并落地；批 B「面板族接线」已接部分完成（索引第 25 行），余项不做并挂起（`docs/BACKLOG.md` §5）；决策 8 Pin / Daemon / Group 三块挂起（同 §5）；决策 9 模型面工具改为单工具 `c_log` 另立条目并完成（索引第 28 行）。
2. 文档回写：TUI 文档由后续条目维护（`TUI/docs/DESIGN.md`、`TUI/README.md`、`TUI/docs/SPEC.md`）；`STATUS.md`、`ROADMAP.md` 按当时约定不改。
3. 归档：本文件与审计文档移入 `docs/archived/`（2026-12-15）；`docs/BACKLOG.md` §5 的引用路径同步为 `docs/archived/`。
4. 遗留：面板族余项与 Pin / Daemon / Group 三块保持挂起；其余偏差已关闭或无待办。
