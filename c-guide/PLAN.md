# c-guide 实现计划

> 职责: 服务接口引用、文件划分与规则表结构、匹配与去重口径、投递的两个方向、实现步骤与顺序、同批接口与桩、风险与降级、验收口径、已定口径
> 不负责: 服务接口与参数的草案定义(见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 与 5.11)、逐项验证命令(见 `TASKS.md`)
> 口径: 本包属轻量包, 不另写 `DESIGN.md`; 第 7 节的待决项已由用户 2026-12-05 裁定, 本文按裁定口径写; 实现偏差在实现期回写第 8 节; 需求侧边界见 `docs/new-generation/PACKAGES.md` 第 11 节。

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

## 1. 目标与接口引用

一句话目标: 把「对会话节点文本做字符串匹配、命中即注入」收成一处可登记面 —— 条件(匹配文本)与注入内容都在规则里声明, 判定时机经 cCascade 订阅, 频率控制与去重归本包, 投递分一次性与持久两条通道。

1. `cGuide.register`: 入参为规则 id(注册方自定义标识)、匹配文本(字符串或字符串列表)、节点列表(user-message / assistant-text / tool-call / tool-result / boundary)、注入内容(命中后注入的文本)、投递方式(followup / steer / retain, 可选, 缺省 `steer`)、频控(可选, `timesPerTurn` 与 `turnsPerTime` 二选一)、来源(可选, 缺省 `service`); 返回规则句柄。见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 的 c-guide 段、5.11 落地要点 1 至 4, 以及 `docs/new-generation/PACKAGES.md` 第 11 节「接口工具」的 `cGuide.register`。
2. `cGuide.list`: 无参数, 返回规则视图(规则字段与来源), 只读; 供 TUI 与 `guide` 命令展示。见 5.0.1 的 `list` 段、5.11 落地要点 5。
3. `guide` 命令: 子命令 `list`, 只读列出已登记的注入规则; 规则内容经 bundle 配置段修改, 本包不提供服务面改造口。见 5.0.3 第 3 条与 `docs/new-generation/PACKAGES.md` 第 11 节的 `guide` 条目。
4. 节点取值五个: 前四个是文本类节点(`user-message` / `assistant-text` / `tool-call` / `tool-result`), 第五个是边界节点(`boundary`), 无条件命中; 节点与事件的对应见第 2 节「节点到事件的对应」与 5.5 的事件名表。见 5.0.1 的「节点列表」与 5.11 落地要点 2。
5. 投递方式三个值: `followup` / `steer` 经宿主会话的 agent 实例(宿主面)一次性投递, `retain` 经 `cMemory.memorize` 写保持位持久投递; 缺省取 `steer`。见 5.11 落地要点 3 与批次 3 参数增补第 2 条。
6. 频率控制两个参数二选一: `timesPerTurn`(每回合最多注入几次)或 `turnsPerTime`(每隔几回合注入一次), 由配置指定, 不同时生效; 不设布尔开关(原 `oncePerTurn` 已取消, 见第 7 节第 1 条)。
7. 来源字段 `source`: 服务面登记的规则取登记方自报值, 未给时取缺省 `service`; 配置段入表的规则固定写 `config`。见批次 3 参数增补第 2 条。
8. 硬约束: 不新增服务方法、模型工具、宿主包装或 slash 命令; 匹配条件与注入内容都不进模型工具面; 不做硬拦截(拦是边界层面的事), 流程控制中的目标注入归 c-flow(5.11 与 `docs/new-generation/PACKAGES.md` 第 11 节「不做什么」)。

## 2. 内部结构

文件划分:

