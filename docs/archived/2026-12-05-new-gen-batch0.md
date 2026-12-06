# 新代实现 批次 0: 工程骨架（接取条目：docs/BACKLOG.md「新代实现 批次 0: 工程骨架」）

状态：完成　　开启：2026-12-05　　关闭：2026-12-05

本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。关闭后归档于 `docs/archived/`，只作批次 0 的过程记录与验收依据。
工作树：`.worktree/new-gen`（分支 `next`，自主分支 `058aaa4a` 切出）。方案依据：`docs/new-generation/IMPLEMENTATION.md` 第 2 节与第 4 节批次表第 0 行。

## 目标

把工作树改到 21 包口径的骨架状态：删现状 41 个包、清单与脚本改口径、构建序由拓扑排序脚本承担、删标题接管逻辑、根文档与 profile 示例资产同步；21 个包目录不在本批创建（批次 1 起按批建）。

## 计划改动文件清单

1. 删除：41 个包目录（`TUI/` 与 40 个旧插件）、`scripts/audit-injection-channels.sh`、`e2e/` 下旧用例与旧夹具（`e2e/harness.ts` 与 `e2e/*.test.ts`）。
2. 新增：`scripts/pkg-order.sh`（按 `@dsh-toolset/*` 依赖做拓扑分波）、`scripts/test-e2e.sh`（无用例时给明示并退出 0）。
3. 脚本：`scripts/test-parallel.sh`、`scripts/install.sh`、`scripts/test-install.sh`、`scripts/run-smoke.sh`、根 `package.json`。
4. 资产：`profiles/example/{cordis.patch.yml,package.json,pnpm-workspace.yaml}`、`profiles/README.md`。
5. 文档：`README.md`、`README.zh.md`、`AGENTS.md`、`docs/PACKAGES.md`、`docs/DEVELOPMENT.md`、`docs/BACKLOG.md`、`e2e/README.md`、本文件；检查器计数 `dev/standard/index.mjs`。
6. 不动：`docs/STATUS.md`（用户择时更新）、`docs/new-generation/`（方案文档）、`docs/archived/` 与 `archive/`（历史）、`docs/ARCHITECTURE-REUSE.md`（旧代快照，见遗留项）。

## 接口与口径决定

1. 21 包清单顺序 = 激活序 = 层序：`c-parse` `c-command` `c-path` `c-cascade` `c-boundary` `c-sync` / `c-tool` `c-memory` `c-spawn` / `c-constrain` `c-run` `c-channel` `c-guide` `c-push` / `c-flow` / `c-flow-plan` `c-flow-pipeline8` / `c-file` `c-group` / `preference-analysis` `TUI`。
2. 构建序不再写死包名：`scripts/pkg-order.sh <包名...>` 读各包 `package.json` 的 `@dsh-toolset/*` 依赖分波，`test-parallel.sh` 与 `install.sh` 共用。
3. 标题 provider 由 TUI 自带：删 `install.sh` 的 `--take-over-title` 与全部标题接管生成区逻辑，改由 `profiles/example/cordis.patch.yml` 停用官方 provider。
4. `preference-analysis` 只建骨架（批次 7），本批只保证清单包含它。

## 执行记录

1. 依赖安装：`pnpm install --store-dir .pnpm-store` 通过（默认 store 在沙箱下写不了，改工作树内本地 store，`.pnpm-store` 已在 `.gitignore`）。
2. 删除：41 个包目录、`scripts/audit-injection-channels.sh`、`e2e/harness.ts` 与 41 个 `e2e/*.test.ts`。
3. 新增：`scripts/pkg-order.sh`（拓扑分波，`default_pkgs` 与 `canonical_pkgs` 都不再写死构建序）、`scripts/test-e2e.sh`（无用例给明示并退出 0）。
4. `scripts/test-parallel.sh`：`default_pkgs` 改 21 名（层序）、构建改按 `pkg-order.sh` 分波执行。
5. `scripts/install.sh`：`canonical_pkgs` 改 21 名、删 `--take-over-title` 与全部标题接管生成区（约 220 行）、删 `memory-base` 选中告警、构建改 `pkg-order.sh` 分波、`--sync --force` 文案与 overrides 注释去旧包名。
6. `scripts/test-install.sh`：重写到 21 包口径（样例选择集 `TUI c-memory`，删标题接管 7 组用例，新增「不再出现标题接管生成区」「未知参数拒绝 `--take-over-title`」与构建序断言，一致性检查改 21 包/21 目录）；依赖包目录存在，批次 8 才实跑。
7. `scripts/run-smoke.sh`：缺省清单置空并给明示（新代暂无真机 smoke 包）；`scripts/run-smoke.sh` 与 `test-e2e.sh` 均可独立退出 0。
8. 根 `package.json`：`test:e2e` 改指 `scripts/test-e2e.sh`。
9. `profiles/example/`：清单与 patch 改到新包 id（`tui` / `c-path` / `c-memory` / `c-flow` / `c-constrain`），删旧包专属配置块（rule-engine / behavior-correction / task-engine / session-title-cutoff / goal），标题 provider 由 TUI 承担并在 patch 里停用官方 provider；`profiles/README.md` 条目 id 段落同步。
10. 文档：`README.md` / `README.zh.md` 重写为 21 包口径（英文主档 + 中文同构）、`AGENTS.md`（21/20 与方案指针）、`docs/PACKAGES.md` 重写（21 包职责 + 分层 + `DESIGN.md` 轻/重包）、`docs/DEVELOPMENT.md`（命令与安装口径）、`docs/ROADMAP.md`（基座口径 + 旧代已完成标注）、`docs/WORKFLOW-STANDARD.md` 与 `docs/GLOSSARY.md`（21/20）、`dev/standard/index.mjs`（计数校验 41/40 → 21/20）、`e2e/README.md`、`docs/BACKLOG.md`（本条目）。

