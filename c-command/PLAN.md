# c-command 实现计划

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

依据：`docs/new-generation/IMPLEMENTATION.md` 第 4.1 / 4.3 / 5.0.1 / 5.0.3 / 5.0.5 / 5.6 节，需求侧 `docs/new-generation/PACKAGES.md` 第 6 节，宿主命令面契约见 `node_modules/@deepseek-ai/dsh/docs/subsystems/commands.zh.md`（只读引用）；旧代 `command-template` 的子命令分派只作写法参考，模板体系不承接。

## 1. 目标与接口引用

一句话：把命令的结构声明、登记、解析、匹配、校验与路由收成一处 —— 声明方只写数据树与回调，本包登记进宿主命令表并在 handler 内完成路由；本包无模型工具、无自有 slash 命令。

1. `cCommand.register`：入参为命令名、说明、参数表（可选）、子命令树（可选）、执行回调（可选）、校验回调（可选），返回注销函数（5.0.1、5.6）。〔后续（12-14）：增可选第二参 `options`（可带 `ctx`，注销挂调用方 `ctx.effect`），见第 8 节〕
2. `cCommand.completions`：入参为前缀（可选），返回命令树（名称、说明、参数与子命令）；是查结构的读口，也是补全来源（5.0.1、5.0.5 第 2 条）。
3. 硬约束：命令声明必须有执行回调或非空子命令，两者都空在注册期拒绝（5.0.5 第 3 条）；命令名小写、不带前导斜杠（宿主口径）；不新增接口。
4. 参数增补（需同步 5.0.1，记入偏差）：`definitionId`（声明插件标识，可选，缺省 `c-command:<命令名>`）、`attachments`（是否收附件，可选，缺省 false）、`recordInput`（可选，缺省不传），分别对应宿主 `CommandDefinition` 的同名字段与 `input.attachments`。

## 2. 内部结构

| 编号 | 文件                           | 职责                                                                                                                          |
| ---- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| 1    | `c-command/src/index.ts`       | 入口 `name` / `provide` / `apply`；导出 `CommandSpec` / `ParamSpec` / `RouteInput` / `CompletionNode` / `CCommand` 并装配服务 |
| 2    | `c-command/src/spec.ts`        | 声明归一与注册期校验：名称合法、回调或子命令非空、枚举值与子命令重名、同名命令重复登记                                        |
| 3    | `c-command/src/catalog.ts`     | 进程内命令目录（Map<命令名, 注册项>）、注销句柄与幂等注销                                                                     |
| 4    | `c-command/src/parse.ts`       | 词法适配：取 `cParse.structure` 的命令行词段并归一；解析器可注入，便于桩期单测                                                |
| 5    | `c-command/src/route.ts`       | 先精确匹配子命令、再按参数表归约校验，路由到校验与执行回调，回执归一                                                          |
| 6    | `c-command/src/completions.ts` | 结构投影为补全表并按前缀过滤                                                                                                  |
| 7    | `c-command/src/host.ts`        | 宿主 `ctx.commands` 接入与回退：登记、注销、`input.hint` 投影、异常转回执                                                     |

数据结构：

1. `CommandSpec`：`name` / `description` / `params?` / `subcommands?`（同型递归）/ `execute?` / `validate?` / `definitionId?` / `attachments?` / `recordInput?`。
2. `ParamSpec`：`name` / `type`（string / number / boolean）/ `required?` / `enum?` / `hint?` / `flag?`（true 时以 `--name` 给出，缺省按声明顺序作位置参数，对应 5.0.3 的 `--level G|P|S` 写法）；`RouteInput`（回调入参）为 `path` 子命令名数组 / `params` 归约后的具名参数 / `rawInput` 宿主原文 / `attachments` 原样透传 / `sessionId`（取自宿主 `CommandInvocation.agent.session.id`，取不到时省略）；回执只用宿主 `CommandResult`（`success` 可带 `text`，`error` 必带 `text`），本包只补文案不改形状。

存续与缓存：

1. 目录只在进程内（Map），不落盘；注销函数与登记方 ctx 生命周期一致，插件卸载即撤销；handler 闭包引用目录项，注销时先删 Map 再调宿主 disposer，重复注销幂等。
2. 参数 schema 与补全表在注册时一次性归一、只读复用；命令行每次现解析，不做解析缓存；`cParse` 服务每次经 `ctx.get("cParse")` 取，不缓存句柄。

## 3. 实现步骤与顺序

