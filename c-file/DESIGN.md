# c-file 设计：位置口径、遍历与上限、两路搜索、引用与文档匹配、降级

> 职责：记录本包的机制口径 —— 位置表示法、文件遍历与各类上限、搜索两路的分工、引用现算与传递闭包、文档 / 锚点引用匹配、缺面降级判据。
> 不负责：接口清单与批次划分（见 `docs/new-generation/IMPLEMENTATION.md` 5.0.2 第 6 至 8 条与 5.14）、实现步骤与验收命令（见 `c-file/PLAN.md` 与 `c-file/TASKS.md`）。
> 口径：本文件随实现同步；字段以 `c-file/src/types.ts` 为准。

## 1. 位置口径

1. c-parse 的范围是 `{ startLine, startCol, endLine, endCol }`（1 基，末列指向末字符之后）；本包对外一律换算成 `{ path, start: { line, column }, end: { line, column } }`，见 `c-file/src/positions.ts`。
2. 每个带位置的条目另给一条紧凑文本：同一行渲染 `path:行号`，跨行渲染 `path:起行-止行`（回执字段名统一为 `text`）。
3. 去重键只取起点（`path:行:列`）：同一个调用点被「直接命中」与「闭包展开」各碰一次时只留一条。
4. 路径一律按遍历时给出的形态原样回写（入口是绝对路径则回绝对路径）；`location.path` 与回执的 `path` / `root` 同源，不再二次归一。
5. c-parse 回执缺 `range` 的节点（理论上不出现）按第 1 行第 1 列兜底，保证回执形状恒定。
6. 文档 / 锚点引用命中的位置取引用片段的起止列（标准链接含 `[...](...)` 整体、wiki 含 `[[...]]`、行内代码含反引号；起列 1 基、止列为末字符之后），单行渲染仍为 `path:行号`。

## 2. 遍历与上限

遍历器在 `c-file/src/walk.ts`，搜索与引用共用；配置三项在 `c-file/src/config.ts` 归一。

| 编号 | 上限         | 取值                       | 超限后的判据                      | 依据                   |
| ---- | ------------ | -------------------------- | --------------------------------- | ---------------------- |
| 1    | 文件数       | `maxFiles`（缺省 2000）    | `truncated: true` + `file-limit`  | 配置                   |
| 2    | 命中数       | `maxHits`（缺省 200）      | `truncated: true` + `hit-limit`   | 配置（`limit` 可覆盖） |
| 3    | 目录深度     | 12 层                      | `truncated: true` + `depth-limit` | 固定常量               |
| 4    | 跳过的目录名 | `ignoreDirs`（四个缺省项） | 整棵跳过，不算截断                | 配置                   |

口径：

1. 目录内条目按名字排序后展开（宽度优先），同一目录树的输出顺序稳定，用例可断言。
2. 入口是文件时只回该文件（仍做一次可读性检查）；入口不存在或既非文件也非目录时回 `error`，由调用方转 `path-missing` 错误回执。
3. 忽略目录按名字精确匹配、不看层级；不跟随符号链接（`statSync` 报 `isSymbolicLink` 即跳过），避免环。
4. 目录读不到（权限等）跳过、不中断整棵树；截断原因只记第一条（文件数优先于深度）。
5. 不按扩展名做白名单：语言与格式一律交给 c-parse 判定。
6. 文档 / 锚点引用在遍历结果上再按扩展名过滤 `.md` / `.markdown`；`filesScanned` 在文档分支只计实际读取的 Markdown 文件，非 Markdown 与读取失败不计入。

## 3. 两路搜索

模式解析在 `c-file/src/search.ts`：

| 编号 | 写法                      | 匹配方式             | 说明                                     |
| ---- | ------------------------- | -------------------- | ---------------------------------------- |
| 1    | 普通字符串                | 文本，逐行子串       | 缺省                                     |
| 2    | `re:正文` 或 `/正文/标志` | 文本，逐行正则       | 标志位去掉 `g`，避免跨行状态残留         |
| 3    | `symbols:名字` 前缀       | 结构，符号树节点比对 | 等价的显式写法是 `kind: "symbols"`       |
| 4    | `sections:名字` 前缀      | 结构，节树节点比对   | 等价的显式写法是 `kind: "sections"`      |
| 5    | `text:模式` 前缀          | 文本                 | 用于模式本身以 `symbols:` 开头时显式声明 |

