# e2e rc.4 重跑与 c-path inotify 环境限制记录（接取条目：`docs/BACKLOG.md`「e2e 在 rc.4 重跑与状态回填」；「`c-path` 宿主用例触发 inotify `ENOSPC` 告警」）

状态：关闭　　开启：2026-12-19　　关闭：2026-12-19
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 在 `dsh 0.3.0-rc.4` 真宿主与本机模型网关下重跑 `e2e/*.test.ts` 四例（含 `E2E_TOOLS=1` 的工具与审批用例），按实测结果回填 `e2e/README.md` 状态与 `e2e/new-gen.test.ts` 依赖说明。
2. 按用户 2026-12-19 裁定，把 `c-path` 宿主对照用例的 inotify `ENOSPC` 告警定性为环境限制并记录（触发条件、表现、复测结果），关闭该条目，不改代码。
3. 同步 `docs/DEVELOPMENT.md` 的环境依赖指针，清理 `tmp/e2e` 临时产物。

## 调研 （来源：仓库源码 / 本机环境探测 / 既有文档，2026-12-19）

1. **e2e 现状**：`e2e/README.md` 表格记载 2026-12-11（rc.5 时期）实测四例全通过；2026-12-18 升 rc.4 后未重跑；`e2e/new-gen.test.ts:1-10` 顶部注释称需要 `TOLLGATE_API_KEY` 与 `redis-server` / `herdr`，而 README 前置第 4 条称当前四条用例不需要 redis / herdr，需按实测核对。
2. **本机前置探测**：`which dsh` 指向 fnm 安装（宿主 `0.3.0-rc.4`）；`curl http://127.0.0.1:8787/v1/models` 返回 200；`redis-server`、`herdr` 均存在；`script` 由 util-linux 提供；`TOLLGATE_API_KEY` 未设，README 说明可传任意非空值。
3. **e2e 夹具**：`e2e/harness.ts` 把仓内 `profiles/new-gen-batch7/` 复制到 `tmp/e2e/dsh-home` 并以独立 pnpm store 安装（首次约 1 分钟），用 PTY 起 `dsh`；依赖仓库各包 `dist`，须先完成全仓构建。
4. **c-path 告警**：`c-path/tests/host-parity.test.ts` 在并行全量测试时曾触发宿主 watcher 上限 inotify `ENOSPC` 告警（本机 `fs.inotify.max_user_watches=65536`），当次 50/50 仍通过；2026-12-19 单包复测 50/50 通过且无告警；仓库内无 watcher 配置入口。
5. **环境依赖指针**：`docs/DEVELOPMENT.md:31` 写「环境依赖导致的失败与环境告警见 `docs/BACKLOG.md` §1 P2」；本批完成后 `docs/BACKLOG.md` §1 不再保留 c-path / TUI 环境项，需改为实际说明与指针。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. e2e 重跑范围：
   - a 选定：**环境就绪后按 `E2E_TOOLS=1` 全量重跑四例，失败即修，通过后回填 README 与依赖说明**；
   - b 只重跑两条稳定用例；
   - c 暂缓到后续再跑。
   - 理由：用户 2026-12-19 裁定按推荐方案 a；本机 dsh / 网关 / redis / herdr 已就绪，全量约 5 分钟，可一次给出可信状态并暴露 rc.4 回归。
2. c-path inotify 告警：
   - a 选定：**定性为环境限制并记录触发条件与表现（`c-path/TASKS.md` 与 `docs/DEVELOPMENT.md`），关闭条目，不改代码**；
   - b 测试侧降低并行 watcher 占用；
   - c 调整系统 inotify 上限。
   - 理由：用户 2026-12-19 裁定按推荐方案 a；单包复测 50/50 通过且无告警，告警只在并行全量资源紧张时出现，仓库无直接修复点；b 收益不确定且增加测试复杂度，c 超出仓库范围。
3. 环境依赖文档归口：
   - a 选定：**`docs/DEVELOPMENT.md` 记录现行环境依赖口径（c-spawn 跳过条件、e2e 前置、c-path 告警说明），`e2e/README.md` 保留 e2e 完整前置与实测状态**；
   - b 只改 `c-path/TASKS.md` 与 `e2e/README.md`。
   - 理由：a 让开发查用手册给出总览，细节归具体文档，避免删掉 BACKLOG 条目后无可查入口。
