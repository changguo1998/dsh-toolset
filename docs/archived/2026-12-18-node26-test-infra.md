# Node 26 全仓测试基础设施适配（接取条目：`docs/BACKLOG.md`「Node 26 全仓测试基础设施适配」）

状态：关闭　　开启：2026-12-18　　关闭：2026-12-18
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 在 Node `v26.15.1` 下恢复 `TEST_CACHE=0 pnpm run test` 全仓可用：21 包 `test` 脚本去掉 Node 26 已移除的 `--experimental-transform-types`。
2. 把源码与用例中的不可擦除 TS 语法（构造器参数属性）改为可擦除写法，让 Node strip-only 类型擦除可直接加载。
3. 同步去掉 4 处测试子进程与 `scripts/test-e2e.sh` 的旧参数；同步现行命令文档、历史注记与宿主升级状态注记。
4. 环境依赖导致的失败（c-spawn herdr 测试前置、TUI 退出链环境变量继承、c-path inotify 告警）不在本次修复范围，只复核并登记。

## 调研 （来源：仓库源码 / 既有文档 / 实测，2026-12-18）

1. 运行环境：当前 `node -v` = `v26.15.1`，`pnpm -v` = `12.29.0`；本机同时装有 `v24.16.0`（`process.features.typescript` 均为 `strip`，支持默认 strip-only）。当前 DSH 会话环境带 `DSH_RESTART_FILE`；`HERDR_SOCKET_PATH` / `XDG_CONFIG_HOME` 未设；实际 herdr socket 在 `~/.config/herdr/herdr.sock`（存在），而 `c-spawn` 的 `resolveConfig` 缺省路径是 `~/herdr/herdr.sock`（不存在），`c-spawn/tests/live.test.ts:36-44` 的跳过判定用 `~/.config/herdr/herdr.sock`，与配置缺省不一致。
2. 21 包 `package.json:12` 的 `test` 脚本均为 `node --experimental-transform-types --test 'tests/*.test.ts'`；`scripts/test-e2e.sh:20` 也带旧参数。Node 26 已无该参数（`node --help` 仅列 `--experimental-strip-types, --no-strip-types`），全仓测试在参数解析阶段即失败。
3. 用 TS 5.9.3 AST 扫描全部 710 个 `.ts`（`c-*`、`preference-analysis`、`TUI`、`e2e`、`dev`、`scripts`）：不可擦除语法仅 14 处构造器参数属性，分布在 8 个文件——`c-parse/src/index.ts:371`、`c-command/src/index.ts:122-124`、`c-sync/src/alias.ts:30`、`c-sync/src/lock.ts:48`、`c-sync/src/resource.ts:94`、`c-sync/src/store.ts:469-470`、`c-push/tests/fake-host.ts:112,138`、`TUI/tests/helpers/screenEmu.ts:19-20,23`；无 enum / namespace / import-equals。
4. 以命令行 `tsc -p tsconfig.json --noEmit --erasableSyntaxOnly` 逐包探测：`c-parse` / `c-command` / `c-sync` / `c-push` / `TUI` 报 TS1294 且位置与上条一致；`c-flow` / `c-tool` 无报错。
5. 测试子进程传旧参数共 4 处：`TUI/tests/layout-hang-guard.test.ts:77`、`TUI/tests/renderer-fatal.test.ts:67`、`c-channel/tests/live.test.ts:100`、`c-sync/tests/helpers/worker-client.ts:48`；`e2e` 经 `scripts/test-e2e.sh` 起用例，无其他 `process.execPath` 直起 TS 的测试入口。
6. 文档现状：`docs/DEVELOPMENT.md:14,31`、`AGENTS.md:20,25`、`README.md:9,66`、`README.zh.md:9,66`、`docs/BACKLOG.md:9` 仍写当前需 Node 24 / Node 26 测试失败；19 包 38 篇 `PLAN.md` / `TASKS.md` 有「Node 26 适配见 `docs/BACKLOG.md` §1 第 1 条」历史注记（`c-flow/TASKS.md:4` 还写着逐文件运行要加旧参数）；`c-channel/TASKS.md:33`、`c-sync/TASKS.md:34`、`c-guide/TASKS.md:48` 记有待修；`docs/host/HOST-UPGRADE-0.3.0-rc.4.md:6,295` 与 `docs/host/HOST-PACKAGES.md:1124` 仍列 Node 26 全仓测试为待后续。
7. 既有环境依赖复核（不在本次修复范围，见 `docs/BACKLOG.md` P2「测试环境外部依赖与隔离」）：`c-spawn` 在 Node 26 下直接运行 `node --test 'tests/*.test.ts'` 为 `97/98`，失败原因是测试跳过前置用 `~/.config/herdr/herdr.sock`、配置缺省用 `~/herdr/herdr.sock`，二者不一致导致未跳过而真会话断言失败；TUI 退出链有 2 例受 `DSH_RESTART_FILE` 环境影响；`c-path` 的 inotify `ENOSPC` 告警不影响 50/50 通过。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 去掉旧参数后的运行方式：
   - a 选定：**源码与用例改为可擦除 TS 写法，并移除全部 `--experimental-transform-types`**；
   - b 改用 tsc 预编译测试或额外 TS loader；
   - c 保留 Node 24 运行测试。
   - 理由：Node 26 默认 strip-only 且已移除旧参数；不新增依赖、不改构建与测试结构；Node 24.16 同样支持 strip-only，可兼容两版本。
