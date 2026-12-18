# c-sync 计划（同步）

> 管什么: 共享资源（会话状态 / 队列 / 锁 / 时间 / 别名）的统一登记、取号与等待、唤醒、跨进程互斥、读钟与定时、会话别名映射; 后端是专用 Redis + 进程内底座。不管什么: 资源里的内容（消息与 KV 由上层定义）、宿主会话持久化、文件读写（归 c-file）。本包属重包, 本阶段只交 `PLAN.md` 与 `TASKS.md`, `DESIGN.md` 在实现期写。

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

## 1. 目标与接口引用

一句话目标: 多 agent 与多进程看到同一份共享状态, 上层不自行抢占资源, 一律经 `ctx.get("cSync")` 取服务面（`ctx.cSync` 只是属性直挂的退化形态）。方法语义与参数以 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 的 c-sync 段与 5.1 为准, 不新增接口; 类型在 `src/index.ts` 定稿, 消费方只 `import type`。

| 编号 | 方法                      | 入参                                                                                           | 返回                                       |
| ---- | ------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------ |
| 1    | `register` / `unregister` | 资源种类（session / queue / lock / time / alias）、资源键、持有者、存活时长（可选） / 资源句柄 | 资源句柄 / 无                              |
| 2    | `allocate` / `wake`       | 资源句柄、数量（可选, 缺省 1）与截止时间（可选） / 信号内容（可选）                            | 号码列表或超时或已关闭 / 无                |
| 3    | `exclusive`               | 锁键、租约时长、心跳间隔（可选）                                                               | 租约（键、令牌、释放方法）                 |
| 4    | `status`                  | 资源种类（可选）、资源键（可选）                                                               | 资源、持有者、等待队列、更新时间           |
| 5    | `now` / `aliasList`       | 无                                                                                             | 当前时间（毫秒） / 别名、会话 id、在线状态 |
| 6    | `schedule` / `interval`   | 延时与到点回调 / 间隔与回调                                                                    | 取消句柄                                   |
| 7    | `report`                  | 会话 id                                                                                        | 分配到的别名                               |
| 8    | `aliasClear`              | 别名（可选）、会话 id（可选）                                                                  | 清除数量                                   |

## 2. 内部结构

文件级划分与实现位置:

1. `src/index.ts`: 接线（`name` / `provide` / `inject` / `apply` / 公共类型）, 装配服务面并按 `ctx.effect` 撤销。
2. `src/config.ts` + `src/redis.ts`: 配置归一与连接降级:`redisUrl`（专用实例连接串, 缺省 `redis://127.0.0.1:6379/0`）、`keyPrefix`（键前缀命名空间, 缺省 `dshtoolset:csync:v1:`）、`connectTimeoutMs`（缺省 500；后续另增 `retryIntervalMs` / `pollIntervalMs` / `presenceTtlMs`，见第 8 节）; 惰性连接、探测、告警一次、可用性标记。
3. `src/keys.ts`: 键空间分区与 TTL 口径, 唯一生成键名处（纯函数）。
4. `src/resource.ts`: `register` / `unregister` / `allocate` / `wake` / `status`。
5. `src/lock.ts`: `exclusive`; TTL 租约、心跳续期、按令牌校验释放。
6. `src/alias.ts`: `report` / `aliasList` / `aliasClear`。
7. `src/timers.ts`: `now` / `schedule` / `interval`; 真实定时器（`unref`, 随 ctx 撤销）与手控时钟两实现, 本进程到点由它触发, 跨进程到点信号经 Redis 时间资源发布。
8. `src/service.ts` + `src/command.ts`: 两套实现拼同一服务面, 经 `provide` 挂 `cSync`, 消费方一律 `ctx.get("cSync")` 取用; `lived-sessions` 命令声明（自持结构类型, 不 `import` c-command）。

键空间分区（全部键以 `keyPrefix` 起头; Redis 不可用时下表跨进程部分不写, 只留进程内表）:

| 编号 | 资源种类 | 键形态                                             | 结构                                    | TTL 口径                 |
| ---- | -------- | -------------------------------------------------- | --------------------------------------- | ------------------------ |
| 1    | 登记     | `<前缀>reg:<种类>:<键>`                            | 哈希（持有者、到期时刻）                | 存活时长; 无则不过期     |
| 2    | 等待队列 | `<前缀>q:<种类>:<键>`                              | 有序集合, score 取到达毫秒加序号 / 1000 | 资源存活时长; 到号即摘除 |
| 3    | 锁       | `<前缀>lock:<键>`                                  | 字符串, 值为持有令牌                    | 租约时长, 按心跳间隔续期 |
| 4    | 时间     | `<前缀>time:<键>`                                  | 有序集合, 到点毫秒为 score              | 到点后懒清理             |
| 5    | 别名     | `<前缀>alias:<别名>` 与 `<前缀>aliasrev:<会话 id>` | 字符串双向映射                          | 无 TTL                   |