| 编号 | 文件                       | 职责                                                                                                                                              |
| ---- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `c-guide/src/index.ts`     | 入口 `name` / `provide` / `apply`; 再导出公共类型; 装配服务面、配置规则入表、命令登记与卸载                                                       |
| 2    | `c-guide/src/types.ts`     | 公共类型 `GuideNode` / `GuideDelivery` / `GuideRuleInput` / `GuideRuleView` / `GuideHandle` / `CGuide` / `GuideConfig` 与取值表、缺省值、配置归一 |
| 3    | `c-guide/src/faces.ts`     | ctx 结构视图: `ctx.get("cCascade")` / `cMemory` / `cCommand` / `agents`; 告警一次与错误描述                                                       |
| 4    | `c-guide/src/rules.ts`     | 规则表(`Map` 按规则 id)、注册期校验、归一与 `list` 快照                                                                                           |
| 5    | `c-guide/src/match.ts`     | 文本载荷抽取与字符串匹配判定                                                                                                                      |
| 6    | `c-guide/src/dedupe.ts`    | 会话当前回合号、去重合并键、`timesPerTurn` 与 `turnsPerTime` 判定                                                                                 |
| 7    | `c-guide/src/deliver.ts`   | 两个投递方向: `agents.followup` / `agents.steer` 与 `cMemory.memorize` 保持位                                                                     |
| 8    | `c-guide/src/subscribe.ts` | 节点名到事件名的对应、惰性订阅与逐条注销                                                                                                          |
| 9    | `c-guide/src/command.ts`   | `guide` 命令的声明与登记(经 `cCommand.register`)                                                                                                  |
| 10   | `c-guide/src/engine.ts`    | 服务面实现(`register` / `list`)、事件到判定的主循环、配置规则装载与整体卸载                                                                       |

规则表结构:

1. 归一后的规则项字段为 `id` / `match`(只读字符串数组, 已小写) / `nodes`(只读节点数组, 去重) / `text`(已按 `textMaxChars` 截断) / `delivery` / `timesPerTurn?` / `turnsPerTime?` / `source`; 表键为规则 id, 同 id 重复登记在注册期拒绝(抛 `GuideRuleError`)。
2. 注册期校验: 规则 id 非空且不含空白; 匹配文本至少一条且每条非空; 节点列表至少一个且取值在五个之内; 注入正文非空; 投递方式取值在三个之内; `timesPerTurn` 与 `turnsPerTime` 至多给一个且为正整数; 规则条数与单条规则的匹配文本条数不超过 `maxRules` / `maxMatches`。校验失败抛 `GuideRuleError` 并告警一次, 不落表。
3. 表只在进程内(`Map`), 不落盘、不缓存命中结果; 规则句柄的注销幂等, 注销时同步从去重表摘除该规则的回合记录与保持位条目。
4. 配置段规则与经服务面登记的规则进同一张表, 只以 `source` 区分: 配置段规则固定为 `config`, 服务面登记的取登记方自报值, 未给时取缺省 `service`; `list` 的返回按登记序给出冻结快照, 调用方改不动表。
5. 配置段里单条规则非法时只告警一次并跳过该条, 其余规则照常入表, 不掀翻宿主启动。

匹配实现(字符串匹配口径):

1. 被检串取节点的文本载荷; 每条匹配文本作「原文子串包含」判定, 不用正则、不做词边界与分词; 两侧统一转小写比对, 即大小写不敏感。
2. 一条规则的多条匹配文本之间是「或」: 任一条命中即算该规则命中; 多组命中不重复计数(去重只按键计, 见第 2 节「频率控制与去重」第 1 条)。
3. 文本载荷抽取按节点: `user-message` 取消息的文本块拼接; `assistant-text` 取 `assistant/message` 消息的文本块拼接; `tool-call` 取工具名加参数原文; `tool-result` 取工具结果消息的文本块拼接(无文本块时退回结果字段原文); `boundary` 不取文本, 无条件命中。
4. 只取文本块, 非文本块(图片、文件等)忽略; 取不到文本载荷时该节点不命中并告警一次(不猜字段名), 字段路径以宿主 `docs/host/DSH-CTX-API.md` 与宿主会话文档的消息类型为准, 实现期按 duck type 取值。

节点到事件的对应(取自 5.5 事件名表):

