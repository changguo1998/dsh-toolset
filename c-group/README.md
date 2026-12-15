# c-group（多智仆编组与回报结算）

DSH（DeepSeek Harness）进程内集成插件。把多智仆的编组与回报结算收进单工具 `c_group`：建组、加成员、建主从或平等连接、发指令与等待回报、广播、结算查询、移除成员、关闭组，全部经 `action` 分派。

## 定位

做什么: 多智仆组合的管理入口 —— 谁在同一个组里、谁与谁连成主从或平等关系、指令投给谁并等谁回报、全组广播、按成员汇总回报与在线状态。

不做什么: 不决定任务内容与执行者（由上下文或其他包给出）; 不替 c-spawn 做常驻会话管理（`add-member` 可带 `spawn: true` 经 cSpawn 拉起缺席成员再入组，其余动作不拉起，拉起归 c-spawn 的 `coagent`）; 不重复底座能力（会话发现与别名分配归 c-sync, 消息投递与收件箱归 c-channel）。

组与连接状态只存进程内内存（不落盘、不进 cMemory）, 进程退出即消失, 回执里一律写明「本进程内有效」。

## 接口

只提供模型面一个工具 `c_group`, 无服务面、无 slash 命令、无库、无宿主包装。工具经 `ctx.get("cTool")` 的 `register` 登记, `source: "c-group"`, `initial: false`（默认按短说明 + 揭示呈现）。

| 编号 | action          | 参数                                                                                                       | 返回                                                                                                                       |
| ---- | --------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 1    | `create`        | `group` 组名; `members`（可选）初始成员                                                                    | 组视图（成员 / 连接 / 记录条数）                                                                                           |
| 2    | `add-member`    | `group`; `member`; `spawn` 拉起（可选）; `model` / `permission` / `cwd` / `prompt`（`spawn: true` 时生效） | 组视图与成员视图; 未带 `spawn` 且成员不在线直接拒绝; 带 `spawn` 时先拉起、等新会话登记后入组，等不到回失败并写明已开的 tab |
| 3    | `connect`       | `group`; `member`; `mode`; `master`（可选）                                                                | 组视图与连接视图; 主从缺主方时取发起连接者                                                                                 |
| 4    | `instruct`      | `group`; `member`; `instruction`; `waitMs`（可选）                                                         | 指令 id、消息 id、`timedOut` 与命中回报列表                                                                                |
| 5    | `broadcast`     | `group`; `content`                                                                                         | 成功成员列表与失败成员列表（附失败原因）                                                                                   |
| 6    | `settle`        | `group`; `members`（可选, 缺省全组）                                                                       | 每人的指令条数、回报条数、最后一条回报与在线状态                                                                           |
| 7    | `remove-member` | `group`; `member`                                                                                          | 组视图与成员视图; 该成员的连接一并摘掉, 指令记录保留                                                                       |
| 8    | `close`         | `group`                                                                                                    | 组视图与 `changed`（此前已关闭时回 `false`）                                                                               |

`mode` 取 `master-slave`（主从）或 `peer`（平等）; 主从的 `master` 缺省取工具执行上下文里的会话 id（发起连接者）, 平等连接的发起者同样取上下文。

回执形态: 成功回 `{ ok: true, action, text, ...载荷 }`, 失败回 `{ ok: false, action, error, code, next }` —— 参数非法与底座缺面都回结构化回执, 不把异常抛给模型。

## 成员标识归一

组内一律存会话 id, 入参允许别名、tab id 与会话 id, 入口按以下顺序解析, 解析不到直接报错:

1. 组内已有成员: 直取会话 id（通道解析不到也能用, 便于移除 / 结算已退出成员）。
2. 别名: 经 `cSync.aliasList()` 精确匹配, 带回别名与在线状态。
3. tab id 与会话 id: 经 `cChannel.lookup()` 解析。
4. 都不中: 回 `c-group: 解析不到成员「…」`; 两面都缺回 `c-group: cChannel 未就绪 …`。