2. 参数属性改写方式：
   - a 选定：**改为显式字段声明 + 构造器赋值（保持原可见性与只读性）**；
   - b 改为 `#private` 私有字段；
   - c 删除相关属性。
   - 理由：改动最小，运行期字段与类型语义保持；不改变测试断言与外部可见面。
3. 子进程与 e2e 脚本：
   - a 选定：**4 处测试子进程与 `scripts/test-e2e.sh` 一并移除旧参数**；
   - b 只改 4 处测试子进程，保留 e2e 脚本。
   - 理由：空参数在 Node 26 下同样会 `bad option`，属于同一基础设施；e2e 本身仍不在本次重跑范围。
4. 历史文档注记：
   - a 选定：**更新 38 篇 `PLAN.md` / `TASKS.md` 的历史注记，去掉对将清理的 BACKLOG 条目的引用，写明现行包脚本口径与历史命令含旧参数；`c-flow/TASKS.md` 第 4 行现行口径同步改掉旧参数**；
   - b 逐行替换历史表格命令；
   - c 不改历史注记。
   - 理由：保留历史实录、避免清理 BACKLOG 后留下死链；现行命令以 `docs/DEVELOPMENT.md` 为准。
5. 环境依赖失败：
   - a 选定：**只复核并登记，不修复**（用户选定范围：仅 Node 26 测试基础设施）；
   - b 同时修 c-spawn 跳过前置与 TUI 环境隔离。
   - 理由：用户明确选择仅修 Node 26 基础设施；环境项在 `docs/BACKLOG.md` P2 已登记，本次补明实际根因，后续单独接取。
6. 是否给 21 包 tsconfig 增加 `erasableSyntaxOnly` 防退化：
   - a 选定：**本次不加**（不在用户选定的文件范围内），只用命令行 `--erasableSyntaxOnly` 作验证；后续需要时另开条目；
   - b 同步写入 21 包 tsconfig。
   - 理由：保持最小范围；本次已用命令行探测确认改写后无其他不可擦除语法，若后续需要常驻防退化再单独立项。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务                 | 做法                                                                                                                                                                                                      | 涉及文件                                                                                       | 验收                                                                 |
| ---- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1    | 源码与用例语法改写   | 8 文件 14 处构造器参数属性改为显式字段声明 + 构造器赋值                                                                                                                                                   | `c-parse` / `c-command` / `c-sync` / `c-push` / `TUI` 共 8 文件                                | 各包 `tsc --noEmit --erasableSyntaxOnly` 无 TS1294；`pnpm run check` |
| 2    | 测试脚本与子进程参数 | 21 包 `package.json` 的 `test` 脚本、`scripts/test-e2e.sh`、4 处测试子进程去掉 `--experimental-transform-types`；`c-flow/tests/current-task.test.ts:8` 注释命令同步                                       | 21 包 `package.json`、`scripts/test-e2e.sh`、4 个测试文件、`c-flow/tests/current-task.test.ts` | 全仓 `grep` 现行代码无旧参数；`TEST_CACHE=0 pnpm run test`           |
| 3    | 现行文档与状态注记   | 更新 `DEVELOPMENT` / `AGENTS` / 根 README 双语、BACKLOG 基线与 P2 根因；更新 38 篇历史注记与 3 篇追记；更新 host 2 篇状态；收尾补完成索引                                                                 | 见下方清单                                                                                     | `pnpm run check:docs:strict` 通过；无死链                            |
| 4    | 验证与收尾           | `pnpm run check`、`pnpm run build`、`TEST_CACHE=0 pnpm run test`（Node 26；隔离环境对照）、e2e 脚本检查、`check:docs:strict`、`format`、`git diff --check`；归档追踪文档、清理 BACKLOG 条目、登记完成索引 | 本文件、BACKLOG、完成索引                                                                      | 全仓验证结果与遗留项记录在「测试与证据」                             |