1. 写 `c-command/src/spec.ts`：类型定义与注册期校验，落实 5.0.5 第 3 条与冲突拒绝；`src/index.ts` 只做再导出。再写 `c-command/src/catalog.ts`：登记、查、注销与幂等。
2. 写 `c-command/src/parse.ts`：调 `cParse.structure({ text, kind: "commandline" })`，词段归一为 `{ value, quoted }[]` 加命令位；解析器经构造参数注入，缺省从 ctx 取。
3. 写 `c-command/src/route.ts` 的匹配段：第一段精确匹配子命令并递归到最深命中，剩余词段按 `ParamSpec` 归约（位置参数按声明顺序，`flag` 参数取 `--name value` 或裸 `--name`）；枚举、必填、类型不符回错误回执，两路都不中回未知子命令。
4. 写 `c-command/src/route.ts` 的校验与执行段：有 `validate` 先调，未通过不再调 `execute`；回调抛异常转 `kind: "error"` 回执，不冒泡到宿主。
5. 写 `c-command/src/host.ts`：每条命令一次 `ctx.commands.register(...)`；`input.hint` 由参数表与子命令树投影成一行（形如 `search <keyword> [--level G|P|S]`）；接入失败按第 4 节第 8 条回退。
6. 写 `c-command/src/completions.ts`：结构投影为树并做前缀过滤（已定口径：前缀按空白切段，第一段过滤命令名，后续段过滤子命令名，可补到子命令一级，符合 5.6 落地要点 5）。
7. 在 `apply` 里串联以上各段，补 `c-command/tests/*.test.ts` 用例（只放 `tests/` 一级，包脚本 glob 只匹配 `tests/*.test.ts`），并把 `c-command/README.md` 的「状态」段改到实现态。

## 4. 同批接口与桩

本包消费 `c-parse` 的桩，要求如下：

1. 方法名与入参：`cParse.structure({ text: <命令名之后的原文>, kind: "commandline" })`；不传 `path`、不传 `language`；文本按宿主 `CommandInvocation.rawInput` 原样给出。
2. 返回结构：`{ language, kind, nodes, truncated? }`（与 `c-parse/PLAN.md` 第 1 节第 2 条一致），`kind` 为 `commandline` 时 `nodes` 是**词段数组**，每段含词文本 `value` 与引号标记 `quoted`，另给命令位（命令首词与管道深度）；本包只按词文本、引号与命令位消费，不要求单列操作符角色；空输入回空数组且不抛错；`truncated` 为真时按已得词段继续路由并在回执附截断提示。
3. 桩失败语义（已定口径，主线裁定）：解析抛错时**不回退简单分词** —— 词法单一归属 c-parse（5.6「本包不写词法」），回退会把引号与管道解析错并掩盖 c-parse 退化。桩体抛 `Error("c-parse: structure 未实现")`；本包不吞成静默空词段，handler 回 `{ kind: "error", text: "命令解析不可用：…" }` 并 stderr 告警一次；`completions` 不依赖解析，桩期照常可用。
4. 返回结构不合约定（缺词段数组或字段缺失）：与第 3 条同路回错误回执并告警一次，不改字段名去猜。

本包为登记方提供的结构约定（声明方只声明结构，不 import 本包，不产生构建边）：

5. 消费方与收下的形状：本批消费方是 c-sync（`lived-sessions`），后续批次 c-memory / c-guide / c-push / c-flow 同法登记（不在本批交付）；声明为对象字面量，字段 `name`（小写、无前导斜杠）/ `description` / `execute`（或非空 `subcommands`），可选 `params` / `validate` / `definitionId` / `attachments` / `recordInput`；类型上等价于 `CommandSpec`，按结构化类型赋值即可。
6. 回调入参为 `RouteInput`；返回宿主 `CommandResult`，返回 `undefined` 按 `{ kind: "success" }` 处理。
7. `c-sync` 的 `lived-sessions`：无参数、无子命令、只给 `execute`（其 `PLAN.md` 只声明 `name` / `description` / `execute`），`definitionId` 由登记方按需传入，不传时缺省 `c-command:<命令名>`；登记方按 inject 等 `cCommand` 就绪，`ctx.get("cCommand")` 缺失时跳过并告警，不阻塞装配。
8. 宿主接入与回退：入口沿用 `ctx.commands.execute(agent, line, attachments, signal)`，本包只是已注册命令的 handler；宿主描述符只有 name / description / `input.hint`，子命令结构只在本包目录与 `completions` 里。`ctx.commands` 缺失或 `register` 抛错时：告警一次、该命令只留本包目录（`completions` 可查）、不改宿主命令表、服务面仍可用；`cCommand.register` 自身不抛错，回退时照常返回可用的注销函数（登记方据此判定登记成功）。

## 5. 风险与降级

1. 宿主契约漂移（`ctx.commands` 方法名或 `CommandResult` 字段变化）：接入集中在 `c-command/src/host.ts`，漂移只改一处；缺 `ctx.commands` 按第 4 节第 8 条回退；未装 `@dsh-toolset/c-parse` 或 `ctx.get("cParse")` 为空时按第 4 节第 3 条回错误回执，不阻塞其余能力。
2. 词法差异（引号内空格、管道、命令替换）：只按词段与命令位走，本包不自行切分；带管道时只路由首段并在回执提示其余段未执行；命令位缺失时按原文回错误提示，不猜。
3. 冲突查不全（参数名与子命令重名、两个声明方登记同名命令）：注册期查同名与枚举冲突并拒绝；查不出的靠写法约定（参数名不以子命令名开头），只记口径不强制；`recordInput` 缺省按宿主行为记录命令原文，含敏感内容时由声明方显式置 false。
4. 待用户裁定：本文件当前无 —— 解析失败口径见第 4 节第 3 条（不回退简单分词），补全前缀口径见第 3 节第 6 步（按词段路径分级过滤）。

