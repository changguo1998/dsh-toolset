# c-file 实现计划

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

依据：`docs/new-generation/IMPLEMENTATION.md` 第 5.0.2 节第 6 至 8 条（模型工具 I/O）与第 5.14 节（c-file 落地要点），需求侧 `docs/new-generation/PACKAGES.md` 第 14 节；旧代 `ast-tools` / `code-map` 的检索视角只作写法参考，`hash-edit` 的锚点包装与 `md-logic` 的按节替换均不承接。

## 1. 目标与契约引用

一句话：c-file 是纯只读查询包 —— 三个模型工具把「理解结构、找位置、查引用」交给 `c-parse` 的解析面，本包只做位置表示法、文件遍历、结果分组与降级；不包装宿主 `read` / `edit`，不提供服务面。

1. `c_file_structure`：`path` 必填、`kind` 可选（`symbols` / `sections` / `outline`，缺省按内容选择），返回结构视图与两层大纲（5.0.2 第 6 条）。
2. `c_file_search`：`path` 可选、`pattern` 必填、`language` / `limit` / `kind` 可选，返回命中位置；文本类与结构类两路都按上限截断（5.0.2 第 7 条）。
3. `c_file_refs`：`target` / `symbol` / `doc` / `anchor` / `path` / `transitive`，返回按文件分组的符号入边与可选传递闭包，或指向文档 / 锚点的 Markdown 引用（5.0.2 第 8 条；2026-12-24 补 doc / anchor 最小口径）。
4. 已裁定不做的部分：`read` / `edit` 包装（哈希锚定取消，宿主同名工具保持原样）、服务面（`provide` 不声明）、文件级增删移动（归 bash）。
5. 依赖：`@dsh-toolset/c-parse`（结构与目标提取）、`@dsh-toolset/c-tool`（工具登记）、`@dsh-toolset/c-path`（缺省搜索根的项目目录）；三者在 `package.json` 的 `dependencies` 里以 `link:` 声明，源码按结构类型消费，不 import 其源码。

## 2. 内部结构

| 编号 | 文件                      | 职责                                                                                                |
| ---- | ------------------------- | --------------------------------------------------------------------------------------------------- |
| 1    | `c-file/src/types.ts`     | 消费侧结构类型（解析面 / 工具面 / 路径面）、位置对象、结构视图与大纲条目、三工具回执与配置形状      |
| 2    | `c-file/src/config.ts`    | 三个配置键归一（`ignoreDirs` / `maxFiles` / `maxHits`），非法值回缺省并记 `notices`                 |
| 3    | `c-file/src/positions.ts` | 范围换算成 `{ path, start, end }`、紧凑文本渲染（`path:起行-止行`）、去重用的位置键                 |
| 4    | `c-file/src/walk.ts`      | 文件遍历器：忽略目录、文件数上限、深度上限（固定常量 12），超限置 `truncated` 与原因                |
| 5    | `c-file/src/structure.ts` | 结构查询：`symbols` / `sections` 映射 c-parse，`outline` 组合两层大纲（根容器不进大纲、第三层折叠） |
| 6    | `c-file/src/search.ts`    | 搜索：模式解析（字面量 / 正则 / 结构前缀）、文本逐行匹配、结构节点比对、上限截断                    |
| 7    | `c-file/src/refs.ts`      | 引用查询：逐文件现算目标、按位置去重、可选的传递闭包展开（层数上限 2）、按文件分组                  |
| 8    | `c-file/src/doc-refs.ts`  | 文档 / 锚点引用（2026-12-24 补）：只扫 Markdown、标准链接 / wiki / 行内代码匹配、锚点比较与截断     |
| 9    | `c-file/src/tools.ts`     | 工具声明与参数校验、缺省搜索根解析、服务面防御式读取与「同一原因只告警一次」                        |
| 10   | `c-file/src/index.ts`     | 入口 `name` / `apply`：配置归一的告警与三个工具的登记，返回幂等卸载函数                             |

数据结构与存续：

