# @dsh-toolset/c-cascade

## 定位

DSH（DeepSeek Harness）进程内插件：事件订阅 —— 通知类（notify）与钩子类（hook）的统一订阅面，覆盖会话 / 回合 / 步骤 / 工具 / 审批 / 压缩。把宿主散在 context 事件、`session/event` 与 agent / 工具链 waterfall 三处的 18 个事件收敛成一处，消费方按事件名登记回调，不用各自接线。

只转交事件：不做定时调度、频率控制、去重、合并，不改载荷、不改判定。这些归负责注入的包（c-guide）与判别链（c-boundary）。

## 服务面

`ctx.get("cCascade")`，唯一方法 `subscribe`：

1. 事件名：18 个表内事件之一（见下表）。
2. 类别：`notify` 或 `hook`，须与该事件在表内的类别一致。
3. 回调：notify 收宿主实参原样（`(session)` 或 `(session, event)`）；hook 收宿主实参加末位 `next`，返回值即宿主判定对象。
4. 选项（可选）：`prepend` 仅 hook 生效，对应宿主 `prepend`，notify 传置前会告警一次并忽略；`ctx` 传入调用方 ctx 时把注销函数挂到其 `ctx.effect` 上、随调用方释放自动注销（`effect` 抛错只告警一次，注销函数仍可由调用方自行调用）。
5. 返回：注销函数（幂等）。

表外事件名与类别不符在注册期拒绝（抛错）并告警一次 —— 本包不按名前缀猜通道。

## 事件表

| 编号 | 事件                 | 类别   | 宿主通道                     | 宿主实参               |
| ---- | -------------------- | ------ | ---------------------------- | ---------------------- |
| 1    | `session/created`    | notify | context 事件                 | `(session)`            |
| 2    | `session/disposed`   | notify | context 事件                 | `(session)`            |
| 3    | `turn/start`         | notify | `session/event` 按 type 分派 | `(session, event)`     |
| 4    | `turn/end`           | notify | 同上                         | `(session, event)`     |
| 5    | `step/start`         | notify | 同上                         | `(session, event)`     |
| 6    | `step/end`           | notify | 同上                         | `(session, event)`     |
| 7    | `user/message`       | notify | 同上                         | `(session, event)`     |
| 8    | `assistant/message`  | notify | 同上                         | `(session, event)`     |
| 9    | `developer/message`  | notify | 同上                         | `(session, event)`     |
| 10   | `tool/call`          | notify | 同上                         | `(session, event)`     |
| 11   | `tool/result`        | notify | 同上                         | `(session, event)`     |
| 12   | `compaction/end`     | notify | 同上                         | `(session, event)`     |
| 13   | `approval/asked`     | notify | 同上                         | `(session, event)`     |
| 14   | `approval/decided`   | notify | 同上                         | `(session, event)`     |
| 15   | `agent/pre-step`     | hook   | waterfall                    | `(payload, next)`      |
| 16   | `approval/request`   | hook   | waterfall                    | `(request, next)`      |
| 17   | `tools/pre-execute`  | hook   | waterfall                    | `(exec, next)`         |
| 18   | `tools/post-execute` | hook   | waterfall                    | `(exec, result, next)` |

## 使用示例

```ts
const cascade = ctx.get("cCascade");
const off = cascade.subscribe("user/message", "notify", (session, event) => {
  // notify：宿主实参原样，返回值忽略
});
const offHook = cascade.subscribe(
  "tools/pre-execute",
  "hook",
  async (exec, next) => (await check(exec)) ?? next(),
  { prepend: true },
);
off();
offHook();
```

## 配置

本包无配置键。

## 测试与边界

1. `cd c-cascade && npm run check` / `npm test` / `npm run build`；用例以假 ctx 直调宿主通道，不起宿主进程，六个事件族各有用例。
2. 置前只有组级语义：保证本包置前组先于本包常规组与第三方不带置前的监听，不保证与第三方带置前的监听逐个排先；需要逐订阅者严格先后的包应直连宿主。
3. 回调异常隔离：notify 订阅者异常只记日志后继续；hook 订阅者异常按弃权处理（转下一环），不静默吞掉宿主判定。
4. 某通道订阅失败只告警一次，其余通道照常服务；服务实例销毁时摘除全部宿主监听与订阅表。
5. 无模型工具、无库、无宿主包装、无 slash 命令；订阅随插件实例释放，传了 `ctx` 时也随调用方 ctx 释放。

## 文档

1. `PLAN.md`：目标、内部结构、实现步骤、同批接口与桩、风险与降级、验收口径（文末附实现偏差记录）。
2. `TASKS.md`：可机械验收的任务清单、验证命令与执行结论。
