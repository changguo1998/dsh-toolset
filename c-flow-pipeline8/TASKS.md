# c-flow-pipeline8 任务

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）；执行结论列数字为实现期实录。

命令一律在仓库根 `/home/guochang/Projects/dsh-toolset` 直接复制执行；判据是退出码 0 或固定输出，不做人工判断。任务与 `PLAN.md` 第 3 节步骤一一对应，最后一列是执行结论（实现期实录）。

| 编号 | 任务           | 涉及文件                                                                                                                   | 做法                                                                                                     | 验证命令                                                                  | 预期结果                                     | 依赖 | 执行结论                                                                                                     |
| ---- | -------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------ |
| 1    | 常量与阶段表   | `c-flow-pipeline8/src/index.ts`                                                                                            | 写 `name` / `MODE_NAME` / `MODE_DESCRIPTION` / `STAGES`，八段照契约逐字抄，前四段 `readonly: true`       | `pnpm -C c-flow-pipeline8 run check`                                      | 退出码 0，无 tsc 报错                        | 无   | 完成：`pnpm -C c-flow-pipeline8 run check` 退出码 0；`STAGES` 8 段，只读 4 段（目标 / 调研 / 决策 / 规划）。 |
| 2    | 装配与卸载     | `c-flow-pipeline8/src/index.ts`                                                                                            | 写 `apply`：守护读 `cFlow`、调一次 `register`、归一注销函数、挂 `ctx.effect`、按服务面去重加引用计数     | `pnpm -C c-flow-pipeline8 run check`                                      | 退出码 0，无 tsc 报错                        | 1    | 完成：`pnpm -C c-flow-pipeline8 run check` 退出码 0；缺面与登记抛错都只告警一次并回空卸载函数。              |
| 3    | 阶段表用例     | `c-flow-pipeline8/tests/stages.test.ts`                                                                                    | 断言条目名、模式名与说明、八段名称 / 顺序 / 只读分布 / `accept` 逐项对表                                 | `pnpm -C c-flow-pipeline8 run test`                                       | 退出码 0，`pass 12`、`fail 0`（两文件合计）  | 1    | 完成：`pass 12`、`fail 0`；本文件 5 条。                                                                     |
| 4    | 装配用例       | `c-flow-pipeline8/tests/apply.test.ts`                                                                                     | 假 ctx 与假 `cFlow`：登记入参对表、卸载后注销被调一次、`ctx.effect` 生效、缺面告警一次、重复装配两级释放 | `pnpm -C c-flow-pipeline8 run test`                                       | 退出码 0，`pass 12`、`fail 0`（两文件合计）  | 2    | 完成：`pass 12`、`fail 0`；本文件 7 条。                                                                     |
| 5    | 构建与文档收尾 | `c-flow-pipeline8/README.md`、`c-flow-pipeline8/PLAN.md`、`c-flow-pipeline8/TASKS.md`、`c-flow-pipeline8/cordis.patch.yml` | 更新 README 为实现态、补 PLAN 六节与 TASKS 八列、改 cordis 注释，跑三样命令                              | `pnpm -C c-flow-pipeline8 run build && pnpm -C c-flow-pipeline8 run test` | 退出码 0，`dist/src/index.js` 在位，`fail 0` | 3, 4 | 完成：`build` 退出码 0，`dist/src/index.js` 在位；`test` 退出码 0，`pass 12`、`fail 0`。                     |

## 验收命令

1. `pnpm -C c-flow-pipeline8 run check`：退出码 0。
2. `pnpm -C c-flow-pipeline8 run build`：退出码 0，`c-flow-pipeline8/dist/src/index.js` 在位。
3. `pnpm -C c-flow-pipeline8 run test`：退出码 0，`pass 12`、`fail 0`、`skipped 0`。

## 后续变更追记（2026-12-14）

1. 用例后续增至 13 例（`stages.test.ts` 6 例、`apply.test.ts` 7 例）；表内 `pass 12`、「本文件 5 条」为实现期实录。
2. 阶段表增 `note` 字段，起根改两步，见 `PLAN.md` 第 7 节。
