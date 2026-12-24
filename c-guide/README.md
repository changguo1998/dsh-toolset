# @dsh-toolset/c-guide

## 定位

DSH（DeepSeek Harness）进程内插件：注入引导 —— 对会话节点的文本载荷做字符串匹配，命中即按投递方式注入规则声明的正文。条件与注入内容都写在配置里，不必为每个条件单独写一个包。

同时承接旧代 `term-check`（2026-12-23 并入本包）：扫描每回合助手回复正文里的「禁止术语」旧称并注入更正提示，另把静态术语表段注入系统提示（见「术语检查」）。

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

## 术语检查

承接旧代 `term-check`（并入本包，不新增包；2026-12-23 用户裁定）。**只报不改**：不改回复正文，也不改任何文件。

1. 判据：订阅 `assistant/message` 按会话累积整回合助手正文，在 `turn/end` 结算时逐行扫描；命中 `docs/GLOSSARY.md`「禁止术语」表里的旧称即报。豁免口径与 `dev/standard` 一致，见下表。
2. 注入：命中经 `Deliverer` 以 `followup` 投递一条 user 消息（`source.kind` 为 `c-guide:term-check`，延后一拍防重入）；按 `termCheck.dedupeInRecord` 每会话去重。文案要求模型按「应当使用」更正后完整重发上一条回复，并写明「引用示例或历史对照可忽略本条」。
3. 静态段：经 `ctx.get("systemPrompt").section` 注册 `term-check/glossary`（order 4200、`interpolate: false`），内容为推荐术语加禁止术语两段稳定文本，随快照只重启生效；缺面或注册抛错告警一次并降级，判定与注入照常。
4. 术语表来源：构建期快照 `src/glossary.generated.ts`，生成脚本 `scripts/gen-glossary.mjs` 复用 `dev/standard/rules.mjs` 的 `loadGlossary`（与 `pnpm run check:docs` 同源）；改 `docs/GLOSSARY.md` 后重跑 `pnpm run gen:glossary`，`pnpm run check:glossary` 与 `tests/glossary.test.ts` 守成。

判据与豁免：

| 情形                                                | 处理                                  |
| --------------------------------------------------- | ------------------------------------- |
| 条件型术语（模块 / 工具集 / 收口）                  | 不自动判定                            |
| 行内含豁免标记（原名 / 旧称 / 历史对照 / 不再使用） | 该行跳过                              |
| 已知误配（「夺回归属」里的「回归」）                | 同句含该片段即跳过                    |
| 同一旧称多处出现                                    | 每回合每词只报首次出现那一行          |
| 代码块 / 行内代码里的旧称                           | 照判（不做掩码，2026-11-05 用户裁定） |
| 命中数超过 `maxHits`                                | 列前 N 条，末尾写「另有 K 处未列出」  |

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
| `termCheck`    | 对象     | 见下 | 术语检查配置段                         |

`termCheck` 段（缺省启用；非法值回退缺省并逐项告警）：

| 键               | 类型      | 缺省   | 作用                                            |
| ---------------- | --------- | ------ | ----------------------------------------------- |
| `enabled`        | `boolean` | `true` | 显式 `false` 关闭术语检查（静态术语表段仍注册） |
| `dedupeInRecord` | `number`  | `1`    | 同一条提醒每会话最多注入几次；`0` = 不限        |
| `maxHits`        | `number`  | `8`    | 每条反馈最多列出几处命中；`0` = 不限            |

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
    termCheck:
      enabled: true
      dedupeInRecord: 1
      maxHits: 8
```

随进度变化的动态内容（任务清单、阶段记录这类表）不走本包，由持有状态的包写 c-memory 的 C 级保持位。

## 降级

1. `cCascade` 缺面: 服务面照常挂出，`register` / `list` 仍可用，规则判定与术语检查订阅不生效；各告警一次。
2. `agents` 缺面或取不到实例: 一次性投递跳过并告警一次；`retain` 不受影响。
3. `cMemory` 缺面: 保持位投递跳过并告警一次。
4. `cCommand` 缺面: 命令不登记并告警一次。
5. 投递与订阅回调异常一律隔离在单条规则内，不抛回宿主、不影响其他订阅者。
6. `systemPrompt` 缺面或静态段注册抛错: 术语表静态段不注册并告警一次；术语检查判定与 `followup` 注入照常。

## 依赖与边界

1. 运行时依赖 `c-cascade`（事件订阅）与 `c-memory`（保持位），经 `ctx.get` 取用，只 `import type`；命令面按结构类型接 `c-command`，不产生构建边。
2. 不新增服务方法、模型工具、宿主包装与 slash 命令；匹配条件与注入内容都不进模型工具面。
3. 不做硬拦截（拦是边界层面的事），流程控制中的目标注入归 c-flow。
4. 规则表只存进程内，不落盘；不缓存命中结果。
5. 术语表快照随包发布，运行时不读工作区文件；快照与 `docs/GLOSSARY.md` 不一致时由 `check:glossary` 与 `glossary.test.ts` 报红。
6. 术语检查只做子串命中、不做语义判断；不加代码段掩码；注入是提示而非强制，不重写回复、不阻断回合。

## 文件

1. `src/index.ts`: 插件入口（服务面、命令、规则、术语检查订阅与静态段接线、卸载）。
2. `src/types.ts` / `faces.ts`: 类型、配置归一与宿主服务面读取。
3. `src/rules.ts` / `match.ts` / `dedupe.ts` / `subscribe.ts`: 规则表、文本抽取与匹配、去重与频控、事件订阅。
4. `src/deliver.ts` / `engine.ts`: 投递（`followup` / `steer` / `retain`）与判定主循环。
5. `src/term-check.ts`: 术语检查（判据、文案、回合累积与去重、静态段渲染）；`src/glossary.generated.ts`: 构建期术语表快照。
6. `scripts/gen-glossary.mjs`: 快照生成与校验脚本。

## 测试

```sh
cd c-guide && pnpm run check     # 类型检查
cd c-guide && pnpm run test      # 用例（node --test，假 ctx 与假服务面 + 真 c-cascade / c-memory 联调）
cd c-guide && pnpm run check:glossary   # 术语表快照与 docs/GLOSSARY.md 一致性
cd c-guide && pnpm run gen:glossary     # 改术语表后重新生成快照
cd c-guide && pnpm run build     # 编译到 dist/
```

用例覆盖规则注册与校验拒绝、文本载荷抽取与匹配、按「正文 + 投递方式」去重、`timesPerTurn` 与 `turnsPerTime` 各自生效、缺省 `steer` 与 `retain` 写保持位、`guide list` 输出、缺面告警与卸载幂等，另含真 c-cascade 加真 c-memory 的联调用例；术语检查 44 例（判据与豁免、配置缺省与非法值、整回合累积、每会话去重、`followup` 注入与延后一拍、静态段注册与降级）与快照守成 5 例。

## 文档

1. `PLAN.md`: 目标、内部结构、实现步骤、同批接口与桩、风险与降级、验收口径、已定口径、实现偏差记录。
2. `TASKS.md`: 可机械验收的任务清单、验证命令与执行结论。
