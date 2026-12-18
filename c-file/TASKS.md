# c-file 任务清单

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）；执行结论列数字为实现期实录。

做法与步骤依据 `c-file/PLAN.md`；所有命令在仓库根 `/home/guochang/Projects/dsh-toolset` 执行。包内用例只放 `c-file/tests/` 一级（包脚本 glob 为 `tests/*.test.ts`），`tests/face.ts` 是假件与临时目录工具，不参与 glob。

| 编号 | 任务               | 涉及文件                                                                                                                      | 做法                                                                                                                                                                                     | 验证命令                                            | 预期结果                                                     | 依赖                                     | 执行结论                                                                                       |
| ---- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 1    | 类型面与位置表示法 | `c-file/src/types.ts`、`c-file/src/positions.ts`                                                                              | 定位置对象、结构视图、大纲条目、三工具回执与配置形状；范围换算与 `path:起行-止行` 渲染、位置键去重                                                                                       | `pnpm -C c-file run check`                          | 退出码 0，无 `error TS` 输出                                 | 无                                       | 完成：`check` 退出码 0；`tests/positions.test.ts` 四条用例通过。                               |
| 2    | 配置归一           | `c-file/src/config.ts`、`c-file/tests/config.test.ts`                                                                         | 三键缺省与非法值回退（`ignoreDirs` / `maxFiles` / `maxHits`），回退原因记 `notices` 供告警一次                                                                                           | `pnpm -C c-file run test`                           | 退出码 0，输出含 `fail 0`                                    | 1                                        | 完成：`tests 43 / pass 43 / fail 0`；配置六条用例覆盖缺省、合法值、空数组与三类非法值。        |
| 3    | 文件遍历器         | `c-file/src/walk.ts`                                                                                                          | 文件与目录两入口；忽略目录按名字精确匹配；文件数上限与目录深度上限各置 `truncated` 与原因；不跟随符号链接                                                                                | `pnpm -C c-file run test`                           | 退出码 0，输出含 `fail 0`                                    | 1、2                                     | 完成：忽略目录与 `maxFiles` 截断各有用例（`tests/search.test.ts`）。                           |
| 4    | 结构查询与大纲组合 | `c-file/src/structure.ts`、`c-file/tests/structure.test.ts`                                                                   | `symbols` / `sections` 映射 c-parse 并加位置与文本；`outline` 按语言选基础种类、压两层、第三层折叠、文件级容器不进大纲；条目超 200 置 `outline-limit`                                    | `pnpm -C c-file run test`                           | 退出码 0，输出含 `fail 0`                                    | 1、2、3                                  | 完成：八个用例覆盖三种 kind、缺省选择、两层折叠、截断透传与四条错误路径（含缺解析面）。        |
| 5    | 两路搜索           | `c-file/src/search.ts`、`c-file/tests/search.test.ts`                                                                         | 模式解析（字面量 / `re:` / `/.../` / 结构前缀 / `kind`）；文本逐行匹配与结构节点比对；`limit` 与 `maxFiles` 截断；语言过滤与二进制跳过                                                   | `pnpm -C c-file run test`                           | 退出码 0，输出含 `fail 0`                                    | 1、2、3                                  | 完成：十三个用例覆盖两路模式、两种截断、语言过滤、缺省根走 `projectCwd` 与三级回退告警。       |
| 6    | 引用查询与传递闭包 | `c-file/src/refs.ts`、`c-file/tests/refs.test.ts`                                                                             | 逐文件 `extractTargets` 现算、位置去重、按文件分组；`transitive` 时展开一层并记 `depth` / `via`；层数用尽置 `depth-limit`；`doc` / `anchor` 回未实现说明                                 | `pnpm -C c-file run test`                           | 退出码 0，输出含 `fail 0`                                    | 1、2、3                                  | 完成：七个用例覆盖单文件、目录、闭包去重、命中上限与四条错误路径。                             |
| 7    | 工具声明与登记     | `c-file/src/tools.ts`、`c-file/src/index.ts`、`c-file/tests/apply.test.ts`                                                    | 三工具的参数 schema 与参数校验；缺省根解析；缺 `cTool` 只告警一次且不登记、仍返回幂等卸载函数；配置非法的逐项告警                                                                        | `pnpm -C c-file run check`                          | 退出码 0，无 `error TS` 输出                                 | 1 至 6                                   | 完成：`check` 退出码 0；`tests/apply.test.ts` 六条用例覆盖登记、幂等卸载、缺工具面与配置告警。 |
| 8    | 构建与文档         | `c-file/README.md`、`c-file/PLAN.md`、`c-file/TASKS.md`、`c-file/DESIGN.md`、`c-file/cordis.patch.yml`、`c-file/package.json` | 文档改到实现态（能力、三个工具、配置键、缺面降级、验证命令）；`package.json` 补 `@dsh-toolset/c-path` 依赖并跑 `pnpm --dir c-file install --ignore-workspace --store-dir ../.pnpm-store` | `pnpm -C c-file run build` 与 `pnpm run check:docs` | 两条均退出码 0（`build` 后 `c-file/dist/src/index.js` 存在） | 7；跨包 c-parse / c-tool / c-path 已在位 | 完成：`build` 退出码 0 且 `dist/src/index.js` 存在；`check:docs` 退出码 0。                    |

## 批次验收命令

批次 6 两包同批验收在仓库根执行，逐条要求退出码 0：

1. `TEST_SCRIPT=check sh scripts/test-parallel.sh c-file c-group`
2. `TEST_SCRIPT=build sh scripts/test-parallel.sh c-file c-group`
3. `sh scripts/test-parallel.sh c-file c-group`
4. `pnpm run check:docs`

本包单包复核（批次验收前自查）：

5. `pnpm -C c-file run check && pnpm -C c-file run build && pnpm -C c-file run test`
6. 本轮实测：`check` 退出码 0；`build` 退出码 0；`test` 输出 `tests 43 / pass 43 / fail 0 / skipped 0`；`pnpm run check:docs` 退出码 0。

未通过项即停在该任务并重跑同一命令；外部依赖未就绪的任务只记「未执行」，不计通过。
