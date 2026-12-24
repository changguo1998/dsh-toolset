# c_file_refs 支持 doc / anchor 目标（最小口径）（接取条目：`docs/BACKLOG.md`「c_file_refs 支持 doc / anchor 目标（最小口径）」）

状态：已关闭　　开启：2026-12-23　　关闭：2026-12-24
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
6. `docs/new-generation/IMPLEMENTATION.md`（5.0.2 第 8 条参数口径回写）、`docs/new-generation/PACKAGES.md`（5.14 需求侧 c-file 接口行）、`docs/PACKAGES.md`
7. 收尾时：`docs/archived/2026-12-23-c-file-refs-doc-anchor.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`

### 明确不做

1. 不做旧代 `md-map` 全量能力（wiki 断链 / 影响面 / 报告）与代码内路径引用（仅最小口径）。
2. 不新增包、不改 20 包计数 / 安装脚本 / profile 资产；不改 c-guide 与 TUI（另外两条目各有自己的追踪文档）。
3. 不改真实 `~/.dsh/profiles/fff` / `fff-test`（须用户批准后同步）；不提交、不推送（按检查点询问）。
4. 本次不实现代码，等用户指令。

## 实现记录

1. 2026-12-23：开工登记并建本追踪文档（状态：规划）；按用户指示从合并追踪文档拆出，写到任务列表部分；未改代码、未同步 profile。
2. `root3/a1/b1`：`c-file/src/types.ts` 的 `RefsReceipt` 改为 `symbol?` 并增 `doc?` / `anchor?`，`RefHit.role` 注释补文档分支取值（`link` / `reference`）；`c-file/src/tools.ts` 的 `c_file_refs` schema 增 `doc` / `anchor` 并更新目标、路径、transitive 说明，`executeRefs` 按 `target` 校验参数（`doc` 必填、`anchor` 必填且去前导 `#`、`transitive` 传 true 回 `invalid-arguments`，doc / anchor 解析项目根并取 `path` 或项目根作搜索根）后把请求交给 `runRefs`；`c-file/src/refs.ts` 只扩 `RefsRequest` 字段（`doc` / `anchor` / `projectRoot`，`symbol` 改可选），doc / anchor 分派与匹配留待 `b2`（本节点 `runRefs` 仍回旧错误回执）。
3. `root3/a1/b2`：新增 `c-file/src/doc-refs.ts`（`runDocRefs`）——只扫 `.md` / `.markdown`，围栏代码块整段跳过；识别标准链接（跳过图片与外链，支持 `<...>` 目标、成对括号与去可选标题）、wiki 链接（`[[目标#锚点]]` / `|别名`）与单行行内代码路径；路径候选按当前文件相对、项目根相对（`/` 开头先项目根再文件系统绝对），多解按落盘存在性取首个候选，无扩展名目标补 `.md` / `.markdown`（`[[doc#a]]` 指 `doc.md`）；`doc` 忽略锚点且只认带路径引用，`anchor` 按规范化锚点比较并支持目标文档内纯 `#锚点` 自引用；沿用 `ignoreDirs` / `maxFiles` / `maxHits` 与截断。`c-file/src/refs.ts` 的 `runRefs` 按 target 分派（doc / anchor 校验 `transitive` 后调 `runDocRefs`，移除旧 `targetError`），分组与位置复用 `RefGroup` / `RefHit`。首跑发现 `walked.truncated`（文件数截断）与命中截断共用标志会让扫描提前返回，改为仅在命中数达上限时止损。
4. `root3/a1/b2`（打回重做）：验收指出单文件命中超 `maxHits` 时只止损未置 `truncated`；收集器改为独立的 `limitExceeded` 标志（命中数达上限后再遇到新命中才置位），扫描只在 `limitExceeded` 时止损，回执 `truncated = walked.truncated || limitExceeded`、`reason` 先取遍历原因再取 `hit-limit`；这样「刚好达到上限且无更多命中」不误报截断，「单文件多条命中超限」正确置 `truncated: true` / `hit-limit`。
5. `root3/a1/b3`：扩展 `c-file/tests/refs.test.ts`（14 例）——保留 symbol 分支 4 例与错误路径 1 例（补 symbol 回执不含 `doc` / `anchor` 断言）；新增 9 例：`doc` 目标三类引用 / 相对与根路径 / 角色与回执形状（15 条命中）、`doc` 忽略锚点并跳过图片 / 外链 / 围栏 / 行内代码示例 / 非 Markdown、`anchor` 目标三类引用与自引用（8 条）、前导 `#` / 不匹配 / 无命中、URL 编码锚点与无扩展名补全（4 条）、`path` 限定扫描面与 `doc` 相对 / 绝对 / 根相对、单文件超 `maxHits` 置 `hit-limit` 与恰好达上限不误报、`maxFiles` / `ignoreDirs` 截断、`doc` / `anchor` 缺参 / 类型 / `transitive` 拒绝 / 路径缺失；临时夹具由用例自建并清理。
6. `root3/a1/b4`：回写文档与契约 —— `c-file/README.md`（定位 / 状态 / 工具表 / 口径 / 新增「文档 / 锚点引用（最小口径）」节 / 缺面降级 / 边界 / 测试 / 文档）；`c-file/DESIGN.md`（第 1 节位置、第 2 节遍历、第 4 节拆 4.1 符号与 4.2 文档 / 锚点表、第 5 节缺面与 reason 列表移除 `unsupported-target`）；`c-file/PLAN.md`（目标 3、内部结构表加 `doc-refs.ts`、风险 6、验收 4、偏差记录 3 与新增 7）；`docs/new-generation/IMPLEMENTATION.md`（5.0.2 第 8 条参数口径与匹配范围、5.14 第 1 条落地点、文首注记）；`docs/new-generation/PACKAGES.md`（5.14 只读与工具行）；`docs/PACKAGES.md` c-file 行。
7. `root3/a1/b5`：`c1` 全仓检查与构建通过（见测试与证据第 11 条）；`c2` 真机验收（2026-12-24）：用户选择自行同步 `fff` 并重启（`fff-test` 为仓库 link），在下暂停自动推进等待；重启后实测 `c_file_refs` 的 `target=doc` / `target=anchor` 命中、回执、锚点匹配、目标文档内 `#锚点` 自引用、`doc` 忽略锚点与 `transitive` 拒绝均符合口径（见测试与证据第 12 条）；临时夹具已清理。
8. `root3/a1/b5/c3`：关闭收尾 —— 清理 `docs/BACKLOG.md` 条目并重排（余 #1 symbol-normalizer〔进行中〕、#2 auto-approve），更新 §1 说明 / 基线与完成汇总；本文件移入 `docs/archived/2026-12-23-c-file-refs-doc-anchor.md`；完成索引补第 112 条。

