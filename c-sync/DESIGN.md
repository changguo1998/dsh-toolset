# c-sync 设计（重包）

> 管什么：键空间分区、两套实现如何拼同一服务面、等待队列与租约的时序、降级边界。
> 不管什么：接口清单与参数（见 `PLAN.md` 第 1 节与 `IMPLEMENTATION.md` 5.0.1）、任务验收（见 `TASKS.md`）。

## 1. 分层与依赖方向

1. `config.ts`：配置归一，缺省值唯一出处。
2. `keys.ts`：键名、等待队列 score 与 TTL 口径的唯一生成处（纯函数）。
3. `redis.ts`：惰性连接、探测超时、不可用告警一次、恢复后按需重连；`get()` 不抛错。
4. `store.ts`：存储面 `SyncStore` 的两套实现 —— `LocalStore`（进程内 `Map` + promise 链串行化）与 `RedisStore`（Redis 命令与 Lua 脚本）。
5. `resource.ts` / `lock.ts` / `alias.ts` / `timers.ts`：业务语义，只经 `SyncStore` 读写。
6. `service.ts`：装配并收口降级；`command.ts`：命令声明与登记；`index.ts`：bundle 接线。

依赖方向单向：`index → service → {resource, lock, alias, timers} → store → {keys, redis} → config`。没有反向引用，也没有与 c-command / c-tool 的构建边。

## 2. 键空间分区

全部键以 `keyPrefix` 起头（缺省 `dshtoolset:csync:v1:`），与同实例的其他使用者隔离。

| 编号 | 资源       | 键                          | 结构                                                     | TTL                      |
| ---- | ---------- | --------------------------- | -------------------------------------------------------- | ------------------------ |
| 1    | 登记       | `<前缀>reg:<种类>:<键>`     | 哈希，字段为句柄 id，值为持有者与到期时刻的 JSON         | 存活时长；无则不过期     |
| 2    | 等待队列   | `<前缀>q:<种类>:<键>`       | 有序集合，score = 到达毫秒 + 序号 / 1000                 | 资源存活时长；到号即摘除 |
| 3    | 队列元信息 | `<前缀>qmeta:<种类>:<键>`   | 哈希：`capacity` / `issued` / `lastSignal` / `updatedAt` | 无                       |
| 4    | 发号计数   | `<前缀>qticket:<种类>:<键>` | 字符串，`INCRBY` 发号                                    | 无                       |
| 5    | 锁         | `<前缀>lock:<键>`           | 字符串，值为持有令牌                                     | 租约时长，心跳续期       |
| 6    | 时间       | `<前缀>time:<键>`           | 有序集合，到点毫秒为 score                               | 到点后懒清理             |
| 7    | 别名       | `<前缀>alias:<别名>`        | 字符串，值为会话 id                                      | 无                       |
| 8    | 别名反查   | `<前缀>aliasrev:<会话 id>`  | 字符串，值为别名                                         | 无                       |
| 9    | 别名计数   | `<前缀>aliasseq`            | 字符串，`INCR` 发别名序号                                | 无                       |
| 10   | 唤醒频道   | `<前缀>wake:<种类>:<键>`    | 发布订阅频道                                             | 无                       |

`session` 种类的登记同时承担「会话在线」语义：`report` 写一条 60 秒存活时长的登记，`aliasList` 用它给出在线状态，`aliasClear` 与卸载时摘除。

## 3. 两套实现拼同一服务面

1. 每次服务面调用都经 `service.#select()` 选实现：`redis.get()` 拿到客户端就走 `RedisStore`，否则走 `LocalStore`；返回里的 `crossProcess` 标记同时进 `status` 回执。
2. 进程内实现把全部表放 `Map` 并由一条 promise 链串行化，同进程内不抢占；跨进程实现每次操作直读 / 直写键空间，不缓存。
3. 需要原子性的两处用 Lua：取号（队首判定 + 容量判定 + 发号 + 摘除）与唤醒（归还号位 + 记录信号 + 发布）；锁的续期与释放也按令牌用 Lua 校验。
4. 调用方不区分实现：`allocate` / `wake` / `report` / `aliasList` 在两种实现下语义相同；`exclusive` 例外（见第 6 节）。
5. 进程内实现没有跨进程可见性：Redis 断开期间另一进程看不到本进程的队列与别名，这是降级的既定代价，不靠重试掩盖。

