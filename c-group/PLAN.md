# c-group 实现计划（编排合作）

> 管什么: 多智仆编组与回报结算 —— 建组、成员、主从或平等连接、发指令并等回报、广播、结算、移除成员、关闭组, 全部收进单工具 `c_group` 的 `action` 分派。
> 不管什么: 任务内容与执行者（由上下文或其他包给出）; 会话发现与别名分配（归 c-sync 服务面）; 消息投递与收件箱（归 c-channel）; 代拉起会话（归 c-spawn 的 `coagent`）。
> 口径: 机制沉淀按本批要求补 `DESIGN.md`（组状态机 / 指令记录与结算 / 等待与超时 / 缺面降级; 轻重包判定见 `docs/PACKAGES.md` 的 DESIGN 口径）; 组与连接状态只存进程内内存; 接口引用 `docs/new-generation/IMPLEMENTATION.md` 5.0.2 第 12 条与 5.18, 功能边界见 `docs/new-generation/PACKAGES.md` 第 18 节。

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

## 1. 目标与契约引用

一句话目标: 一个会话（通常是根会话）能把若干在线会话编进一个组, 建立主从或平等连接, 发一条指令并等到该成员的回报（到上限未回也只记超时）, 向全组广播, 按成员结算回报与在线状态; 组关闭后记录仍可查。

模型面一个工具（5.0.2 第 12 条, 单工具按 action 分派八动作）:

| 编号 | action          | 参数                             | 返回                                         |
| ---- | --------------- | -------------------------------- | -------------------------------------------- |
| 1    | `create`        | 组名; 成员（可选）               | 组视图                                       |
| 2    | `add-member`    | 组; 成员                         | 组视图与成员视图                             |
| 3    | `connect`       | 组; 成员; 方式; 主方（可选）     | 组视图与连接视图                             |
| 4    | `instruct`      | 组; 成员; 指令; 等待上限（可选） | 指令 id、消息 id、`timedOut` 与回报列表      |
| 5    | `broadcast`     | 组; 内容                         | 成功 / 失败成员列表                          |
| 6    | `settle`        | 组; 成员（可选, 缺省全组）       | 结算视图（每人指令条数、回报条数、在线状态） |
| 7    | `remove-member` | 组; 成员                         | 组视图与成员视图                             |
| 8    | `close`         | 组                               | 组视图与 `changed`                           |

接口来源逐条: 工具入参与返回 = 5.0.2 第 12 条; 落地要点与完成判据 = 5.18; 功能边界与「只负责组合与投递」= `PACKAGES.md` 第 18 节; 服务面 / 命令面 / 宿主包装 = 5.0.1 / 5.0.3 / 5.0.4 均无本包条目（本包无服务面）。

类型面按实现定稿（`c-group/src/types.ts` 的 `Group` / `GroupMember` / `GroupConnection` / `InstructionRecord` / 八动作回执 / `SyncLike` / `ChannelLike` / `SpawnLike` / `GroupError`）; 依赖包一律结构类型加 `ctx.get`, 不 import 其源码。

## 2. 内部结构

文件划分（一文件一职责, 均为 `c-group/src/` 下）:

1. `types.ts`: 公共类型面 —— 组与成员、连接、指令记录、配置、八动作入参与回执视图、依赖面最小结构类型（`SyncLike` / `ChannelLike` / `SpawnLike`）、告警出口与统一错误 `GroupError`（`code` 取 `invalid` / `missing` / `closed` / `conflict` / `offline` / `unavailable`）。
2. `config.ts`: 配置归一 —— `instructTimeoutMs`（缺省 60000, 正整数）; 非法值回退缺省并告警一次, 不抛错。
3. `group.ts`: 组状态纯操作（无 IO）—— `GroupStore` 的登记表、`addMember` / `removeMember` / `connect` / `pushRecord` / `pushReplies` / `markTimedOut` / `markClosed` / `summarizeMember` / `viewOf`; 时刻由调用方传入, 不读时钟。
4. `service.ts`: 依赖面调用与等待轮询 —— `CGroupService` 的八方法、成员归一（`resolve` / `onlineOf`）、回报匹配与轮询（`#awaitReplies` / `#collect`）、卸载中止; 另收受保护读取宿主面的小件（`readService` / `pickWarn` / `createWarnOnce` / `attachEffect` / `errorText`）。
5. `tool.ts`: `c_group` 声明（名称 / 说明 / 参数 JSON Schema / `source: "c-group"` / `initial`）、八动作参数校验与分派、回执渲染、`registerGroupTool` 与注销归一。
6. `index.ts`: 接线 `name` / `inject` / `apply` —— 归配置、装服务面实例、登记工具、把卸载动作挂 `ctx.effect` 并返回幂等卸载函数。
7. 命令面: `IMPLEMENTATION.md` 5.0.3 无本包条目, 不建命令文件、不登记 slash 命令。

