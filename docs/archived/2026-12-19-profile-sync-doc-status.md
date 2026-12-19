# 文档：同步真实 profile 同步/重启状态与后续修复记录（接取条目：`docs/BACKLOG.md`「文档：同步真实 profile 同步/重启状态与后续修复记录」）

状态：关闭　　开启：2026-12-19　　关闭：2026-12-19
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 更新现行文档中过时的「真实 profile 未同步」「当前 PID 3288605」等表述，使其与 2026-12-19 23:16 已同步 D4/D6、`c_tool_query` 修复并重启验收的事实一致。
2. 区分已同步项与未同步项：D4/D6 与 `c_tool_query` 修复已同步真实 `fff` / `fff-test` 并重启验收；`c-spawn` socket 缺省修复（`8b25f824`）只重建仓库 `dist`，真实 `fff` 快照未同步（`fff-test` 为 link 形态已指向仓库新构建）。
3. 历史归档文档不改；不改代码、测试、真实 profile 或仓库外配置。

## 调研 （来源：当前文档 / 真实 profile 文件核对 / 既有验收记录，2026-12-19）

1. **当前文档过时点**：
   - `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`：§3.2 第 12 项写真实 `~/.dsh/profiles/fff`「未读」；§5.1 D6 写「只改仓内 profiles、不同步真实 profile」；§5.3 第 1 行写「当前 PID 3288605」；§5.3 第 9 行写「只改仓内 profiles，真实 `fff` / `fff-test` 未同步」；§8 第 3 条又写「用户同步并重启真实 `fff` / `fff-test`」，前后矛盾。
   - `docs/host/HOST-PACKAGES.md:1124` 写 D4/D6 后「真实 `fff` / `fff-test` 未同步」，未记录 `c_tool_query` 修复与真实 profile 同步。
   - `profiles/README.md:54` 写「只改仓内 profiles，真实 `~/.dsh/profiles/fff` / `fff-test` 未同步」。
   - `c-tool/TASKS.md:41` 写「真机未重装，真实 profile 未同步」；`c-tool/PLAN.md:112` 写「真实 profile 未同步（D6 选 a）」，均未记录后续同步与 `c_tool_query` 修复生效。
2. **D4/D6 真实 profile 同步事实**：备份位于 `~/.dsh/backups/2026-12-19-profile-d4-20261219-225528/`；执行 `sh scripts/install.sh --profile fff --sync --skip-build` 退出码 0，`--dump-config` 自检通过；人工为真实 `fff` / `fff-test` 的 `cordis.patch.yml` 补 D6 注释并校验 YAML；`fff` 快照刷新（`initial=14`、`apply_patch=true`），`fff-test` 为 link 形态。
3. **23:16 重启验收事实**：进程 PID `1713344`，23:16:29 启动 `dsh --profile fff -c`；`fff` / `fff-test` 的 `c-tool/dist/src/index.js` 于 23:16:26–28 更新并含修复代码；最新请求头 39 工具 = 22 初始完整 + 17 短说明 / 占位；运行期 `c_tool_query` 实测 `apply_patch` / `read` 回「是初始工具」，`exit_plan_mode` / `no_such_tool` 回 catalog 缺失。
4. **`c-spawn` 本次修复同步事实**：提交 `8b25f824` 后仓库 `c-spawn/dist/src/config.js` 已重建；实测 `fff` 快照中的 `~/.dsh/profiles/fff/node_modules/@dsh-toolset/c-spawn/dist/src/config.js` 仍为 23:16 的旧构建（不含 `.config` 回退）；`fff-test` 的该包目录为指向仓库的符号链接，已指向新构建。故真实 `fff` 未同步本次修复，`fff-test` 新进程可见。
5. **归档文档**：`docs/archived/2026-12-19-d4-apply-patch-profile.md`、`docs/archived/2026-12-19-c-tool-query-initial-host-tools.md`、`docs/archived/2026-12-19-c-spawn-socket-default.md` 与完成索引记录任务关闭时点状态，本次不改。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 更新范围：
   - a 选定：**按用户选择的推荐范围，更新 5 份现行文档（`HOST-UPGRADE-0.3.0-rc.4.md`、`HOST-PACKAGES.md`、`profiles/README.md`、`c-tool/TASKS.md`、`c-tool/PLAN.md`）**；
   - b 只更新 host 升级文档；
   - c 连同历史归档文档一并改写。
   - 理由：用户 2026-12-19 选择推荐范围；归档文档是任务关闭时点的历史记录，不应改写；现行文档需反映当前状态。
