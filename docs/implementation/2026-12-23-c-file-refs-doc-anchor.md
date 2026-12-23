# c_file_refs 支持 doc / anchor 目标（最小口径）（接取条目：`docs/BACKLOG.md`「c_file_refs 支持 doc / anchor 目标（最小口径）」）

状态：规划　　开启：2026-12-23　　关闭：-
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. `c_file_refs` 支持 `doc` / `anchor` 目标（最小口径）：覆盖 Markdown 互链（`[x](doc.md#a)`、`[[doc#a]]`）与行内代码路径引用，返回按文件分组的引用位置。
2. 不做旧代 `md-map` 全量能力（wiki 断链 / 影响面 / 报告）与代码内路径引用。
3. 本文件写到任务列表（规划）部分，不实现代码，等用户指令。

## 调研 （来源：源码 / 既有文档）

1. 现状：`c-file/src/tools.ts:320-362` 的 `executeRefs` 接受 `target`（`symbol` / `doc` / `anchor`）、`symbol`、`path`、`transitive`；`target` 非 `symbol` 时回 `unsupported-target`（`c-file/src/tools.ts:342-347`）；参数 schema 在 `c-file/src/tools.ts:410-430` 左右，`symbol` 仅 `target=symbol` 时必填，无 `doc` / `anchor` 参数。
2. 实现基础：`c-file/src/refs.ts` 的 `runRefs` 经 `collectFiles`（`c-file/src/walk.ts`）遍历后逐文件调 `cParse.extractTargets`，`transitive` 展开一层，结果按 `RefGroup` 分组；`RefsReceipt.symbol` 为必填字符串（`c-file/src/types.ts:286-297`）。
3. 文档解析能力：c-parse 的 `sections` 结构已扫描标准 Markdown 链接 `[文本](目标)`（`c-parse/src/normalize/sections.ts:129-162`，节点 `kind: "link"`、`href`），不解析 `[[wiki]]` 与行内代码路径。
4. 范围：`c-file/PLAN.md:56`、`c-file/README.md:49` 写参数口径待定；`docs/new-generation/IMPLEMENTATION.md` 5.0.2 第 8 条写“文档路径与锚点（可选）……待参数口径定稿后补”。
5. 现有测试：`c-file/tests/refs.test.ts` 覆盖 `symbol` 分支与 `doc` / `anchor` 未支持回执。

## 决策 （决策项编号沿用 2026-12-23 合表；用户选定 4a、5a、6a；备选保留如下）

| 编号 | 问题描述                                                     | 备选方案                                                                                                                                                                                                                                                                                                                                                                                               | 推荐方案和理由                                                                                                                                                                        |
| ---- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4    | `c_file_refs` 文档 / 锚点参数口径（`target=doc` / `anchor`） | a 新增 `doc`（目标文档路径）与 `anchor`（锚点文本）：`target=doc` 时 `doc` 必填，`target=anchor` 时 `doc` + `anchor` 必填；`path` 仍作搜索根；`symbol` 不要求；`transitive` 对 doc / anchor 拒绝；b 复用 `path` 作目标文档路径，新增 `anchor`（搜索根另定）；c 不新增参数，`target=doc` 用 `symbol` 传文档路径，`target=anchor` 用 `symbol` 传“文档#锚点”                                              | 选定 a：`path` 现有语义是限定扫描面（搜索根），另给 `doc` 可同时限定目标文档与扫描范围；参数自解释。b 会丢失搜索根限定；c 把符号参数复用为路径 / 锚点，语义混乱且与 schema 描述冲突。 |
| 5    | `c_file_refs` 文档 / 锚点匹配范围与形式（最小口径）          | a 只扫 Markdown 文件（`.md` / `.markdown`）；认标准链接 `[x](目标)`、wiki 链接 `[[目标#锚点]]`、行内代码 `` `目标` `` / `` `目标#锚点` ``；相对路径按当前文件解析（兼容项目根相对）；`doc` 目标忽略锚点，`anchor` 目标要求锚点匹配；沿用 `ignoreDirs` / `maxFiles` / `maxHits` 与截断；b 另扫代码文件注释 / 字符串里的路径；c 只认标准 Markdown 链接（复用 c-parse `scanLinks`，不含 wiki 与行内代码） | 选定 a：覆盖条目列出的三类引用且守住“不扫代码内路径引用”的边界；c-parse 现成扫描仅覆盖标准链接，wiki 与行内代码需自写。b 超出最小口径；c 不满足条目期望。                             |
| 6    | `c_file_refs` doc / anchor 回执形状                          | a `RefsReceipt` 的 `symbol` 改可选，doc / anchor 结果带 `doc`（及 `anchor?`），`groups` 复用现有分组结构（`role` 增 `link` 或统一 `reference`）；b 不改类型，doc / anchor 时 `symbol` 填目标文本；c 新增独立回执分支（`{ ok, target, doc, anchor, groups, count, filesScanned, truncated }`）                                                                                                          | 选定 a：字段语义清晰、符号分支不变；b 以 `symbol` 装路径 / 锚点易误读；c 与 symbol 分支重复字段且模型可读格式分裂。代价：`RefsReceipt.symbol` 改可选需同步类型、渲染与既有测试断言。  |