1. 位置一律 `{ path, start: { line, column }, end: { line, column } }`（1 基），配一条 `text` 紧凑文本；工具回执的每个节点 / 命中 / 分组都带这两样。
2. 结构视图节点 = c-parse 节点加 `location` 与 `text`（保留 `kind` / `name` / `level` / `lang` / `href` / `value` 与 `children`）；大纲条目两层，折叠标记是 `kind: "omitted"` 加 `count`。
3. 全部状态都在单次调用内：不建引用索引、不缓存解析结果（缓存归 c-parse）、不落盘；插件的唯一跨调用状态是「告警去重表」。

## 3. 实现步骤与顺序

1. 写 `types.ts`：定位置、结构视图、大纲、搜索命中、引用分组、三工具回执与配置形状；后续文件只从这里取类型。
2. 写 `config.ts` 与 `positions.ts`：配置归一与位置表示法各自独立、可单测。
3. 写 `walk.ts`：文件与目录两种入口、忽略目录按名字精确匹配、文件数与深度上限置 `truncated`。
4. 写 `structure.ts`：三种 `kind` 与大纲组合；路径先做存在性检查，缺解析面的错误回执由接线层给。
5. 写 `search.ts`：模式解析（`re:` / `/.../` / 结构前缀 / `kind`）、文本逐行与结构节点两路、上限截断。
6. 写 `refs.ts`：逐文件 `extractTargets`、位置去重、`transitive` 时按命中文件声明的符号展开一层。
7. 写 `tools.ts`：三个工具声明与参数校验、缺省根（`cPath.projectCwd` 加三级回退）、缺 `cTool` 的告警与幂等卸载。
8. 写 `index.ts` 串联并在 `apply` 里登记；补 `tests/` 用例与实现态文档（`README.md` / `PLAN.md` / `TASKS.md` / `DESIGN.md`）。

## 4. 风险与降级

1. 解析面漂移（`c-parse` 的返回字段改名或形态变化）：消费集中在 `types.ts`（形状）与 `structure.ts` / `search.ts` / `refs.ts`（取用点）；回执缺 `nodes` 数组按 `c-parse-invalid` 回错误回执，不猜字段。
2. 解析降级（`parse-error` / `grammar-unavailable` / `unknown-language` / `empty-input`）：c-parse 的 `reason` 原样透传进回执，`truncated` 也透传；本包不自行兜底解析，也不按扩展名分支。
3. 大目录与病态输入：文件数、命中数、目录深度、节点深度、大纲条目数都有上限，超限只置 `truncated` 与原因；二进制与超大文件跳过并计入 `skipped`。
4. 缺面：缺 `cTool` 不登记工具（告警一次）；缺 `cParse` 工具照常登记、执行回错误回执；缺 `cPath` / 缺会话 id / `projectCwd` 抛错回退 `process.cwd()`（各告警一次）。
5. 引用准确性：只做同名匹配，跨文件现算，不做类型推断与作用域分析；传递闭包按「命中文件声明的符号」展开一层，层数用尽仍有待展开文件时置 `truncated` 与 `reason: "depth-limit"`（闭包不完整）。
6. `target` 的 `doc` / `anchor`：批次 6 阶段缺参数承载（旧回执为错误回执）；2026-12-23 登记最小口径条目，2026-12-24 按 `doc` / `anchor` 参数、只扫 Markdown（标准链接 / wiki / 行内代码）落地，口径见第 6 节第 7 条与 `README.md`、`DESIGN.md` 第 4.2 节。

## 5. 验收口径

对应批次表第 6 行「三个文件工具返回结构 / 位置 / 引用」与第 9 节验收口径：