存续与缓存: 登记表、等待序号与定时器在进程内 `Map`; 跨进程状态只在 Redis 内存态, 不落盘、不落文件; `status` 每次直读键空间, 不缓存; 连接与定时器随插件卸载撤销。

## 3. 实现步骤与顺序

1. `config.ts` + `keys.ts`: 配置归一、键名与 TTL 生成, 先钉死键空间。
2. `redis.ts`: 连接探测与降级, 给出可用 / 不可用判定与告警一次。
3. `timers.ts`: 进程内底座与手控时钟, 供 `now` / `schedule` / `interval` 与测试用。
4. `resource.ts` 登记与快照: 内存登记表加 Redis 登记键, `status` 只做只读投影。
5. `resource.ts` 取号与等待: 有序集合入队、按到达时间与序号排、到号摘除并经 `wake` 通知、截止时间用 TTL 回「等了没等到」。
6. `lock.ts`: 取锁、续期、按令牌释放, 到期由 TTL 自动失效。
7. `alias.ts`: `report` 分配别名并写双向映射, `aliasList` / `aliasClear` 读写同一映射, 退出即撤销。
8. `index.ts` + `service.ts` + `command.ts`: 两套实现拼同一服务面（进程内 promise 链 / 跨进程 Redis）, 经 `provide` 挂 `cSync`, 消费方一律 `ctx.get("cSync")` 取用, 命令面经 `ctx.get("cCommand")` 登记 `lived-sessions`。
9. 两进程联调用例: 两个独立进程经同一 Redis 走登记、取号等待、唤醒、锁到期与别名增删。

## 4. 同批接口与桩

1. 本包消费: 宿主 `ctx`（`provide` / `inject` / `effect` / 日志）与 Redis; 命令面消费 `cCommand.register`, 只按自持结构类型声明 `name` / `description` / `execute`, 不 `import` c-command, 不产生构建边; 本包属构建第三波, `c-command` 先建。
2. 本包被消费与桩语义: c-spawn / c-channel / c-push / c-group / TUI 只经 `ctx.get("cSync")` 的方法; 本批直接交真实实现, 桩只留未实现分支; 未实现的方法与 Redis 不可用时的跨进程方法一律抛明确错误（`c-sync: <方法> ...`）, 不静默返回空, 消费方据此降级或回超时。

## 5. 风险与降级

| 编号 | 风险                                                 | 降级与应对                                                                                            |
| ---- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1    | 宿主契约漂移（`inject` / `provide` / `effect` 形态） | 装配前对照 `docs/host/DSH-CTX-API.md`; 取服务与登记一律受保护读取, 缺面告警一次                       |
| 2    | Redis 连不上或中途断开                               | 只服务进程内资源并告警一次; 跨进程方法回明确失败, 不阻塞调用方; 恢复后按需重连                        |
| 3    | Redis 成为单点、与宿主库键冲突                       | 部署写明专用实例选址与备份, 全部键经 `keys.ts` 加 `keyPrefix` 生成; 缺 Redis 的跨进程判据记「未执行」 |
| 4    | 锁误释放、队列残留、跨进程时钟偏差                   | 释放前校验持有令牌; 等待条目靠 TTL 与懒清理回收; 到点信号只作提示, 偏差超阈值告警一次                 |

已定口径（用户 2026-12-05 裁定）: `redisUrl` 缺省取专用实例 `redis://127.0.0.1:6379/0`, 理由是与宿主库分离（不共用实例与库号）且部署简单; 同实例独立库号（如 `/15`）只作部署时的可选覆盖, 不列为并列候选。

## 6. 验收口径

1. `cd c-sync && npm run check`、`npm run build` 退出码 0; `cd c-sync && npm test` 全通过。
2. 两进程用例: 两个独立进程经同一 Redis 完成登记、取号等待与 `wake` 唤醒; 锁取后不续期, 超租约时长读锁键为空。
3. 别名闭环: `report` 后 `aliasList` 含该别名; `aliasClear` 返回 1 且 `aliasList` 不再含该别名。
4. 降级: Redis 不可用时进程内 `now` / `schedule` / `interval` 与登记仍可用, 告警恰一次; `lived-sessions` 在 `cCommand.register` 有桩时登记成功。

