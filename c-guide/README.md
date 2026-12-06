# @dsh-toolset/c-guide

## 定位

DSH（DeepSeek Harness）进程内插件：注入引导 —— 对会话节点的文本载荷做字符串匹配，命中即按投递方式注入规则声明的正文。条件与注入内容都写在配置里，不必为每个条件单独写一个包。

## 状态

批次 3（组合与执行）已实现，待批次验收与真宿主联调。实现计划见 `PLAN.md`，验收任务见 `TASKS.md`。

## 服务面

`ctx.get("cGuide")`；方法如下（参数级定义见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 与 5.11）:

1. `register(rule)`: 登记一条注入规则，返回规则句柄（`dispose()` 幂等，注销后该规则不再判定与投递）。非法规则抛 `GuideRuleError` 并告警一次，不落表。
2. `list()`: 只读列出已登记规则（冻结快照，按登记序，含「来源」列）。

规则字段:

| 字段           | 必填 | 缺省      | 作用                                                       |
| -------------- | ---- | --------- | ---------------------------------------------------------- |
| `id`           | ✓    | -         | 规则标识，非空且不含空白；同 id 重复登记被拒               |
| `match`        | ✓    | -         | 匹配文本（字符串或字符串列表），原文子串包含、大小写不敏感 |
| `nodes`        | ✓    | -         | 命中判定的节点，取值见下节                                 |
| `text`         | ✓    | -         | 命中后注入的正文，超 `textMaxChars` 截断                   |
| `delivery`     | -    | `steer`   | 投递方式：`followup` / `steer` / `retain`                  |
| `timesPerTurn` | -    | `1`       | 频控之一：每回合最多注入几次（正整数）                     |
| `turnsPerTime` | -    | -         | 频控之一：每隔几回合注入一次（正整数）                     |
| `source`       | -    | `service` | 来源标识；配置段入表的规则固定写 `config`                  |

## 节点与事件

判定时机经 `ctx.get("cCascade").subscribe` 订阅 5.5 表里的 notify 事件:

| 节点             | 事件                                                         | 命中条件             |
| ---------------- | ------------------------------------------------------------ | -------------------- |
| `user-message`   | `user/message`                                               | 文本匹配             |
| `assistant-text` | `assistant/message`                                          | 文本匹配             |
| `tool-call`      | `tool/call`                                                  | 工具名加参数原文匹配 |
| `tool-result`    | `tool/result`                                                | 文本匹配             |
| `boundary`       | `session/created` / `turn/start` / `step/start` / `step/end` | 无条件命中           |

只为当前规则用到的节点注册订阅；某事件最后一条规则注销时摘掉该事件订阅。

## 投递与去重

1. `followup` / `steer`: 经 `ctx.get("agents").get(会话 id)` 取 agent 实例，投一条 user 消息（`source.kind` 写 `c-guide:<规则 id>`）。取不到 agent 时告警一次并跳过，不排队重试。
2. `retain`: 经 `ctx.get("cMemory").memorize("c-guide", 正文)` 写 C 级保持位；多条 `retain` 规则按命中序空行拼接后整篇重写，规则全部注销时写空串撤销。
3. 去重键取「注入正文 + 投递方式」，按会话与回合分区：同一回合内同一正文同一方式只投一次，两条规则注入同一段正文时合并为一条；不同投递方式各自投递。
4. 频控 `timesPerTurn` 与 `turnsPerTime` 二选一，同时给两个按注册期拒绝处理；`turnsPerTime` 记该规则最近一次投递的回合号，仅当跨过 n 个回合才放行。

## 命令

经 `ctx.get("cCommand").register` 登记（缺面只告警一次）:

1. `/guide list`: 只读列出已登记规则（来源、投递方式、节点、频控、匹配文本与正文预览）。规则内容改配置文件，本包不提供增删改命令。

## 配置

profile 的 `cordis.patch.yml` 在条目 `c-guide` 下追加 `config`:

| 键             | 类型     | 缺省 | 作用                                   |
| -------------- | -------- | ---- | -------------------------------------- |
| `rules`        | 数组     | `[]` | 静态规则表，条目形状同 `register` 入参 |
| `maxRules`     | `number` | 64   | 规则条数上限                           |
| `maxMatches`   | `number` | 32   | 单条规则的匹配文本条数上限             |
| `textMaxChars` | `number` | 2000 | 注入正文字符上限                       |

示例（配置段规则来源固定为 `config`，单条非法只告警并跳过）:

```yaml
- id: c-guide
  config:
    rules:
      - id: read-agents-first
        match: ["help", "怎么用"]
        nodes: ["user-message"]
        text: "先读 AGENTS.md 与 docs/PACKAGES.md，再动手改代码。"
        delivery: steer
        timesPerTurn: 1
      - id: check-after-tool
        match: ["check"]
        nodes: ["tool-result"]
        text: "改完先跑 pnpm run check，日志类改动再跑 pnpm run test。"
        delivery: followup
      - id: turn-hint
        match: ["hint"]
        nodes: ["boundary"]
        text: "每回合结束前回报改动与验证结论。"
        delivery: retain
        turnsPerTime: 2
```

随进度变化的动态内容（任务清单、阶段记录这类表）不走本包，由持有状态的包写 c-memory 的 C 级保持位。

## 降级

1. `cCascade` 缺面: 服务面照常挂出，`register` / `list` 仍可用，判定不生效；告警一次。
2. `agents` 缺面或取不到实例: 一次性投递跳过并告警一次；`retain` 不受影响。
3. `cMemory` 缺面: 保持位投递跳过并告警一次。
4. `cCommand` 缺面: 命令不登记并告警一次。
5. 投递与订阅回调异常一律隔离在单条规则内，不抛回宿主、不影响其他订阅者。

## 依赖与边界

1. 运行时依赖 `c-cascade`（事件订阅）与 `c-memory`（保持位），经 `ctx.get` 取用，只 `import type`；命令面按结构类型接 `c-command`，不产生构建边。
2. 不新增服务方法、模型工具、宿主包装与 slash 命令；匹配条件与注入内容都不进模型工具面。
3. 不做硬拦截（拦是边界层面的事），流程控制中的目标注入归 c-flow。
4. 规则表只存进程内，不落盘；不缓存命中结果。

## 测试

```sh
cd c-guide && pnpm run check     # 类型检查
cd c-guide && pnpm run test      # 用例（node --test，假 ctx 与假服务面 + 真 c-cascade / c-memory 联调）
cd c-guide && pnpm run build     # 编译到 dist/
```

用例覆盖规则注册与校验拒绝、文本载荷抽取与匹配、按「正文 + 投递方式」去重、`timesPerTurn` 与 `turnsPerTime` 各自生效、缺省 `steer` 与 `retain` 写保持位、`guide list` 输出、缺面告警与卸载幂等，另含真 c-cascade 加真 c-memory 的联调用例。

## 文档

1. `PLAN.md`: 目标、内部结构、实现步骤、同批接口与桩、风险与降级、验收口径、已定口径、实现偏差记录。
2. `TASKS.md`: 可机械验收的任务清单、验证命令与执行结论。