1. 单包 `pnpm -C c-file run check` / `build` / `test` 三条命令退出码 0，`build` 后 `c-file/dist/src/index.js` 存在。
2. 结构：三种 `kind` 在代码与文档样本上都能回结果；大纲为两层且第三层折叠为省略标记；条目超 200 置 `truncated` 与 `outline-limit`。
3. 搜索：字面量与正则两路都命中；结构前缀走 c-parse 节点比对；`limit` 与 `maxFiles` 两处截断各有用例；忽略目录不参与。
4. 引用：符号分支单文件与目录都按文件分组；`transitive` 展开一层并记 `depth` / `via`，同位置只留一条；`maxHits` 截断置 `hit-limit`。文档 / 锚点分支覆盖标准链接、wiki 链接、行内代码路径、锚点匹配、相对 / 根路径与无扩展名补全，`hit-limit` / `file-limit` 截断与错误回执齐全。
5. 降级：缺 `cTool` 只告警一次且 `apply` 返回可用卸载函数；缺 `cParse` 时工具照常登记、执行回 `c-parse-unavailable`；缺省根走 `projectCwd`，缺失或抛错时回退 `process.cwd()` 并各告警一次。
6. 文档：`pnpm run check:docs` 退出码 0（符号、术语、断链、表格列数四项均通过）。

## 6. 偏差记录（实现期追加）

1. `c_file_search` 增补可选参数 `kind`（`text` / `symbols` / `sections`）：5.0.2 第 7 条的速记只写了「语法模式或 YAML 规则」，而「结构类模式以 `symbols:` / `sections:` 前缀或 `kind` 明确指定」两者需要同一种承载方式，故同时支持前缀与 `kind`；需主线回写 `IMPLEMENTATION.md` 5.0.2 第 7 条。
2. `c_file_search` 的「YAML 规则」写法不承接（5.0.2 第 7 条的旧描述）：改为「字面量 / 正则」两路加结构前缀，YAML 规则匹配需要另立规则引擎，超出本批范围；需主线回写 5.0.2 第 7 条。
3. `c_file_refs` 的 `doc` / `anchor` 两种目标批次 6 阶段缺参数承载（当时 5.0.2 第 8 条只说「文档路径与锚点可选」却未给参数名，且 `c-parse` 只提供符号目标，故回错误回执）。2026-12-23 登记最小口径条目；2026-12-24 按第 7 条落地，旧错误回执移除。
4. 计划外的三处固定常量（不进配置）：目录深度上限 12（`walk.ts`）、大纲条目上限 200（`structure.ts`）、传递闭包层数上限 2 与单次展开符号数 20（`refs.ts`），均只影响截断判定，不新增配置键。
5. `readService` / `createWarnOnce` / `describeError` 三个公共小件落在 `tools.ts`（计划未单列文件）：这样 `structure.ts` / `search.ts` / `refs.ts` 不需要反向引用 `tools.ts`，避免循环依赖。
6. 结构回执的 `text` 一律是位置紧凑文本（`path:起行-止行`），节点名 / 种类另给字段；大纲条目的 `text` 是「缩进 + 名字 + 位置」的一行，便于模型直接读。
7. `c_file_refs` 的 `doc` / `anchor` 最小口径（2026-12-24 落地）：参数新增 `doc`（目标文档路径，target=doc / anchor 必填，相对项目根解析）与 `anchor`（锚点文本，target=anchor 必填，可带前导 `#`）；`path` 仍作搜索根，`transitive` 对 doc / anchor 传 `true` 回 `invalid-arguments`；只扫 `.md` / `.markdown`，认标准链接、wiki 链接 `[[目标#锚点]]`（可带 `|别名`）与行内代码 `` `目标` `` / `` `目标#锚点` ``；相对路径先当前文件目录再项目根，`/` 开头先项目根再文件系统绝对，无扩展名补 `.md` / `.markdown`（`[[doc#a]]` 指 `doc.md`），多解按落盘存在性取首个候选；`doc` 忽略锚点且只认带路径引用，`anchor` 按规范化锚点比较（去 `#`、URL 解码、区分大小写）并认目标文档内纯 `#锚点` 自引用；回执 `symbol` 改可选、文档分支带 `doc` / `anchor?`，`role` 为 `link` / `reference`；新增 `src/doc-refs.ts`。需主线回写 `IMPLEMENTATION.md` 5.0.2 第 8 条与 5.14（2026-12-24 已回写）。
