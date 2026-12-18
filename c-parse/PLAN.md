# c-parse 计划

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

## 1. 目标与接口引用

一句话目标: 进程内多语言语法底座, 后端 tree-sitter, 覆盖 ts / js / py / md / json / yaml / shell 七种方言, 给规范化结构与调用点 / 引用点; 其余语言回 `unknown`; 只解析, 不判定、不改写、不自行调模型。

契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 的 c-parse 段与 5.9 节, 需求见 `docs/new-generation/PACKAGES.md` 第 9 节。签名已在 `src/index.ts` 落定, 本计划不新增接口:

1. `detectLanguage`: 入参 `path?` / `text?`（二选一, 都缺报错）; 返回 `{ language, confidence }`; `language` 取 `ts` / `js` / `py` / `md` / `json` / `yaml` / `shell` 或 `unknown`, `confidence` 取 0 至 1。
2. `structure`: 入参 `path?` / `text?` / `language?` / `kind?`（`symbols` / `sections` / `commandline`, 缺省按方言选）; 返回 `{ language, kind, nodes, truncated? }`, 节点只带 `kind` / `name` / `range` / `children`, 不暴露语法节点名。
3. `extractTargets`: 入参 `path?` / `text?` / `symbol` / `language?`; 返回 `{ language, targets, truncated? }`, `targets` 每项 `{ range, role }` 与可选 `path`, `role` 取 `call` / `reference`。

## 2. 内部结构

1. 文件划分: `src/index.ts`（入口、服务面接线、公共类型导出）/ `src/detect.ts`（扩展名加内容嗅探）/ `src/loader.ts`（语法包懒加载）/ `src/cache.ts`（解析树缓存与失效）/ `src/commandline.ts`（切段、分词、命令位）/ `src/commandline-tree.ts`（语法树命令行结构；2026-12-14 增补，见第 7 节第 12 条）/ `src/normalize/symbols.ts` / `src/normalize/sections.ts` / `src/normalize/data.ts` / `src/targets.ts`; 用例放 `tests/<同名>.test.ts`, 样本放 `tests/fixtures/`。
2. 数据结构: `range` 为 1 基 `{ startLine, startCol, endLine, endCol }`; `nodes` 为同形树; `commandline` 种类给词段 `{ value, quoted }` 与命令位 `{ word, depth, source }`。
3. 缓存: 语法句柄按方言懒加载后常驻 `Map`; 解析树按「绝对路径 + mtimeMs + size」缓存, 上限取配置 `cacheLimit`（缺省 200, 按最近最少用淘汰）; 文本入参不入缓存。
4. 存续: 全进程内, 随 ctx 释放, 不落盘; 卸载即丢。
5. 依赖增补（实现期写入 `package.json`, 本阶段不动; 包名与版本已用 `pnpm view <包名> version` 核实存在）: `tree-sitter`(0.25.1) 与 `tree-sitter-typescript`(0.23.2) / `tree-sitter-javascript`(0.25.0) / `tree-sitter-python`(0.25.0) / `tree-sitter-bash`(0.25.1) / `tree-sitter-json`(0.24.8), YAML 用 `@tree-sitter-grammars/tree-sitter-yaml`(0.7.1), Markdown 用 `@tree-sitter-grammars/tree-sitter-markdown`(0.3.2); 均为原生包, 需预编译二进制。Markdown 行内语法不另装包, 按第 5 节第 6 条自写扫描。

## 3. 实现步骤与顺序

