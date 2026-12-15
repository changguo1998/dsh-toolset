# @dsh-toolset/c-sync

## 定位

DSH（DeepSeek Harness）进程内插件：同步面 —— 共享资源登记、取号与等待、唤醒、跨进程互斥、读钟与定时、会话别名映射。后端是专用 Redis 加进程内底座：Redis 可用时多进程看到同一份状态，不可用时只服务进程内资源并告警一次。

不负责：资源里的内容（消息与 KV 由上层定义）、宿主会话持久化、文件读写（归 c-file）。

## 服务面

消费方一律 `ctx.get("cSync")` 取用（`ctx.cSync` 只是极简 ctx 的属性直挂退化形态）。方法清单见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1；类型在 `src/index.ts` 导出，消费方只 `import type`。

| 编号 | 方法                                  | 用途                                                                     |
| ---- | ------------------------------------- | ------------------------------------------------------------------------ |
| 1    | `register` / `unregister`             | 登记 / 释放共享资源，回句柄                                              |
| 2    | `allocate` / `wake`                   | 队列取号（含等待） / 投信号并归还号位                                    |
| 3    | `exclusive`                           | 跨进程互斥，回租约（键、令牌、`release`）                                |
| 4    | `status`                              | 只读快照：资源、持有者、等待队列、更新时间                               |
| 5    | `now` / `schedule` / `interval`       | 读钟与进程内排期                                                         |
| 6    | `report` / `aliasList` / `aliasClear` | 会话上报、别名列表与清除（别名 = `<前缀><词表词>`，撞名接随机 4 位 hex） |

关键语义：

1. 队列容量由 `register` 的 `capacity` 定（缺省 1）；只有队首能领号，`wake` 归还一个号位，因此「容量满 → 排队 → 被唤醒 → 到号」是同一套命令。
2. `allocate` 等不到时回 `CSyncError`：`timeout`（截止时间到）或 `closed`（资源已释放 / 卸载）。
3. `exclusive` 只在 Redis 可用时提供；租约到期由 Redis TTL 自动释放，心跳期间续期，释放按令牌校验。
4. `status` 每次直读键空间，不缓存。

## 命令

`lived-sessions`（在线会话）：装配期经 `ctx.get("cCommand").register(...)` 登记（传调用方 ctx，注销随插件释放），输出按显示宽度对齐的三列（别名 / 会话 id / 在线），回执形状 `{ kind: "success", text }`。`cCommand` 未就绪时只告警，并在宿主 `ready` 事件后重试一次；本包不 `import` c-command。

## 配置

profile 的 `cordis.patch.yml` 在本条目 `c-sync` 下追加 `config`：

| 键                 | 缺省                       | 说明                                     |
| ------------------ | -------------------------- | ---------------------------------------- |
| `redisUrl`         | `redis://127.0.0.1:6379/0` | 专用实例连接串，与宿主库分离             |
| `keyPrefix`        | `dshtoolset:csync:v1:`     | 键前缀命名空间                           |
| `connectTimeoutMs` | `500`                      | 连接探测超时                             |
| `retryIntervalMs`  | `5000`                     | 降级后重试连接的节流间隔                 |
| `pollIntervalMs`   | `20`                       | 等待队列轮询间隔                         |
| `presenceTtlMs`    | `60000`                    | 会话在场登记的存活时长（按三分之一续期） |

## 在场登记

本包在会话起来时把本会话登记成 `kind: "session"` 资源（`owner` = 会话 id，TTL 到期自动下线，进程内按 TTL/3 续期；会话切换、会话释放、插件卸载都撤销）：

- 消费方：`c-spawn` 的就绪判定（新会话差集）、`c-channel` 的按会话寻址、TUI `/agents` 编组列表、`c_group` 成员在线判定。
- 没有这一环时，子会话不会被任何组件登记，`coagent` 永远等不到新会话（真机 2026-12-10 的 `state: unclaimed`）。

## 降级

```yaml
- insert:
    - id: c-sync
      name: "@dsh-toolset/c-sync"
      config:
        redisUrl: "redis://127.0.0.1:6379/15"
```

Redis 连不上时：只服务进程内资源（读钟、排期、登记、队列、别名），告警恰一次；`exclusive` 回 `unavailable` 明确失败，不退化成进程内锁。恢复后按需重连。

## 快速上手

```ts
const sync = ctx.get("cSync");
const queue = await sync.register({
  kind: "queue",
  key: "job",
  owner: "consumer",
  capacity: 1,
});
const [ticket] = await sync.allocate(queue, 1, 5_000); // 等到号回号码, 超时抛 timeout
await sync.wake(queue, { freed: true }); // 归还号位, 队首到号
const alias = await sync.report("sess-1"); // tui-otter（词表词，由会话 id 决定）
const sub = await sync.report("sess-2", { prefix: "sub-" }); // sub-heron（子代理会话）
const lease = await sync.exclusive("build", 30_000, 10_000);
await lease.release();
```

## 目录

1. `src/index.ts`：bundle 接线（`name` / `provide` / `apply`）与公共类型再导出。
2. `src/config.ts` / `keys.ts` / `redis.ts` / `store.ts`：配置归一、键空间、连接降级、两套存储实现。
3. `src/resource.ts` / `lock.ts` / `alias.ts` / `timers.ts` / `service.ts` / `command.ts`：资源、锁、别名、定时器、服务面装配、命令登记。
4. `tests/`：按任务编号分文件；两进程联调用 `tests/helpers/worker.ts` 起子进程。

## 测试

```sh
cd c-sync && npm run check && npm run build && npm test
```

用例依赖本机 Redis（`redis-cli ping` 回 `PONG`）；Redis 不可达时跨进程用例记 `skip` 并标注「未执行」。设计与时序见 `DESIGN.md`，实现步骤见 `PLAN.md`，验收命令见 `TASKS.md`。