口径：

1. 文本路按文件读全文再 `split("\n")` 逐行匹配；命中位置取该行命中起点（行号与列号均 1 基），预览裁到 200 字符。
2. 结构路对每个文件调 `cParse.structure({ path, kind, language? })`，递归比对节点 `name`，无名节点比对 `kind`；命中给节点种类与名字。
3. `language` 给了就限定：文本路先用 `cParse.detectLanguage({ path })` 过滤文件，别名归一化也交给 c-parse（`detectLanguage({ text: "", language })` 得到归一后的方言）；结构路把 `language` 透传给 `structure`。
4. 二进制（头部含 NUL）与超过 1 MB 的文件跳过，读失败也跳过，三者都计入 `skipped`；`skipped` 不算截断。
5. 命中数到 `limit`（缺省取 `maxHits`）立即停：置 `truncated` 与 `hit-limit`；c-parse 回执带 `truncated` 时置 `structure-truncated`。

## 4. 引用现算、传递闭包与文档引用

引用查询入口在 `c-file/src/refs.ts`：`target=symbol` 走符号分支，`target=doc` / `anchor` 分派到 `c-file/src/doc-refs.ts`。

### 4.1 符号引用（`target=symbol`）

1. 现算不建索引：按遍历器给出的文件序列，逐文件调 `cParse.extractTargets({ path, symbol })`；每次调用都重新读文件（解析树缓存归 c-parse 的 `cacheLimit`）。
2. 分两层：直接命中记 `depth: 1`；`transitive` 为真时，取命中文件声明的符号（`structure({ path, kind: "symbols" })` 的节点名）作为下一批目标，展开一层记 `depth: 2` 与 `via: <符号名>`。
3. 去重按位置键（第 1 节第 3 条）：两个不同符号命中同一处只留一条；分组按文件首次出现顺序，组内按行号升序。
4. 上限：命中数共享 `maxHits`；层数上限固定为 2（初始层加一层展开）；单次展开最多取 20 个符号。层数用尽而仍有待展开文件时 `truncated` 置真、原因 `depth-limit`（闭包不完整）。
5. `transitive` 只对 `symbol` 有效：doc / anchor 传 `true` 回 `invalid-arguments`（`tools.ts` 与 `refs.ts` 各校验一次）。

### 4.2 文档 / 锚点引用（`target=doc` / `anchor`）

实现于 `c-file/src/doc-refs.ts`，只扫 Markdown 文件：

