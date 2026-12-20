# TUI bundle 挂载 `time-context`（默认配置）（接取条目：`docs/BACKLOG.md`「TUI bundle 挂载 `time-context`（默认配置）」）

状态：关闭　　开启：2026-12-20　　关闭：2026-12-20
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 在 `TUI/cordis.patch.yml` 的 `- insert:` 中挂载宿主 `@deepseek-ai/dsh-time-context`，不写 `config`（用默认每 10 分钟最多一次、进程时区）。
2. 同步真实 `fff`（及按脚本行为处理伴随 profile），用 `dsh --profile fff --dump-config` 核对条目进入组合；真实会话需用户重启后生效。
3. 回写 TUI README / `HOST-UPGRADE` / BACKLOG / 完成索引与追踪文档，记录挂载范围与重启后待验证项。

## 调研 （来源：本仓 TUI bundle / `install.sh`、宿主 `dsh-sdk-app` 与 `dsh-time-context` 源码、真实 `fff` profile，2026-12-20）

1. `TUI/cordis.patch.yml` 已有 `- insert:`（`tool-ask-user`、`tui`）与 `session-title-llm` 停挂；`TUI/package.json` 的 `files` 与 `dsh.bundle.patch` 指向 `./cordis.patch.yml`，安装/同步会随包带入 profile。
2. 宿主 `dsh-sdk-app/cordis.patch.yml:97-99` 的挂法为 `- insert: - id: time-context; name: '@deepseek-ai/dsh-time-context'`；`dsh-sdk-preset` 再按预设停挂；`dsh-base` 未挂载。
3. `dsh-time-context/src/index.ts:30-80`：`name = 'time-context'`，`inject = ['agents', 'sessionProjections']`；`Config` 仅 `timeZone?`、`refreshIntervalMs?`（缺省 600000ms）；默认配置即满足用户选定口径。
4. 真实 `fff`：`package.json` bundles 含 `@dsh-toolset/tui`；`cordis.patch.yml` 为 copy 快照用户层（当前未写 time-context）；`fff-test` 的 `@dsh-toolset/tui` 为指向仓库的 link。`install.sh` 文档说明 `--sync` 刷新本仓插件快照、不改写已有 `cordis.patch.yml`；真实快照需 `--sync` 带入更新后的 TUI 包及其 bundle patch。
5. 2026-12-20 08:59 已同步 `f5398e44` 前构建并重启；本轮仅改 TUI bundle 声明与文档，不改 TUI 源码。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 挂载范围（用户 2026-12-20 已定）：
   - a 选定：**挂 TUI bundle（`TUI/cordis.patch.yml`）**；b 只改真实 `fff` 用户层；c 示例 + 真实 `fff` 用户层。
   - 理由：用户选定 a；所有使用 TUI bundle 的 profile（`fff` / `fff-test` / 示例）一致生效，后续 `--sync` 保留；仿照 `tool-ask-user` 由 TUI bundle 显式插入。
2. 插件配置（用户 2026-12-20 已定）：
   - a 选定：**默认配置（不写 `config`）**；b 自定义 `refreshIntervalMs` / `timeZone`。
   - 理由：用户选定 a；默认每 10 分钟最多一次、进程时区，足够 TUI 使用。
3. 真实 profile 同步与生效：
   - 选定：**执行 `sh scripts/install.sh --profile fff --sync` 带入新 TUI 包与 bundle patch，并用 `dsh --profile fff --dump-config` 核对；不重启宿主，重启由用户执行。**
   - 理由：用户选择方案 A 含同步 `fff`；重启会终止当前会话，由用户控制时点。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务            | 做法                                                                                                                               | 涉及文件                                                                                                                                          | 验收                                                                   |
| ---- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 1    | 更新 TUI bundle | 在 `- insert:` 增 `time-context` 行（无 `config`），补注释说明默认口径                                                             | `TUI/cordis.patch.yml`                                                                                                                            | YAML 原格式手改；host dump-config 可见条目且无告警                     |
| 2    | 同步并核对 fff  | `sh scripts/install.sh --profile fff --sync`；核对 `fff` 快照 TUI bundle 含新行；`dsh --profile fff --dump-config` 查 time-context | `~/.dsh/profiles/fff`（用户已批准）、`~/.dsh/profiles/fff-test`（脚本伴随行为）                                                                   | 同步退出码 0；dump-config 退出码 0 且含 `time-context`；旧会话不受影响 |
| 3    | 文档与收尾      | 更新 TUI README / `HOST-UPGRADE` §3.2 第 7 行、§5.3 第 19/20 行、BACKLOG、完成索引；归档追踪文档；format / check / docs            | `TUI/README.md`、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/BACKLOG.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`、本文件 | 检查通过；记录「已同步、待重启」；不自动 commit（待用户确认）          |

### 计划改动文件清单

1. `TUI/cordis.patch.yml`
2. `TUI/README.md`
3. `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`
4. `docs/BACKLOG.md`
5. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`
6. `docs/archived/2026-12-20-tui-bundle-time-context.md`（本文件；关闭时由 `docs/implementation/` 移入）

### 明确不做