数据结构与键空间:

1. 组登记表: `Map<组名, Group>`, 一个进程一份（`apply` 一个实例）, 卸载清空; `Group` 内含 `members`（`Map<会话 id, GroupMember>`）、`connections`（数组）、`records`（数组）与 `closed` / `closedAt`。
2. 成员一律以会话 id 为键; 别名只作展示, 连接两端也存会话 id。
3. 指令记录: 每条含 `id`（前缀 `i-` / `b-` 加时刻 base36 加进程内序号）、`kind`、`member`、`content`、`at`、`ok`、可选 `messageId`、可选 `timedOut` 与 `replies`。
4. 投递正文 = 原文加尾行 `[c-group 指令 id: <id>（回报时在正文带上此 id, 或用 replyTo 回到本条消息）]`, 回报据此匹配。
5. `settle` 的在线状态现取（`cChannel.lookup`）, 与记录无关; 记录只反映投递与回报。

## 3. 实现步骤与顺序

1. 类型、配置与组状态纯操作: `types.ts` / `config.ts` / `group.ts`（任务 2、3、4）。
2. 服务面八动作: `service.ts` 的 `create` / `addMember` / `removeMember` / `connect` / `instruct` / `broadcast` / `settle` / `close` 与成员归一（任务 5、6、7）。
3. 等待轮询: `service.ts` 的 `#awaitReplies` / `#collect` 与卸载中止（任务 7）。
4. 工具面: `tool.ts` 的声明、参数校验、八动作分派与登记（任务 8）。
5. 装配与卸载: `index.ts` 全量装配、`ctx.effect` 撤销、返回幂等卸载函数（任务 9）。
6. 用例: 假 cTool / cSync / cChannel / cSpawn 直调用例（任务 10）。
7. 文档: `README.md` / `PLAN.md` / `TASKS.md` / `DESIGN.md` 改到实现态（任务 11）。

任务 1（依赖与环境前置）与任务 12（整包收尾）属全包前置与收尾, 不在上述步骤序列内。

## 4. 风险与降级

| 编号 | 风险            | 降级与应对                                                                                                            |
| ---- | --------------- | --------------------------------------------------------------------------------------------------------------------- |
| 1    | cTool 缺面      | 只告警一次、不登记工具, `apply` 仍返回可用的幂等卸载函数; 宿主其它面照常                                              |
| 2    | cSync 缺面      | 别名解析改走 `cChannel.lookup()`（别名表读不到只告警一次）; 时钟退回 `Date.now`                                       |
| 3    | cChannel 缺面   | 工具照常登记; 纯内存动作（建空组、关闭）可用, 需要解析或投递的动作回 `unavailable` 明示回执                           |
| 4    | cSpawn 缺面     | 只影响 `spawnAvailable()` 探测结果与 `add-member` 的 `spawn: true` 拉起路径（该路径回 `unavailable`）；其余动作面不变 |
| 5    | 成员离线或退出  | `add-member` 直接拒绝; `instruct` 投递失败回 `unavailable` 并留 `ok: false` 记录; `settle` 标离线                     |
| 6    | 回报一直不来    | 到等待上限即返回并记 `timedOut`, 不算错误; 调用方可用 `settle` 复查记录                                               |
| 7    | 收件箱读取失败  | 单个轮询失败只告警一次并继续等到上限, 不中断等待                                                                      |
| 8    | 进程退出 / 卸载 | 组与连接状态随进程消失（本进程内有效）; 等待中的 `instruct` 中止并置 `aborted`; 卸载幂等                              |
| 9    | 回报重放        | `receive` 不删消息, 同一回报按消息 id 去重后再并入记录                                                                |
| 10   | 回执体积        | 回报正文与最后一条回报按 200 / 120 字符截断展示; 结构化载荷保留原文                                                   |