| 编号 | 节点             | 对应事件                                                     | 类别   | 命中条件             |
| ---- | ---------------- | ------------------------------------------------------------ | ------ | -------------------- |
| 1    | `user-message`   | `user/message`                                               | notify | 文本匹配             |
| 2    | `assistant-text` | `assistant/message`                                          | notify | 文本匹配             |
| 3    | `tool-call`      | `tool/call`                                                  | notify | 文本匹配             |
| 4    | `tool-result`    | `tool/result`                                                | notify | 文本匹配             |
| 5    | `boundary`       | `session/created` / `turn/start` / `step/start` / `step/end` | notify | 无条件命中(不看文本) |

频率控制与去重:

1. 合并键取「投递方式加注入正文」, 两者之间用 NUL 分隔, 不按规则 id: 两条规则注入同一段正文时合并为一次, 同一规则命中两次也只投一次(5.11 落地要点 4「按内容去重并合并为一条」)。
2. 合并键计数按「会话 id 加回合号」分区; `turn/start` 到达时把该会话上一回合的计数整片清掉并记下新回合号, 分区数按会话数加一, 不按命中次数增长。
3. 合并限同一投递方式内: 不同投递方式的合并键天然不同(键里带方式), 故不同方式各自投递, 与 5.11 落地要点 4 一致。
4. 每回合的注入上限取该规则的 `timesPerTurn`, 缺省 1: 未给频控时即「同一回合内同一正文同一方式只投一次」; 给了 `timesPerTurn: n` 时同一合并键在该回合最多投 n 次。
5. `turnsPerTime: n` 按规则计: 记下该规则最近一次投递的回合号, 仅当 `当前回合号 - 最近回合号 >= n` 时放行(首次投递无历史, 一律放行); 与合并键计数各管一段, 互不替代。
6. 频率控制与去重的实现位置在 `c-guide/src/dedupe.ts`, 不在 cCascade: cCascade 只转交事件, 不做节流(5.5 落地要点 5)。
7. 回合号来源: 载荷自带 `turn` 的事件直接取; `user/message` 与 `session/created` 这类不带回合号的载荷, 取该会话最近一次观测到的回合号; 都没有时落「无回合」桶(记 `-1`), 只作分区用, 不进接口。无回合时 `turnsPerTime` 退化为按整个会话只投一次。

投递通道:

1. 一次性方向: 从事件带出的会话 id 经 `ctx.get("agents").get(会话 id)` 取 agent 实例, `followup` 入队新回合并唤醒, `steer` 投最近一步(idle 时自行开回合); 两者都收宿主 `UserMessage` 结构子集, 正文取规则声明的注入内容, `source` 写 `{ kind: "c-guide:<规则 id>" }`, 消息 id 由本包生成。
2. 持久方向: 经 `cMemory.memorize(RETAIN_OWNER, text)` 写保持位, `RETAIN_OWNER` 取单一位 `c-guide`; 多条 `retain` 规则命中时按命中序拼接(空行分隔)后整篇重写, 规则注销后重算(集合空时写空串撤销); 正文先按本包配置 `textMaxChars` 截断再交 cMemory(见第 5 节第 6 条)。
3. 两个方向互不影响: 一条规则只走一种投递方式; 不同规则在同一回合命中时各自投递; 投递失败只告警一次, 不重试、不改写其他规则的投递结果。
4. agent 实例取不到时按第 5 节第 2 条处理: 一次性方向记「无可用 agent」并告警一次, 不排队、不延后到下一回合重试。

订阅生命周期:

1. 装配期只为「当前表里有规则用到的节点」对应的那些事件注册订阅; 某事件最后一条规则注销时摘掉该事件订阅, 不留空转监听。
2. 每个事件的注销函数与 cCascade 返回的注销函数一并记在装配层, 卸载时逐个调用, 幂等; 卸载后不再回调、不再投递。
3. 订阅回调异常只记日志并继续: 一条规则抛错不影响同事件的其余规则, 也不把异常抛回宿主。
4. 订阅类别一律 `notify`: 本包不改载荷、不参与宿主判定, 不订阅任何 hook 通道(`agent/pre-step` 归 c-memory 与 TUI)。

## 3. 实现步骤与顺序