`add-member` 时 `lookup` 校验在线, 不在线且未带 `spawn: true` 直接拒绝（不登记半截状态）; 带 `spawn: true` 时记下别名表基线 → 调 `cSpawn.spawn` → 按轮询间隔查 `cSync.aliasList` 取基线之外的新会话 → 入组; 等上报上限（缺省 30000 毫秒）内等不到即回 `unavailable` 并写明已开的 tab（可稍后再 `add-member`）。`settle` 时再核对一次, 解析不到标离线、查不动记「判不出」。

## 指令与结算

1. `instruct` 投递后按 200 毫秒一轮拉 `cChannel.receive()`（该面不删消息）, 按 `replyTo` 或正文里的指令 id 匹配且要求来自目标成员; 命中或到等待上限即返回。
2. 等待上限缺省 60000 毫秒, 可由 `waitMs` 覆盖; 到上限仍未回报只记 `timedOut: true` 并写明「超时未回报」, 不算错误、不抛异常。
3. 每次 `instruct` / `broadcast` 对每个成员各记一条指令记录（投递失败也记, `ok: false`）; `settle` 按记录汇总每人的指令条数、回报条数与最后一条回报。
4. `broadcast` 逐成员投递并汇总成功 / 失败, 不等回报。
5. `close` 只标记关闭并保留记录, 重复关闭不报错; 关闭后写操作回 `closed`, `settle` 对已关闭组仍可用。

## 配置

写在 profile 的 `c-group` 条目下 `config` 键（见 `cordis.patch.yml`）:

| 编号 | 配置键              | 缺省  | 作用                                      |
| ---- | ------------------- | ----- | ----------------------------------------- |
| 1    | `instructTimeoutMs` | 60000 | `instruct` 等待回报的上限（毫秒, 正整数） |

非法值回退缺省并告警一次, 不阻断装配。`instruct` 的轮询间隔是内部常量（200 毫秒）; 拉起后的等上报上限与轮询间隔同为内部缺省（30000 / 200 毫秒，测试可注入），不进 profile 配置。

## 缺面降级

1. 缺 `cTool`: 只告警一次、不登记工具, `apply` 仍返回可用的幂等卸载函数。
2. 缺 `cSync`: 别名解析改走 `cChannel.lookup()`, 并只告警一次; 其余动作照常。
3. 缺 `cChannel`: 工具照常登记; 纯内存动作（建空组、关闭）可用, 需要解析或投递的动作回 `c-group: cChannel 未就绪 …` 回执。
4. 缺 `cSpawn`: 只影响 `spawn: true` 的拉起路径（回明确失败）与可用性探测（`spawnAvailable()`），其余动作照常。
5. 极简 ctx 无 `ctx.effect`: 把卸载函数挂到 `ctx.cGroupDispose`, 卸载幂等。

## 目录结构

```text
c-group/
  src/
    index.ts    入口: name / inject / apply 装配与幂等卸载
    types.ts    公共类型: 组 / 成员 / 连接 / 指令记录 / 回执 / 依赖面结构类型 / GroupError
    config.ts   配置归一与缺省（instructTimeoutMs）
    group.ts    组状态纯操作: 建组 / 成员 / 连接 / 记录 / 关闭 / 结算汇总
    service.ts  依赖面调用与等待轮询: 成员归一 / 投递 / 回报匹配 / 在线复核 / `spawn` 拉起入组 / 宿主面小件
    tool.ts     c_group 声明、八动作参数校验与分派、登记
  tests/        用例（假 cTool / cSync / cChannel / cSpawn）与 helpers/fakes.ts
  PLAN.md       实现计划（六节）
  TASKS.md      可机械验收的任务清单与执行结论
  DESIGN.md     设计说明（组状态机 / 指令记录与结算 / 等待与超时 / 缺面降级）
```

## 验证

```sh
pnpm -C c-group run check
pnpm -C c-group run build
pnpm -C c-group run test
pnpm run check:docs
```

用例全部用假面, 不依赖 Redis、真会话或真 cTool。

## 契约

1. 功能边界与技术方案: `docs/new-generation/PACKAGES.md` 第 18 节。
2. 工具 I/O 与批次口径: `docs/new-generation/IMPLEMENTATION.md` 5.0.2 第 12 条与 5.18。
3. 本包实现计划与验收口径: `PLAN.md`; 任务与执行结论: `TASKS.md`; 设计说明: `DESIGN.md`。