## 偏差

1. `root3/a1/b4` 改了计划外文件 `docs/new-generation/PACKAGES.md`（5.14 需求侧 c-file 接口行原有「文档 / 锚点目标本期不支持」与「搜索与引用都经 cParse」旧表述，与落地口径冲突）：已补入计划改动文件清单第 6 项；其余计划外文件未改，`c-file/TASKS.md` 作为批次 6 历史执行记录不改。

## 测试与证据

1. 本次改动为追踪文档拆分：新建本文件、删除旧合并文档 `2026-12-23-refs-term-symbol.md`、同步 `docs/BACKLOG.md` 两处追踪文档引用；未改代码、未同步 profile。
2. `/home/guochang/fff/scripts/format docs/BACKLOG.md docs/implementation/2026-12-23-c-file-refs-doc-anchor.md docs/implementation/2026-12-23-c-guide-term-check.md docs/implementation/2026-12-23-tui-symbol-normalizer.md` → 退出码 0。
3. `pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 719 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
4. `git diff --check` → 退出码 0，无输出。
5. `docs/implementation/` 现有 4 份文档：`2026-12-23-c-log-local-notices.md` 与本任务三份（一个条目一份）；旧合并文档已删除。
6. `root3/a1/b1`：`format` 对 `c-file/src/types.ts`、`c-file/src/tools.ts`、`c-file/src/refs.ts` 退出码 0（types / refs unchanged，tools 已格式化）；`pnpm -C c-file run check` 退出码 0（仅 `tsc --noEmit`）；`c-file/tests/refs.test.ts` 中旧的 `doc` / `anchor` 未实现断言待 `b3` 更新。
7. `root3/a1/b2`：`format` 对 `c-file/src/doc-refs.ts`、`c-file/src/refs.ts` 退出码 0（doc-refs 已格式化、refs unchanged）；`pnpm -C c-file run check && test -f c-file/src/doc-refs.ts` 退出码 0。真实仓库自跑（`projectCwd` 为仓库根、`ignoreDirs` 加 `.pnpm-store` / `.pnpm-cache`、`maxFiles: 10000`）：`target=doc, doc:"docs/GLOSSARY.md"` → `count: 144`、`filesScanned: 558`、`truncated: false`，命中分布于 `AGENTS.md`（标准链接）、`README.md` / `README.zh.md` / `c-guide/README.md` / `dev/standard/README.md` / `docs/BACKLOG.md` / `docs/ROADMAP.md` 与归档文档（行内代码路径）。临时夹具（`tmp/manual-docrefs`，已清理）：`target=doc` → 11 条（标准链接相对 / 根相对 / `/` 绝对、扩展名省略 `[[target#a|别名]]`、行内代码相对 / 根相对 / `../`，跳过图片、外链、锚点不匹配、围栏代码块与行内代码示例），`target=anchor` → 7 条（带路径链接、wiki、行内代码与目标文档内 `#锚点` 自引用；锚点不匹配只 1 条），`maxHits: 1` → `truncated: true` / `hit-limit`，`path` 缺失 → `path-missing`，`transitive: true`、缺 `doc`、缺 `anchor`、`anchor` 仅 `#` → `invalid-arguments`（旧 doc / anchor 未实现断言已在 `b3` 替换）。
8. `root3/a1/b2`（打回重做）：临时夹具 `tmp/manual-trunc`（已清理）复现单文件超限：仅一份 Markdown、`maxHits: 1`、2 条命中 → `count: 1`、`filesScanned: 1`、`truncated: true`、`reason: "hit-limit"`；`pnpm -C c-file run check` 与 `pnpm -C c-file run check && test -f c-file/src/doc-refs.ts` 退出码 0。
9. `root3/a1/b3`：`format` 对 `c-file/tests/refs.test.ts` 退出码 0；`pnpm -C c-file exec node --test tests/refs.test.ts` → `tests 14 / pass 14 / fail 0`；`pnpm -C c-file run test` → `tests 51 / pass 51 / fail 0`（其他 6 个测试文件 37 例与 symbol 分支 5 例均无退化）；`pnpm -C c-file run check` 与 `pnpm run check:docs`（96 篇 / 726 个 `.ts`）通过；`git diff --check` 退出码 0。
10. `root3/a1/b4`：`format` 对 `c-file/README.md`、`c-file/PLAN.md`、`c-file/DESIGN.md`、`docs/new-generation/IMPLEMENTATION.md`、`docs/new-generation/PACKAGES.md`、`docs/PACKAGES.md` 退出码 0（PLAN / IMPLEMENTATION / new-gen PACKAGES unchanged）；`pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 726 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`git diff --check` 退出码 0。旧表述核对（排除本追踪文档与归档）：`grep -rn "unsupported-target|本期不支持|待参数口径|本期不接受|只实现 symbol|参数口径定稿"` 仅余 `docs/BACKLOG.md:18`（进行中条目「现象」为登记时记录，关闭节点移除）；`c-file/TASKS.md:15` 的「`doc` / `anchor` 回未实现说明」为批次 6 历史执行结论，按文档分工不改；README / PLAN / DESIGN / IMPLEMENTATION / PACKAGES 现行口径已更新。
11. `root3/a1/b5/c1` 全仓检查：`format` 对全部 12 个改动文件退出码 0（均 unchanged）；`pnpm run check`（c-file OK，其余缓存）、`pnpm run build`（c-file OK，产出 `c-file/dist/src/doc-refs.js` 与更新后的 `refs.js`，其余缓存）、`pnpm run test`（c-file `pass 51 / fail 0`，其余未变包缓存跳过）、`pnpm run check:docs`（`96 篇现行 Markdown / 726 个 .ts, 规则 0 项, 错误 0 / 警告 0`）、`git diff --check` 全部退出码 0。
12. `root3/a1/b5/c2` 真机验收（2026-12-24）：用户选择自行同步并重启，`~/.dsh/profiles/fff/node_modules/@dsh-toolset/c-file/dist/src/doc-refs.js` 存在（`refs.js` / `tools.js` / `types.js` mtime 08:39:27，与新构建一致），`fff-test` 的 c-file 为指向仓库的 link；重启后在 `fff` profile 实测：① `c_file_refs({target:"doc", doc:"docs/GLOSSARY.md", path:"docs/ROADMAP.md"})` → `ok: true, target: "doc", doc: "/home/guochang/Projects/dsh-toolset/docs/GLOSSARY.md", transitive: false, count: 2, filesScanned: 1, truncated: false`，命中 `docs/ROADMAP.md:45` / `:46`（`role: "reference"`，行内代码路径）；② `c_file_refs({target:"doc", doc:"docs/GLOSSARY.md", path:"AGENTS.md"})` → `count: 1`，命中 `AGENTS.md:13`（`role: "link"`，标准链接）；③ 临时夹具 `tmp/c-file-verify`（`target.md` 含 `# 目标`、`## 第一节` 与 `[自链](#第一节)`；`ref.md` 含 `[标准](target.md#第一节)`、`[[target#第一节|别名]]`、`` `target.md#第一节` ``、`[不匹配](target.md#其他)`；验后已清理）：`target=anchor, doc:"tmp/c-file-verify/target.md", anchor:"第一节", path:"tmp/c-file-verify"` → `count: 4`，命中 `ref.md:1`（link）、`:2`（wiki 扩展名省略，link）、`:3`（行内代码，reference）与 `target.md:5`（`#锚点` 自引用，link），回执 `anchor: "第一节"`、`doc` 为绝对路径；`anchor: "其他"` → `count: 1`（仅 `ref.md:4`）；`target=doc, doc:"tmp/c-file-verify/target.md"` → `count: 4`（含锚点不匹配的 `ref.md:4`，不含 `target.md` 自引用，验证 `doc` 忽略锚点且只认带路径引用）；④ `c_file_refs({target:"doc", doc:"tmp/c-file-verify/target.md", path:"tmp/c-file-verify", transitive:true})` → `{ ok: false, reason: "invalid-arguments", error: "c_file_refs 的 target=doc 不支持 transitive（只有 target=symbol 支持传递闭包）" }`；⑤ 重启后 `c_log({source:"runtime"})` → `ok: true, count: 0`（无告警）。
13. `root3/a1/b5/c3`：`docs/BACKLOG.md` 移除 `c_file_refs 支持 doc / anchor 目标（最小口径）` 条目（`grep -c` → 0），余 #1 symbol-normalizer〔进行中〕、#2 auto-approve；§1 说明 / 基线 / 完成汇总同步（旧追踪文档路径改为归档路径）；本文件移入 `docs/archived/2026-12-23-c-file-refs-doc-anchor.md`（`docs/implementation/` 已无该文件）；完成索引补第 112 条（第 131 行，`wc -l` → 131）；`format` 对 `docs/BACKLOG.md`、完成索引与本文件退出码 0（均 unchanged）；`pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 726 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`git diff --check` 退出码 0；c3 验收命令四条件均满足。

## 收尾

1. `docs/BACKLOG.md`：移除 `c_file_refs 支持 doc / anchor 目标（最小口径）` 条目；其余 2 条按当前顺序重新编号为 #1–#2（symbol-normalizer / auto-approve）；§1 说明、基线与完成汇总更新为「已完成并清理」，并指向完成索引第 112 条；基线中该条目的旧追踪文档路径改为归档路径。
2. 本文件移入 `docs/archived/2026-12-23-c-file-refs-doc-anchor.md`；`docs/implementation/` 保留 `2026-12-23-tui-symbol-normalizer.md`。
3. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 新增第 112 条（第 131 行）。
4. 残留：无计划外改动（`docs/new-generation/PACKAGES.md` 已补入计划改动文件清单并记偏差）；`c-file/TASKS.md` 为批次 6 历史执行记录未改；真实 `fff` 已由用户同步（08:39）并重启，`fff-test` 为仓库 link，临时夹具 `tmp/c-file-verify` 已清理，无临时物残留。
5. 提交检查点（2026-12-24）：按流程询问「现在提交？」，用户选择「是：现在提交」；已提交 `feat(c-file): c_file_refs 支持 doc / anchor 目标（最小口径）`（含 c-file 代码 / 测试 / 文档、`docs/PACKAGES.md`、`docs/new-generation` 两份、`docs/BACKLOG.md` 整理、本归档文件与完成索引第 112 条；未 push）。