## 6. 验收口径

对应批次表第 1 行「命令路由与补全可用」与第 9 节验收口径：

1. check / build / test 三样通过，且 `TASKS.md` 逐条命令通过。
2. 路由与补全：三级子命令加位置参数与 `--name value` 均命中对应回调；未知子命令与参数不合规各回 `kind: "error"` 回执；`completions()` 的树与声明逐级一致, 前缀过滤后只剩匹配子树。
3. 注册期拒绝：无回调且无子命令、同名命令重复登记、枚举值与子命令重名三项各有一条拒绝用例。
4. 宿主接入与回退：假 `ctx.commands.register` 捕获的定义含 `definitionId`、`name`、`description`、`input.hint`；注销后 disposer 被调用一次、二次注销不抛错；`ctx.commands` 缺失时 `apply` 不抛错、告警一次且 `completions` 仍可用。
5. 真实联调：c-parse 真实实现就位后，`structure` 返回词段即能路由一条三级命令（批次验收项）；桩期该用例记「未执行」，不计通过。

本文件在实现期记录偏差；接口增补同步 `IMPLEMENTATION.md` 5.0 与本节。

## 7. 实现偏差记录（实现期追加）

1. `cCommand.completions` 由骨架的 `Promise<unknown>` 落为同步 `readonly CompletionNode[]`：补全是纯结构投影、无 I/O，同步返回免去调用方 `await`；参数与语义按第 1 节第 2 条不变。
2. 解析器面用 duck type `CommandLineParser`（`{ structure({ text, kind }) }`），不 `import type` c-parse 包：避免与 c-parse 的构建顺序耦合（同批构建是并行的）。消费字段经 c-parse 实现方确认：顶层 `{ language, kind: "commandline", nodes, commands, truncated? }`，`nodes` 每项 `{ value, quoted }`，`commands` 每项 `{ word, depth, source }` 且 `word` 是 `nodes` 下标。
3. 归约口径增补：除第 3 节第 3 步的 `--name value` 与裸 `--name`，另认 `--name=value`，并认 `--` 之后一律作位置字面量；两者都有用例。
4. 校验回调返回口径细化（第 2 节未定）：`true` / `undefined` / 空串为通过；`false` 回默认文案「命令校验未通过」；非空字符串作回执文案；也可直接回 `CommandResult`；不合约定按未通过处理。
5. 命令位校验细化（第 4 节第 4 条延伸）：`commands` 缺失或为空（非空输入）、`word` 越界、`word` 未按词段顺序递增、`source` 非字符串，均按「结构不合约定」回错误回执并告警一次。
6. `input.hint` 投影口径：子命令占位 `<a|b>` 排在参数前，参数按声明顺序（不再按位置 / flag 分组）；枚举直接列取值，非枚举取值占位取 `ParamSpec.hint`，缺省用参数名；形态与第 3 节第 5 步示例 `search <keyword> [--level G|P|S]` 一致。
7. 告警事由取固定键（`parse-unavailable` / `host-unavailable` / `host-register-failed` / `host-register-invalid` / `host-dispose-failed`），一行一条、同一事由只写一次，便于用例断言「告警一次」。
8. 路由错误文案统一前缀 `<命令名> <子命令路径>: <原因>`；无执行回调的节点在缺子命令时回「需要子命令：<命令名>（可用：…）」，有执行回调的节点才回「未知子命令」。
9. 真实联调用例以动态 `import("@dsh-toolset/c-parse")` 探测：包不可导入、`cParse` 服务未挂出或 `structure` 抛「未实现」时 `t.skip()`；c-parse 真实现就位后同一用例真跑（本轮实测 `skipped 0`）。
10. 接口增补：无新增服务方法 / 工具 / 命令；第 1 节第 4 条已登记的 `definitionId` / `attachments` / `recordInput` 三项参数按计划落地（`attachments` 写进宿主 `input.attachments`，`recordInput` 直传）。`IMPLEMENTATION.md` 5.0.1 的同步按其流程另走（本阶段不改 `docs/`）。

## 8. 后续变更追记（2026-12-14）

1. `cCommand.register(spec, options?)` 增可选 `options.ctx`：注销函数挂到调用方 `ctx.effect`，随调用方释放自动注销；`effect` 抛错只告警一次，注销函数仍可由调用方自行调用。`README.md` 服务面 1 / 边界 4；`tests/caller-ctx.test.ts` 4 例（`f56e551e`）。第 1 节第 1 条原未列第二参，保留作历史。
2. `cCommand.completions` 末段以 `-` 开头时按 `--name` 前缀过滤该级参数；第 3 节第 6 步、第 7 节第 6 条原只写命令 / 子命令过滤，保留作历史（`src/completions.ts`、`README.md` 服务面 2）。
3. 用例规模后续增至 84（第 7 节第 9 条与 `TASKS.md` 的 75 为批次实现期实录）。