1. 写 `c-guide/src/types.ts`: 公共类型、取值表、缺省值与 `GuideConfig` 归一; `src/index.ts` 只做再导出。
2. 写 `c-guide/src/rules.ts`: 规则表、归一、注册期校验与 `list` 快照; `register` / `list` 两个服务方法落在 `src/engine.ts`。
3. 写 `c-guide/src/faces.ts` 的 ctx 结构视图与告警一次(取 cCascade / cMemory / cCommand / agents 各一个读口, 缺面回空)。
4. 写 `c-guide/src/match.ts`: 节点文本载荷抽取与子串判定(大小写不敏感、多条为或、非文本块忽略)。
5. 写 `c-guide/src/subscribe.ts`: 节点到事件的对应表、惰性订阅与逐条注销; 回调里按节点判定 → 命中规则集。
6. 写 `c-guide/src/dedupe.ts`: 会话当前回合号维护、回合切换清理、合并键、`timesPerTurn` 与 `turnsPerTime` 判定。
7. 写 `c-guide/src/deliver.ts` 的一次性方向: 取 agent 实例、构造 `UserMessage`、`followup` / `steer` 分派与异常收敛。
8. 写 `c-guide/src/deliver.ts` 的持久方向: `retain` 规则集合、正文拼接与截断、`cMemory.memorize` 整篇重写与注销重算。
9. 写 `c-guide/src/command.ts`: 按 `cCommand.register` 的结构声明 `guide` 命令与 `list` 子命令, 回调输出与 `cGuide.list` 同源的只读视图。
10. 写 `c-guide/src/engine.ts`: 服务面实现、事件到判定的主循环与配置规则装载。
11. 在 `apply` 里串联以上各段并登记卸载: 服务面挂载、配置规则入表、订阅装配、命令登记、卸载逐个摘除; 缺面只告警不阻塞装配。
12. 写 `c-guide/tests/*.test.ts`: 假 ctx 加假 cCascade / 假 cMemory / 假 cCommand / 假 agent 的分族用例, 以及真 c-cascade 加真 c-memory 的联调用例(见第 6 节与 `TASKS.md`)。

## 4. 同批接口与桩

1. 本批消费方(批次 4 与批次 7): c-flow 与 TUI 会读 `cGuide.list` 的只读面 —— c-flow 用于阶段注入前查已登记规则, TUI 用于展示规则清单。
2. 本批不交桩: 三个依赖(c-cascade / c-memory / c-command)在批次 1 与批次 2 已冻结并交付真实实现, 本包一律接真实实现, 不写假面进 `src/`。
3. 只读面约定: `list` 返回冻结快照, 消费方只读不改; 规则的新增与撤销只经 `register` 的句柄与配置, 不提供修改口(TUI 与 c-flow 都不得据 `list` 结果反改本包状态)。
4. 依赖的调用形状(消费方只 `ctx.get`, 不 `import` 依赖包源码, 不产生构建边; 类型面只 `import type`): `cCascade.subscribe(事件名, "notify", 回调)` 回注销函数; `cMemory.memorize(owner, text)` 回 Promise, 正文写空即撤销; `cCommand.register(声明)` 回注销函数, 声明须有执行回调或非空子命令; `ctx.get("agents").get(会话 id)` 回 agent 实例或空, 实例上有 `followup` / `steer`。
5. 对后续消费方的约定: 事件名一律写 5.5 的全路径名; `list` 视图字段以第 1 节第 1 条与第 2 节「规则表结构」第 1 条为准, 增字段算接口增补, 须先改 5.0.1。

## 5. 风险与降级