## 4. 等待队列时序

状态量：`q` 有序集合（等待者）、`qmeta.issued`（已发号未归还的数量）、`qmeta.capacity`（容量，缺省 1）、`qticket`（发号计数器）。

1. `allocate` 先入队：member = `<句柄 id>#<进程内序号>`，score = `now + 序号 / 1000`，同刻到达按序号先后，因此 FIFO 与进程内顺序一致。
2. 每轮轮询调用一次取号脚本：不是队首回 `not-head`；`issued + count > capacity` 回 `capacity`；否则 `issued += count`、摘除队首、`INCRBY` 发号，返回号码列表。判定与写入在同一个原子步内，两个进程不会同时领到同一个号。
3. 领到号立即返回号码列表，服务面不额外缓存；`status` 从 `q` 与 `qmeta` 现读等待者、`issued`、`capacity` 与最近信号。
4. 截止时间是本地判据：到点先把 member 从队列摘除，再回 `CSyncError("timeout")`，不留残留条目。等待期间句柄被 `unregister` 或服务面卸载，同样先摘除再回 `CSyncError("closed")`。
5. `wake` 归还一个号位（`issued` 减一，下限 0）、写入 `lastSignal` 并发布到唤醒频道；等号方下一轮轮询即可领号。`lastSignal` 让另一进程也能读出「谁归还了号位」。

## 5. 租约时序

1. 取锁：`SET lock:<键> <令牌> NX PX <租约时长>`；拿到即回租约，`waitMs` 内每 20ms 重试，超时回 `CSyncError("timeout")`。
2. 令牌 = 进程 id + 时间戳 + 随机串；只有持牌方能续期与释放。
3. 心跳：给 `heartbeatMs` 时才起定时器（`unref`），每拍用 Lua 校验令牌后 `PEXPIRE`；校验失败即停止续期并告警一次（租约已丢，续不上）。
4. 释放：Lua 校验令牌后 `DEL`，幂等；令牌已被他人持有时不删（避免误释放）。
5. 不续期则到期自动失效：键由 TTL 删除，另一进程随即取到锁 —— 这是两进程用例的判据之一。

## 6. 降级边界

| 能力                                  | Redis 可用        | Redis 不可用                                  |
| ------------------------------------- | ----------------- | --------------------------------------------- |
| `now` / `schedule` / `interval`       | 进程内底座        | 同左（不依赖 Redis）                          |
| `register` / `unregister` / `status`  | 键空间 + 进程内表 | 只进程内表，`status.crossProcess = false`     |
| `allocate` / `wake`                   | 跨进程队列        | 进程内队列（只本进程可见）                    |
| `exclusive`                           | 跨进程锁          | `CSyncError("unavailable")`，不退化成进程内锁 |
| `report` / `aliasList` / `aliasClear` | 跨进程映射        | 只本进程别名表                                |
| `lived-sessions` 命令                 | 跨进程视角        | 只本进程视角                                  |

告警口径：每次降级过程只告警一次（连接器与业务错误各自去重）；失败不阻塞调用方，调用方按 `CSyncError.code` 决定降级或回超时。

## 7. 装配与卸载

1. `apply(ctx, config)`：建服务面 → 经 `ctx.provide("cSync", service)` 挂载（无 `provide` 时退回属性直挂）→ 登记 `lived-sessions` → 把卸载动作挂 `ctx.effect`。
2. 卸载动作：撤销全部排期、释放本进程登记过的全部句柄、清本进程上报的别名、关闭 Redis 连接；`dispose` 幂等，卸载后的调用回 `CSyncError("closed")`。
3. 无 `effect` 的极简 ctx 交出手动卸载入口 `ctx.cSyncDispose`。
4. 命令面：`ctx.get("cCommand")` 缺面只告警；宿主触发 `ready` 事件时重试一次登记。命令体只读服务面，不改状态。
