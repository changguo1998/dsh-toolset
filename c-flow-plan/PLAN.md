# c-flow-plan 计划（三段固定模式）

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

## 1. 目标与接口引用

一句话目标：把三段固定流程（规划 / 执行 / 验收）的声明收进本包，经 `cFlow.register` 注册成模式 `plan`，供 `c_flow_decompose` 按模式参数起根时选定，不再在 c-flow 里硬写「规划-执行-验收」这套阶段表。

接口引用（`docs/new-generation/IMPLEMENTATION.md` 5.0.1 的 c-flow 段与 5.16 节，不新增接口）：

1. `cFlow.register({ name, description?, stages?, build? })`：登记固定模式，返回注销函数。本包只给 `name` / `description` / `stages`，不给 `build`。
2. `stages` 每项 `{ name, order, readonly?, gate?, accept? }`；`accept` 是 c-flow 起一次性子代理核验阶段节点时用的判据文本。
3. 本包无服务面、无模型工具、无 slash 命令；入口在 c-flow 侧（`c_flow_decompose` 的 `mode: "plan"`，或 `switch plan` 之后起根）。

## 2. 内部结构

单文件 `src/index.ts`：

1. 常量：`name`（bundle 条目 id）、`MODE_NAME`（`"plan"`）、`MODE_DESCRIPTION`、`STAGES`（三段表）。
2. 结构类型：`ModeStageDecl` / `ModeDeclaration` / `FlowFace`（只取 `register`，不 import c-flow 源码）。
3. 装配 `apply(ctx)`：受保护读 `ctx.get("cFlow")` → 调一次 `register` → 归一注销函数 → 有 `ctx.effect` 就登记卸载 → 返回幂等卸载函数。
4. 簿记：模块级 `WeakMap`（键为 `cFlow` 服务面对象）记一次登记与引用计数；重复装配只调一次 `register`，最后一份句柄释放时才注销。
5. 告警：单次 `apply` 内去重，出口优先 `ctx.logger("c-flow-plan").info`，否则 stderr。

数据结构：无持久化，只有一张 `WeakMap` 与阶段表常量。存续：随宿主纤维（`ctx.effect`）挂载与卸载，不落盘。

## 3. 实现步骤与顺序

1. 写常量与阶段表（顺序即节点顺序，`readonly` 显式写出，`accept` 照契约逐字抄）。
2. 写结构类型与四个小件：`readFlowFace`（守护读服务面）、`asUnregister`（归一注销函数）、`attachEffect`（挂 `ctx.effect`）、`pickWarn`（选告警出口）。
3. 写 `apply`：缺面 → 告警一次并回空卸载函数；已有登记 → 引用计数加一；否则登记并建簿记；随后挂 `ctx.effect` 并返回释放句柄。
4. 写用例：`tests/stages.test.ts` 对阶段表，`tests/apply.test.ts` 对装配、卸载、降级与重复装配。
5. 更新 `README.md` / `TASKS.md` / `cordis.patch.yml` 注释，跑 `check` / `build` / `test`。

## 4. 风险与降级

1. c-flow 未就绪或时序早于本包：`ctx.get("cFlow")` 取不到，本包只告警一次并返回空卸载函数，不抛错、不掀翻宿主启动；c-flow 就绪后重新装配即可。
2. 重复装配：宿主重复加载同一 bundle 时按服务面去重，不产生第二份登记；纤维卸载按引用计数走，任一纤维卸载不会摘掉仍在使用的那份。
3. 同名模式覆盖：c-flow 的 `register` 对同名模式是覆盖写。本包只登记 `plan` 一个名字，正常装配不触发；其他包若也登记 `plan`，以最后登记者为准（c-flow 侧口径）。
4. 阶段节点生成在 c-flow 侧：本包不提供 `build`，起根时「根记录最终任务目标、阶段是 `root/aN` 子节点」由 c-flow 生成；该行为的实现进度不属本包范围，本包只保证登记入参正确。
5. 告警出口缺失：宿主无 `logger` 时回落 stderr，只影响可观测性，不影响注册。

## 5. 验收口径

1. 常量：模式名 `plan`；说明含「三段」；阶段名、顺序、`readonly`、`accept` 逐项与契约表一致。
2. 装配：`register` 只调一次，入参的模式名 / 说明 / 阶段表逐项对表；卸载后注销函数被调一次，重复卸载幂等。
3. 降级：缺 `cFlow` 只告警一次，`apply` 返回的函数可调用且不抛错；`register` 抛错同样处理且不抛错。
4. 重复装配：同一服务面只登记一次（引用计数两级释放），两套服务面各登记一次。
5. 单包 `pnpm -C c-flow-plan run check` / `build` / `test` 全绿。

## 6. 偏差记录

1. 「同一模式重复装配时只注册一次」的落地口径：按 `cFlow` 服务面对象去重（模块级 `WeakMap`）加引用计数。两次 `apply` 只调一次 `register`，两份释放句柄各释放一次、最后一个释放时才真正注销。取此口径的理由：宿主重复加载同一 bundle 不产生第二份登记，且任一纤维卸载不影响另一份。用例对应：`tests/apply.test.ts` 的「重复装配」一条断言同一服务面 1 次登记、两级释放；「两套服务面各自登记一次」断言各自的 1 次。
2. 告警出口增加 `ctx.logger` 分支（契约未规定出口）：优先写宿主日志，无 logger 才写 stderr；取与仓内其他包同口径，用例用假 logger 断言「只告警一次」。
3. `readonly: false` 显式写出、不省略（契约里该字段可选）：便于用例逐项对表与人工比对阶段表。
4. 删除骨架用例 `tests/skeleton.test.ts`（2 条）：其判据（条目名、卸载幂等）被新的 `tests/stages.test.ts` 与 `tests/apply.test.ts` 覆盖，保留会造成重复断言。

## 7. 后续变更追记（2026-12-13 / 2026-12-14）

1. 阶段声明增可选 `note`（进入该阶段节点时随提示下发的阶段文案）；`stages` 项形如 `{ name, order, readonly?, gate?, accept?, note? }`。
2. 固定模式起根改两步：先 `c_flow_run new` 建自由根，再 `c_flow_decompose({ mode: "plan" })` 在当前任务下按阶段表建阶段子节点（节点 id 为 `<根 id>/<深度字母><顺序>`，如 `root/a1`）；第 1 节「起根时选定」与第 4 节第 4 条「根记录最终任务目标、阶段是 `root/aN` 子节点」的旧叙述保留作历史，`switch plan` 只影响下次分解的缺省模式。
3. 用例后续为 13 例（`stages.test.ts` 6 + `apply.test.ts` 7）；`TASKS.md` 的 `pass 12` 与 5 条阶段用例为当时实录。