### 计划改动文件清单

1. 源码与用例：`c-parse/src/index.ts`、`c-command/src/index.ts`、`c-sync/src/alias.ts`、`c-sync/src/lock.ts`、`c-sync/src/resource.ts`、`c-sync/src/store.ts`、`c-push/tests/fake-host.ts`、`TUI/tests/helpers/screenEmu.ts`。
2. 测试子进程与脚本：`TUI/tests/layout-hang-guard.test.ts`、`TUI/tests/renderer-fatal.test.ts`、`c-channel/tests/live.test.ts`、`c-sync/tests/helpers/worker-client.ts`、`scripts/test-e2e.sh`、`c-flow/tests/current-task.test.ts`、21 包 `package.json`（`c-boundary`、`c-cascade`、`c-channel`、`c-command`、`c-constrain`、`c-file`、`c-flow`、`c-flow-pipeline8`、`c-flow-plan`、`c-group`、`c-guide`、`c-memory`、`c-parse`、`c-path`、`c-push`、`c-run`、`c-spawn`、`c-sync`、`c-tool`、`preference-analysis`、`TUI`）。
3. 现行文档：`docs/DEVELOPMENT.md`、`AGENTS.md`、`README.md`、`README.zh.md`、`docs/BACKLOG.md`、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/host/HOST-PACKAGES.md`。
4. 历史注记：19 包的 `PLAN.md` / `TASKS.md` 共 38 篇（`c-boundary`、`c-cascade`、`c-channel`、`c-command`、`c-constrain`、`c-file`、`c-flow`、`c-flow-pipeline8`、`c-flow-plan`、`c-group`、`c-guide`、`c-memory`、`c-parse`、`c-path`、`c-push`、`c-run`、`c-spawn`、`c-sync`、`c-tool`）；另 `c-channel/TASKS.md`、`c-sync/TASKS.md`、`c-guide/TASKS.md` 的追记条目。
5. 流程文档：`docs/implementation/2026-12-18-node26-test-infra.md`（本文件；关闭时移入 `docs/archived/`）、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`。

### 明确不做

1. 不修 TUI `/tools`、`/fork`，不修 `c-boundary` post-execute `deny`、TUI 空会话 live 集合、`config-hot-update.ts` 签名等既有缺陷。
2. 不处理 `apply_patch` D4 裁定、profile 配置核对、e2e 在 rc.4 重跑。
3. 不修 c-spawn herdr 测试前置、TUI 退出链 `DSH_RESTART_FILE` 环境隔离、c-path inotify `ENOSPC` 告警，只登记。
4. 不改业务行为、不改用例断言与数量；不给 21 包 tsconfig 加 `erasableSyntaxOnly`；不新增依赖。
5. 不提交、不推送（按标准流程检查点询问）。

## 实现记录

