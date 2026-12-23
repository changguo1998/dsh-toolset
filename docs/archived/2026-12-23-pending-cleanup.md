# 待办整理：挂起 / 暂缓项清理、删除 `preference-analysis` 包与新条目登记（接取条目：`docs/BACKLOG.md`「待办整理：清理挂起/暂缓项、删除 preference-analysis 包并登记新条目」）

状态：已关闭　　开启：2026-12-23　　关闭：2026-12-23
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件见「偏差」一节。

## 目标

按用户 2026-12-23 对挂起 / 暂缓项的逐项决定，统一整理项目待办：

1. 删除 `preference-analysis` 骨架包（本仓 21 → 20 包，TUI + 19 插件），同步全部现行清单、脚本、profile 与计数。
2. 在 `docs/BACKLOG.md` §1 登记 `auto-approve`、`term-check`、`symbol-normalizer` 与 `c_file_refs` `doc` / `anchor`（最小口径）四条正式条目。
3. 在 §5 登记新包 `output-compress` 并保持挂起；移除 §5 的 TUI 批次 B 余项。
4. 对明确不做的项（TUI 批次 B 余项、`behavior-correction` / `escalation-hint` / `md-table-check`、旧代 `command-template` 模板体系 / `code-map` callees / `md-logic` 按节替换 / `md-map` / `fs-digest` / `ast-tools`）清理当前文档的待办 / 待裁定表述，历史归档与规划存档保留历史口径。
5. 更新过时内容：`c-file/README.md` 的 `apply_patch` D4 待裁定句、`c-file` 的 `doc` / `anchor` 范围表述、TUI 的 `symbol-normalizer` 未承接表述等。

## 调研

1. 现行挂起项：`docs/BACKLOG.md` §5 只有 1 条「TUI 旧代↔新代功能对照缺口：批次 B 面板族接线（余项）」；旧代 2026-12-12 已裁定不做，现 TUI 已有 `/agents` 编组面板、`/task`、`/guard` 等，其余面板所需服务面缺失或已由 c-flow / c-group 替代。
2. `preference-analysis`：21 包之一，仅有骨架（`src/index.ts` 只导出 `apply` 空实现，`tests/skeleton.test.ts` 2 例）；README 引用的 `PLAN.md` / `TASKS.md` 实际不存在；`dist/` 存在旧构建残留；被 `scripts/install.sh`、`scripts/test-parallel.sh`、`scripts/test-install.sh`、`profiles/new-gen-batch7`、根 README 双语、`AGENTS.md`、`docs/DEVELOPMENT.md`、`docs/ROADMAP.md`、`docs/PACKAGES.md`、`docs/host/HOST-PACKAGES.md` 等项目级文档与脚本引用；真实 `~/.dsh/profiles/fff` 与 `fff-test` 也挂载该包（本次不自动改真实 profile）。
3. 组 5 规则包：旧代 `security-guard` 的工具名单 + 固定提示已由 `c-constrain` 部分承接；`behavior-correction` 的 bash 直调解释器拦截已由 `c-run` 承接；`escalation-hint` 的沙箱升级提示已由宿主承担；`term-check` / `md-table-check` 的仓库文档检查由 `dev/standard` 承担；旧代 `auto-approve`、`term-check`、`symbol-normalizer` 在现行仓内无对应实现（`symbol-normalizer` 对应 TUI `/symbol-unify` 目前只记偏好并提示输出原文透传）。
4. `output-compress`：新代此前按不承接处理（`IMPLEMENTATION.md` §7、§8 风险 8），旧代实现见 `git 724af742^:output-compress/README.md` 与 `docs/archived/2026-10-17-output-compress-scope-handle.md`；用户 2026-12-23 裁定其对应一个新包，登记条目但先挂起。
5. 旧代其他未承接能力：`command-template` 模板体系（c-flow 固定模式替代）、`code-map` callees、`md-logic` 按节替换、`md-map` 断链检查、`fs-digest` pruned 头尾裁剪、`ast-tools` AST 替换（`c-file` 仅承接结构 / 搜索 / 引用与部分包装），见 `IMPLEMENTATION.md` §7 与 `c-file/PLAN.md:6`、`c-command/PLAN.md:6`。
6. `c_file_refs` 的 `doc` / `anchor`：`c-file/src/types.ts` 与工具 schema 列出 `symbol` / `doc` / `anchor`，实现只支持 `symbol`，`doc` / `anchor` 回 `unsupported-target`；`IMPLEMENTATION.md:448-451` 写「文档路径与锚点(可选)……本期不接受，待参数口径定稿后补」；README 写「本期未实现」、PLAN 写「待参数口径定稿」。最小口径为 Markdown 文档互链（`[x](doc.md#a)`、`[[doc#a]]`）与行内代码路径引用；不做旧代 `md-map` 全量能力与代码内路径引用。
7. 过时表述：`c-file/README.md:5` 仍写 `apply_patch`「是否保留待 D4 裁定」（D4 已定：接受默认开启并加入初始工具集）；`c-file/README.md:49`、`PLAN.md:56,73` 的「本期未实现 / 待裁定」；TUI 三处写 `symbol-normalizer`「未承接」；`preference-analysis/README.md` 引用不存在的 `PLAN.md` / `TASKS.md`（随包删除消失）。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. TUI 批次 B 余项（用户 2026-12-23 选 a）：
   - a 选定：不做，删除 §5 条目与当前待办表述，历史留档。
   - b 登记为正式条目补做。
   - 理由：旧代 2026-12-12 已裁定不做，相关服务面缺失或已被现有能力替代。