1. cCascade 缺面(`ctx.get("cCascade")` 为空或 `subscribe` 抛错): 服务面照常挂出, `register` / `list` 仍可用(规则可查可登记), 判定不生效; 告警一次说明「本包未订阅事件」, 不阻塞宿主启动, 不抛出装配期异常。
2. 宿主没有可用 agent 实例(`ctx.get("agents")` 缺面或 `get` 回空): 一次性方向记「无可用 agent」并告警一次, 不排队重试; `retain` 方向不受影响(不经 agent); 判定与去重照常进行, 避免同一命中反复尝试。
3. `followup` / `steer` 抛错(会话已结束、inbox 已关、agent 已释放): 异常在投递段收敛为日志并告警一次, 不抛回事件回调、不影响其他规则与其他订阅者; 该次合并键已计入, 不因失败重投, 免得同一内容反复注入。
4. 去重键冲突(两条规则注入同一正文同一方式): 按第 2 节「频率控制与去重」第 1 条合并为一次, 后命中者不再投递; 两条规则共用同一合并键计数, 故同一回合内仍只投一次。
5. 配置规则爆炸(规则条数或匹配文本条数过大): 注册期按配置 `maxRules` 与 `maxMatches` 上限拒绝超限规则并告警一次; 匹配是逐条子串包含, 复杂度与规则数乘文本长度成正比, 每条事件的文本只算一次。
6. 注入正文过长: 注册期按配置 `textMaxChars` 截断并告警一次; 一次性方向与 `retain` 方向都用截断后的正文, `retain` 另受 c-memory 的 `injectMaxChars` 上限约束(保持位快照由 c-memory 渲染时二次截断), 本包不重复渲染快照。
7. 宿主契约漂移(消息字段名或 agent 方法名变化): 抽文本只在 `match.ts` 一处、投递只在 `deliver.ts` 一处, 漂移只改这两处; 取不到文本或取不到 agent 一律告警一次并跳过该次投递, 不猜字段、不回退到整段会话历史。
8. `turnsPerTime` 的相位依赖回合号: 宿主在会话起始事件上不给回合号时落「无回合」桶, 该规则退化为整个会话只投一次; 需要每回合节奏的规则应同时挂文本类节点(其载荷带回合号)。

## 6. 验收口径

与 5.11「完成判据」逐条对应, 判据一律机械可判(`pnpm -C c-guide run test` 输出 `fail 0`):

| 编号 | 5.11 完成判据                                    | 机械判据                                                                                                                           |
| ---- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 配置的规则命中即注入                             | 假 cCascade 触发一次带匹配文本的 `user/message`, 假 agent 的 `steer`(缺省方式)收到一次且正文等于规则的注入内容                     |
| 2    | 同一规则多处命中只注入一次                       | 同一回合内触发 `user/message` 与 `tool/result` 两次命中, 假 agent 的投递次数为 1                                                   |
| 3    | 不同投递方式各自投递                             | 两条规则注入同一正文、方式分别为 `followup` 与 `steer`, 假 agent 两个方法各收到一次                                                |
| 4    | 频控按 `timesPerTurn` 或 `turnsPerTime` 之一生效 | `timesPerTurn: 2` 的规则同一回合两次命中投两次; `turnsPerTime: 2` 的规则在第 1、2 回合命中只投第 1 次、第 3 回合再投               |
| 5    | 规则列表可只读查看                               | `cGuide.list()` 与 `guide list` 输出条数等于登记规则数, 且修改返回数组不影响第二次 `list` 的结果, 来源列区分 `config` 与 `service` |
| 6    | 边界节点无条件命中                               | 边界规则命中 `turn/start` 与 `step/start` 各一次(按回合去重前), 文本载荷为空也投递                                                 |
| 7    | 卸载后不再回调、不再投递                         | 卸载函数调用后触发同一事件, 假 agent 投递次数不增, 假 cCascade 的订阅计数为 0, 重复卸载不抛错                                      |

本文件在实现期记录偏差; 接口增补同步 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 与本节。

## 7. 已定口径（用户 2026-12-05 裁定）

