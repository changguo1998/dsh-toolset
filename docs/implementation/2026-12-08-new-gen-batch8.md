# 新代实现 批次 8: 收尾（接取条目：docs/BACKLOG.md「新代实现 批次 8: 收尾」）

状态：执行　　开启：2026-12-08　　关闭：-

本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。关闭后归档于 `docs/archived/`。
工作树：`.worktree/new-gen`（分支 `next`）。依据：`docs/new-generation/IMPLEMENTATION.md` 第 4 节批次表第 8 行与第 9 节验收口径。

## 目标

对 21 个包做全量验收并收尾：`check` / `build` / `test` 全绿，`scripts/test-install.sh` 通过，`test:e2e` 有明确结论，`check:docs` 归零，旧包名无残留；人工验收可一键起界面。

## 计划改动文件清单

1. `scripts/run-new-gen.sh`（新增）：人工验收入口，临时 `DSH_HOME` + `profiles/new-gen-batch7/`，拒绝碰 `~/.dsh`。
2. `docs/DEVELOPMENT.md`：命令表与人工验收入口说明。
3. `e2e/README.md`：记录进程内装配形态在宿主 rc.5 不可用，改由人工验收入口覆盖。
4. `docs/BACKLOG.md`：本批条目、e2e 缺口条目与已完成登记。
5. 如需：`README.md` / `README.zh.md` / `AGENTS.md` / `docs/PACKAGES.md` / `docs/new-generation/IMPLEMENTATION.md` 的收尾回写。
6. 不动：各包 `src/` 与 `tests/`（本批只做验收面与文档；发现缺陷另开条目）。

## 调研（实测结果）

1. 全量 `check`：21 包全 OK（`TEST_SCRIPT=check sh scripts/test-parallel.sh`）。
2. 全量 `build`：退出码 0。
3. 全量 `test`：21 包 1721 例全过（TUI 1296、c-flow 148、c-run 122、c-channel 92、c-spawn 92、c-memory 90、c-guide 90、c-parse 86、c-command 80、c-tool 75、c-push 68、c-boundary 63、c-constrain 62、c-group 60、c-sync 58、c-cascade 56、c-path 45、c-file 43、c-flow-plan 12、c-flow-pipeline8 12、preference-analysis 2）。
4. `scripts/test-install.sh`：退出码 0（安装 → 启动 → 自检全过）。
5. `test:e2e`：SKIP，当前无用例；`e2e/README.md` 设想的 `@deepseek-ai/dsh/profile-boot` 在宿主 `0.2.2-rc.5` 里不存在（只有 `dsh-app-boot`），进程内装配形态建不起来。
6. `check:docs`：0 错 0 警（95 篇 Markdown / 622 个 .ts）。
7. 旧包名残留：代码面 0 处；`TUI` 三个文件里的 3 行注释仍写旧代 `plan-mode` 服务面，已按实现改为 `cFlow` 口径；`pnpm-lock.yaml` 里的 `@deepseek-ai/dsh-plan-mode` 是宿主包名，属正常。

## 决策

1. 真宿主验收的形态
   - (a) 子进程起 `dsh --profile`（临时 `DSH_HOME`），人工或 `script -qec` 机械断言
   - (b) 等宿主提供 `profile-boot` 后按 `e2e/README.md` 补进程内用例
   - 选定 **(a)**（用户 2026-12-08 裁定「配置成用临时 DSH_HOME + 临时 profile，我自己运行」）。理由：进程内形态在当前宿主版本不可用；子进程形态与真实启动路径一致，且脚本化的临时 home 能保证不碰用户真实配置。

## 执行记录

1. 2026-12-08: 全量验收跑通（`check` / `build` / `test` / `test-install.sh` / `check:docs`），旧包名扫描与三处过时注释修正完成。
2. 2026-12-08: 新增 `scripts/run-new-gen.sh`：构建（`--skip-build` 可跳过）→ 给 `profiles/new-gen-batch7/` 装 link 依赖 → 软链进临时 `DSH_HOME`（缺省 `tmp/dsh-home`，`NEWGEN_DSH_HOME` 可覆盖，拒绝 `~/.dsh`）→ `env DSH_HOME=… dsh --profile new-gen-batch7`。已用 PTY 验证：临时 home 生效、首帧正常、提示行与状态行在屏。
3. 2026-12-08: `docs/DEVELOPMENT.md` 与 `e2e/README.md` 回写，`docs/BACKLOG.md` 登记本批与 e2e 缺口条目。

## 未完成

1. 人工验收：等用户自行运行 `sh scripts/run-new-gen.sh` 并反馈。
2. 收尾文档回写（`README.md` / `README.zh.md` / `AGENTS.md` / `PACKAGES.md` 是否需改）与条目清理、追踪文档归档，待人工验收结论后一并做。