2. `preference-analysis`（用户 2026-12-23 选 b）：
   - a 登记条目补实现，保留骨架；
   - b 选定：不做，删除骨架包并同步 21 → 20 包清单与计数。
   - 理由：功能不再需要，保留骨架只会形成永久暂缓项。
3. 组 5 规则包（用户 2026-12-23 选定）：登记 `auto-approve`、`term-check`、`symbol-normalizer` 三条正式条目；`behavior-correction`、`escalation-hint`、`md-table-check` 不做并清理待办表述。
4. `output-compress`（用户 2026-12-23 选定）：对应一个新包；在 §5 登记条目但先挂起，写明目标能力与恢复条件。
5. 旧代其他未承接能力（用户 2026-12-23 选 a）：不做，清理当前待办表述，历史留档。
6. `c_file_refs` `doc` / `anchor`（用户 2026-12-23 选定）：做最小口径——Markdown 互链与行内代码路径引用；不做旧代 md-map 全量能力与代码内路径引用；登记 P3 条目。
7. 过时表述（用户 2026-12-23 确认）：更新 `c-file/README.md` 的 D4 句，并同步包文档中与新决定不一致的「待裁定 / 未承接 / 暂缓」表述。
8. 流程：标准流程（涉及删除包、多文件同步与 >50 行改动）；用 c-flow 建树并拆为 4 个顺序节点执行（a1 整理 BACKLOG → a2 删除包与同步 20 包 → a3 清理不做项与过时表述 → a4 验证与收尾）。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务             | 做法                                                                                                                                                                                                                                                                                                                                           | 涉及文件                                                                                                   | 验收                                                            |
| ---- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 1    | 待办条目整理     | `docs/BACKLOG.md`：§1 登记待办整理（进行中）+ `auto-approve` / `term-check` / `symbol-normalizer` / `c_file_refs doc/anchor` 四条；§5 移除 TUI 批次 B 项、增 `output-compress` 挂起项；§3 注记；基线与 §1 说明同步                                                                                                                             | `docs/BACKLOG.md`                                                                                          | 条目齐全、状态与分区正确                                        |
| 2    | 删除骨架包与同步 | 删除 `preference-analysis/`；从 `scripts/install.sh`、`scripts/test-parallel.sh`、`scripts/test-install.sh`（21→20 断言）、`profiles/new-gen-batch7/package.json` 与 `pnpm-lock.yaml`、`AGENTS.md`、`README.md`、`README.zh.md`、`docs/PACKAGES.md`、`docs/DEVELOPMENT.md`、`docs/ROADMAP.md`、`docs/host/HOST-PACKAGES.md` 等项目级计数中移除 | 见清单 2–12                                                                                                | 包目录不存在；清单 / 计数均为 20 包；`test-install.sh` 断言同步 |
| 3    | 过时表述与注记   | 更新 `c-file/README.md` / `PLAN.md`、TUI `README.md` / `docs/DESIGN.md` / `docs/SPEC.md`、`profiles/README.md`；在 `docs/new-generation/IMPLEMENTATION.md` / `PACKAGES.md` 头部加 2026-12-23 现状注记（历史正文不改）；`docs/ROADMAP.md` §3 增不做的旧代能力                                                                                   | 见清单 13–20                                                                                               | 现行文档无与新决定冲突的「待裁定 / 待办 / 暂缓」表述            |
| 4    | 验证与收尾       | 跑 `format`、`check:docs`、`check`、`build`、`test`、`scripts/test-install.sh`；补追踪文档测试与证据；归档本文件、登记完成索引、清理 BACKLOG 待办整理条目；按流程询问提交                                                                                                                                                                      | 本文件、`docs/archived/`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`、`docs/BACKLOG.md` | 机械检查通过；工作区仅含计划内改动与删除                        |

### 计划改动文件清单（含偏差补充）

1. `docs/BACKLOG.md`
2. `preference-analysis/`（删除整个目录）
3. `scripts/install.sh`、`scripts/test-parallel.sh`、`scripts/test-install.sh`
4. `profiles/new-gen-batch7/package.json`、`profiles/new-gen-batch7/pnpm-lock.yaml`
5. `AGENTS.md`
6. `README.md`、`README.zh.md`
7. `docs/PACKAGES.md`、`docs/DEVELOPMENT.md`、`docs/ROADMAP.md`、`profiles/README.md`
8. `docs/host/HOST-PACKAGES.md`（仅项目相关计数段）
9. `docs/new-generation/IMPLEMENTATION.md`、`docs/new-generation/PACKAGES.md`（头部现状注记）
10. `c-file/README.md`、`c-file/PLAN.md`
11. `TUI/README.md`、`TUI/docs/DESIGN.md`、`TUI/docs/SPEC.md`
12. `docs/implementation/2026-12-23-pending-cleanup.md`（本文件，关闭后移入 `docs/archived/`）
13. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`（关闭时补记）
14. 偏差补充：`dev/standard/index.mjs`、`docs/WORKFLOW-STANDARD.md`、`c-flow/PLAN.md`（20/19 包计数规则与旧计数断言同步）