2. `HOST-UPGRADE-0.3.0-rc.4.md` 写法：
   - a 选定：**§5.3 补第 10 行（D4/D6 与 `c_tool_query` 修复同步/重启）与第 11 行（`c-spawn` 修复仅同步到 `fff-test` link、`fff` 快照未同步）；同步修订 §3.2 第 12 项「未读」、§5.1 D4/D6、§5.3 第 1 行 PID 与第 9 行「未同步」**；
   - b 只改 §5.3 第 9 行。
   - 理由：该文档是宿主面现状知识，前后矛盾会误导后续升级与核查；按行区分「D4/D6 裁定 → 后续同步 → 后续修复」保留时间线。
3. `c-spawn` 未同步项表述：
   - a 选定：**明确写「真实 `fff` 快照未同步；`fff-test` 为 link 形态已指向仓库新 dist；需 `--sync` + 重启后于 `fff` 生效」**；
   - b 只写「真实 profile 未同步」。
   - 理由：实测 `fff` 为快照拷贝、`fff-test` 为符号链接，二者状态不同；写清差异避免误判。
4. 验证：
   - a 选定：**`format` 改动文件 + `pnpm run check:docs:strict` + `git diff --check` + 检索现行文档确认不再出现「真实 profile 未同步」等过时句**；文档改动不跑全仓测试；
   - b 另跑全仓 `check` / `build` / `test`。
   - 理由：本次不改代码与配置；文档检查与差异检查足以验证一致性。
5. 范围：
   - 选定：**只改上述 5 份现行文档与 BACKLOG / 完成索引 / 本追踪文档；不改代码、测试、真实 profile 或仓库外配置；不提交，待关闭点询问。**

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务                       | 做法                                                                                                               | 涉及文件                                                                                 | 验收                                           |
| ---- | -------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- | ---------------------------------------------- |
| 1    | host 升级文档同步          | 修正 §3.2 第 12 项、§5.1 D4/D6、§5.3 第 1/9 行，新增第 10/11 行；`HOST-PACKAGES.md` 注记同步                       | `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/host/HOST-PACKAGES.md`                     | 文档表述与 23:16 验收及 `c-spawn` 同步事实一致 |
| 2    | profiles / c-tool 文档同步 | 更新 `profiles/README.md` 的「未同步」句；`c-tool/TASKS.md`、`c-tool/PLAN.md` 补后续同步与 `c_tool_query` 修复追记 | `profiles/README.md`、`c-tool/TASKS.md`、`c-tool/PLAN.md`                                | 三处不再保留过时的「真实 profile 未同步」结论  |
| 3    | 流程收尾与验证             | 关闭条目、登记完成索引第 89 条、归档追踪文档；`format` / `check:docs:strict` / `git diff --check`                  | `docs/BACKLOG.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`、本文件 | 文档检查全过、无旧句残留                       |

### 计划改动文件清单

1. `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`
2. `docs/host/HOST-PACKAGES.md`
3. `profiles/README.md`
4. `c-tool/TASKS.md`
5. `c-tool/PLAN.md`
6. `docs/BACKLOG.md`
7. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`
8. `docs/implementation/2026-12-19-profile-sync-doc-status.md`（本文件；关闭时移入 `docs/archived/`）

### 明确不做

1. 不改任何历史归档文档（含既有追踪文档、完成索引既有条目）。
2. 不改代码、测试、`profiles/` 配置、真实 `~/.dsh/profiles/fff` / `fff-test` 或仓库外配置；不执行 `install.sh --sync`、不重启宿主。
3. 不修改 `docs/archived/2026-12-19-c-spawn-socket-default.md` 与完成索引第 88 条的历史表述（其记录关闭时点状态；`fff-test` link 口径在本追踪文档与现行文档中修正）。
4. 不提交、不推送（按标准流程检查点询问）。

## 实现记录

1. 2026-12-19：登记本条目为〔进行中〕，建本追踪文档并完成调研 / 决策 / 规划。
2. 2026-12-19：更新 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`（§3.2 第 12 项、§5.1 D4/D6、§5.2 状态与第 9 行、§5.3 标题与第 1/9 行并新增第 10/11 行、§8 第 3 条）、`docs/host/HOST-PACKAGES.md:1124`、`profiles/README.md:54`、`c-tool/TASKS.md`、`c-tool/PLAN.md`。
3. 2026-12-19：核对真实 profile 文件：`fff` 快照中 `c-spawn/dist/src/config.js` 为 23:16 旧构建；`fff-test` 的 `@dsh-toolset/c-spawn` 为指向仓库的符号链接，已指向新 dist；文档按实际区分已同步 / 未同步。
4. 2026-12-19：关闭条目——`docs/BACKLOG.md` §1 移除本条目并恢复其余 #1–#8，历史区补记录与范围「第 61–108 行」；完成索引追加第 89 条；本文件移入 `docs/archived/`。
5. 2026-12-19：`format`、`pnpm run check:docs:strict`、`git diff --check` 与现行文档 grep 检查（结果见测试与证据）。

