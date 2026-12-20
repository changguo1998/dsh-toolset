# c-channel 实现计划（共享 / 通信）

> 管什么: 会话间消息的发送、接收与寻址 —— 投递落 cSync 的 Redis 后立即返回, 接收由接收方自己的后台定时器每 5 秒拉一次本会话收件箱, 寻址把会话 id / 别名解析为在线目标, 只和根会话交流。
> 不管什么: 成员与归属管理（归 c-group）、任务分派与协作编排（归 c-group）、共享 KV（多会话共享内容直接经 cMemory）。消息本体不写 cMemory 任何一级。
> 口径: 本包属轻量包, 只交 `PLAN.md` 与 `TASKS.md`, 不写 `DESIGN.md`; 接 c-sync 与 c-tool 的公共面（只 `import type` 加 `ctx.get`）, 不改批次 1–2 的接口。接口引用 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 的 c-channel 段、5.0.2 第 5 条、5.10、以及「批次 3 参数增补与口径收窄」第 1 条, 与 `docs/new-generation/PACKAGES.md` 第 10 节。

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

## 1. 目标与接口引用

一句话目标: 任意两个会话（同进程或跨进程）只要双方都在线, 就能互投一条消息; 接收方按自己的 5 秒节律一次全取本会话收件箱, 调用方按消息 id 去重; 发送前能把会话 id / 别名解析到在线目标, 目标不在线直接报错。投递与接收分开, 不推送、不唤醒对端会话循环。

服务面三条（参数按「批次 3 参数增补与口径收窄」第 1 条收窄后的定稿）:

| 编号 | 方法               | 入参                                                                  | 返回                                                                                                             |
| ---- | ------------------ | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 1    | `cChannel.send`    | 目标（会话 id 或别名, 必填）、正文（必填）、回复目标（可选, 消息 id） | 消息 id; 落盘后立即返回, 不等接收方, 不唤醒对端; 目标不在线直接抛错                                              |
| 2    | `cChannel.receive` | 无参数（本会话固定取根会话）                                          | 消息列表（id / 发送方 / 接收方 / 正文 / 时间, 可选 `replyTo`）; 一次全取, 不分页, 无游标, 不设条数上限, 读取不删 |
| 3    | `cChannel.lookup`  | 目标（会话 id 或别名, 必填）                                          | 在线目标 `{ sessionId, alias?, online }`, 解析不到时为空                                                         |

模型面一个工具（5.0.2 第 5 条, 单工具按 action 分派）:

| 编号 | action   | 参数                         | 返回                                    |
| ---- | -------- | ---------------------------- | --------------------------------------- |
| 1    | `send`   | 目标、正文、回复目标（可选） | 消息 id                                 |
| 2    | `inbox`  | 无参数                       | 消息列表与渲染文本                      |
| 3    | `lookup` | 目标                         | 在线目标（解析不到回 `resolved: null`） |

类型面按实现定稿（`src/types.ts` 的 `CChannelMessage` / `CChannelSendInput` / `CChannelTarget` / `CChannel` / `ChannelError`）; 公开消息视图五字段加可选 `replyTo`, 序号与键名属内部细节, 不进服务面。

接口来源逐条: 服务参数与返回 = 5.0.1 的 c-channel 段与批次 3 增补第 1 条; 工具入参与返回 = 5.0.2 第 5 条; 落地要点与完成判据 = 5.10; 功能边界与「不设共享 KV」= `PACKAGES.md` 第 10 节; 命令面与宿主包装 = 5.0.3 / 5.0.4 均无本包条目。

## 2. 内部结构

文件划分（一文件一职责, 均为 `c-channel/src/` 下）:

