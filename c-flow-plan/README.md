# c-flow-plan（三段固定模式）

DSH（DeepSeek Harness）进程内集成插件。向 `c-flow` 注册三段固定模式 `plan`（规划 / 执行 / 验收），只提供模式声明（说明与阶段表），不提供构建回调；阶段节点生成、推进与验收由 `c-flow` 承担。

## 状态

批次 5 已实现：模式 `plan` 经 `cFlow.register` 登记，单包 `check` / `build` / `test` 全通过。实现契约见 `PLAN.md`，验收命令见 `TASKS.md`。

## 模式

经 `c_flow_decompose` 的 `mode: "plan"` 选定，或 `switch plan` 之后起根（契约 `docs/new-generation/IMPLEMENTATION.md` 5.16）。

| 顺序 | 阶段名 | 只读 | `accept` 验收口径    |
| ---- | ------ | ---- | -------------------- |
| 1    | 规划   | 是   | 产出可执行的规划清单 |
| 2    | 执行   | 否   | 规划清单逐项实施完成 |
| 3    | 验收   | 否   | 改动通过验收检查     |

注册入参：`{ name: "plan", description: "规划-执行-验收三段固定模式", stages }`；不给 `build`。`stages` 每项 `{ name, order, readonly, accept }`，顺序即节点顺序；`accept` 是 c-flow 起一次性子代理核验阶段节点时用的判据文本。

## 用法

1. 宿主加载：本包按 `package.json` 的 `dsh.bundle.patch` 装进进程，`apply` 从 `ctx.get("cFlow")` 取服务面并登记模式。
2. 起根：`c_flow_decompose({ mode: "plan", task: "<任务描述>" })`，c-flow 建出「根 + 三段子节点」的骨架（根记录最终任务目标）。
3. 不做：不推进（归 c-push）、不验收（归 c-flow）、不存续、不注册模型工具或 slash 命令。

## 依赖

只依赖 `@dsh-toolset/c-flow`（登记类引用：`ctx.get("cFlow")` 加结构类型，不 import 其源码）。`cFlow` 缺面时只告警一次并返回空卸载函数，不抛错。

## 验证

```sh
pnpm -C c-flow-plan run check   # tsc --noEmit
pnpm -C c-flow-plan run build   # 编译到 dist/
pnpm -C c-flow-plan run test    # node --test 'tests/*.test.ts'
```

用例分工：`tests/stages.test.ts` 对阶段表（模式名、说明、顺序、只读分布、`accept` 逐项）；`tests/apply.test.ts` 对装配（登记入参、卸载后注销、`ctx.effect`、缺面告警一次、重复装配按服务面去重）。

## 边界

1. 只登记模式声明，不接管 c-flow 的推进、验收与存续。
2. 阶段属性（只读、门禁、验收口径）由 c-flow 定义并执行。
3. 同一 `cFlow` 服务面重复装配只登记一次；最后一份卸载句柄释放时才注销。

## 文档

1. `PLAN.md`：目标与接口引用、内部结构、实现步骤、风险与降级、验收口径、偏差记录。
2. `TASKS.md`：可机械验收的任务清单、验证命令与逐条执行结论。
3. 契约：`docs/new-generation/IMPLEMENTATION.md` 5.0.1 与 5.16；功能边界见 `docs/new-generation/PACKAGES.md` 第 16 节。