## 偏差

1. **历史归档文档不改**：`docs/archived/2026-12-19-d4-apply-patch-profile.md` 与完成索引第 85/88 条仍保留任务关闭时点的「真实 profile 未同步」记录；`fff-test` 实为 link 形态、已指向仓库新 dist，现行文档已按实际写明。
2. **未同步真实 `fff`**：未执行 `install.sh --sync`、未重启宿主；`c-spawn` 修复仅在仓库与 `fff-test` link 可见，真实 `fff` 快照仍未同步。
3. **未改代码与配置**：本次只改文档；未跑全仓 `check` / `build` / `test`，仅做文档检查与差异检查。
4. **表格重排**：`HOST-UPGRADE-0.3.0-rc.4.md` §5.3 新增第 10/11 行后列宽变化，`format` 重排了该表与 §5.1 表对齐（内容未删改）。

## 测试与证据

1. **格式与文档检查**：改动文件执行 `format`；`pnpm run check:docs:strict` → `✓ check:docs 通过: 97 篇现行 Markdown / 710 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`git diff --check` 退出码 0。
2. **真实 profile 核对**：`ls -l ~/.dsh/profiles/fff/node_modules/@dsh-toolset/c-spawn/dist/src/config.js` → 7389 字节、mtime 23:16（旧构建，无 `.config` 回退）；`ls -ld ~/.dsh/profiles/fff-test/node_modules/@dsh-toolset/c-spawn` → 指向仓库的符号链接，`config.js` 为 7458 字节（含 `.config` 回退）；与文档「`fff` 快照未同步、`fff-test` link 新 dist」一致。
3. **现行文档 grep**：检索 `未同步`、`PID 3288605`、`（未读）`、`未读取`，排除历史归档与本追踪文档后，残留均为带「当时 / 后续已同步」限定或仍成立的预研记录，无未限定语境的旧状态句。
4. **差异范围**：`git diff --stat` 仅含 5 份现行文档 + `docs/BACKLOG.md` + 完成索引 + 本文件；无代码、配置、真实 profile 改动。

## 收尾

1. 回写文档：`HOST-UPGRADE-0.3.0-rc.4.md`、`HOST-PACKAGES.md`、`profiles/README.md`、`c-tool/TASKS.md`、`c-tool/PLAN.md`；`docs/BACKLOG.md` 历史完成句与完成索引第 89 条。
2. BACKLOG 清理：移除「文档：同步真实 profile 同步/重启状态与后续修复记录」条目，其余 8 条恢复 #1–#8 编号。
3. 完成登记：`docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 追加第 89 条；BACKLOG 历史完成句范围改为第 61–108 行。
4. 追踪文档归档：本文件从 `docs/implementation/` 移入 `docs/archived/2026-12-19-profile-sync-doc-status.md`。
5. 临时物清理：无仓内临时文件新增；未改代码、配置、真实 profile 与仓库外配置。
6. 遗留风险：① 真实 `fff` 快照未同步 `c-spawn` 修复（需另行 `--sync` + 重启）；② 历史归档文档保留当时「未同步」记录；③ `llm-pi-ai` 模型目录核对仍不在范围。
7. 关闭点提交：待用户确认；提交范围与粒度由用户决定。