1. `types.ts`: 公共类型与服务面签名（`CChannelMessage` / `CChannelSendInput` / `CChannelTarget` / `CChannel` / `ChannelError` / `WarnSink`）, 由 `index.ts` 转发导出, 消费方只 `import type`。
2. `config.ts`: 配置归一与缺省 —— `pollIntervalMs`（缺省 5000）、`maxMessageChars`（缺省 8000）、`keyPrefix`（缺省 `c-channel/inbox/`, 自动补尾部 `/`）、`sessionId`（可选, 钉住根会话的逃生口）; 非法值回退缺省并告警一次, 不抛错。不设 TTL 与清理轮配置（消息不设保留期限）。
3. `faces.ts`: 受保护读取 cSync / cTool / 宿主 `sessions` 面（`ctx.get` 容错读取）、告警出口（优先宿主 `logger`, 否则 stderr）、告警去重、`ctx.effect` 挂载与错误文案归一。
4. `message.ts`: 消息记录与编解码 —— `ChannelMessageRecord` 为 `{ id, seq, from, to, text, at, replyTo? }`; 序号定宽 18 位（字符串序即数值序）; id 取 `<到达毫秒 base36>-<序号 base36>-<随机 6 位>`; 坏信号解码回 `undefined` 并跳过; 正文非空与长度上限校验。
5. `store.ts`: 键拼装与存取 —— 消息键 `c-channel/inbox/<接收方会话 id>/<序号>`（一个消息一个 cSync 队列资源, 登记不带 `ttlMs` 故键不过期）, 正文存进 `wake` 信号位; 拉取按 `status({ kind: "queue" })` 全量枚举再按前缀归到某收件箱; 删除即 `unregister`; 启动位用不带序号的键 `c-channel/inbox/<会话 id>`, 信号 `{ epoch }`。
6. `session.ts`: 根会话解析 —— 配置钉住优先, 否则从宿主 `sessions.list()` 取顶层会话（`header.origin` 既非 `subagent` 也非 `side` 且 `delegationDepth` 缺省或 0；`rewind` 保持普通会话）, 多顶层取创建最早的一个并告警一次; 全部候选被排除时回 `undefined`, 不回落到被排除会话。
7. `lookup.ts`: 寻址 —— 先按 `cSync.aliasList()` 的别名精确匹配, 再按会话 id 命中别名表, 再按本进程 `sessions.get` 判在线, 最后按 `cSync.status({ kind: "session", key })` 判在线; 四级都不中回 `undefined`。
8. `service.ts`: 三方法装配 —— `send` 先判在线（不在线直接抛错, 不动键空间）, 再在 `cSync.exclusive("c-channel/seq/<目标>")` 租约内分配序号并落盘; `receive` 读本会话收件箱并与本地缓冲按消息 id 合并去重; `lookup` 转 `lookup.ts`; 另管启动清空、退出巡查与卸载。
9. `poller.ts`: 后台定时器 —— `cSync.interval(pollIntervalMs, tick)` 每轮拉一次本会话收件箱并入缓冲, 单飞（in-flight promise）防重入, 卸载后不再发起; `tick` 的业务动作（拉取 + 退出巡查）由 `service.ts` 提供。
10. `tool.ts`: `c_channel` 登记, 自持结构类型（`name` / `description` / `parameters` / `execute` / `shortDescription` / `initial`）, 不 `import` c-tool。
11. `index.ts`: 接线 `name` / `provide` / `inject` / `apply` —— 建服务面、经 `provide` 挂 `cChannel`、起后台拉取、登记工具、把卸载动作挂到 `ctx.effect`。
12. 命令面: `IMPLEMENTATION.md` 5.0.3 无本包条目, 不建命令文件、不登记 slash 命令。

数据结构与键空间:

1. 收件箱即键空间前缀: 每个接收方会话一格, 前缀 `<keyPrefix><接收方会话 id>/`, 键后缀是定宽 18 位序号; 读收件箱即枚举前缀下的队列资源。
2. 序号 `seq`: 每个收件箱一个从 1 起单调递增的整数, 分配在 `cSync.exclusive("c-channel/seq/<接收方会话 id>", 2000, 500, 1000)` 租约内做「现有最大序号加一」; 锁不可用时退化为「到达毫秒乘一千加进程内计数」, 只保证 id 唯一, 不保证严格单调（记告警一次）。
3. 队列资源: 每条消息登记一个 `kind: "queue"` 资源, 键含序号, 不传 `ttlMs`; 正文进 `wake` 信号位（cSync 按 JSON 存进队列元信息的 `lastSignal`）。不 `allocate` 号位: 队列资源只当「一格消息」用, 拉取串行由单飞保证。
4. 启动位: 会话启动时在 `c-channel/inbox/<本会话 id>` 投一条 `{ epoch }` 信号, 接收端丢弃 `at` 早于启动位的消息 —— 跨进程投递来的历史消息在别的进程里登记, 本进程 `unregister` 不到, 只能靠启动位挡掉。
5. 本地缓冲: 进程内 `Map<消息 id, 记录>`, 上限 1024 条按到达时刻裁剪; `receive` 把权威源与缓冲按 id 合并去重, 发送方进程退出后消息仍能从缓冲读出一次。
6. 别名映射: 只读 `cSync.aliasList()` 与 `cSync.status({ kind: "session" })`; 上报与撤销归会话自身（`cSync.report` / `cSync.aliasClear`）, 本包不代写。
7. 根会话: `send` 的 `from` 与 `receive` 的收件箱都取本进程根会话; 取不到时 `send` / `receive` 抛明示例外, 不猜「当前」会话。