1. 频控两个参数二选一: `timesPerTurn`(每回合最多注入几次)或 `turnsPerTime`(每隔几回合注入一次), 由配置指定, 不同时生效; 取消布尔开关 `oncePerTurn`。同时给两个参数按注册期拒绝处理(抛 `GuideRuleError`), 不给时缺省 `timesPerTurn` 为 1。
2. 去重键取「注入正文 + 投递方式」, 不按规则 id: 与 5.11 落地要点 4「按内容去重并合并为一条」一致, 两条规则注入同一段正文时后者被合并; 规则被合并的情况可由 `list` 的规则清单与告警看见。
3. 缺省投递方式取 `steer`(纠偏最及时), 规则可显式写 `followup` 或 `retain`; 不做按节点自动切换。
4. 边界类节点挂 4 个事件(`session/created` / `turn/start` / `step/start` / `step/end`), 与 5.5 事件名表把四个事件都列为 c-guide 的边界节点一致; 频次风险由回合分区计数与 `maxRules` 承担, 缺省时每回合同一正文最多投一条。
5. 规则静态部分写在 bundle 条目的 `config` 段的 `rules` 数组; 不引入独立配置文件; 随进度变化的动态内容不经本包(由持有状态的包写 c-memory 的 C 级保持位)。
6. `cGuide.register` 增可选 `source`(缺省 `service`; 配置段入表的规则固定写 `config`); `cGuide.list` 返回规则视图并保留「来源」列。
7. `guide list` 命令只读列出规则。

## 8. 实现偏差记录（实现期追加）

实现期(批次 3, 2026-12-05)回写以下偏差与执行结论, 第 2 节对应小节已同步:

1. 文件划分多一个 `c-guide/src/engine.ts`: 服务面实现(`register` / `list`)、事件到判定的主循环与配置规则装载都落这里, `index.ts` 只留装配与再导出; 第 2 节表第 10 行即此文件。
2. 一次性投递的消息 `source` 写对象 `{ kind: "c-guide:<规则 id>" }`, 不是裸字符串: 与 c-memory 降级消息的 `source: { kind }` 同形, 宿主侧按结构子集收。
3. 频控两个参数同时给出时按注册期拒绝(抛 `GuideRuleError`), 不静默只取一个; 取整口径按「正整数」(小数如 `1.5` 也拒绝), 第 7 节第 1 条已写明。
4. 回合号接入细化: 宿主常在 `turn/start` 之前先投 `user/message`, 故首个真实回合号并入「无回合」桶且不清已有计数, 否则同一条消息在回合起始前后会各投一次; 第 2 节「频率控制与去重」第 7 条按此执行。
5. 边界节点的规则仍必填 `match`(入参形状统一), 判定时不看文本、不看匹配; `match` 只用于 `list` 展示。
6. `turnsPerTime` 与合并键计数各管一段: 前者按规则记最近投递回合号, 后者按「正文 + 投递方式」在本回合计数, 两条都不省略。
7. 配置段单条规则非法时只告警一次并跳过该条, 其余规则照常入表(第 2 节第 5 条), 非法判定沿用注册期校验。
8. 联调用例(真 c-cascade 加真 c-memory)两条依赖都是本包已装依赖, 无需外部条件即真跑, 未 `t.skip()`; 不碰真宿主进程与 Redis。
9. 依赖与 `package.json` 未改动: 命令面按结构类型接 c-command, 只对 c-cascade / c-memory `import type`。
10. 未执行项: 真宿主进程内的 `ctx.agents` 实际投递与宿主消息字段实测(本批次以 duck type 加假 agent 覆盖); 批次验收级五包并行脚本由批次验收统一执行。

## 9. 后续变更追记（2026-12-14）

1. **投递回落口径**：一次性方向改为「通道回落 + 保持位兜底」——`steer` 优先、失败回落 `followup`（`followup` 规则反之），两者都失败或异步异常时写保持位清单（`fallback:<ruleId>`）并告警一次；原第 5 节第 3 条「投递失败只告警一次，不重试」与第 6 节第 3 条「不因失败重投」的旧述保留作历史，现行以 `c-guide/src/deliver.ts` 与 `c-guide/README.md` 为准。
2. 投递延后一拍微任务执行（避开 turn 边界与 `append` 发布窗口）；`retain` 规则与兜底条目共用 `c-guide` 保持位清单，按命中序拼接。
3. 订阅与 `guide` 命令登记改传本包 `ctx`（c-cascade / c-command 支持可选调用方 ctx），注销随插件释放。