| 编号 | 项         | 口径                                                                                                                                                                                                                                                                                                                                 |
| ---- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | 参数       | `target=doc` 时 `doc` 必填；`target=anchor` 时 `doc` + `anchor` 必填（`anchor` 去前导 `#` 后不得为空）；`path` 作搜索根，缺省取项目根；`transitive` 传 `true` 回 `invalid-arguments`                                                                                                                                                 |
| 2    | 扫描范围   | 遍历结果按扩展名过滤 `.md` / `.markdown`；围栏代码块（反引号 / 波浪号，同字符闭合且不短于开启串）整段跳过；图片 `![...]`、转义、站外目标（scheme 或 `//`）跳过；行内代码按单行 span 识别（等长反引号闭合）；标准链接支持 `<...>` 目标、成对括号与去空白后的可选标题；wiki 链接取别名分隔竖线前的目标；不解析引用式链接定义与标题锚点 |
| 3    | 三类引用   | 标准链接 `[x](目标)` 与 wiki 链接 `[[目标#锚点]]` 记 `role: "link"`；行内代码 `` `目标` `` / `` `目标#锚点` `` 记 `role: "reference"`，须带路径、无空白且不以 `-` 开头                                                                                                                                                               |
| 4    | 路径解析   | 相对路径先当前文件目录、再项目根；`/` 开头先项目根相对、再文件系统绝对；多解按候选序取首个落盘存在的路径消歧，都不存在时任一候选命中即算；无扩展名目标补 `.md` / `.markdown`（`[[doc#a]]` 指 `doc.md`）；`doc` 参数相对按项目根解析，`/` 开头按落盘存在性在项目根相对与绝对之间取一                                                  |
| 5    | 目标判定   | `doc` 忽略锚点且只认带路径的引用（目标文档内纯 `#锚点` 不计）；`anchor` 要求锚点匹配，另认目标文档内纯 `#锚点` 自引用（`[x](#a)` / `[[#a]]` 按当前文件解析）；锚点规范化 = 去前导 `#` + 去空白 + URL 解码，区分大小写；行内代码无路径不计                                                                                            |
| 6    | 回执       | `symbol` 不出现；`doc` 为解析后的绝对路径，`anchor` 为规范化锚点（仅 anchor 分支）；`transitive: false`；`groups` 复用 `RefGroup` / `RefHit`，`depth: 1`、无 `via`；`filesScanned` 为实际读取的 Markdown 文件数                                                                                                                      |
| 7    | 上限与截断 | 沿用 `ignoreDirs` / `maxFiles` / `maxHits`；遍历截断置 `file-limit` / `depth-limit`；命中数达上限后再遇到新命中才置 `limitExceeded`（避免「恰好达到上限」误报），回执 `truncated` 取遍历截断或 `limitExceeded`、`reason` 先取遍历原因再取 `hit-limit`                                                                                |

口径：

1. 位置取引用片段的起止列（见第 1 节第 6 条）。
2. 文档 / 锚点分支不调用 `cParse`，但 `executeRefs` 仍沿用三工具共用的解析面前置检查与 `c-parse-unavailable` 回执（第 5 节）。
3. 错误回执：缺 `doc` / `anchor`、类型非法、`anchor` 去 `#` 后为空、`transitive` 传 `true` → `invalid-arguments`；搜索根不存在 → `path-missing`。

## 5. 缺面降级

| 编号 | 缺什么                        | 处置                                                                                                     | 告警键                                     |
| ---- | ----------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| 1    | `cTool`（工具面）             | 不登记任何工具；`apply` 仍返回可用的幂等卸载函数                                                         | `no-c-tool`                                |
| 2    | `cParse`（解析面）            | 三工具照常登记；执行回 `c-parse-unavailable` 错误回执（文档 / 锚点分支不调用解析面，但沿用同一前置检查） | `no-c-parse`                               |
| 3    | `cPath`（路径面）             | 缺省搜索根回退 `process.cwd()`                                                                           | `no-c-path`                                |
| 4    | 执行上下文缺 `sessionId`      | 同上                                                                                                     | `no-session-id`                            |
| 5    | `cPath.projectCwd` 抛错或回空 | 同上                                                                                                     | `project-cwd-failed` / `project-cwd-empty` |
| 6    | 单条工具登记抛错              | 只告警一次并记未登记，其余工具照常                                                                       | `tool-register`                            |

口径：

1. 告警器写在 `c-file/src/tools.ts`（`createWarnOnce`）：同一个键只写一行 stderr，前缀 `[c-file] warn:`；配置非法项的告警键取 `config:<notice 正文>`，逐条各一次。
2. 服务面读取一律「`ctx.get` 优先、直接属性读兜底」，两者都可能抛，一律按缺失处理（与 `c-path` / `c-memory` 同套路）。
3. 解析面缺失只影响执行，不影响登记与卸载：模型面工具表恒有三个工具。
4. 所有失败都回 `{ ok: false, reason, error }` 错误回执，不向宿主抛错；`reason` 取固定键（`invalid-arguments` / `path-missing` / `path-not-file` / `path-unreadable` / `c-parse-unavailable` / `c-parse-invalid` / `structure-failed` / `search-failed` / `refs-failed`）。