4. 范围：
   - 选定：**只改 `e2e/README.md`、`e2e/new-gen.test.ts`、`c-path/TASKS.md`、`docs/DEVELOPMENT.md` 与本追踪文档；不改代码、不跑真机 profile 同步；`tmp/e2e` 临时目录测后清理。**

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务                | 做法                                                                                                | 涉及文件                                 | 验收                                            |
| ---- | ------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------- | ----------------------------------------------- |
| 1    | e2e rc.4 全量重跑   | 集成构建后执行 `TOLLGATE_API_KEY=... E2E_TOOLS=1 pnpm run test:e2e`，核对四例输出与 `tmp/e2e/*.log` | `tmp/e2e/`（临时）                       | 四例实测通过，记录原始输出与耗时                |
| 2    | e2e 状态与依赖回填  | 按实测更新 README 现状表、运行说明与前置；核对 `new-gen.test.ts` 顶部依赖说明                       | `e2e/README.md`、`e2e/new-gen.test.ts`   | README 状态与实测一致；注释与 README 前置无矛盾 |
| 3    | c-path 环境限制记录 | `c-path/TASKS.md` 补 2026-12-19 复核追记；`docs/DEVELOPMENT.md` 更新环境依赖口径与指针              | `c-path/TASKS.md`、`docs/DEVELOPMENT.md` | 记录触发条件、表现与复测结果；无 BACKLOG 死链   |
| 4    | 收尾与验证          | 清理 `tmp/e2e`；`format`、`check:docs:strict`、`git diff --check`；补齐追踪文档各节                 | 本文件                                   | 文档检查通过；临时产物已清理                    |

### 计划改动文件清单

1. `e2e/README.md`
2. `e2e/new-gen.test.ts`
3. `c-path/TASKS.md`
4. `docs/DEVELOPMENT.md`
5. `docs/implementation/2026-12-19-e2e-rc4-and-env-note.md`（本文件；关闭时移入 `docs/archived/`）

### 明确不做

1. 不改 `c-path` 源码 / 用例，不调整系统 `fs.inotify.max_user_watches`，不改变全仓测试并行度。
2. 不新增 e2e 用例、不改断言（除实测暴露的真实问题另记追踪文档外）。
3. 不改 `docs/BACKLOG.md` / 完成索引 / host 文档（由 lead 关闭时统一处理）。
4. 不提交、不推送（按标准流程检查点询问）。

## 实现记录