## 5. 验收口径

与 5.18「完成判据」逐条对应, 判据一律机械可判（用例断言或命令退出码）:

1. 建组并下发指令后能收到回报: 假通道投递成功后立刻造一条 `replyTo` 回报, `instruct` 回 `timedOut: false` 且 `replies` 一条（判据 1）。
2. 成员退出后结算可用: 成员解析不到后 `settle` 仍回该成员视图且 `online: false`（判据 2）。
3. 广播到全组: 两个成员各收到一条, 成功列表两条; 其中一个离线时失败列表一条且另一成员照常收到（判据 3）。
4. 成员在线校验: 离线成员在 `create` 与 `add-member` 都回 `offline` 且组不登记半截成员。
5. 成员归一: 别名、tab id、会话 id 三种入参都落到同一会话 id; 解析不到回 `invalid`。
6. 连接口径: 主从显式主方、主从缺省主方（取工具上下文会话 id）、平等发起者三种都建得出; 主方不在组回 `missing`, 重复同类连接回 `conflict`。
7. 超时不算错误: 无回报时 `instruct` 回 `timedOut: true` 且不抛; `waitMs` 可覆盖上限。
8. 缺面降级: 缺 `cTool` 只告警一次且不登记; 缺 `cSync` / `cChannel` 时工具照常登记、执行回明确错误回执。
9. 关闭语义: `close` 幂等, 关闭后写操作回 `closed`, `settle` 仍可用且回执带 `closed: true`。
10. 单包 `pnpm -C c-group run check` / `build` / `test` 三样退出码 0 且 `fail 0`, 另跑 `pnpm run check:docs` 0 错误 0 警告。

## 6. 偏差记录

实现期相对初稿的偏差（均为落接口细则, 不改 5.0.2 的动作与参数含义）:

1. 增 `CGroupService.groupOf()` 只读访问器: 用例与调试需要按组名取组状态, 组登记表本身仍不对外暴露。
2. `instruct` 回报匹配加「来自目标成员」一条: 要求 `message.from === 记录成员`, 避免把别人的消息当成本成员的回报。
3. 投递失败也留记录: 5.0.2 未写失败是否记条, 本包按「对每个成员各记一条」落在 `ok: false`, 便于 `settle` 看到失败的指令条数。
4. `connect` 的缺省主方要求主方已是组成员: 不改 `group.ts` 的「连接两端都须在组内」约定; 缺省主方（工具上下文会话 id）不在组内时回 `missing` 并提示先 `add-member`。
5. 增回执字段 `code` 与 `next`: 失败回执除 `error` 外带失败类别与下一步提示, 便于模型自纠; 不改 5.0.2 的参数面。
6. `settle` 的在线状态三态: `lookup` 解析不到记 `false`（离线）, 面缺失或查不动记 `undefined`（判不出）, 不把「判不出」当离线。

## 8. 后续变更追记（2026-12-14）

1. `add-member` 增 `spawn: true` 拉起路径（2026-12-14，见 `docs/archived/2026-12-14-audit-gap-fixes.md` 批 6-a）：解析不到或不在线且带 `spawn: true` 时，先记 `cSync.aliasList` 基线，经 `cSpawn.spawn` 拉起，再按 `spawnIntervalMs` 轮询 `cSync.aliasList` 取新会话入组；超时回 `unavailable` 并写明已开的 tab。`spawnWaitMs` / `spawnIntervalMs` 可注入（缺省 30000 / 200）。`MemberInput` 与 `c_group` 参数面同步补 `spawn` / `model` / `permission` / `cwd` / `prompt`（仅 `add-member` 用）。第 4 节第 4 条「本包不代拉起成员」保留作历史，现行口径以 `c-group/DESIGN.md` 与 `README.md` 为准。
2. 新增 `tests/spawn-member.test.ts`（5 例）并扩展假 cSpawn；全包用例 60 → 68。
