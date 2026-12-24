# @dsh-toolset/c-parse

## 定位

DSH（DeepSeek Harness）进程内插件：解析底座（tree-sitter）——语言识别、规范化结构（符号树 / 节树 / 数据树 / 命令行）、调用点与引用点提取。只解析，不判定、不改写、不自行调模型。

## 状态

批次 1（底座甲）已实现：三方法为真实现，`c-command` 经 `structure({ kind: "commandline" })` 消费词段。

词法纯函数 `splitCommandSegments` / `tokenizeSegment` 与类型 `SegmentedCommand` / `CommandToken` 从包入口导出（供 `auto-approve` 学习层做人工放行形态切分；引号内分隔符不切、`-m"b"` 粘连先断开、引号不配对时 `balanced: false`；只做词法，不解释 shell 语义）。实现见 `src/commandline.ts`，口径不变。

## 服务面

`ctx.get("cParse")`，三个方法（契约见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 与 5.9）：

| 编号 | 方法             | 入参                                       | 返回                                                                                                          |
| ---- | ---------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| 1    | `detectLanguage` | `path?` / `text?`                          | `{ language, confidence }`                                                                                    |
| 2    | `structure`      | `path?` / `text?` / `language?` / `kind?`  | `{ language, kind, nodes, commands?, truncated?, reason?, hint? }`；`kind` 为 `commandline` 时另给 `commands` |
| 3    | `extractTargets` | `path?` / `text?` / `symbol` / `language?` | `{ language, targets, truncated?, reason? }`                                                                  |

要点：

1. `path` 与 `text` 二选一，都缺抛错；两者都给时以 `text` 为准。
2. `language` 可写别名（`typescript` / `python` / `bash` / `yml` …），缺省按扩展名、shebang 与内容嗅探。
3. 范围一律 1 基行列；节点只带规范化种类名，不暴露语法节点名。
4. `structure` 的 `kind` 缺省按方言选：`md` → `sections`，`shell` → `commandline`，其余 → `symbols`。
5. `commandline` 回执：`nodes` 是词段 `{ value, quoted }`（含嵌套脚本里的词，按遍历序铺平），`commands` 是命令位 `{ word, depth, source }`，`word` 指向 `nodes` 下标。命令行结构由 tree-sitter bash 语法树产出（`src/commandline-tree.ts` 的 `commandlineWithFallback`，命令节点边界、管道 / 列表同层深度递进、命令替换与 shell `-c` 递归，词数与深度上限沿用词法版口径）；语法不可用时回落词法版，回执带 `hint` 说明「结构可能不完整」；整体解析不出时回 `reason: "empty-structure"` 与 `hint: "解析不出命令行结构，可用模型解析"`。

## 方言与结构

| 编号 | 方言    | 扩展名                     | 结构种类      | 内容                                                                                        |
| ---- | ------- | -------------------------- | ------------- | ------------------------------------------------------------------------------------------- |
| 1    | `ts`    | `.ts` `.mts` `.cts` `.tsx` | `symbols`     | 函数、类、方法、接口、类型、枚举、变量                                                      |
| 2    | `js`    | `.js` `.mjs` `.cjs` `.jsx` | `symbols`     | 函数、类、方法、变量                                                                        |
| 3    | `py`    | `.py` `.pyi`               | `symbols`     | 函数、类、方法、赋值                                                                        |
| 4    | `md`    | `.md` `.markdown` `.mdx`   | `sections`    | 标题层级、代码块、链接                                                                      |
| 5    | `json`  | `.json` `.jsonc`           | `symbols`     | 键路径、数组项、标量值                                                                      |
| 6    | `yaml`  | `.yaml` `.yml`             | `symbols`     | 键路径、数组项、标量值                                                                      |
| 7    | `shell` | `.sh` `.bash` `.zsh`       | `commandline` | 词段、命令位（tree-sitter 语法树；不可用时回落词法版：引号拼接 / 管道 / `$(...)` / 反引号） |

其余语言回 `unknown` 与空结构。

## 配置

profile 的 `cordis.patch.yml` 在本条目 `c-parse` 下追加 `config`：

```yaml
- id: c-parse
  config:
    cacheLimit: 200 # 解析树缓存上限（按文件条数），缺省 200，最近最少用淘汰
```

## 降级语义

1. 语法包不可用：`structure` 回空结构并附 `reason: "grammar-unavailable"`，不抛错；命令行结构改用词法版并带回落 `hint`。
2. 语法带错：回空结构 / 空目标并附 `reason: "parse-error"`；识别不出回 `unknown` 与 `reason: "unknown-language"`；空文本回 `reason: "empty-input"`；命令行解析不出回 `reason: "empty-structure"` 与 `hint`「解析不出命令行结构，可用模型解析」。
3. 降级只给明确信号，不自行调模型；需要模型解析时由上层决定。
4. 缓存失效判据只到文件级（`mtimeMs` 加 `size`）：同尺寸同时间戳的原地改写可能命中旧树。

## 测试

```sh
npm run check   # 类型检查
npm run build   # 编译到 dist/
npm test        # node --test（用例在 tests/，样本在 tests/fixtures/）
```

## 文档

1. `PLAN.md`：目标、内部结构、实现步骤、同批接口与桩、风险与降级、验收口径、实现偏差记录。
2. `TASKS.md`：可机械验收的任务清单、验证命令与执行结论。