本文件在实现期记录偏差; 接口增补同步 `IMPLEMENTATION.md` 5.0 与本节。

## 7. 实现偏差记录（2026-12-06）

1. 方法名未增删, 12 条服务方法全部落地; 回执结构由 `src/types.ts` 定稿（`SyncHandle` / `SyncStatusSnapshot` / `SyncLease` / `SyncAlias`）, 消费方 `import type` 取用。
2. `allocate` 的「未取到时返回超时或已关闭」改为抛 `CSyncError`（`code` 取 `timeout` / `closed` / `invalid` / `unavailable`）, 返回类型保持 `readonly number[]`; 理由: 「不静默返回空」, 空数组无法与「0 个号」区分。
3. 参数增补: `register` 加 `capacity?`（仅 `queue` 种类, 缺省 1, 定义「同时在手的号数上限」）; `exclusive` 加 `waitMs?`（等锁上限, 缺省 2000）。
4. 配置增补: `retryIntervalMs`（降级后重连节流, 缺省 5000）与 `pollIntervalMs`（队列轮询, 缺省 20）, 键空间表之外的实现参数。
5. 等待队列语义落地口径: 有序集合只排等待者, 号位占用数记 `qmeta.issued`; 取号（队首判定 + 容量判定 + 发号 + 摘除）与唤醒（归还一个号位 + 记录信号 + 发布频道）各用一个 Lua 脚本保证原子性, PLAN 第 3 节步骤 5 的「按到达时间与序号排」不变。
6. `time` 种类的跨进程口径: 登记写到 `<前缀>time:<键>` 有序集合, 到期条目懒清理; 跨进程只保证「到点时刻可见」, 回调仍只在所属进程执行, 不做跨进程回调调度。
7. `report` 同时写一条 60 秒存活时长的 `session` 登记, 供 `aliasList` 给在线状态、`aliasClear` 与卸载时摘除; 别名格式定为 `session-<序号>`（后续改为 `<前缀><词表词>`、撞名接随机 4 位 hex，见第 8 节第 6 条）。
8. `exclusive` 在 Redis 不可用时回 `unavailable` 明确失败, 不退化成进程内锁（跨进程互斥的前提不满足）; 其余方法按第 2 节「进程内 `Map` + Redis 键空间」双实现, 每次调用按可用性选实现。
9. `RedisStore` 的登记 / 别名枚举用 `SCAN` 而不是 `KEYS`; `status` 仍每次直读, 不缓存。
10. 以上参数级增补需同步 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 与 5.1 的参数说明; 本工作树内未改该文件（实现期只改 `c-sync/` 目录）。

## 8. 后续变更追记（2026-12-14）

1. **别名格式**：改为 `<前缀><词表词>`（词表与取名移植旧代 `alias-words.ts`，缺省前缀 `tui-`，撞名接随机 4 位 hex；由会话 id 决定词）。第 7 节第 7 条原「`session-<序号>`」作废。
2. **在场登记（presence）**：`report` 把本会话登记成 `kind: "session"` 资源（owner = 会话 id，TTL 缺省 `presenceTtlMs` = 60000ms，进程内按 TTL/3 续期；会话切换、释放、卸载撤销）；消费方为 c-spawn 就绪差集、c-channel 寻址、TUI `/agents` 与 c-group 在线判定。实现 `src/presence.ts`。
3. **配置键共六项**：`redisUrl`、`keyPrefix`、`connectTimeoutMs`、`retryIntervalMs`（5000）、`pollIntervalMs`（20）、`presenceTtlMs`（60000）；第 8 节原第 4 条只补前两项，现以 `c-sync/README.md` 配置表为准。
4. **`lived-sessions` 命令**：经 `cCommand.register` 登记（传调用方 ctx，注销随插件释放），回执 `{ kind: "success", text }`；`cCommand` 未就绪只告警并在 `ready` 重试一次。新增 `tests/command-result.test.ts`，全包由 74 → 75 例。
5. 2026-12-14 联络点：`c-cascade.subscribe` 与 `c-command.register` 增可选调用方 `ctx`，本包 `lived-sessions` 改传自身 ctx；相关追记见两包 `PLAN.md`。
