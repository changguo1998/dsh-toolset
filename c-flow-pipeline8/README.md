# c-flow-pipeline8（八段固定模式）

DSH（DeepSeek Harness）进程内集成插件。向 `c-flow` 注册八段固定模式 `pipeline8`（目标 / 调研 / 决策 / 规划 / 任务 / 执行 / 验收 / 收尾），只提供模式声明（说明与阶段表），不提供构建回调；起根后按阶段表建骨架、推进与验收均由 `c-flow` 承担。

## 状态

批次 5 已实现：模式 `pipeline8` 经 `cFlow.register` 登记，单包 `check` / `build` / `test` 全通过。实现契约见 `PLAN.md`，验收命令见 `TASKS.md`。

## 模式

经 `c_flow_decompose` 的 `mode: "pipeline8"` 在起根后按阶段表建骨架；`switch pipeline8` 只记下次分解用的缺省模式，不影响起根（契约 `docs/new-generation/IMPLEMENTATION.md` 5.17）。

| 顺序 | 阶段名 | 只读 | `accept` 验收口径      |
| ---- | ------ | ---- | ---------------------- |
| 1    | 目标   | 是   | 目标与完成判据写清     |
| 2    | 调研   | 是   | 现状与可行方向汇总完成 |
| 3    | 决策   | 是   | 待定决策项已裁定       |
| 4    | 规划   | 是   | 阶段与任务划分完成     |
| 5    | 任务   | 否   | 任务清单拆到可机械验收 |
| 6    | 执行   | 否   | 任务按清单逐个完成     |
| 7    | 验收   | 否   | 各任务验收命令通过     |
| 8    | 收尾   | 否   | 文档同步与提交完成     |

注册入参：`{ name: "pipeline8", description: "目标-调研-决策-规划-任务-执行-验收-收尾八段固定模式", stages }`；不给 `build`。`stages` 每项 `{ name, order, readonly, accept, note }`，顺序即节点顺序；`accept` 是 c-flow 起一次性子代理核验阶段节点时用的判据文本；`note` 是进入该阶段节点时随一次性提示下发的阶段文案（纯静态，不做占位符替换），进入提示的分流见 `c-flow/README.md`。

## 用法

1. 宿主加载：本包按 `package.json` 的 `dsh.bundle.patch` 装进进程，`apply` 从 `ctx.get("cFlow")` 取服务面并登记模式。
2. 起根分两步，建根只有 `c_flow_run new` 一个入口：
   1. `c_flow_run new`（可带 `goal: "<任务描述>"` 作根节点目标）建自由根，建完推进默认暂停。
   2. `c_flow_decompose({ mode: "pipeline8" })` 在当前任务（此时就是根）下按阶段表建骨架，每阶段一个子节点，子节点按阶段 `order` 升序给同父顺序，当前任务前移到第一阶段子节点。
3. 验收：阶段子节点带阶段声明的 `stage`（含只读），子节点全部 `done` 之后才轮到根自己验收；自由根没有验收声明，记 `skipped` 视为通过。
4. 与三段模式共存：`plan` 与 `pipeline8` 登记在同一个 `cFlow` 服务面上，互不覆盖；同一会话先 `switch pipeline8` 记下缺省模式后，`c_flow_decompose` 不给 `mode` 即按它分解。
5. 不做：不推进（归 c-push）、不验收（归 c-flow）、不存续、不注册模型工具或 slash 命令。

## 依赖

只依赖 `@dsh-toolset/c-flow`（登记类引用：`ctx.get("cFlow")` 加结构类型，不 import 其源码）。`cFlow` 缺面时只告警一次并返回空卸载函数，不抛错。

## 验证

```sh
pnpm -C c-flow-pipeline8 run check   # tsc --noEmit
pnpm -C c-flow-pipeline8 run build   # 编译到 dist/
pnpm -C c-flow-pipeline8 run test    # node --test 'tests/*.test.ts'
```

用例分工：`tests/stages.test.ts` 对阶段表（模式名、说明、八段名称与顺序、前四段只读、`accept` 逐项）；`tests/apply.test.ts` 对装配（登记入参、卸载后注销、`ctx.effect`、缺面告警一次、重复装配按服务面去重）。

## 边界

1. 只登记模式声明，不接管 c-flow 的推进、验收与存续。
2. 阶段属性（只读、门禁、验收口径）由 c-flow 定义并执行；只读阶段里写面被拒。
3. 分解只能针对当前任务；按 `nodes` 显式分解出的子任务必须声明验收（`mechanical` 带 `acceptCommand`，或 `semantic` 带 `acceptCriteria`），记 `skipped` 或缺声明整次拒绝。
4. 同一 `cFlow` 服务面重复装配只登记一次；最后一份卸载句柄释放时才注销。

## 文档

1. `PLAN.md`：目标与接口引用、内部结构、实现步骤、风险与降级、验收口径、偏差记录。
2. `TASKS.md`：可机械验收的任务清单、验证命令与逐条执行结论。
3. 契约：`docs/new-generation/IMPLEMENTATION.md` 5.0.1 与 5.17；功能边界见 `docs/new-generation/PACKAGES.md` 第 17 节。