1. 2026-12-18：登记 `docs/BACKLOG.md` 条目为〔进行中〕，建本追踪文档并完成调研 / 决策 / 规划；用户选择范围「仅 Node 26 测试基础设施」，并选择决策文档合并到关闭后提交。
2. 2026-12-18：改写 8 文件 14 处构造器参数属性为显式字段 + 构造器赋值（不改可见性、只读性与方法体）：`c-parse/src/index.ts:370-375`（`cacheLimit` 改为 `number | undefined` 字段）、`c-command/src/index.ts:120-130`、`c-sync/src/alias.ts:28-34`、`c-sync/src/lock.ts:47-53`、`c-sync/src/resource.ts:91-98`、`c-sync/src/store.ts:467-476`、`c-push/tests/fake-host.ts:100-144`、`TUI/tests/helpers/screenEmu.ts:9-32`。
3. 2026-12-18：21 包 `package.json` 的 `test` 脚本统一改为 `node --test 'tests/*.test.ts'`（脚本按旧串精确匹配 21/21 替换，无其他脚本改动）。
4. 2026-12-18：4 处测试子进程与 e2e 脚本去旧参数——`TUI/tests/layout-hang-guard.test.ts:75-79`、`TUI/tests/renderer-fatal.test.ts:65-69`（均简化 `spawnSync(process.execPath, [probe], …)`）、`c-channel/tests/live.test.ts:98-109`、`c-sync/tests/helpers/worker-client.ts:46-48`（保留 `--no-warnings`）、`scripts/test-e2e.sh:20`；`c-flow/tests/current-task.test.ts:8` 注释命令改为仓库根可执行的 `node --test c-flow/tests/current-task.test.ts`（先试 `pnpm -C c-flow exec … tests/…` 被 `check:docs` 的 `comment.path-shorthand` 拦下，改为从仓库根写完整路径），实测 `tests 6 / pass 6 / fail 0`。
5. 2026-12-18：文档同步分工——agent-5 负责 `README.md` / `README.zh.md` / `AGENTS.md` / `docs/DEVELOPMENT.md` / 19 包 38 篇 `PLAN.md` 与 `TASKS.md` 历史注记 / 3 篇追记 / host 2 篇状态；lead 负责 `docs/BACKLOG.md`（补 P2 根因、登记 c-sync 竞态、收尾清理条目）与完成索引。
6. 2026-12-18：途中发现并登记两处并行负载下的测试时序竞态——`c-sync/tests/queue.test.ts:189-195`（未处理拒绝）与 `c-push/tests/turn.test.ts:232-240`（`whenIdle` 拒绝后 `sleep(5)` 过紧），详见「测试与证据」与 `docs/BACKLOG.md` P2；未在本任务修复。
7. 2026-12-18：格式化与静态检查——改动 TS / sh 已执行 `format`，`sh -n scripts/test-e2e.sh` 退出码 0；`pnpm run check` 21 包全 `OK`；21 包逐一执行 `tsc -p tsconfig.json --noEmit --erasableSyntaxOnly` 全部 `OK`（0 处 TS1294）；`pnpm run build` 21 包全 `OK`（format 后二次 build：20 包 `CACHE`、TUI `OK`）。

## 偏差

1. 环境依赖失败未修：按用户选定范围只登记，不修 `c-spawn` 跳过前置与 `resolveConfig` 缺省不一致、TUI 退出链对 `DSH_RESTART_FILE` 的继承、`c-path` inotify 告警；已在 `docs/BACKLOG.md` P2 补明 c-spawn 实际根因。
2. 未给 21 包 tsconfig 加 `erasableSyntaxOnly`（决策 D6 a；不在用户选定的文件范围内），仅用命令行参数验证全部 21 包通过；后续如要常驻防退化另开条目。
3. 两处并行负载测试竞态（`c-sync` 队列未处理拒绝、`c-push` `whenIdle` 失败回退 `sleep(5)`）为本次全量测试途中新暴露问题，按范围只登记不修；两者各自在多次全量中各出现 1 次，单跑各 5 次与后续全量未复现。
4. 文档与收尾按流程在最终验证后完成：44 篇文档由 agent-5 同步、收尾项与归档由 lead 完成，最终检查结果见「测试与证据」第 7 条。

## 测试与证据