### 明确不做

1. 不恢复 / 不实现任何新条目（`auto-approve` / `term-check` / `symbol-normalizer` / `c_file_refs doc/anchor` / `output-compress` 只登记）。
2. 不实现旧代 `behavior-correction` / `escalation-hint` / `md-table-check` / `command-template` / `code-map` / `md-logic` / `md-map` / `fs-digest` / `ast-tools` 未承接能力。
3. 不改历史归档与规划存档正文（`docs/archived/`、`docs/new-generation/` 仅加头部现状注记）。
4. 不自动修改真实 `~/.dsh/profiles/fff` / `fff-test`；不自动 commit / push。
5. 不改 `c-file` 实现逻辑（`doc` / `anchor` 仍回 `unsupported-target`，待新条目接取时实现）。

## 实现记录

1. 2026-12-23：登记待办整理条目并建本追踪文档；完成调研与决策；用 c-flow 建根 `root` 并拆为 a1–a4 四节点，开启自动推进。
2. `root/a1`（已完成，机械验收通过）：`docs/BACKLOG.md` §1 登记 4 条正式条目，§5 以 `output-compress` 挂起项替换 TUI 批次 B 余项，同步 §3 注记、§1 说明与基线。验收命令输出 `a1 acceptance PASS`。
3. `root/a2`（已完成，机械验收通过）：删除 `preference-analysis/` 及其 8 个已跟踪文件与忽略构建物；同步 `scripts/install.sh`、`scripts/test-parallel.sh`、`scripts/test-install.sh`、`profiles/new-gen-batch7/package.json` 与 `pnpm-lock.yaml`、`AGENTS.md`、`README.md`、`README.zh.md`、`docs/PACKAGES.md`、`docs/DEVELOPMENT.md`、`docs/ROADMAP.md`、`profiles/README.md`、`docs/host/HOST-PACKAGES.md` 的 20 包 / 19 插件计数与清单。验收命令输出 `a2 acceptance PASS`；`sh -n` 三脚本通过。
4. `root/a3`（已完成，机械验收通过）：更新 `c-file/README.md` 的 D4 句与 `doc` / `anchor` 边界、`c-file/PLAN.md` 补 2026-12-23 注记；TUI `README.md` / `docs/DESIGN.md` / `docs/SPEC.md` 的 `symbol-normalizer` 改为「待实现（已登记条目）」；`docs/ROADMAP.md` §3 增列不做项；`docs/new-generation/IMPLEMENTATION.md` 与 `PACKAGES.md` 头部补 2026-12-23 待办整理注记。验收命令输出 `a3 acceptance PASS`。
5. `root/a4`（本节点，收尾中）：`format` 改动 Markdown；补齐 `dev/standard/index.mjs` 的 20/19 包计数规则并同步 `docs/WORKFLOW-STANDARD.md`、`c-flow/PLAN.md` 旧计数；全仓验证通过；归档本文件、清理 BACKLOG 待办整理条目并登记完成索引第 109 条；按流程询问提交。