1. 依赖增补与安装: `package.json` 补第 2 节第 5 条, 再按 TASKS 第 1 项的 `pnpm install` 装进 `c-parse/node_modules`。
2. 公共类型: `src/index.ts` 导出第 1 节类型, 方法签名不改。
3. 懒加载器: `src/loader.ts` 按方言取语法并缓存句柄, 取不到时记原因。
4. 语言识别: `src/detect.ts` 扩展名表, 加 shebang、首行与括号嗅探, 出置信度。
5. 命令行: `src/commandline.ts` 移植旧代切段 / 分词 / 命令位, 识破引号拼接、管道与 `$(...)` / 反引号替换, 递归深度上限 3。〔后续（12-14）：改由 `src/commandline-tree.ts` 从 tree-sitter bash 语法树取命令节点边界与嵌套，词法版在语法不可用时回落；见第 7 节第 12 条〕
6. 符号树: `src/normalize/symbols.ts` 从 ts / js / py 语法树取声明与容器。
7. 节树: `src/normalize/sections.ts` 取 Markdown 标题层级与代码块、链接。
8. 数据树: `src/normalize/data.ts` 取 json / yaml 的键路径与数组项。
9. 缓存: `src/cache.ts` 接第 2 节第 3 条, 命中复用, 失配重解析。
10. 目标提取: `src/targets.ts` 在符号树上按标识符取调用点与引用点。
11. 接线: `src/index.ts` 三方法串起上述件, 落实失败语义, 替换桩。
12. 配置: `src/index.ts` 把 `apply` 的 `cacheLimit` 传给缓存层。
13. 联调: 与 `c-command` 按第 4 节口径跑通命令词段消费。

## 4. 同批接口与桩

1. 被消费: 批次 1 的 `c-command` 用 `structure` 的 `commandline` 种类取词段; 批次 6 的 `c-file` 用 `extractTargets`。本包不消费同批任何包, 无构建依赖。
2. 交桩: 批次 1 开工先交 `src/index.ts` 现桩, 三方法一律 `throw new Error("c-parse: <方法名> 未实现")`; 桩必须明确报「未实现」, 不得回空结构、`unknown` 或空数组。
3. 桩的失败语义（主线裁定）: 词法只有一处归属, 即本包; `c-command` 侧不做简单分词回退 —— 桩期抛错或 `structure` 返回不合第 1 节约定（`kind` 不是 `commandline`、`nodes` 不是词段数组）时, `c-command` 回 `kind: "error"` 回执并告警一次, 不静默降级。本包实现完成后自行替换真实现, 批次验收按 5.9 判据复验。
4. 本包对 `c-command` 无接口要求（不反向调用）; 对 `c-file` 只要求按 1 基行列消费 `range`。

## 5. 风险与降级

1. 原生依赖装不上（平台无预编译）: `src/loader.ts` 取不到语法时 `detectLanguage` 仍回识别结果, `structure` 回 `{ language, kind, nodes: [] }` 并附 `reason: "grammar-unavailable"`, 不抛错。
2. 宿主契约漂移: 本包不读宿主内部接口, 冲突面只有 bundle 加载与 `ctx` 挂载; 每批开工前对照 `docs/host/DSH-CTX-API.md`。
3. 解析失败语义: 语法树带错时回空结构、空目标或 `unknown` 并提示「可用模型解析」, 不自行调模型（5.9 第 5 条）。
4. 已定口径（用户 2026-12-05 裁定）—— 解析后端: 原生 npm 语法包 `tree-sitter`(0.25.1) 加 `tree-sitter-typescript`(0.23.2) / `tree-sitter-javascript`(0.25.0) / `tree-sitter-python`(0.25.0) / `tree-sitter-bash`(0.25.1) / `tree-sitter-json`(0.24.8) 与 `@tree-sitter-grammars/tree-sitter-yaml`(0.7.1), 走 5.9 原文口径: 进程内解析, 懒加载句柄与解析树缓存同在进程内, 无进程启动开销, 得在吞吐与缓存复用; 失在原生依赖与各平台预编译。`ast-grep`（`sg`）子进程做法只作安装失败时的降级路径, 本包不实现。
5. 缓存失效判据只到文件级（mtimeMs 加 size）, 同尺寸同时间戳的原地改写可能命中旧树; 由 `cacheLimit` 与文本入参兜底, 细节记入后续 `DESIGN`。
6. 已定口径（用户 2026-12-05 裁定）—— Markdown 行内语法: 只装块级包 `@tree-sitter-grammars/tree-sitter-markdown`(0.3.2), 行内语法（强调、行内代码、链接）由 `src/normalize/sections.ts` 自写最小扫描补齐, 不用代次不齐的 `tree-sitter-markdown`(0.7.1); 得在安装不被行内包缺失卡住, 失在行内精度不如语法树。