存续与清理:

1. 落盘边界: 消息只存 cSync 的 Redis（复用队列资源）, 不写 cMemory 任何一级、不写文件、不用 S 级; 该口径是第 7 节定稿结论第 1 至 3 条。
2. 会话启动清空: 第一次拿到根会话时写启动位并 `unregister` 本进程登记的历史消息, 同时清本地缓冲; 之后本轮会话读不到启动前的消息。
3. 退出清理: 后台每轮巡查「本进程看到过活着」的目标会话, 宿主 `sessions.get` 取不到即认定已退出, `unregister` 发给它的消息登记并告警一条; 跨进程目标不进巡查（本进程看不到它的宿主登记, 误判会删掉活着的对端消息）。
4. 定时器: 走 cSync 的进程内底座（`now` / `interval`）, 不依赖 Redis; cSync 缺面时定时器起不来, 拉取退化为按需（`receive` 时才读）, 告警一次。

## 3. 实现步骤与顺序

1. 类型、配置与面读取: `types.ts` / `config.ts` / `faces.ts`, 含 `index.ts` 的 `apply` 接线骨架（任务 2）。
2. 消息记录与编解码: `message.ts`, 含 id 生成、序号定宽、记录解码与正文校验（任务 3）。
3. 根会话与寻址: `session.ts` 与 `lookup.ts`（任务 6）。
4. 存取层: `store.ts` 的键拼装、写入（登记 + 投信号）、拉取、启动位、释放（任务 4、5、8 共用）。
5. 服务面: `service.ts` 的 `send` / `receive` / `lookup`, 含启动清空与本地缓冲（任务 4、5、10）。
6. 后台拉取: `poller.ts` 的 5 秒轮、单飞、卸载停表, 与 `service.ts` 的退出巡查（任务 9）。
7. 工具登记: `tool.ts` 的 `c_channel` 三 action 分派与登记重试（任务 7）。
8. 装配与卸载: `index.ts` 全量装配、`ctx.effect` 撤销、重复 `apply` 与重复卸载幂等（任务 10）。
9. 联调用例: 假 cSync 直调用例 + 真 Redis 用例（同进程两服务面与跨进程子进程）, Redis 不可用时跳过（任务 11）。

任务 1（依赖安装与环境前置）与任务 12（整包收尾）属全包前置与收尾, 不在上述步骤序列内。

## 4. 同批接口与桩

1. 消费批次 1 的 c-sync（`package.json` 已 `link:../c-sync`, 契约见 `c-sync/src/types.ts`, 只 `import type`）: `register({ kind: "queue", key, owner })` / `unregister(handle)` / `wake(handle, signal?)` / `status({ kind, key? })` / `exclusive(key, leaseMs, heartbeatMs?, waitMs?)` / `now()` / `interval(intervalMs, callback)` / `aliasList()`。失败一律是 `CSyncError` 带 `code`（`unavailable` / `timeout` / `closed` / `invalid`）, 本包按 code 与调用点选降级路径。
2. c-memory: 不消费。消息不写 cMemory 任何一级（第 7 节定稿结论第 3 条）；原计划在 `package.json` 保留 `link:../c-memory`，后续已删除该 link，实际只依赖 `c-sync`（见 `c-channel/README.md`）。
3. 工具登记面: 经 `ctx.get("cTool")` 取 `register(registration)`, 按 `ToolRegistration` 形状交自持结构类型, 不 `import` c-tool; 缺面时告警一次并等工具面就绪后重试一次（`ctx.on("ready")`）, 与 c-spawn 的 `coagent` 同做法。
4. 本包被消费: 本批（c-guide / c-constrain / c-push / c-run）无包依赖本包; 批次 6 的 c-group 经 `send` 投递指令、经 `receive` 收回报; 批次 7 的 TUI 只消费只读面（`receive` 的消息列表与 `lookup` 的在线目标）。因此 `receive` / `lookup` 无写副作用、不删消息。
5. 桩与失败语义: 用例以假 cSync（进程内伪实现, 支持预置别名表、会话资源、手控时钟与故障开关）与假 ctx 注入, 不 import 对方实现; cSync 缺面时 `lookup` / `send` / `receive` 抛 `c-channel:` 起头的明示例外, 装配期只告警一次、不掀翻宿主启动。
6. 依赖增补: 无。只用 `node:crypto`（随机段）等标准库; 真 Redis 用例在 `tests/live.test.ts` 内按 c-sync 的公共入口建实例, 不进 `src/`。