1. 不改 TUI 源码与测试（折叠逻辑已于 `f5398e44` 完成）；不写 `config`（默认口径）。
2. 不改真实 `fff` 的 `cordis.patch.yml` 用户层（挂载在 TUI bundle，`--sync` 带入；用户层保留原样）。
3. 不重启宿主（由用户执行）；不自动 commit（待用户确认）。
4. 不改 `Session.events` 条目与 `origin` / workflow 等待验证项。

## 实现记录

1. 2026-12-20：用户选定挂 TUI bundle + 默认配置；登记条目为〔进行中〕，建本追踪文档并完成调研 / 决策 / 规划。
2. `TUI/cordis.patch.yml`：在 `- insert:` 的 `tool-ask-user` 与 `tui` 之间增 `- id: time-context` / `name: '@deepseek-ai/dsh-time-context'`（不写 `config`），补三行注释说明默认口径与折叠展示；YAML 按原格式手改，未过 `yq`。
3. 同步真实 profile：`sh scripts/install.sh --profile fff --sync` 退出码 0；输出含 `收尾自检通过（fff）：--dump-config 解析无告警` 与 `收尾自检通过（fff-test）：--dump-config 解析无告警`；`fff` 快照 TUI 包 09:03:03 更新且 `cordis.patch.yml` 含 `time-context` 行，`fff-test` 的 TUI 为指向仓库的 link、同步可见新行；真实 `fff/cordis.patch.yml` 用户层未改。
4. 临时 `DSH_HOME` 核对：复制 `fff` 的 `package.json` / `cordis.patch.yml` 并链接 `node_modules`，跑 `DSH_HOME=<tmp> dsh --profile fff --dump-config` → rc=0、stderr 空、dump 第 571–572 行含 `- id: time-context` / `name: '@deepseek-ai/dsh-time-context'`；临时目录已删除。
5. 文档：`TUI/README.md` 补 bundle 挂载与默认配置说明；`HOST-UPGRADE` 头部、§3.2 第 7 行、§5.2 状态行、§5.3 第 17 行（08:59 同步）、第 19 行、新增第 20 行、§8 第 6 项；`HOST-PACKAGES.md:1124`、`profiles/README.md:54`、`docs/BACKLOG.md` 基线同步 08:59 同步与 09:03 挂载状态；清理 BACKLOG 条目、完成索引第 98 条；本追踪文档归档。

## 偏差

1. 用户「重启了」后核对发现 08:59 已同步 `f5398e44` 前全部提交；本轮顺带把现行文档中「`fff` 快照 TUI 待同步」的过时句（`HOST-UPGRADE` 第 17 行与头部、`HOST-PACKAGES:1124`、`profiles/README:54`、`BACKLOG` 基线）一并回写，属计划文件清单内的同步状态更新。
2. 未改真实 `fff` 的 `cordis.patch.yml` 用户层；挂载随 TUI bundle 经 `--sync` 带入，`fff/cordis.patch.yml` 仍为 08:31:58 原文件。
3. 未重启宿主；当前运行会话仍为挂载前组合，需用户重启后 `time-context` 才生效。
4. 只改 YAML 声明与文档，无 TS 变更；未重跑 TUI 测试 / 根 build（沿用 `f5398e44` 已验证的 TUI 代码）；以 `install.sh` 自检与临时 `DSH_HOME` `--dump-config` 验证组合。

## 测试与证据

1. `sh scripts/install.sh --profile fff --sync`：退出码 0；`[install] 收尾自检通过（fff）：--dump-config 解析无告警（不实例化插件）`、`[install] 收尾自检通过（fff-test）：--dump-config 解析无告警（不实例化插件）`；`fff` 目录 09:03:03 更新。
2. `grep -n -B1 -A2 time-context ~/.dsh/profiles/fff/node_modules/@dsh-toolset/tui/cordis.patch.yml` → 第 13–14 行 `- id: time-context` / `name: '@deepseek-ai/dsh-time-context'`；`fff-test` TUI link 指向仓库，同含该行。
3. 临时 `DSH_HOME` `dsh --profile fff --dump-config`：`rc=0`、stderr 空、dump 含 `- id: time-context` / `name: '@deepseek-ai/dsh-time-context'`（616 行完整配置）。
4. 文档验证：`format` 作用于改动文档与 `TUI/README.md`（不格式化 YAML）；`pnpm run check:docs:strict` 通过；`git diff --check` 退出码 0。

## 收尾

1. 文档回写：`TUI/README.md`、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/host/HOST-PACKAGES.md`、`profiles/README.md`、`docs/BACKLOG.md`、完成索引第 98 条；本追踪文档归档至 `docs/archived/2026-12-20-tui-bundle-time-context.md`。
2. 遗留：
   - 需用户重启后 `time-context` 才在真实 `fff` 生效；生效后默认每 10 分钟最多一次注入，TUI 显示一行 notice「时间上下文已更新」；如觉频繁/时区不符，可在 `TUI/cordis.patch.yml` 为该行补 `config.refreshIntervalMs` / `config.timeZone`。
   - `/fork` → `/session` 切换仍待用户真机复验；`origin: side/rewind` 与 workflow/子代理真机运行仍待验证；`docs/BACKLOG.md` 仅余 `Session.events` 读取面一项。
