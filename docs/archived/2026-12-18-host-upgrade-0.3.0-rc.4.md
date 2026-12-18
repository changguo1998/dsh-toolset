# 宿主抬版：`dsh 0.3.0-rc.4` 的安装脚本默认版本、Node 门槛、engines、依赖锁与文档（接取条目：`docs/BACKLOG.md`「宿主抬版：dsh 0.3.0-rc.4 的安装脚本默认版本、Node 门槛、engines 与文档」）

状态：关闭　　开启：2026-12-18　　关闭：2026-12-18
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 按用户 2026-12-18 在「a 临时安装包装脚本 / b 正式宿主抬版 / c 升级真实 profile」中选择的 **b**，完成 `dsh 0.2.2-rc.5 → 0.3.0-rc.4` 的正式工程基线抬版：`scripts/install.sh` 默认版本与 Node 门槛、根 `package.json` devDep 与 `pnpm-lock.yaml`、21 个子包 `engines.node`、`scripts/test-install.sh`、相关文档。
2. 范围以 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §5.2 为基础，只做用户列出的抬版项；不改 TUI `/tools`、`/fork`、`apply_patch` 出厂裁定、profile 配置取舍、`DSH-CTX-API.md`（只读）、Node 26 全仓测试基础设施，不改真实 `~/.dsh` profile 与临时 `tmp/rc4-home` 配置。
3. 机械验收：`scripts/install.sh` 默认安装 `0.3.0-rc.4`、Node 门槛精确匹配 `^24.22.3 || >=26.13.1`；`scripts/test-install.sh` 全过；根 devDep 锁与安装到 rc.4；21 包 engines 一致；`check` / `build` / 相关测试 / `check:docs` 通过；文档版本口径同步。

## 调研 （来源：`docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §5.2 / 本仓源码 / 当前环境）

1. 当前环境：Node `v26.15.1` 已是 fnm 默认环境，`dsh --version` = `0.3.0-rc.4`；临时 `DSH_HOME=tmp/rc4-home` 已装 rc.4（`fff` / `fff-test`）并复制 live 模型配置，用户确认可正常启动；真实 `~/.dsh/profiles/fff` 未改。
2. `scripts/install.sh`：头注释、`dsh_version_default`、`--help` 仍写 `0.2.2-rc.5`；Node 检查为 `node_major >= 20` 且 `<22` 仅告警，不满足 rc.4 的 `^24.22.3 || >=26.13.1`。
3. 根 `package.json`：`devDependencies["@deepseek-ai/dsh"] = "0.2.2-rc.5"`，`engines.node = ">=24.9.0"`；`pnpm-lock.yaml` 全量锁定 rc.5 依赖图（`@deepseek-ai/dsh@0.2.2-rc.5`），根 `node_modules/@deepseek-ai/dsh` 为 rc.5。
4. 21 个子包（20 插件 + `TUI`）`engines.node` 均为 `>=22.19.0`；`preference-analysis` 亦在内。
5. `scripts/test-install.sh`：假 `dsh --version` 与期望日志共 8 处 `0.2.2-rc.5`，需随默认版本抬到 `0.3.0-rc.4`，并补 Node 门槛用例。
6. 文档旧口径：根 `README.md` / `README.zh.md` 最新升级对照指向 rc.5 文档；`docs/BACKLOG.md` 基线为 rc.5；`e2e/README.md` 前置写宿主 `0.2.2-rc.5`；`docs/host/HOST-PACKAGES.md` 口径仍为 rc.5 安装树（337 包）；`c-path/src/encode.ts` 出处版本写 rc.5；`docs/host/HOST-UPGRADE-0.3.0-rc.4.md` 仍标「预研、未实装」。
7. 根锁更新方式验证（临时目录）：`pnpm 12.30.1` + Node 26 下 `pnpm install --lockfile-only --ignore-scripts` 可从 rc.5 锁生成 rc.4 锁（734 包 resolved，无 `packageManager` 副作用）；需以实际 diff 复核。
8. 已知遗留（不属于本任务）：Node 26 下部分包测试因 `--experimental-transform-types` 移除/不可擦除 TS 语法失败；TUI `/tools`、`/fork` 仍待适配；`docs/host/DSH-CTX-API.md` 只读不改；真实 profile 升级未执行。

## 决策