## 5. 风险与降级

| 编号 | 风险                      | 降级与应对                                                                                                                                                     |
| ---- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | cSync 缺面或 Redis 不可用 | 消息存不下去就明确报错（不假装成功）: `send` / `receive` / `lookup` 抛 `c-channel:` 起头的未就绪错误; 定时器起不来, 拉取退化为按需; 装配期告警一次, 不阻塞会话 |
| 2    | 发送方进程退出            | 它登记的队列资源随 cSync 卸载一起释放, 消息不再被读; 接收端已读过的消息留在本地缓冲里（「消息只在双方存活期间有效」, 见 5.10 判据）                            |
| 3    | 跨进程清理缺口            | 别的进程登记的消息本进程 `unregister` 不到; 由启动位（`epoch`）挡掉启动前的历史消息, 退出清理只处理本进程登记的消息                                            |
| 4    | 目标不在线                | `send` 直接抛错, 不排队、不落盘; `lookup` 回 `online: false` 或空                                                                                              |
| 5    | 重复拉取与重放            | 读取不删消息; `receive` 与本地缓冲按消息 id 合并去重; 缓冲上限 1024 条按到达时刻裁剪                                                                           |
| 6    | 定时器泄漏                | `interval` 返回的句柄收进拉取器, 卸载时撤销并等在飞的一轮收尾; `tick` 先查 `active` 标志, 单飞 promise 防并发重入                                              |
| 7    | 序号撞号（锁不可用）      | id 含到达时刻与随机段, 唯一性不依赖 seq; 退化序号按「到达毫秒乘一千加计数」定宽, 排序仍可用; 撞号只影响同毫秒内的先后次序                                      |
| 8    | 消息体积与内容风险        | 正文超 `maxMessageChars` 即拒收并抛明示例外; 正文按数据对待, 本包不解释、不执行其中的指令                                                                      |
| 9    | 多顶层会话取错收件箱      | 取创建最早的顶层会话并告警一次; 部署要串行多会话时用配置 `sessionId` 钉住; 取不到根会话即抛明示例外, 不猜                                                      |
| 10   | 卸载期登记残留            | 句柄先入表再投信号, 卸载流程任何时候进来都能摘到它; 登记与卸载撞车时立刻释放新句柄; 卸载幂等                                                                   |

## 6. 验收口径

与 5.10「完成判据」逐条对应, 判据一律机械可判（用例断言或命令退出码）:

1. 两会话互发可收: 同一进程两套服务面各发一条给对方, 各自 `receive` 读到对方那一条, `from` / `to` / 正文逐字段相等; 真 Redis 用例另跑跨进程两进程用例（对应 5.10 判据 1）。
2. 发给已退出或不存在的会话直接报错: `send` 在目标不在线时抛 `c-channel:` 起头的错误, 且不落盘（判据 2）。
3. 一次全取且按消息 id 去重: 同一收件箱连读两次, 两次消息列表完全相同; 同一 id 的两格信号只回一条（判据 3）。
4. 启动清空生效: 会话启动前到达的消息, 启动后 `receive` 读不到; 启动后到达的读得到（判据 4）。
5. 退出清理生效: 目标会话从宿主 `sessions` 取不到后, 发给它的消息登记被摘下（真 Redis 用例断言键空间里不再有该资源）（判据 4）。
6. 别名解析准确: 假 `aliasList` 给 `{ alias: "A1", sessionId: "s-2" }` 时 `lookup("A1")` 回 `{ sessionId: "s-2", online: true }`, `lookup("s-2")` 同值, `lookup("不存在")` 回空（判据 5）。
7. 失败语义: 空目标、空正文、超长正文、取不到根会话、cSync 缺面, 五种都抛 `c-channel:` 起头的明示例外, 不静默返回空。
8. 只读面: `receive` / `lookup` 前后消息登记条数不变（`receive` 不掉消息、不删消息）。
9. 装配与卸载: 服务面经 `ctx.provide` 挂上, 工具登记 `c_channel`, 缺面只告警一次; 只压一次 `apply`、只卸一次即摘定时器与全部句柄, 重复撤销无副作用。
10. 单包 `pnpm -C c-channel run check` / `build` / `test` 三样通过, 另跑 `pnpm run check:docs` 0 错误 0 警告。

