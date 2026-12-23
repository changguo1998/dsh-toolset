# @dsh-toolset/c-file

## 定位

DSH（DeepSeek Harness）进程内插件：文件只读查询 —— 结构理解、搜索与引用查询三个模型工具。语言与格式一律交给 `c-parse` 的 `detectLanguage` / `structure` 判定，本包不按扩展名硬编码分支；不做文件级增删移动（归宿主 `bash` / `apply_patch` 等写面；宿主 0.3.0-rc.4 起 `apply_patch` 默认开启，D4 已裁定接受并加入 `c-tool` 初始工具集），也不包装宿主 `read` / `edit` / `apply_patch`（保持宿主原样）。

## 状态

批次 6（工具面）已实现：`c_file_structure` / `c_file_search` / `c_file_refs` 三个工具可用（均以 `initial: true` 登记，保留完整定义），无服务面；单包 `check` / `build` / `test` 全通过。实现计划与偏差见 `PLAN.md`，任务与执行结论见 `TASKS.md`，机制口径见 `DESIGN.md`。

## 工具

| 编号 | 工具               | 入参                                                                         | 返回                                                    |
| ---- | ------------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------- |
| 1    | `c_file_structure` | `path` 必填；`kind` 可选（`symbols` / `sections` / `outline`）               | 结构视图节点或两层大纲条目，带位置与节点数、`truncated` |
| 2    | `c_file_search`    | `pattern` 必填；`path` / `language` / `limit` / `kind` 可选                  | 命中位置列表，带 `truncated`、扫过文件数与跳过数        |
| 3    | `c_file_refs`      | `target` / `symbol` / `path` / `transitive` 均可选（`target` 缺省 `symbol`） | 按文件分组的引用命中，带层数、`via` 与 `truncated`      |

口径：

1. 位置表示法统一为结构化对象 `{ path, start: { line, column }, end: { line, column } }`（行号 1 基），另给一条紧凑文本 `path:起行-止行`（同一行时 `path:行号`）；工具回执是可直接 JSON 序列化的对象。
2. `c_file_structure`：`symbols` / `sections` 直接映射 `cParse.structure` 的同名种类；`outline` 由本包组合 —— 代码文件取符号树、文档取节树，压成两层大纲（文件级容器节点不进大纲、第三层起折叠为省略标记），并给出条目数与 `truncated`；`kind` 缺省时文档取 `sections`、其余取 `symbols`。
3. `c_file_search`：文本类模式（字面量默认、`re:` 前缀或 `/.../` 包裹按正则）逐行匹配；结构类模式（`symbols:` / `sections:` 前缀或 `kind` 明确指定）走 `cParse.structure` 的节点比对；`limit` 覆盖配置的 `maxHits`。
4. `c_file_refs`：按 `path` 逐文件调 `cParse.extractTargets({ path, symbol })` 现算，不建索引；`transitive` 时对命中文件声明的符号再展开一层并按位置去重；结果按文件分组。

## 配置

profile 的 `cordis.patch.yml` 在本条目 `c-file` 下追加 `config`：

| 编号 | 键           | 类型     | 缺省                                     |
| ---- | ------------ | -------- | ---------------------------------------- |
| 1    | `ignoreDirs` | string[] | `node_modules` / `.git` / `dist` / `tmp` |
| 2    | `maxFiles`   | number   | 2000（单次遍历的文件数上限）             |
| 3    | `maxHits`    | number   | 200（单次查询的命中数上限）              |

非法值回退缺省并告警一次；`ignoreDirs: []` 是合法显式值（不忽略任何目录）。

## 缺面降级

1. 缺 `cTool`：只告警一次、不登记任何工具，`apply` 仍返回可用的幂等卸载函数。
2. 缺 `cParse`：三个工具照常登记，执行时回 `{ ok: false, reason: "c-parse-unavailable" }` 并写明本包依赖 `c-parse`，只告警一次。
3. 缺 `cPath` / 执行上下文缺会话 id / `projectCwd` 抛错：`c_file_search` 与 `c_file_refs` 的缺省搜索根回退 `process.cwd()`，三类原因各告警一次。
4. 路径不存在、参数非法、正则写法非法、`target` 为 `doc` / `anchor`：一律回错误回执，不抛错。

## 边界

1. 纯只读：只读文件，不写盘、不建索引、不改写原文；临时文件只出现在用例里（仓库根 `tmp/` 下，用例结束清理）。
2. 不包装宿主 `read` / `edit` / `apply_patch`（写面归宿主），工具面只多出三个查询工具。
3. 引用查询只做同名匹配（词形），不做作用域与类型推断，那是 `c-parse` 的边界；`target` 的 `doc` / `anchor` 当前回 `unsupported-target`，已登记最小口径实现条目（见 `docs/BACKLOG.md`「c_file_refs 支持 doc / anchor 目标（最小口径）」）。
4. 遍历不跟随符号链接，目录深度上限固定为 12 层。

## 测试

```sh
pnpm -C c-file run check   # tsc --noEmit
pnpm -C c-file run build   # 编译到 dist/
pnpm -C c-file run test    # node --test（用例在 tests/）
```

用例分工：

1. `tests/positions.test.ts`：位置换算与紧凑文本渲染。
2. `tests/config.test.ts`：三个配置键的归一与非法值回退。
3. `tests/structure.test.ts`：三种 `kind`、大纲两层折叠与截断、错误路径、缺解析面。
4. `tests/search.test.ts`：文本与结构两类模式、上限截断、忽略目录、缺省根与回退。
5. `tests/refs.test.ts`：单文件与目录、传递闭包与去重、命中上限、当前不支持的 `doc` / `anchor` 目标。
6. `tests/apply.test.ts`：登记三个工具、幂等卸载、缺 `cTool` 只告警一次、配置告警。

## 文档

1. `PLAN.md`：目标与契约引用、内部结构、实现步骤、风险与降级、验收口径、偏差记录。
2. `TASKS.md`：可机械验收的八列任务清单、验证命令与逐条执行结论。
3. `DESIGN.md`：位置口径、遍历与上限、两路搜索、引用现算与传递闭包、缺面降级。
4. 契约：`docs/new-generation/IMPLEMENTATION.md` 的 5.0.2 第 6 至 8 条与 5.14。
