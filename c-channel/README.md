# @dsh-toolset/c-channel

## 定位

DSH（DeepSeek Harness）进程内插件：共享 / 通信 —— 会话间消息通信（发送 / 收件箱 / 寻址）。投递落 cSync 的 Redis 后立即返回, 接收由接收方自己的后台定时器每 5 秒拉一次本会话收件箱; 只和根会话交流, 目标不在线直接报错。

不做: 成员与归属管理、任务分派与协作编排（都归 c-group）; 共享 KV（多会话共享内容直接经 cMemory）。消息本体不写 cMemory 任何一级, 也不设保留期限。

## 能力

1. 发送: `send` 先按目标（会话 id 或别名）判在线, 在线才投; 一条消息落一个 cSync 队列资源, 正文进队列资源的信号位, 落盘后立刻回消息 id, 不等接收方、不唤醒对端。
2. 收件箱: `receive` 一次全取本会话收件箱 —— 不分页、无游标、不设条数上限; 读取不删消息, 调用方按消息 id 去重（本包已按 id 合并去重）。
3. 寻址: `lookup` 依次按别名、会话 id、本进程 `sessions`、cSync 的会话资源登记解析, 都解析不到回空。
4. 清理: 默认不清理。会话启动时先清空本会话收件箱（写启动位, 挡掉启动前到达的消息）; 会话退出时（后台巡查 `sessions.get` 取不到）清掉发给它的消息。
5. 后台拉取: 每 5 秒一轮, 走 cSync 的进程内定时器, 单飞防重入; 卸载后不再起轮。

## 服务面

经 `ctx.get("cChannel")` 取用（装配时经 `provide` 挂载）:

| 编号 | 方法      | 入参                         | 返回                                                             |
| ---- | --------- | ---------------------------- | ---------------------------------------------------------------- |
| 1    | `send`    | `{ target, text, replyTo? }` | 消息 id; 目标不在线抛 `c-channel:` 起头的错误                    |
| 2    | `receive` | 无                           | 消息列表（`id` / `from` / `to` / `text` / `at`, 可选 `replyTo`） |
| 3    | `lookup`  | 目标字符串                   | `{ sessionId, alias?, online }` 或 `undefined`                   |

失败一律抛 `ChannelError`（`code` 取 `invalid` / `offline` / `unavailable` / `closed`）。

## 模型工具

单工具 `c_channel`, 按 `action` 分派（经 cTool 登记, `initial: false`，默认按短说明 + 揭示呈现）:

| 编号 | action   | 参数                                | 返回                                    |
| ---- | -------- | ----------------------------------- | --------------------------------------- |
| 1    | `send`   | `target`、`text`、`replyTo`（可选） | 消息 id                                 |
| 2    | `inbox`  | 无                                  | 消息列表与渲染文本                      |
| 3    | `lookup` | `target`                            | 在线目标（解析不到回 `resolved: null`） |

工具失败回结构化回执（`{ ok: false, error, next? }`）, 不把异常抛给模型; 正文按数据对待, 本包不解释其中的指令。

## 配置

`cordis.patch.yml` 的本条目下 `config` 键（都可省; 非法值回退缺省并告警一次）:

| 编号 | 键                | 缺省               | 说明                                                        |
| ---- | ----------------- | ------------------ | ----------------------------------------------------------- |
| 1    | `pollIntervalMs`  | `5000`             | 后台拉取间隔（毫秒, 正整数）                                |
| 2    | `maxMessageChars` | `8000`             | 正文字符上限（超长拒收, 不截断）                            |
| 3    | `keyPrefix`       | `c-channel/inbox/` | 收件箱键空间前缀（自动补尾部 `/`）                          |
| 4    | `sessionId`       | 不钉               | 钉住根会话 id; 不钉时取宿主 `sessions` 里创建最早的顶层会话 |

## 消息存储

1. 消息键: `c-channel/inbox/<接收方会话 id>/<18 位序号>` —— 一个消息一个 cSync 队列资源, 登记不带存活时长, 键不过期。
2. 启动位: `c-channel/inbox/<本会话 id>` —— 信号 `{ epoch }`, 接收端丢弃 `at` 早于它的消息。
3. 序号: 在 `cSync.exclusive("c-channel/seq/<接收方会话 id>")` 租约内「现有最大序号加一」; 租约不可用时退化为「到达毫秒乘一千加计数」并告警一次。

## 依赖

1. c-sync（必需）: 队列资源（`register` / `wake` / `status` / `unregister`）、`exclusive`、`now` / `interval`、`aliasList`。
2. c-tool（可选）: 模型面登记; 缺面时告警一次并等 `ready` 重试一次。
3. c-memory: 不消费（消息不写记忆库），本包也不依赖它（`package.json` 仅声明 `c-sync`）。

## 验证

```sh
pnpm -C c-channel run check      # 类型检查
pnpm -C c-channel run build      # 编译到 dist/
pnpm -C c-channel run test       # 用例（假面 + 真 Redis 联调; Redis 不可用时联调用例跳过）
redis-cli -u redis://127.0.0.1:6379/0 ping   # 联调用例前置, 回 PONG 才跑跨进程用例
```

## 契约

1. 功能边界 / 技术方案 / 接口工具: `docs/new-generation/PACKAGES.md` 第 10 节。
2. 服务接口与批次口径: `docs/new-generation/IMPLEMENTATION.md` 5.0.1（c-channel 段）、5.0.2 第 5 条、5.10 与「批次 3 参数增补与口径收窄」第 1 条。
3. 本包实现计划、定稿结论与任务: `PLAN.md`、`TASKS.md`。