本文件在实现期记录偏差; 接口增补同步 `IMPLEMENTATION.md` 5.0.1 / 5.0.2 与本文件第 1 节。

## 7. 定稿结论（用户 2026-12-05 裁定）

以下九条是实现口径, 已落进第 1、2、6 节与 `TASKS.md`; 早期草案里的「待决」写法作废。

1. 消息存 cSync 的 Redis: 在 c-channel 内按「会话 + 序号」拼键, 复用 cSync 的队列资源, 不改 c-sync 接口, 不回改批次 1。落地: 一条消息一个 `kind: "queue"` 资源, 键 `c-channel/inbox/<接收方会话 id>/<序号>`, 正文进 `wake` 信号位。
2. 登记队列时不传存活时长（`ttlMs`）, 键不过期。落地: 消息与启动位两份登记都不带 `ttlMs`。
3. 消息不写 cMemory 任何一级。落地: `src/` 不 `import` c-memory, 不引用 `cMemory.*`。
4. 只和根会话交流: `send` / `receive` 不加会话 id 参数, 本会话固定取根会话; `send` 的目标（对方会话 id 或别名）保留, 发送前用 `lookup` 判在线, 不在线直接向发送方报错。
5. 收件箱不分页、不设游标、不设条数上限, 一次全取; 默认不清理, 只有接收端主动清理时才删。落地: `receive()` 无参数, 返回列表; 备注: 启动清空与退出清理属接收端主动清理的两种情形（第 7、8 条）。
6. 后台定时器每 5 秒拉一次收件箱。落地: `pollIntervalMs` 缺省 5000, 走 `cSync.interval`, 单飞。
7. 会话启动时先清空本会话收件箱（与「启动后不读历史消息」一致）。落地: 写启动位（`{ epoch }`）+ 释放本进程登记的历史消息。
8. 退出清理: 轮询 `ctx.get("sessions")` 的 `get(会话 id)` 取不到即视为会话已退出, 清理发给该会话的消息。落地: 后台每轮巡查「本进程看到过活着」的目标, 只摘本进程登记的句柄（跨进程缺口见第 5 节风险 3）。
9. 模型工具 `c_channel` 三 action（send / inbox / lookup）分派到服务面。落地: `src/tool.ts`, 参数 `action` / `target` / `text` / `replyTo`。

### 实现期偏差记录

1. 增可选配置 `sessionId`（钉住根会话）: 宿主 `sessions` 只有登记表、没有「当前会话」, 多顶层会话时按创建最早取会把收件箱定到别人的格上; 该配置同时给用例与多会话部署一个确定口径。
2. 增可选配置 `keyPrefix`: 收件箱键空间前缀, 缺省 `c-channel/inbox/`; 用途是让真 Redis 用例各用各的键前缀（不与其他用例抢同一片键）, 生产缺省值即第 2 节第 5 条的键名。
3. 寻址多一级: 除别名与会话登记外, 本进程 `sessions.get` 命中即判在线 —— 别名表要靠会话自己上报, 未上报的同进程会话也应可投。
4. 启动位与本地缓冲: 定稿结论只要求「启动清空 / 退出清理」, 但别的进程登记的消息本进程删不掉, 故用启动位（`epoch`）做逻辑清空; 缓冲为发送方进程退出后仍能读一次已到消息, 上限 1024 条。
5. 真 Redis 用例在 `tests/live.test.ts` 内经 `@dsh-toolset/c-sync` 的公共入口建实例（`src/` 仍只 `import type`）; 跨进程子进程是本包 `tests/helpers/peer.ts`, 不复用 c-sync 的用例助手。
6. 2026-12-20 side 会话排除：`isTopLevel` 排除 `origin === "side"`（`rewind` 保留）；`pickRootSession` 去掉「无顶层时回落全部 `listed`」的旧逻辑，只从顶层候选取，全部为 side / 子代理时回 `undefined`（由 `service.ts` 既有缺根路径告警 / 抛错）。`session.test.ts` 增 3 例、`receive.test.ts` 增 2 例，全包 95 → 100 例；追踪文档 `docs/archived/2026-12-20-cflow-logger-side-fixes.md`。
