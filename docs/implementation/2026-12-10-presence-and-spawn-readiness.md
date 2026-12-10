# 跨会话三缺口修复：在场登记 / 首条指令时序 / DSH_HOME 透传（2026-12-10）

> 接取条目：**跨会话三缺口：缺会话登记发布者 / 首条指令回车丢失 / DSH_HOME 未透传**
> 状态：实现完成，待提交
> 层：项目级（`c-sync` 与 `c-spawn` 两个包）

## 1. 现象（真机，profile `new-gen-batch7`）

`coagent spawn` 起子会话后：

1. `coagent list` 恒为 `state: starting` → 超时转 `unclaimed`，`reason: 就绪超时（120s 内 cSync 的会话登记里没出现新会话）`；拿不到 `sessionId`，`c_channel send` 与 `c_group` 成员动作都没有目标。
2. 子会话输入区停着首条指令（`> 只回复：子会话就绪`）未提交，手动回车才起回合。
3. 子 tab 里 `dsh` 报 `profile "new-gen-batch7" does not exist`。

## 2. 根因

| 编号 | 位置                               | 根因                                                                                                                                                                                                                                                                                                                    |
| ---- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `c-sync`（无实现）                 | 就绪判定与服务发现都读 `cSync.status({ kind: "session" })` 的新会话差集（`c-spawn/src/ready.ts:4`），而新代唯一写 `kind: "session"` 资源的是 `c-sync/src/alias.ts:137`（`aliasSet` 顺带登记）——**没有组件在会话起来时登记本会话**。旧代对应能力在 `session-channel` 的 `#announce` → `announcePresence`，拆包时没搬过来 |
| 2    | `c-spawn/src/herdr.ts:450`（改前） | `pane run` 之后立即 `send-text` + `send-keys enter`：TUI 还没起来，回车被丢，文本晚到落在输入区                                                                                                                                                                                                                         |
| 3    | `c-spawn/src/launch.ts`            | 缺省 `launchCommand` 是裸 `dsh`，而 herdr pane 继承的是 **herdr 服务进程**的 env，不带父进程 `DSH_HOME`，子会话去 `~/.dsh` 找 profile                                                                                                                                                                                   |

## 3. 计划改动文件清单

- `c-sync/src/presence.ts`（新）：会话在场登记发布者。
- `c-sync/src/config.ts`：新增 `presenceTtlMs`（缺省 60000）与 `DEFAULT_PRESENCE_TTL_MS`。
- `c-sync/src/index.ts`：`apply` 里装在场登记并挂 `ctx.effect`。
- `c-spawn/src/herdr.ts`：新增 `waitPaneText`（`pane wait-output`），`sendPrompt` 上方注释改为「先等就绪标记」。
- `c-spawn/src/service.ts`：投递首条指令前等就绪标记，超时告警一次；`#env` 透传面。
- `c-spawn/src/launch.ts`：`buildEnvPrefix` / `isShellSafeValue` / `FORWARDED_ENV_KEYS`，`planLaunch` 接受 `env` 与 `warn`。
- `c-spawn/src/config.ts`：新增 `promptReadyPattern`（缺省 `Type a message`）与 `promptReadyTimeoutMs`（缺省 20000）。
- 用例：`c-sync/tests/presence.test.ts`（新，7 例）、`c-spawn/tests/service.test.ts`（4 例：等待顺序 / 超时告警 / 透传 / 含空白跳过）、`c-sync/tests/keys.test.ts`、`c-spawn/tests/config.test.ts` 的配置断言同步。
- 文档：`c-sync/README.md`（配置表 + 在场登记一节）、`c-spawn/README.md`（新配置项与投递时序）。

## 4. 实现记录

- 在场登记：`installPresence({ ctx, service, warn, ttlMs })` 订阅宿主 `session/event` 取会话 id（`sessionIdOf` 认 `{ id }` 与裸字符串），随即 `register({ kind: "session", key: sessionId, owner: sessionId, ttlMs })`；`timers.interval(ttl/3)` 续期（续期 = 撤旧登记 + 换新 TTL 的登记）；`session/disposed` 与卸载都撤销；登记/撤销失败只告警一次。
- 首条指令时序：`spawn` 在 `runPane` 之后先 `waitPaneText(paneId, promptReadyPattern, promptReadyTimeoutMs)`，等不到也照投并在告警里给出「可能停在输入区」的说明与调大的旋钮。
- `DSH_HOME` 透传：白名单只 `DSH_HOME`；值必须匹配 `^[A-Za-z0-9._:/-]+$` 才拼 `env KEY=VALUE ` 前缀，含空白/元字符则跳过并告警（不猜转义）。

## 5. 测试与证据

### 5.1 机械验收

| 命令                                               | 结果           |
| -------------------------------------------------- | -------------- |
| `pnpm -C c-sync run check` / `run test`            | ✓ 66 例全绿    |
| `pnpm -C c-spawn run check` / `run test`           | ✓ 98 例全绿    |
| `pnpm run check` / `build` / `test` / `check:docs` | 见收尾复跑记录 |

新增用例：`c-sync/tests/presence.test.ts` 7 例（id 归一、事件即登记、TTL/3 续期、会话切换、释放与卸载幂等、登记失败只告警一次）；`c-spawn/tests/service.test.ts` 4 例（`waitPaneText` 在 `sendPrompt` 之前、超时照投并告警、`DSH_HOME` 透传、含空白跳过）。

### 5.2 真机验收（同一 profile + 模型覆盖层）

| 编号 | 动作                            | 原始回执要点                                                                                                               |
| ---- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 1    | `coagent spawn`                 | `{"ok":true,"action":"spawn","tabId":"w18K:t8","pid":411455,…}`                                                            |
| 2    | `coagent list`                  | `{"state":"ready","sessionId":"tui-mxh5s2zu-17m13dvj","alias":"tui-mxh5s2zu-17m13dvj"}`（修前是 `starting` → `unclaimed`） |
| 3    | 子会话首条指令                  | 未手动回车即自行起回合并回「子会话就绪」（修前停在输入区）                                                                 |
| 4    | `c_channel send`                | `{"ok":true,"action":"send","messageId":"mxh5toik-1-cfe6bc",…}`                                                            |
| 5    | `c_group create` / `add-member` | `{"memberCount":1,"members":[{"sessionId":"tui-mxh5s2zu-17m13dvj",…}]}`                                                    |
| 6    | `c_group settle`                | `{"result":{"members":[{"sessionId":"…","online":true,"instructions":0,"replies":0}]}}`（`online:true` 由在场登记支撑）    |
| 7    | 子 tab 启动                     | 未再出现 `profile … does not exist`（`DSH_HOME` 由 c-spawn 透传）                                                          |

## 6. 遗留

1. `c_channel` 的 `send` 只验到投递回执，未验对端消费（子会话未在同一轮里读收件箱）。
2. `c_group` 的 `connect` / `instruct` / `broadcast` 与 `c_channel` 的 `lookup` 本轮未逐条验。
3. 在场登记 TTL 缺省 60s：进程被硬杀后最多挂 60s 才下线（可配 `presenceTtlMs`）。
