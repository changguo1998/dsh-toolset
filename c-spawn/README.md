# @dsh-toolset/c-spawn

## 定位

DSH（DeepSeek Harness）进程内插件：增员 —— 常驻独立进程会话的拉起与退出。拉起 = 经 herdr 开一个 tab 并在其中运行启动命令；就绪以子会话自己经 `cSync.report` 的上报为准（不以进程起来为准）；模型面只给 `coagent`。

不管：任务分派与协作编排（归 c-group）、会话间通信（归 c-channel）、终端操作面（不对模型开放）。

## 服务面

`ctx.get("cSpawn")`：

| 编号 | 方法    | 入参                                         | 返回                                        |
| ---- | ------- | -------------------------------------------- | ------------------------------------------- |
| 1    | `spawn` | `{ cwd?, model?, permission?, prompt? }`     | `{ tabId, pid? }`：立即回执，就绪在后台确认 |
| 2    | `kill`  | `{ sessionId?, alias?, tabId? }`（至少一个） | 无：关 tab、清本进程登记、撤销 cSync 别名   |

`spawn` 的失败分两种结局：通道失败（herdr 不可解析、socket 不在、`tab create` / `pane run` / `send-text` 报错）即抛以 `c-spawn:` 起头的错误；已开 tab 但未上报就绪**不抛错**，记录转 `unclaimed` 并留原因。

## 模型面工具

`coagent`，经 `ctx.get("cTool")` 的 `register` 登记（只声明结构类型，不 import c-tool）：

1. `spawn`：`prompt` / `cwd` / `model` / `permission`，回 tab id 与可选 pid。
2. `list`：无参，读本进程记录（状态 / 会话 / 别名 / pid / 原因）；通道不可用时仍可用。
3. `kill`：`sessionId` / `alias` / `tabId` 至少一个。

记录状态：`starting`（拉起中）、`ready`（已上报就绪）、`unclaimed`（超时未上报）、`closed`（已退出，随即移出）。

## 配置

profile 的 `cordis.patch.yml` 在本条目 `c-spawn` 下追加 `config`，十一项键与缺省值见 `src/config.ts`：

1. `herdrBinPath`：herdr CLI 路径；缺省 `HERDR_BIN_PATH`，再缺省在 `PATH` 找 `herdr`。
2. `herdrSocketPath`：herdr unix socket；缺省 `HERDR_SOCKET_PATH`，再缺省 `$XDG_CONFIG_HOME/herdr/herdr.sock`，再缺省 `~/.config/herdr/herdr.sock`。
3. `launchCommand`：tab 内启动命令；缺省 `dsh`（允许自带参数，如 `dsh --profile fff`）。
4. `createTimeoutMs` / `closeTimeoutMs` / `socketTimeoutMs` / `readyTimeoutMs` / `pollIntervalMs` / `maxLive`：缺省 5000 / 3000 / 500 / 120000 / 500 / 4。
5. `promptReadyPattern` / `promptReadyTimeoutMs`：投递首条指令前等 pane 屏上出现这段字面量（缺省 `Type a message`，即本仓 TUI 输入区占位）与超时（缺省 20000）；等不到也照投并告警一次。

启动命令会自动透传父进程的 `DSH_HOME`（`env DSH_HOME=… <launchCommand>`）：herdr pane 继承的是 herdr 服务进程的 env，不带的话子会话会去 `~/.dsh` 找 profile；值含空白或 shell 元字符时跳过并告警。

首条指令的投递时序：`pane run` → `pane wait-output` 等就绪标记 → `pane send-text` + `pane send-keys enter`。早发的回车会在 TUI 起来前丢掉，指令就只剩在输入区里没提交。

另从 herdr 握手期注入的 `HERDR_WORKSPACE_ID` 取 `tab create --workspace`；取不到即省略该参数（由 herdr 用默认 workspace）。

## 测试

```sh
cd c-spawn && npm run check && npm run build && npm test
```

用例分假通道（herdr Runner / socket Connector / cSync 面全部注入）与真会话两组；真会话用例前置 `test -S "${HERDR_SOCKET_PATH:-$HOME/.config/herdr/herdr.sock}"`，不满足时跳过并打印 `herdr-channel-missing`。真会话用例起真 tab 并跑一次 `dsh`，断言 read 通道可读、`kill` 关 tab 后登记读不到，收尾即关。

## 边界与降级

1. fail-closed：herdr 不可解析或 socket 不在时 `spawn` / `kill` 一律回明确失败，不退化为宿主进程内 `subagent`。
2. 就绪超时不抛错：记录转 `unclaimed`，原因里附屏尾诊断（屏内容只作诊断，不参与判定）。
3. 登记只在进程内 `Map`，不落盘；别名与在线状态以 cSync 为准（本包只读）。
4. `kill` 顺序：先关 tab 再清登记；`cSync.aliasClear` 失败只告警（`session` 登记 60 秒存活期后自动下线）。
5. 进程重启后残留 tab 无法自动回收：按 label 前缀 `c-spawn/` 识别，由用户手工关闭。
6. 启动参数值走受控字符集 `^[A-Za-z0-9._:/-]{1,64}$`；首条指令不进 argv，经 `pane send-text` 加 `send-keys enter` 投递。
7. 读通道（`pane.read`，socket 单请求）只用于诊断，不参与就绪判定。

## 文档

1. `PLAN.md`：目标、内部结构、实现步骤、同批接口与桩、风险与降级、验收口径、实现偏差记录。
2. `TASKS.md`：可机械验收的任务清单、验证命令与执行结论。
