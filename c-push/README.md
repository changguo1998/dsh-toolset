# @dsh-toolset/c-push

## 定位

DSH（DeepSeek Harness）进程内插件：推进心跳 —— 只负责不让会话停下来。回合末与心跳两个触发时机都由推进模式同时开关：`automatic` 时都开，`paused` 时都关；心跳间隔由配置 `heartbeatIntervalMs`（缺省 10 秒）或 `/heartbeat <秒>` 设定。注入走宿主 agent 的 `followup`，直到上层调 `pause`。

本包不管任务状态：不判断任务是否全部完成、不生成任务内容、不做验收（这些归 c-flow）；不自行收敛，不做多 agent 分派；不承担「定时提醒」（另立条目）。注入正文可被登记方覆盖，见下文口径。

## 安装与装配

1. 依赖 `@dsh-toolset/c-sync`（读钟与心跳排期）与 `@dsh-toolset/c-cascade`（回合事件），均为软依赖：缺面时只失去对应能力并告警一次。
2. 经 bundle 条目 `c-push` 装配（`cordis.patch.yml`），服务面名 `cPush`；`apply(ctx, config)` 返回幂等卸载函数，同时登记到 `ctx.effect`。
3. 配置：`judgeTimeoutMs`（单次判定回调超时，缺省 5000 毫秒）与 `heartbeatIntervalMs`（心跳缺省间隔，缺省 10000 毫秒 = 10 秒；非法值告警一次回退缺省）。

## 服务面（`ctx.get("cPush")`）

| 编号 | 方法                               | 说明                                                                                                                                                           |
| ---- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `register(judge)`                  | 可选：登记自定义注入正文，返回幂等注销函数；回调签名 `(trigger, sessionId) => { inject, text? }`，`trigger` 为 `turn-end` / `heartbeat`，可返回 Promise        |
| 2    | `registerTurnEndGate(gate)`        | 可选：登记回合末前置门闸，返回幂等注销函数；回合末注入前按注册序 `await`，用于等上层（如 c-flow）本轮验收 / 推进结算，结束后再复查模式决定是否注入             |
| 3    | `advance()`                        | 开启自动推进（幂等）；同时开启回合末与心跳触发，按当前心跳间隔排期                                                                                             |
| 4    | `pause()`                          | 暂停自动推进并撤销心跳定时句柄（幂等）；同时停止回合末与心跳触发                                                                                               |
| 5    | `setHeartbeatInterval(intervalMs)` | 设置心跳间隔（毫秒，至少 1）；只改间隔、不改推进模式：自动推进态立即按新间隔重排，暂停态只记录、恢复后生效；非法值抛 `TypeError` 且不改状态；返回 `PushStatus` |
| 6    | `status()`                         | 只读快照 `{ mode, heartbeatIntervalMs }`（当前 `paused` / `automatic` 与生效的心跳间隔），不改状态；TUI 标题栏靶子与命令回执等只读展示用                       |

口径：

1. 只管理根会话：推进状态只有一份（根会话那份），子代理与 `origin: "side"` 会话不推进（`origin: "rewind"` 按普通会话）；各方法都不收会话 id。
2. 两个触发时机：回合末（`turn/end`）与心跳（按间隔定时）。二者只由推进模式同时开关：`automatic` 时都开，`paused` 时都关；不提供单独启停心跳的开关。心跳间隔默认 10 秒，可由配置 `heartbeatIntervalMs` 或 `/heartbeat <秒>` 覆盖；首次心跳在一个间隔之后。
3. 判定回调按注册序逐个 `await` 保序；单次超过 5 秒跳过并告警一次；抛错捕获后继续问下一个；首个「要注入且正文非空」的结果即止；无人给出正文时注入默认推进消息「继续当前任务：查询并完成正在进行的任务」；无任务树时照常触发并注入。
4. 回调给 `inject: true` 但正文为空时跳过这次注入并告警一次，不替上层编文案，也不改投默认推进消息。
5. 会话处于活跃（回合进行中）时心跳触发不生效，只由回合结束触发；活跃标志由本包订阅 `turn/start` 与 `turn/end` 维护。
6. 同一会话正在判定时，后到的触发直接跳过；两个触发时机不设抑制窗、不按回合号去重。
7. 注入只经宿主 agent 的 `followup`，不经 c-guide、不写保持位、不加工标点与前后缀；任务内容不在这里（归 c-flow 经 c-guide 与 c-memory 投递）。交给 `followup` 是结构型用户消息（唯一 `id`、`role: "user"`、`text` 块、`source.kind = "c-push"`），不是纯字符串——纯字符串会让回合首步抛 `reading 'kind'`，并把会话日志写成不合 v4 格式的记录，此后整份会话无法加载（2026-12-12 真机事故）。
8. 回合末续推时机：回合末周期先等上层门闸（`registerTurnEndGate`；c-flow 用它等本轮验收 / 推进结算），再复查模式——等待期间 `pause`（如 c-flow 判定整树完成 / blocked / failed）则本次跳过，不再推收尾回合；门闸全过且仍为自动推进时才跑判定链，判定出正文后先等宿主 agent 空闲（`Agent.whenIdle()`；缺面或等待失败退回一拍宏任务），等空闲后再次复查模式，暂停同样跳过，最后 `followup`；等待空闲是为避开宿主 `turn/end` 后同步判 inbox / `kick` 转 idle 的收尾竞态。心跳触发不等待门闸与空闲。
9. 结束原因与续推：`completed`、`max-tokens` 与网络连接类 `error`（`TRANSPORT` / `TIMEOUT` / `STREAM_CLOSED` / `SERVER` / `RATE_LIMIT` / `EMPTY_RESPONSE` / `MALFORMED_RESPONSE`、`HTTP_408` / `429` / `5xx`）续推（网络类告警一次）；`aborted`（人工打断/取消）、`blocked`、其余 `error`（如 `AUTH` / `QUOTA` / `CONTEXT_WINDOW_EXCEEDED` / `UNKNOWN`）、`interrupted` / `forked` 跳过并告警一次；载荷缺 `reason` 时沿用旧口径续推。
10. 停住口径：c-flow 在整树完成、节点 blocked / failed、人工或模型暂停时调 `pause`，本包按暂停态不续推；进程重启后默认 `paused`，需 `/push on` 开启。
11. 回合末门闸按注册序逐个 `await`；单个抛错告警一次后继续下一道。门闸在模式闸与重入闸之后、判定链之前执行；心跳触发不等待门闸。