1. 2026-12-19：登记本条目为〔进行中〕，建本追踪文档并完成调研 / 决策 / 规划。
2. 沙箱环境前置：首跑在文件沙箱会话内失败，四例全部 `skipped`，原因 `profile 依赖安装失败：ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK ... Read-only file system (os error 30)`；根因是本会话 `/run/user/1000` 只读，pnpm 12 把 store 操作锁放在 `XDG_RUNTIME_DIR` 下。把 `XDG_RUNTIME_DIR` 指到可写临时目录（`/tmp/xdg-runtime`）后依赖安装通过；不改 e2e harness，README 运行段补该环境提示，`new-gen.test.ts` 头注释前置同步。
3. 基线全量（2026-12-19，旧 dist，未含本批 TUI/c-boundary 改动）：`XDG_RUNTIME_DIR=/tmp/xdg-runtime TOLLGATE_API_KEY=verify-e2e E2E_TOOLS=1 pnpm run test:e2e` → `pass 3 / fail 1`，首帧、一轮对话、审批三例通过；用例 3「模型面工具：c_log 揭示后调用回结构化回执」失败，断言期望 `/条 \$ 命令记录|无 \$ 命令记录/`。查 `tmp/e2e/tools.log`：c_log 已成功返回 `{"ok":true,"source":"shell","sessionId":"tui-…","count":0,"text":"会话 tui-…: 无 $ 命令记录（会话目录下没有 shell.log）"}`，但 TUI 工具结果最多显示 5 行（首 3 行 + 末 2 行，中间以 `…` 折叠），屏幕可见为 `…"count":0,"text":"会…` 与尾段 `$ 命令记录（会话目录下没有 shell.log）"}`，`无 $ 命令记录` 整句落在折叠区，属过时断言而非回执失败。
4. 断言修正（`e2e/new-gen.test.ts:68-77`）：改为按首尾可见片段断言——`/"ok":true/`、`/"source":"shell"/`、`/命令记录|shell\.log/`，并保留揭示门禁未触发断言；不改变用例意图。
5. 最终全量（全仓构建后，2026-12-19 02:16）：`XDG_RUNTIME_DIR=/tmp/xdg-runtime TOLLGATE_API_KEY=verify-e2e E2E_TOOLS=1 pnpm run test:e2e` → `tests 4 / pass 4 / fail 0 / skipped 0`，`duration_ms 438074.060861`；四例分别为 32.0s / 82.0s / 157.0s / 167.0s。`tmp/e2e/tools.log` 确认 c_log 回执成功、门禁未拦；`approval.log` 确认审批面板与放行回执。
6. 文档回填：`e2e/README.md` 现状改 2026-12-19 rc.4 四例全过，补沙箱 `XDG_RUNTIME_DIR` 提示与前置第 7 条；`e2e/new-gen.test.ts` 头注释改为需要 `dsh` / `script` / 可写 `XDG_RUNTIME_DIR` / `TOLLGATE_API_KEY`，当前四例不需要 redis / herdr；`c-path/TASKS.md` 补 2026-12-19 环境限制追记；`docs/DEVELOPMENT.md:31` 改为现行「环境依赖与告警口径」；`AGENTS.md:25` 同步指针；`docs/host/HOST-PACKAGES.md`、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/BACKLOG.md`、完成索引与归档由 lead 统一处理。
7. 收尾：全仓验证完成后清理 `tmp/e2e/`（临时 `DSH_HOME`、pnpm store、模型覆盖层与 `.log` 现场）与 `tmp/e2e-*.log`。

## 偏差

1. 首跑四例 skipped：原因见实现记录第 2 条（沙箱只读 `XDG_RUNTIME_DIR`），以环境变量改指可写目录解决；未改 harness，已在 `e2e/README.md` 与 `new-gen.test.ts` 注明。
2. 修正用例 3 断言：由整句匹配改为可见首尾片段匹配，原因见实现记录第 3–4 条；属屏幕 5 行折叠下的过时断言，非放宽门禁（`未在当前会话揭示` 反向断言保留）。
3. 计划外补充 `AGENTS.md:25` 与 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §5.3 第 16 行、`docs/host/HOST-PACKAGES.md` 状态行：均为消除旧 `docs/BACKLOG.md` §1 P2 指针 / 回填本轮结果，由 lead 在关闭时统一改；其余计划文件按清单落实。
4. 未改 `c-path` 源码 / 用例，未调系统 `fs.inotify.max_user_watches`，未新增 e2e 用例，未提交 / 推送，未同步真实 profile。

## 测试与证据

1. 最终 e2e 原始输出（`tmp/e2e-final.log`，临时物已清理）：

   ```text
   ✔ 首帧：输入区占位与模型段按配置回填 (32003.849391ms)
   ✔ 一轮对话：提交一句后回合起来并收到回复 (82006.13921ms)
   ✔ 模型面工具：c_log 揭示后调用回结构化回执 (157002.706622ms)
   ✔ 审批面板：c_run 在 ask 模式下等审批，按 1 放行后回执成功 (167003.235703ms)
   ℹ tests 4
   ℹ pass 4
   ℹ fail 0
   ℹ duration_ms 438074.060861
   ```

2. 基线对照原始计数：`tests 4 / pass 3 / fail 1`，失败原因为 `AssertionError: c_log 应回 shell 来源的回执文本`（旧断言见实现记录第 3 条）；tools 现场见 `tmp/e2e/tools.log`（清理前已核对）。
3. c-path 复核：2026-12-19 单包 `pnpm -C c-path run test` → `tests 50 / pass 50 / fail 0` 且无 inotify 告警；本轮干净环境全量中 c-path `pass 50 / fail 0`。
4. 全仓验证（lead 集成后）：`pnpm run check` / `pnpm run build` 21 包全 `OK`；干净环境 `env -u DSH_RESTART_FILE -u DSH_TUI_RESTART_FILE XDG_CONFIG_HOME=/tmp/dsh-test-no-herdr TEST_CACHE=0 pnpm run test` 21 包全 `OK`（`pass 2898 / fail 0 / skipped 1`，TUI 1353；c-boundary 66 含真宿主集成用例；c-spawn 1 例因本机环境跳过）；TUI 带 `DSH_RESTART_FILE` / `DSH_TUI_RESTART_FILE` 全量 `pass 1353 / fail 0`。
5. 文档与格式：`format` 作用于本次改动文件；`pnpm run check:docs:strict` → `✓ check:docs 通过: 97 篇现行 Markdown / 712 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`git diff --check` 退出码 0。
6. 临时物清理核对：`tmp/e2e/` 与 `tmp/e2e-*.log` 已删除；`tmp/` 无本轮残留。

## 收尾

1. 文档回写：`e2e/README.md`、`e2e/new-gen.test.ts`、`c-path/TASKS.md`、`docs/DEVELOPMENT.md`、`AGENTS.md`、`docs/host/HOST-PACKAGES.md`、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`；`docs/BACKLOG.md` 两条已完成条目清理与完成索引第 93 条由 lead 登记。
2. 本追踪文档归档至 `docs/archived/2026-12-19-e2e-rc4-and-env-note.md`。
3. 遗留风险：
   - c-path inotify `ENOSPC` 告警只在高并行负载下可能触发，单包与本次干净全量未见；属环境限制（本机上限 65536）。
   - e2e 用例 3 依赖屏幕可见文本；若后续再调整工具结果折叠策略或描述文案，需同步断言与本文记录。
   - 本批 TUI `/tools`、`/fork`、c-boundary 改动未在真实 `fff` / `fff-test` profile 同步重启验证（仅仓库构建、单测与 e2e 覆盖）；同步后建议人工确认 `/fork`、`/tools` 与 c-flow 执行后门禁表现。