1. **Node 26 首轮全量（当前 DSH 环境，`DSH_RESTART_FILE` 在场）**：`TEST_CACHE=0 pnpm run test` → 退出码 1；18 包 `OK`，`c-sync` 73/74（1 例未处理拒绝竞态）、`c-spawn` 97/98（herdr 跳过前置路径不一致）、TUI 2 例环境敏感失败（`app-ctrl-c`「窗口内第二次 Ctrl+C…」与 `app-exit-commands`「/restart 未声明交接文件…」）；其余含 `c-parse 93`、`c-command 84`、`c-path 50`、`c-cascade 60`、`c-boundary 63`、`c-tool 101`、`c-memory 93`、`c-constrain 62`、`c-run 128`、`c-channel 95`、`c-guide 91`、`c-push 92`、`c-flow 219`、`c-flow-plan 13`、`c-flow-pipeline8 13`、`c-file 43`、`c-group 68`、`preference-analysis 2` 均 `fail 0`。
2. **Node 26 次轮全量（`env -u DSH_RESTART_FILE`）**：`env -u DSH_RESTART_FILE TEST_CACHE=0 pnpm run test` → 退出码 1；20 包 `OK`（TUI 1337/1337、`c-sync` 74/74 全过），仅 `c-spawn` 97/98（既有环境依赖，非 Node 26 退化）。
3. **环境敏感项复核**：`cd TUI && env -u DSH_RESTART_FILE node --test tests/exit-flow.test.ts tests/app-exit-commands.test.ts` → 9/9 通过；`app-ctrl-c.test.ts` 同环境 6/6 通过；`c-sync` 单独 `node --test tests/queue.test.ts` 连跑 5 次均 7/7 通过；`cd c-spawn && XDG_CONFIG_HOME=/tmp/dsh-no-herdr-timeout-<pid> node --test 'tests/*.test.ts'` → `tests 98 / pass 97 / skipped 1 / fail 0`（真会话用例按 `herdr-channel-missing` 跳过）。
4. **静态验证**：`pnpm run check` → 21 包 `OK`；`pnpm run build` → 21 包 `OK`；21 包 `--erasableSyntaxOnly` 全部 `OK`；`sh -n scripts/test-e2e.sh` 退出码 0；`node --test c-flow/tests/current-task.test.ts` → 6/6。
5. **Node 26 隔离环境全量**：`env -u DSH_RESTART_FILE XDG_CONFIG_HOME=/tmp/dsh-node26-no-herdr-<pid> TEST_CACHE=0 pnpm run test` 第 1 次因 `c-push` `whenIdle` 回退时序竞态 1 例失败（91/92），第 2 次 21 包全部 `OK`、退出码 0（TUI 1337、c-flow 219、c-run 128、c-tool 101、c-channel 95、c-parse 93、c-memory 93、c-push 92、c-guide 91、c-command 84、c-sync 74、c-group 68、c-boundary 63、c-constrain 62、c-cascade 60、c-path 50、c-file 43、c-flow-plan 13、c-flow-pipeline8 13、c-spawn 97（1 跳过）、preference-analysis 2；合计 `pass 2878 / fail 0 / skipped 1`）。
6. **Node 24.16 兼容性全量**：`PATH=$HOME/.local/share/fnm/node-versions/v24.16.0/installation/bin:$PATH env -u DSH_RESTART_FILE XDG_CONFIG_HOME=/tmp/dsh-node24-no-herdr-<pid> TEST_CACHE=0 pnpm run test` → 21 包全部 `OK`、退出码 0（同批用例计数，`pass 2878 / fail 0 / skipped 1`）。
7. **文档与差异检查**：本次改动 Markdown 与 TS / sh 均已执行 `format`；`pnpm run check:docs:strict` → `✓ check:docs 通过: 97 篇现行 Markdown / 710 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`git diff --check` 退出码 0。

## 收尾

1. 回写文档：`README.md` / `README.zh.md` / `AGENTS.md` / `docs/DEVELOPMENT.md` 改为 Node 26 基线并去掉旧参数口径；19 包 38 篇 `PLAN.md` / `TASKS.md` 历史注记改为现行包脚本口径；`c-channel/TASKS.md`、`c-sync/TASKS.md`、`c-guide/TASKS.md` 追记改为已处理；`docs/host/HOST-UPGRADE-0.3.0-rc.4.md` 与 `docs/host/HOST-PACKAGES.md` 状态改为已完成；`docs/BACKLOG.md` 基线、P2 根因与新增两处测试竞态条目更新。
2. BACKLOG 清理：`docs/BACKLOG.md` 移除「Node 26 全仓测试基础设施适配」条目（只留未完成项），完成记录补入历史完成句。
3. 完成登记：`docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 追加第 84 条；BACKLOG 历史完成句范围改为第 61–103 行。
4. 追踪文档归档：本文件从 `docs/implementation/` 移入 `docs/archived/2026-12-18-node26-test-infra.md`。
5. 临时物清理：`tmp/test-node26-actual.log`、`tmp/test-node26-cleanenv.log`、`tmp/test-node24-isolated.log`、`tmp/test-node26-isolated.log`、`tmp/test-node26-isolated-r3.log`、`tmp/scan-nonerasable.mjs` 已删除；`/tmp/erasable-*.log`、`/tmp/dsh-node24-no-herdr-*`、`/tmp/dsh-node26-no-herdr-*`、`/tmp/dsh-no-herdr-timeout-*` 已清理；未改真实 profile、tmux 会话或仓库外配置。
6. 遗留风险：① 两处并行负载测试竞态与 c-spawn herdr 测试前置路径不一致、TUI 退出链 `DSH_RESTART_FILE` 环境敏感、c-path inotify 告警均未修，已登记 `docs/BACKLOG.md` §1 P2；② 未给 21 包 tsconfig 加 `erasableSyntaxOnly` 常驻防退化；③ 未重跑 e2e。
7. 关闭点提交：待用户确认；提交范围与粒度由用户决定。