## 6. 验收口径

逐条对应批次表第 1 行与 5.9 完成判据:

1. 单包 `check` / `build` / `test` 三样通过。
2. 七种方言各一份 `tests/fixtures/` 样本能返回非空结构与稳定 `language`（用例断言节点数与 `language`）。
3. 无法解析的输入回 `unknown` / 空结构 / 空目标, 且不抛未捕获异常（用例断言返回形状）。
4. 命令行解析对 `sh -c "a | b"`、`echo 'a;b'`、`$(id)` 与反引号四种写法分别给出词段与命令位。
5. `c-command` 经 `structure` 拿到词段后命令路由与补全可用; 桩期或结构不合约定时其用例断言回执为 `kind: "error"` 且告警一次（不回退到自带分词）。
6. 清空 `c-parse/dist` 后按拓扑序构建通过。

本文件在实现期记录偏差; 接口增补同步 `IMPLEMENTATION.md` 5.0 与本节。

## 7. 实现偏差记录（实现期追加, 2026-12-06）

1. 文件划分增一件: 新增内部件 `src/normalize/syntax.ts`（语法节点最小面与范围换算的共用取数），第 2 节第 1 条未列; 未新增对外导出。
2. `structure` 回执增补字段: 顶层加 `reason`（降级原因原文键: `grammar-unavailable` / `parse-error` / `unknown-language` / `empty-input` / `read-error`）; `kind` 为 `commandline` 时另给 `commands`（命令位 `{ word, depth, source }`, `word` 是 `nodes` 下标）。第 1 节第 2 条只列 `{ language, kind, nodes, truncated? }`。
3. `StructureNode` 增补可选字段: `level`（节树标题层级）/ `href`（链接目标）/ `lang`（代码块语言）/ `path`（数据树键路径）/ `value`（数据树标量值）。第 1 节第 2 条「节点只带 kind / name / range / children」按种类附加字段放开。
4. `extractTargets` 回执增补 `reason`; `Target.path` 在路径入参时回填（第 1 节第 3 条只写可选 `path`）。
5. `CommandPosition.depth` 口径定为「段序 + 递归层」: 顶层 `a | b` 给 0 与 1, 跨一层 shell / eval / 替换再加一。
6. `commandline` 的 `nodes` 含嵌套脚本里的词（按遍历序铺平, 顶层段先于其嵌套内容）, 命令位下标指向该铺平数组; 第 2 节第 2 条只写「词段数组」。
7. json / yaml 的数据树挂在 `kind: "symbols"` 下: 第 1 节第 2 条的结构种类只有三值, 未单列数据种类。
8. 安装期新增 `c-parse/pnpm-workspace.yaml`（pnpm 11 起设置从 package.json 迁出, 用 `allowBuilds` 批准原生语法包构建）; 第 2 节第 5 条只提 `package.json`。`package.json` 的 `dependencies` 按字母序写 8 个依赖。
9. 导出 `parseCacheStats()`（非服务面, 供用例与排查读缓存条数与上限）。
10. 语言别名: `tsx` 归 `ts`; `node` / `nodejs` 归 `js`（shebang 与扩展名解析用）。
11. 语法树带错（`rootNode.hasError`）时按第 5 节第 3 条回空结构并附 `reason: "parse-error"`; 桩期与实现期都未抛未捕获异常。
12. 2026-12-14 命令行解析改走 tree-sitter bash 语法树：新增 `src/commandline-tree.ts`（`commandlineWithFallback`：命令节点边界、管道 / 列表同层深度递进、命令替换与 shell `-c` 递归，词数与深度上限沿用词法版）；语法不可用时回落词法版并附 `hint`；整体解析不出回 `reason: "empty-structure"` 与 `hint: "解析不出命令行结构，可用模型解析"`。第 2 节第 1 条与第 3 节第 5 步的原词法版叙述保留作历史；用例后续增至 93（`commandline-tree.test.ts` 7 例）。