已定决策项（用户 2026-12-23 选定）：4a 参数口径、5a 匹配范围与形式、6a 回执形状。其余口径按旧代默认沿用：截断、忽略目录、错误回执不抛错。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务列表

| 编号 | 任务                   | 做法                                                                                                                                                                                                                        | 涉及文件                                              | 验收                                                                           |
| ---- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------ |
| 1    | 登记与本文档（已完成） | 条目置〔进行中〕；按「一个条目对应一份文档」建本文件，写到任务列表部分；决策 4a / 5a / 6a 回填                                                                                                                              | 本文件、`docs/BACKLOG.md`                             | 条目状态正确；`pnpm run check:docs` 通过                                       |
| 2    | 参数与回执             | `c_file_refs` 新增 `doc` / `anchor` 参数；`target=doc` / `anchor` 的参数校验与 `transitive` 拒绝；`symbol` 改可选并加 `doc` / `anchor?`；`target=anchor` 要求 `doc` + `anchor`                                              | `c-file/src/tools.ts`、`c-file/src/types.ts`          | `c-file` 单包 `check` 通过；非法参数与 `transitive` 拒绝回 `invalid-arguments` |
| 3    | Markdown 引用匹配      | 只扫 Markdown；匹配标准链接、`[[目标#锚点]]`、行内代码 `` `目标` `` / `` `目标#锚点` ``；相对路径按当前文件解析（兼容项目根相对）；`doc` 忽略锚点、`anchor` 要求锚点匹配；沿用 `ignoreDirs` / `maxFiles` / `maxHits` 与截断 | `c-file/src/refs.ts`、新文件 `c-file/src/doc-refs.ts` | 三类引用与锚点匹配命中正确；截断与错误回执符合口径                             |
| 4    | 测试                   | 扩展 `c-file/tests/refs.test.ts`：三类引用、锚点匹配、相对 / 根路径、`transitive` 拒绝、截断、错误回执、symbol 分支不退化                                                                                                   | `c-file/tests/refs.test.ts`                           | `pnpm -C c-file run test` 通过                                                 |
| 5    | 文档与契约回写         | 更新 `c-file/README.md`、`c-file/PLAN.md`、`c-file/DESIGN.md` 与 `docs/new-generation/IMPLEMENTATION.md` 5.0.2 第 8 条参数口径；`docs/PACKAGES.md` 如需同步                                                                 | 见计划改动文件清单                                    | `pnpm run check:docs` 通过；契约与实现一致                                     |
| 6    | 验证与收尾             | `pnpm run check` / `build` / `test`、`check:docs`、`format`、`git diff --check`；用户批准后同步真实 profile、重启并真机验收 `c_file_refs` doc / anchor；关闭时清理条目、归档本文件、补完成索引；按检查点询问提交            | 本文件与清单                                          | 机械检查与真机验收通过                                                         |

### 计划改动文件清单

1. `docs/BACKLOG.md`
2. `docs/implementation/2026-12-23-c-file-refs-doc-anchor.md`（本文件，关闭后移入 `docs/archived/`）
3. `c-file/src/tools.ts`、`c-file/src/refs.ts`、`c-file/src/types.ts`、新文件 `c-file/src/doc-refs.ts`
4. `c-file/tests/refs.test.ts`
5. `c-file/README.md`、`c-file/PLAN.md`、`c-file/DESIGN.md`
6. `docs/new-generation/IMPLEMENTATION.md`（5.0.2 第 8 条参数口径回写）、`docs/PACKAGES.md`（如需）
7. 收尾时：`docs/archived/2026-12-23-c-file-refs-doc-anchor.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`

### 明确不做

1. 不做旧代 `md-map` 全量能力（wiki 断链 / 影响面 / 报告）与代码内路径引用（仅最小口径）。
2. 不新增包、不改 20 包计数 / 安装脚本 / profile 资产；不改 c-guide 与 TUI（另外两条目各有自己的追踪文档）。
3. 不改真实 `~/.dsh/profiles/fff` / `fff-test`（须用户批准后同步）；不提交、不推送（按检查点询问）。
4. 本次不实现代码，等用户指令。

## 实现记录

1. 2026-12-23：开工登记并建本追踪文档（状态：规划）；按用户指示从合并追踪文档拆出，写到任务列表部分；未改代码、未同步 profile。

## 偏差

无。

## 测试与证据

1. 本次改动为追踪文档拆分：新建本文件、删除旧合并文档 `2026-12-23-refs-term-symbol.md`、同步 `docs/BACKLOG.md` 两处追踪文档引用；未改代码、未同步 profile。
2. `/home/guochang/fff/scripts/format docs/BACKLOG.md docs/implementation/2026-12-23-c-file-refs-doc-anchor.md docs/implementation/2026-12-23-c-guide-term-check.md docs/implementation/2026-12-23-tui-symbol-normalizer.md` → 退出码 0。
3. `pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 719 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
4. `git diff --check` → 退出码 0，无输出。
5. `docs/implementation/` 现有 4 份文档：`2026-12-23-c-log-local-notices.md` 与本任务三份（一个条目一份）；旧合并文档已删除。

## 收尾

未开始（任务未关闭）：条目未移除、追踪文档未归档、完成索引未补记。