1. **整体范围：选定 b**（用户 2026-12-18）——仅做正式宿主抬版：安装脚本默认版本与 Node 门槛、根 `package.json`/锁、`scripts/test-install.sh`、21 包 `engines`、文档；不做 `a` 临时安装包装脚本与 `c` 真实 profile 升级。
2. **Node 版本口径**：根与 21 包统一为 `^24.22.3 || >=26.13.1`（与宿主 rc.4 `engines.node` 一致）；`scripts/install.sh` 门槛接受 24.22.3+（24.x）、26.13.1+（26.x 及更高主版本），拒绝 24.16.0、25.x、26.13.0 等。
3. **安装默认版本**：`scripts/install.sh` 三处默认版本改为 `0.3.0-rc.4`；仍保留 `--dsh-version` 覆盖能力；不依赖 npm `latest`。
4. **根依赖锁**：根 `package.json` devDep → `0.3.0-rc.4`，用 pnpm 重新生成 `pnpm-lock.yaml` 并安装根 `node_modules`，使 `c-path/tests/host-parity.test.ts` 在 rc.4 宿主下可跑；不引入 `packageManager` 字段。
5. **测试脚本**：`scripts/test-install.sh` 只抬版本期望并补 Node 门槛正反用例；不改 `scripts/install.sh` 其它语义（保留 `--skip-dsh`、`--sync`、备份等既有行为）。
6. **文档范围**：回写 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`（实装状态/验收/待办）、`docs/BACKLOG.md` 基线、根 `README.md` / `README.zh.md` 最新升级文档链接与安装 Node 要求、`docs/DEVELOPMENT.md`、`e2e/README.md`、`docs/host/HOST-PACKAGES.md` rc.4 实装注记、`c-path/src/encode.ts` 出处版本复核；`DSH-CTX-API.md` 只读不改，`HOST-PACKAGES.md` 全量行清单重生成留待后续。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

1. 任务拆分：
   1. 摸清并更新 `scripts/install.sh` 默认版本、Node 门槛与帮助/注释。
   2. 更新根 `package.json`（devDep、engines）、重生成 `pnpm-lock.yaml`、安装根 `node_modules` 到 rc.4。
   3. 更新 21 个子包 `engines.node`。
   4. 更新 `scripts/test-install.sh` 版本期望，新增 Node 门槛用例，跑通。
   5. 回写文档与注释（见决策 6）。
   6. 验收：`scripts/test-install.sh`、Node 24/26 门槛、默认安装 dry-run/临时安装、根 devDep 与 c-path 宿主对照、`check` / `build` / 相关测试 / `check:docs` / `format`。
2. 计划改动文件清单：
   1. `scripts/install.sh`、`scripts/test-install.sh`；
   2. `package.json`、`pnpm-lock.yaml`、21 个子包 `package.json`（`c-*/package.json`、`preference-analysis/package.json`、`TUI/package.json`）；
   3. `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/BACKLOG.md`、`README.md`、`README.zh.md`、`docs/DEVELOPMENT.md`、`e2e/README.md`、`docs/host/HOST-PACKAGES.md`、`c-path/src/encode.ts`；
   4. 本追踪文档。
3. 明确不做：
   1. TUI `/tools`、`/fork`、`apply_patch` 裁定、profile 配置（message-feedback / workspace-changes / subagent 注释 / `task-engine` 陈旧行）、TUI `cordis.patch.yml` 注释、`DSH-CTX-API.md`、`HOST-PACKAGES.md` §1/§2 全量重生成；
   2. Node 26 全仓测试基础设施、`scripts/test-install.sh` 之外的历史文档（`HOST-UPGRADE-0.2.2-rc.*`、`e2e/README` 的 profile-boot 历史表述视需要）；
   3. 真实 `~/.dsh` profile 与临时 `tmp/rc4-home` 不改；不提交、不推送（待用户确认）。

## 实现记录

1. 2026-12-18：用户选择 b；登记 BACKLOG 条目并建本追踪文档；调研当前版本引用与 pnpm 锁更新方式（临时目录验证 `pnpm install --lockfile-only` 可干净生成 rc.4 锁）。
2. 2026-12-18：更新 `scripts/install.sh`：默认版本 `0.3.0-rc.4`（头注释、变量、`--help`、`--skip-dsh` 说明）；Node 门槛改为精确校验 `^24.22.3 || >=26.13.1`（读 `node -p process.versions.node` 后按主/次/补丁比较；低版本直接退出并给出版本与要求）。
3. 2026-12-18：根 `package.json` devDep → `0.3.0-rc.4`、`engines.node` → `^24.22.3 || >=26.13.1`；21 个子包（19 个 `c-*` + `preference-analysis` + `TUI`）`engines.node` 同步；`pnpm install --lockfile-only` 重生成 `pnpm-lock.yaml`（3659 处 rc.4，0 处 rc.5），`pnpm install --frozen-lockfile --ignore-scripts` 把根 `node_modules` 装到 rc.4。
4. 2026-12-18：更新 `scripts/test-install.sh`：8 处期望版本改 `0.3.0-rc.4`，增加默认版本与 `--help` 断言，新增 Node 门槛正反例（24.16.0 / 25.0.0 / 26.13.0 拒绝且不建 profile，24.22.3 / 26.13.1 放行）；顺带修复三个陈旧测试假设（见「偏差」）。
5. 2026-12-18：文档回写：`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`（实装注记、§0 本机状态、§5.3 实装进展）、`docs/BACKLOG.md` 基线与新条目、根 `README.md` / `README.zh.md`（最新对照链接、Node 要求、默认版本）、`docs/DEVELOPMENT.md`（默认版本/Node 要求、`profile-boot` 表述、Node 26 测试说明）、`e2e/README.md`（宿主版本）、`docs/host/HOST-PACKAGES.md`（rc.4 实装注记与包数）、`c-path/src/encode.ts` / `c-path/PLAN.md`（rc.4 行号）、`c-path/tests/fixtures/host-encoding.json`（rc.4 parity 复核说明）。
6. 2026-12-18：验证与清理：见「测试与证据」；删除 `tmp/pnpm-lock-test`、`tmp/install-default-check*`、`tmp/test-install.log` 等临时物；`tmp/rc4-home` 与 `tmp/run-rc4.sh` 保留给用户。

## 偏差

1. **`scripts/test-install.sh` 原本存在陈旧断言**：`write_vmanifest` 未清理上一子例留下的 `@deepseek-ai/dsh-*` 依赖，导致 8c「~ 前缀一致」被 8b 的 `message-feedback` 干扰；8f 故意写坏 manifest 后 8g 无法解析；#14 仍断言 `c-channel` 在第三波，而实际依赖只有 `c-sync`（第二波）。已在测试脚本内做隔离/恢复与波次期望修正，使 107 项通过；未改 `install.sh` 的版本检查语义。
2. **pnpm 自动副作用已还原**：根 `pnpm install` 自动在 `pnpm-workspace.yaml` 追加 383 行 `minimumReleaseAgeExclude`；已核对与升版逻辑无关并 `git checkout -- pnpm-workspace.yaml` 还原。早前运行 pnpm 时根 `package.json` 被追加 `packageManager` 的现象本次未再出现（当前 `package.json` 无该字段）。
3. **Node 26 全仓测试仍不可用**：Node 26 移除 `--experimental-transform-types`，且部分包含不可擦除 TS 语法；全仓 `pnpm run test` 仍在 Node 24.16.0 干净环境下执行（21 包全过），`test-install.sh`、`c-tool`、`c-path` 在 Node 26 通过。未改测试基础设施（不在 b 范围）。
4. **`engines.node` 与实际可用 Node 的张力**：新 `engines` 为 `^24.22.3 || >=26.13.1`；本机测试用 Node 24.16.0 不满足该范围但测试可跑，`install.sh` 按新门槛拒绝 24.16.0（已实测）。真正全量验收需 Node 24.22.3+ 或 Node 26（测试基础设施支持后）。
5. **`HOST-PACKAGES.md` 未全量重生成**：只补 rc.4 实装注记与安装树包数 388 / `dsh-*` 377；§1/§2 行清单与计数仍为 rc.5/rc.1 口径，留待后续；`DSH-CTX-API.md` 按只读约定未改；`e2e/README.md:7` 的 rc.5 历史说明保留。
6. **真实 profile 安装与重启验收**：本任务仓库侧未写 `~/.dsh`；用户后续执行同步（15:53）并重启（15:54），真实 `fff` / `fff-test` 已装入新包并通过工具面验收（见测试与证据第 10 条）；临时 `tmp/rc4-home` 与 `tmp/run-rc4.sh` 已清理。

7. **清理后的文档引用修正**：清空 `tmp/` 后 `check:docs` 报 `TUI/tests/startup-model.test.ts:6` 注释中的 `tmp/old-tui/...` 路径不存在，已改为旧代测试名 `main.config.test.ts`；归档完成索引第 73 行表格内未转义的竖线一并转义。

## 测试与证据

1. `sh -n scripts/install.sh` / `sh -n scripts/test-install.sh` → 退出码 0。
2. `scripts/test-install.sh`（Node 26.15.1，干净环境）→ 退出码 0，`全部 107 项通过`：默认版本 `0.3.0-rc.4`、帮助文案、Node 24.16.0 / 25.0.0 / 26.13.0 被拒且不建 profile、24.22.3 / 26.13.1 放行、旧版本检查/幂等/备份/伴随 profile 等全部通过。
3. Node 门槛实测：Node 26.15.1 `--dry-run` → `安装 dsh 0.3.0-rc.4`、`dsh 0.3.0-rc.4（目标 0.3.0-rc.4）`；Node 24.16.0 `--dry-run` → 退出码 1，`[install] 失败：node 版本不满足宿主 0.3.0-rc.4 要求：当前 24.16.0（需要 ^24.22.3 或 >=26.13.1）`。
4. 真实默认安装（不传 `--dsh-version`，全 21 插件，`DSH_HOME=tmp/install-default-check`，Node 26 + pnpm）→ 退出码 0、`安装 dsh 0.3.0-rc.4`、`收尾自检通过（fff）`；临时目录已清理。子集插件安装时因示例 patch 含未装插件行会有 dump-config 告警，属既有资产口径，非脚本回归。
5. 根依赖：`node_modules/@deepseek-ai/dsh/package.json` 版本 `0.3.0-rc.4`；`pnpm-lock.yaml` 含 `0.3.0-rc.4` 3659 处、`0.2.2-rc.5` 0 处；`c-path` 真宿主对照用例 `tests/host-parity.test.ts` 在 Node 26 下 1 例通过（全包 50 例通过），在 Node 24.16 下亦 50 例通过。
6. 全仓测试（Node 24.16.0，`env -u DSH_RESTART_FILE -u DSH_TUI_RESTART_FILE`，`TEST_CACHE=0 pnpm run test`）→ 退出码 0，21 包全 `OK`（c-tool 101、c-path 50、TUI 1337 等，全部 `fail 0`）。
7. 全仓检查/构建（Node 24，`pnpm run check` / `pnpm run build`）→ 退出码 0，21 包全 `OK`；c-tool 单测在 Node 26 下 101 通过。
8. 文档与格式：`format` 应用于本次改动 Markdown/TS（`HOST-PACKAGES.md` 预览无 diff）；`check:docs` → 97 篇现行 Markdown / 710 个 .ts，0 错 0 警；`git diff --check` 退出码 0；22 个 `package.json`（根 + 21 包）`engines.node` 均为 `^24.22.3 || >=26.13.1`；`scripts/install.sh` / `scripts/test-install.sh` 无 `0.2.2-rc.5` 残留。
9. 清理：中途删除 `tmp/pnpm-lock-test`、`tmp/install-default-check` 及日志；最终按用户确认清空仓库 `tmp/`（约 825M，含 `rc4-home`、`run-rc4.sh` 与历史测试备份），关闭 tmux 测试会话 `rc4test` / `rc4run` / `rc4live`；保留 tmux `dsh`（web profile）与当前 kitty DSH 会话；`/tmp/dsh-*` 运行目录未动。

10. 真实 profile 安装与重启验收（2026-12-18 15:53–15:58）：`fff` / `fff-test` 21 包 `dist` 下 `.js` 与仓库逐字节一致、21 包 engines 新、c-tool bundle patch 哈希一致；`fff` 的 `package.json` / `pnpm-lock.yaml` / `cordis.patch.yml` 未被改写且无备份，`cordis.yml` 15:54 重生成；当前进程 PID 3288605（15:54:08，`dsh --profile fff -c`，Node `v26.15.1`，`dsh 0.3.0-rc.4`）；重启前请求头 38 工具无 `c_tool_query` 全量 schema，重启后 39 工具（21 初始完整 + 18 短说明/占位），`exit_plan_mode` / `document_*` 移出；S 级 `revealed-tools` 读回，bash 过门禁并严格校验通过。

## 收尾

1. 用户 2026-12-18 反馈“安装并重启了”，随后确认清理临时文件与测试 tmux 残留、更新文档并提交；真实 `fff` / `fff-test` 验收见测试与证据第 10 条。
2. 清理：关闭 tmux 测试会话 `rc4test` / `rc4run` / `rc4live`（PID 3025408 / 3122085 / 3139740）；清空仓库 `tmp/`（约 825M，含 `rc4-home`、`run-rc4.sh` 与历史测试备份）；保留 tmux `dsh`（web profile）与当前 kitty DSH 会话；`/tmp/dsh-*` 运行目录未动。
3. 文档：本文与 c-tool 追踪文档移入 `docs/archived/`；`docs/BACKLOG.md` 移除两条已完成条目、更新基线与完成说明；完成索引补第 82、83 条；`docs/host/HOST-UPGRADE-0.3.0-rc.4.md` 回写真实 profile 验收与归档路径；`docs/host/HOST-PACKAGES.md` 注记更新。
4. 提交：`chore(host)`（含两条目关闭收尾，为最后一次相关提交）；c-tool 代码见 `feat(c-tool)`；未推送。