## 命令

经 `ctx.get("cCommand")` 登记两个 slash 命令（`push` 与 `heartbeat`），作用范围均为根会话；命令面缺面时告警一次并在宿主 `ready` 后重试一次。

1. `push on` / `push off`：分别等价 `cPush.advance()` / `cPush.pause()`，回执写明作用范围。`off` 暂停并撤销心跳定时但保留已设心跳间隔；`on` 开启自动推进，按当前心跳间隔（缺省或 `/heartbeat` 覆盖）开始计时。
2. `heartbeat <秒>`：只设置心跳间隔（正数秒，必填，允许小数秒，换算后至少 1 毫秒）；不改变当前推进模式——自动推进态立即按新间隔重排心跳，暂停态只记录间隔、`/push on` 后开始计时；重复执行覆盖旧间隔；不提供 `on` / `off` 子命令，也不提供清除间隔的 `off`（重启回配置缺省）。
3. 非法秒数（缺省、0、负数、非数字或换算不足 1 毫秒）回错误回执并给出示例 `/heartbeat 10`，不改已有间隔与排期。

示例：

```text
/heartbeat 30       # 把心跳间隔改为 30 秒（不改变推进模式）
/push on            # 开启自动推进：回合末与心跳同时开，心跳按当前间隔触发
/push off           # 暂停自动推进：回合末与心跳同时停，保留已设心跳间隔
```

## 目录结构

| 编号 | 路径                    | 内容                                                                                  |
| ---- | ----------------------- | ------------------------------------------------------------------------------------- |
| 1    | `c-push/src/types.ts`   | 公共类型面（`CPush` / `PushJudge` / `TurnEndGate` / `PushStatus` / `PushTrigger` 等） |
| 2    | `c-push/src/state.ts`   | 两态状态机、心跳间隔与唯一一份推进状态                                                |
| 3    | `c-push/src/judge.ts`   | 判定登记表与判定链（保序、超时、异常、空正文）                                        |
| 4    | `c-push/src/gate.ts`    | 回合末门闸登记表与按注册序等待                                                        |
| 5    | `c-push/src/cycle.ts`   | 一次推进周期：模式 / 活跃 / 重入 / 回合末门闸加判定与注入                             |
| 6    | `c-push/src/session.ts` | 会话面结构读取与根会话判定                                                            |
| 7    | `c-push/src/active.ts`  | 活跃标志（订阅 `turn/start` 与 `turn/end`）                                           |
| 8    | `c-push/src/turn.ts`    | 回合末触发（订阅 `turn/end`，微任务延后交周期）                                       |
| 9    | `c-push/src/timer.ts`   | 心跳间隔校验、定时排期与撤销                                                          |
| 10   | `c-push/src/inject.ts`  | 注入通道（agent 三级解析、回合末等 `whenIdle` 与 `followup`）                         |
| 11   | `c-push/src/command.ts` | `push` 与 `heartbeat` 命令声明与登记                                                  |
| 12   | `c-push/src/ctx.ts`     | ctx 面读取工具（`readService` / 告警出口 / 卸载登记）                                 |
| 13   | `c-push/src/log.ts`     | 告警出口与按原因去重                                                                  |
| 14   | `c-push/src/index.ts`   | 入口 `name` / `provide` / `apply` 与装配、卸载                                        |
| 15   | `c-push/tests/`         | 用例（假 ctx / 假 cCascade / `ManualClock` 拨钟，不需 Redis）                         |

## 快速上手

```sh
pnpm -C c-push run check   # 类型检查
pnpm -C c-push run build   # 编译到 dist/
pnpm -C c-push run test    # 运行用例（node:test，输出须含 fail 0）
```

用法示例（上层包视角）：

```ts
const push = ctx.get("cPush");
const off = push.register((trigger, sessionId) => {
  if (trigger === "turn-end") return { inject: true, text: "继续下一个阶段" };
  return { inject: false };
});
push.setHeartbeatInterval(30_000); // 可选：覆盖配置缺省心跳间隔
push.advance(); // 开：回合末与心跳同时开
// 完工审查通过后 push.pause()，并调 off() 注销判定回调；心跳同时停止
```

## 契约

1. 功能边界 / 技术方案 / 接口工具：`docs/new-generation/PACKAGES.md` 第 13 节。
2. 服务接口与批次口径：`docs/new-generation/IMPLEMENTATION.md` 5.0.1、5.0.3 与 5.13。
3. 本包实现计划、定稿口径与偏差记录：`c-push/PLAN.md`；逐项任务与执行结论：`c-push/TASKS.md`。
