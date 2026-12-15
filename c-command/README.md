# @dsh-toolset/c-command

## 定位

DSH（DeepSeek Harness）进程内插件：命令注册 —— 声明方只写数据树（命令名 + 多级子命令 + 参数表 + 校验回调 + 执行回调），本包把声明登记进宿主命令表，并在 handler 内完成词法取段、子命令匹配、参数归约、校验与路由；命令行词法经 c-parse，本包不写词法、不回退简单分词。

## 状态

批次 1（底座甲）实现态：`cCommand.register` 与 `cCommand.completions` 均已落地，单包 `check` / `build` / `test` 三样通过。与 c-parse 的真实联调用例在 c-parse 桩期记 `t.skip()`，就位后同一用例应真跑（用 `npm test` 输出里的 `skipped` 计数判断）。

## 服务面

`ctx.get("cCommand")`（声明方按结构化类型赋值，不必 import 本包实现）。

1. `cCommand.register(spec, options?)`：登记一条命令声明，返回幂等注销函数；`options` 可带 `ctx`，注销函数会挂到调用方 `ctx.effect` 上、随调用方释放自动注销（不给 `ctx` 时行为不变）；声明非法时抛 `SpecError`（命令名不合法、执行回调与非空子命令都空、枚举取值与同级子命令重名、同级子命令重名、参数名重名）。
2. `cCommand.completions(prefix?)`：补全与查结构读口，返回补全树（名称、说明、参数、子命令）；前缀按空白切段逐级过滤，末段以 `-` 开头时按 `--name` 前缀过滤参数。不依赖词法解析。

声明形状（`CommandSpec`，字段级定义见 `PLAN.md` 第 2 节）：

```ts
const dispose = cCommand.register({
  name: "memory",
  description: "多级记忆",
  subcommands: [
    {
      name: "search",
      description: "检索",
      params: [
        { name: "keyword", type: "string", required: true },
        { name: "level", type: "string", enum: ["G", "P", "S"], flag: true },
        { name: "limit", type: "number", flag: true, hint: "n" },
      ],
      execute: ({ params }) => ({
        kind: "success",
        text: `检索 ${String(params["keyword"])}`,
      }),
    },
  ],
});
```

回调入参是 `RouteInput`（`path` 命中的子命令名数组 / `params` 归约后的具名参数 / `rawInput` 宿主原文 / `attachments` 原样透传 / `sessionId` 目标会话 id，取自宿主 invocation 的 agent，宿主未给时省略）；返回值是宿主 `CommandResult`（`success` 可带 `text`，`error` 必带 `text`），返回 `undefined` 按 `{ kind: "success" }` 处理。`validate` 返回 `true` / `undefined` 为通过，`false` 或字符串为未通过（字符串即回执文案），未通过不再调 `execute`。

## 配置

本包无配置键。

## 测试与边界

1. `cd c-command && npm run check` / `npm run build` / `npm test`；用例放 `tests/*.test.ts`（`node --test`）。
2. 参数增补（对应宿主 `CommandDefinition` 同名字段）：`definitionId`（缺省 `c-command:<命令名>`）、`attachments`（对应 `input.attachments`，缺省 false）、`recordInput`（缺省不传）。
3. 宿主接入失败（缺 `ctx.commands` 或 `register` 抛错）只告警一次：命令只留本包目录（`completions` 仍可查），`register` 本身不抛错，服务面照常可用。
4. 注销挂调用方 ctx：`register(spec, { ctx })` 时把注销函数交给 `ctx.effect`；`effect` 抛错只告警一次，注销函数仍可由调用方自行调用（双路径幂等）。
5. c-parse 缺失、抛错或 structure 回执不合约定时，handler 回 `{ kind: "error", text: "命令解析不可用：…" }` 并告警一次，不从本包另起分词。
6. 带管道时只路由首段，回执附「管道其后 N 段未执行」提示；词段被截断时附「按已得词段路由」提示。

## 文档

1. `PLAN.md`：目标、内部结构、实现步骤、同批接口与桩、风险与降级、验收口径、实现偏差记录。
2. `TASKS.md`：可机械验收的任务清单与验证命令。
3. 契约：`docs/new-generation/IMPLEMENTATION.md` 第 5.0.1 / 5.0.3 / 5.0.5 / 5.6 节；宿主命令面见 `node_modules/@deepseek-ai/dsh/docs/subsystems/commands.zh.md`。