## 验收

1. `for f in scripts/*.sh; do sh -n "$f"; done` 全部通过。
2. `sh scripts/install.sh --help` 退出 0，帮助文本不再含 `--take-over-title`。
3. 旧包名检索（清单 / 脚本 / `profiles/` / `README.md` / `README.zh.md` / `AGENTS.md` / `docs/PACKAGES.md`）无命中；脚本内仅保留官方 `plan-mode` 与「旧代不再改写 patch」的说明性文字。
4. `pnpm run check:docs` 通过：29 篇现行 Markdown、错误 0、警告 0。
5. `scripts/*.sh` 校验 JSON / YAML 资产：`profiles/example/package.json`、`profiles/example/pnpm-workspace.yaml`、`profiles/example/cordis.patch.yml`、根 `package.json` 均可解析。
6. `sh scripts/test-parallel.sh`（`TEST_SCRIPT=build`）在 21 个目录全缺时逐包 SKIP、退出 1（无包可跑属预期）；`sh scripts/test-e2e.sh` 与 `sh scripts/run-smoke.sh` 给 SKIP 并退出 0。
7. 按方案第 11 条，批次 0 不跑根 `check` / `build` / `test`（无包目录）；`sh scripts/test-install.sh` 只做 `sh -n`，实跑留到批次 8。

## 遗留项

1. `docs/host/` 各篇（宿主面对照）大量引用旧包名与旧文档名，按「宿主面不参与变更流程」未动，升宿主或批次 8 时复核。
2. `scripts/test-install.sh` 与 `scripts/install.sh` 的实跑强依赖 21 个包目录存在（批次 1 起逐批可用，全量 21 包断言留到批次 8）。
3. `docs/new-generation/IMPLEMENTATION.md` 里「`STATUS.md` 由用户择时更新」等口径按方案原文保留（方案文档是历史依据，批次 8 文档收尾时可补注已归档）。

## 追加：旧版本文档统一归档（用户 2026-12-05 指令）

按用户裁定「旧版本相关文档统一归档, 避免误导」处理（口径：整篇 + 章节都归档；STATUS 原位置不再留文件）：

1. `docs/STATUS.md` → `docs/archived/2026-12-05-status-old-gen-snapshot.md`（加归档说明头，只作旧代 41 包快照）。
2. `docs/ARCHITECTURE-REUSE.md` → `docs/archived/2026-12-05-architecture-reuse-old-gen-snapshot.md`（加归档说明头）。
3. `docs/ROADMAP.md` §2 原文 → `docs/archived/2026-12-05-roadmap-old-gen-progress.md`；正文 §2 重写为新代目标与判据（不写旧代「已落地」），并指向归档。
4. `docs/BACKLOG.md` §1 完成索引原文 + 旧代历史关闭注记 / 「实现顺序与并行分组」节 → `docs/archived/2026-12-05-backlog-old-gen-index.md`；正文 §1 / §3 / §4 / §5 / §6 改新代口径并指向归档。
5. 引用同步：`README.md` / `README.zh.md`（文档索引去掉 STATUS，归档说明补旧代快照）、`AGENTS.md`（文档分工、规则 6、结构约定三处）、`docs/WORKFLOW-STANDARD.md`（§2 表与 §4.6）、`docs/WORKFLOW-FAST.md`、`dev/standard/README.md` 与 `dev/standard/rules.mjs`（`EXEMPT_FILES` 置空，改由归档目录规则豁免）。

验证：`pnpm run check:docs` 通过（27 篇现行 Markdown、错误 0、警告 0）；四份归档文件均在 `docs/archived/`；`docs/` 顶层不再有 STATUS / 架构复用审计。