## 偏差

1. 新增 3 个计划外文件，均因 `check:docs` 的 `count.packages` / `count.plugins` 规则硬编码 21/20 包导致：`dev/standard/index.mjs`（规则改为 20/19）、`docs/WORKFLOW-STANDARD.md:11`、`c-flow/PLAN.md:288`（现行文档与历史计划中的旧计数断言同步为 20/19）。已补入计划改动文件清单第 14 项。
2. `README.md`、`README.zh.md`、`docs/PACKAGES.md` 的表格经 `format`（mdformat）按列宽重新对齐；内容改动仍仅为删 `preference-analysis` 行与计数更新，无其他语义变化。
3. `c-file/src/refs.ts:175` 与 `c-file/src/tools.ts:346` 的运行时错误文案仍写「本期未实现」：本次只登记最小口径条目与更新文档，不改代码行为（仍回 `unsupported-target`），待条目接取时随实现统一调整。
4. 真实 `~/.dsh/profiles/fff` / `fff-test` 未同步：`fff-test` 中 `preference-analysis` 的 `link:` 目标已随包删除失效，`fff` 快照仍含旧骨架包；需重跑 `scripts/install.sh`（或用户自行同步）后才与新清单一致。

## 测试与证据

1. `format`：对本次改动的 Markdown 执行 `/home/guochang/fff/scripts/format`，退出码 0；`dev/standard/index.mjs` 格式化后 unchanged；`package.json` / `pnpm-lock.yaml` 按 AGENTS 跳过规则未格式化。
2. `sh -n scripts/install.sh scripts/test-parallel.sh scripts/test-install.sh`：退出码 0。
3. `pnpm run check:docs`：`✓ check:docs 通过: 96 篇现行 Markdown / 719 个 .ts, 规则 0 项, 错误 0 / 警告 0`，退出码 0。
4. `pnpm run check`：20 包全部 `OK`（c-parse … TUI），退出码 0。
5. `pnpm run build`：20 包全部 `OK`，退出码 0。
6. `TEST_CACHE=0 pnpm run test`：20 包全部 `OK`，`pass 3106 / fail 0`，退出码 0（c-parse 93 / c-command 84 / c-path 50 / c-cascade 60 / c-boundary 71 / c-sync 74 / c-tool 113 / c-memory 93 / c-spawn 101 / c-constrain 67 / c-run 133 / c-channel 100 / c-guide 91 / c-push 97 / c-flow 240 / c-flow-plan 13 / c-flow-pipeline8 13 / c-file 43 / c-group 68 / TUI 1502）。
7. `sh scripts/test-install.sh`：`全部 107 项通过`，退出码 0（含 `canonical_pkgs 与仓库包目录一致且为 20 个包`）；临时日志已清理。
8. `git diff --check`：退出码 0。
9. c-flow 验收：a1、a2、a3 机械验收与 a4 语义验收（证据命令退出码 0，验收结论「通过」）阶段记录均为 `passed`（seq 1–4）；根节点 `root` 收口后整树推进完成。

## 收尾

1. `docs/BACKLOG.md`：移除 #1 待办整理条目，保留 4 条新登记条目（重新编号 #1–#4）与 §5 `output-compress`；§1 说明与基线更新为「已完成」。
2. 本文件移入 `docs/archived/2026-12-23-pending-cleanup.md`，`docs/implementation/` 空目录删除。
3. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 新增第 109 条。
4. 临时文件 `tmp/test-install-2026-12-23.log` 已删除。
5. 已按用户确认提交 `chore(repo): 整理待办并删除 preference-analysis 包`（未 push）；真实 profile 未同步。
