# c-sync 任务（可机械验收）

> 每项任务的编号与 `PLAN.md` 第 3 节实现步骤一一对应; 验证命令在仓库根 `/home/guochang/Projects/dsh-toolset` 直接复制执行, 判据是退出码 0 或固定输出。
> 前置条件: 任务 2、4、5、6、7、9 依赖 Redis, 先跑 `redis-cli ping`, 回 `PONG` 才继续; 不回 `PONG` 时该任务记「未执行」, 不算通过（`IMPLEMENTATION.md` 4.3 第 3 条）。

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）；执行结论列数字为实现期实录。

| 编号 | 任务                 | 涉及文件                                                                                                | 做法                                                                                                                  | 验证命令                | 预期结果                  | 依赖          | 执行结论                                                                                   |
| ---- | -------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------- | ------------- | ------------------------------------------------------------------------------------------ |
| 1    | 配置归一与键空间     | `c-sync/src/config.ts`、`c-sync/src/keys.ts`、`c-sync/tests/keys.test.ts`                               | 定 `redisUrl` / `keyPrefix` / `connectTimeoutMs` 缺省; 生成五类键名与 TTL; 前缀可注入测                               | `cd c-sync && npm test` | 退出码 0, 输出含 `fail 0` | 无            | ✓ 已执行: `keys.test.ts` 7 用例通过, 缺省连接串为 `redis://127.0.0.1:6379/0`。             |
| 2    | Redis 连接与降级     | `c-sync/src/redis.ts`、`c-sync/tests/redis.test.ts`                                                     | 惰性连接、超时探测、可用性标记; 不可用只告警一次; 恢复后重连; 用例断言 `redisUrl` 缺省为 `redis://127.0.0.1:6379/0`   | `cd c-sync && npm test` | 退出码 0, 输出含 `fail 0` | 1             | ✓ 已执行: `redis.test.ts` 3 用例通过, 不可达只告警 1 次且不阻塞。                          |
| 3    | 进程内底座与手控时钟 | `c-sync/src/timers.ts`、`c-sync/tests/timers.test.ts`                                                   | 真实定时器 `unref` 且随 ctx 撤销; 手控时钟按到期顺序触发; 撤句柄幂等                                                  | `cd c-sync && npm test` | 退出码 0, 输出含 `fail 0` | 1             | ✓ 已执行: `timers.test.ts` 8 用例通过, ctx.effect 撤销后定时器不再触发。                   |
| 4    | 登记、释放与只读快照 | `c-sync/src/resource.ts`、`c-sync/tests/resource.test.ts`                                               | 内存登记表加 Redis 登记键; `status` 直读键空间不缓存, 顺带剔除过期项                                                  | `cd c-sync && npm test` | 退出码 0, 输出含 `fail 0` | 2             | ✓ 已执行: `resource.test.ts` 5 用例通过, 登记键哈希与 TTL 实写可见, 到期项被剔除。         |
| 5    | 取号等待与唤醒       | `c-sync/src/resource.ts`、`c-sync/tests/queue.test.ts`                                                  | 有序集合按到达时间与序号排; 到号摘除并经 `wake` 通知; 截止时间用 TTL 回超时                                           | `cd c-sync && npm test` | 退出码 0, 输出含 `fail 0` | 4             | ✓ 已执行: `queue.test.ts` 7 用例通过, 含排队/到号/超时/关闭/批量取号与降级队列。           |
| 6    | 跨进程互斥           | `c-sync/src/lock.ts`、`c-sync/tests/lock.test.ts`                                                       | TTL 租约、心跳续期、按令牌校验释放; 不续期则到期自动失效                                                              | `cd c-sync && npm test` | 退出码 0, 输出含 `fail 0` | 2             | ✓ 已执行: `lock.test.ts` 7 用例通过, 不续期 300ms 后锁键为空, 心跳续期保住租约。           |
| 7    | 会话上报与别名       | `c-sync/src/alias.ts`、`c-sync/tests/alias.test.ts`                                                     | `report` 分配别名并写双向映射; `aliasList` 读同一映射; `aliasClear` 双路清除                                          | `cd c-sync && npm test` | 退出码 0, 输出含 `fail 0` | 2             | ✓ 已执行: `alias.test.ts` 7 用例通过, 双路映射、在线状态、三路清除与卸载撤销均可见。       |
| 8    | 服务面装配与命令登记 | `c-sync/src/service.ts`、`c-sync/src/command.ts`、`c-sync/src/index.ts`、`c-sync/tests/service.test.ts` | 两套实现拼同一服务面; 经 `provide` 挂 `cSync`; 经 `ctx.get("cCommand")` 登记 `lived-sessions`, 用桩验登记; 缺面只告警 | `cd c-sync && npm test` | 退出码 0, 输出含 `fail 0` | 3、4、5、6、7 | ✓ 已执行: `service.test.ts` 8 用例通过, 12 方法齐备, 命令登记与缺面告警加 ready 重试通过。 |
| 9    | 两进程联调           | `c-sync/tests/two-process.test.ts`、`c-sync/tests/helpers/worker.ts`                                    | 起两个独立进程经同一 Redis: 登记、取号等待与唤醒、锁到期、别名增删                                                    | `cd c-sync && npm test` | 退出码 0, 输出含 `fail 0` | 8             | ✓ 已执行: `two-process.test.ts` 4 用例通过, 子进程经同一 Redis 完成四类跨进程动作。        |

收尾复检: 全部任务后跑 `cd c-sync && npm run check`、`cd c-sync && npm run build`、`cd c-sync && npm test`, 三者退出码 0; 文档改动后跑 `pnpm run check:docs` 与 `pnpm run check:docs:strict`。

## 批次验收命令

1. `TEST_SCRIPT=check sh scripts/test-parallel.sh c-parse c-command c-path c-cascade c-boundary c-sync`（六包类型检查, 退出码 0）
2. `TEST_SCRIPT=build sh scripts/test-parallel.sh c-parse c-command c-path c-cascade c-boundary c-sync`（按拓扑波次构建, 退出码 0）
3. `sh scripts/test-parallel.sh c-parse c-command c-path c-cascade c-boundary c-sync`（六包用例, 退出码 0）
4. `pnpm run check:docs`（0 错误 0 警告）

## 后续变更追记（2026-12-14）

1. 别名格式改为 `<前缀><词表词>`（撞名接 4 位 hex），新增 `presence` 在场登记与 `lived-sessions` 命令；配置键增至六项（见 `PLAN.md` 第 8 节与 `c-sync/README.md`）。
2. 新增 `tests/command-result.test.ts`，全包用例 75；表内各任务执行结论数字为实现期实录。
3. Node 26 下测试脚本残留 `--experimental-transform-types` 失败，已随全仓 Node 26 测试基础设施适配处理（见 `docs/DEVELOPMENT.md`）。
