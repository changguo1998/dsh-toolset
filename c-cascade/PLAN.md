# c-cascade 实现计划

> 职责: 事件名到宿主通道的映射、文件划分、数据结构、实现步骤、同批接口与桩、风险与降级、验收口径
> 不负责: 服务接口与参数(见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 与 5.5)、逐项验证命令(见 `TASKS.md`)
> 口径: 本包属轻量包, 不另写 `DESIGN.md`; 本阶段只定计划, 实现偏差在实现期回写本文件。

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

## 1. 目标与接口引用

一句话目标: 把宿主散在 context 事件、`session/event` 与 agent / 工具链 waterfall 三处的 18 个事件收敛成一个订阅面, 消费方按事件名登记回调, 不用各自接线。

1. `cCascade.subscribe`: 入参为事件名(第 3 条表内 18 个之一)、类别(notify / hook)、回调与置前(可选); notify 回调收宿主实参原样, hook 回调收宿主实参加 `next`, 返回值原样交回; 返回注销函数(幂等)。〔后续（12-14）：选项增可选 `ctx`，见第 7 节第 9 条〕
2. 本包无模型工具、无库、无宿主包装、无 slash 命令; 不新增接口; 不定义动作语义, 不设消费方白名单(谁订阅什么由消费方决定)。
3. 事件名到宿主通道的结构化清单(宿主实参口径见 `docs/host/DSH-CTX-API.md` 第 1、3、4 节):

| 编号 | 宿主通道                          | 事件名                                                                                                                                                                                                      | 类别   | 宿主实参               |
| ---- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ---------------------- |
| 1    | context 事件                      | `session/created`                                                                                                                                                                                           | notify | `(session)`            |
| 2    | context 事件                      | `session/disposed`                                                                                                                                                                                          | notify | `(session)`            |
| 3    | context 事件 `session/event` 分派 | `turn/start` / `turn/end` / `step/start` / `step/end` / `user/message` / `assistant/message` / `tool/call` / `tool/result` / `compaction/end` / `approval/asked` / `approval/decided` / `developer/message` | notify | `(session, event)`     |
| 4    | waterfall                         | `agent/pre-step`                                                                                                                                                                                            | hook   | `(payload, next)`      |
| 5    | waterfall                         | `approval/request`                                                                                                                                                                                          | hook   | `(request, next)`      |
| 6    | waterfall                         | `tools/pre-execute`                                                                                                                                                                                         | hook   | `(exec, next)`         |
| 7    | waterfall                         | `tools/post-execute`                                                                                                                                                                                        | hook   | `(exec, result, next)` |

4. 第 3 行的 12 个名字在宿主侧不是独立 ctx 事件, 只能经 `session/event` 取到并按 `event.type` 精确匹配分派; 第 1、2 行是两个独立 context 事件; 第 4 至 7 行各对应一个 waterfall 通道。
5. 用例按六族组织: 会话族(`session/created` / `session/disposed` / `user/message` / `assistant/message` / `developer/message`)、回合族(`turn/start` / `turn/end`)、步骤族(`step/start` / `step/end` / `agent/pre-step`)、工具族(`tool/call` / `tool/result` / `tools/pre-execute` / `tools/post-execute`)、审批族(`approval/asked` / `approval/decided` / `approval/request`)、压缩族(`compaction/end`)。
6. hook 的返回值是宿主判定对象而不是载荷改写(`PreStepDecision` / `ApprovalOutcome` / `PreToolDecision` / `PostToolDecision`), 本包只原样交回, 不改判、不改载荷。

## 2. 内部结构

1. `src/types.ts`: 公共类型 `CascadeKind` / `CascadeEventName`(18 个名字的字面量联合) / `CascadeCallback` / `SubscribeOptions` / `CCascade`, 由 `src/index.ts` 转发导出, 消费方只 `import type`。
2. `src/channels.ts`: 第 1 节表的字面量实现 —— 事件名到通道名与分发方式的映射、六族集合、notify / hook 的实参形态; 表外名字与类别不符在注册期拒绝并告警。
3. `src/registry.ts`: 订阅表(事件名 → 按注册序的订阅者数组)与注销; 注销幂等, 表空时摘除对应宿主监听。
4. `src/dispatch.ts`: notify 分派(会话事件按 `event.type` 过滤后原样转发, 不合并、不去重、不改载荷)与 hook 分派(宿主实参原样转发加 `next`, 返回值原样交回)。
5. hook 置前: 每个 hook 通道按「置前组 / 常规组」各注册一个宿主监听, 置前组注册时带 `{ prepend: true }`; 组内按注册序, 组空即摘除该监听, 不留空转监听。
6. 存续: 全部进程内, 不落盘、不缓存事件、不建会话表(会话由实参带出); 宿主监听与订阅表随服务实例销毁一次性摘除。
7. `src/index.ts` 的 `apply` 只做装配: 挂服务面、按需注册通道监听、登记卸载; 骨架的服务面签名保留不变。

## 3. 实现步骤与顺序

1. `src/types.ts` 定稿类型, 把骨架的 `callback(payload, next?)` 收成 notify / hook 两种实参形态, 由 `src/index.ts` 转发导出。
2. `src/channels.ts` 写映射表与六族集合, 提供「事件名加类别 → 通道」查表函数, 表外与类别不符回错误。
3. `src/registry.ts`: 订阅、注销、注册序、组内位次与组空摘除。
4. `src/dispatch.ts`: notify 与 hook 两条分派路径; 会话事件按 `event.type` 匹配, hook 实参原样转发。
5. hook 置前组与常规组的宿主监听注册(置前组带 `{ prepend: true }`)、惰性注册与摘除时机。
6. 异常隔离: notify 订阅者逐个捕获后记日志并继续; hook 订阅者异常按调 `next()` 弃权处理; 服务实例销毁时摘除全部监听。
7. `tests/` 按六族与 hook / 卸载 / 异常三类建用例(见 `TASKS.md`)。
8. 偏差回写本节与第 5 节。

## 4. 同批接口与桩

1. 本批无消费方: 批次 1 六包内无包调用 `cCascade.subscribe`(c-boundary 按 5.3 直连宿主的 `tool/call` 与工具链钩子, 不经本包); 批次 2 起 c-guide / c-push / c-memory / preference-analysis / TUI 才订阅, 故本批只验收订阅面本身。主线已按此修订 `IMPLEMENTATION.md` 5.5 表: 第 8、15、16 行消费方列删去 c-boundary, 第 14 行只留 TUI, 并补了 hook 返回判定对象与 `session/event` 分派口径。
2. 不交桩的理由: 接口已由 `src/index.ts` 骨架定型, 后续消费方只 `import type` 加 `ctx.get("cCascade")`; 本包无跨进程协议、无双实现、无参数待定, 没有需要提前冻结的行为面; 交桩会让消费方在装配期拿到「看似可用」的假面, 反而掩盖未实现。
3. 桩的失败语义(将来若需要): `subscribe` 未实现时抛错, 不返回空注销函数, 避免消费方以为订阅成功。
4. 对后续消费方的约定: 事件名写 5.5 全路径名; notify 回调按第 1 节实参表接收; hook 回调形如「宿主实参加 `next`」(`tools/post-execute` 是两个载荷); 注销函数幂等, 同一次订阅只回调一次; 置前只对 hook 生效, notify 传置前时告警并忽略。

## 5. 风险与降级

1. 边界: 只转交事件, 不做定时调度、频率控制、去重、合并(这些归 c-guide 与 c-push), 不做载荷改写与判定, 不替代 c-boundary 的判别链; 消费方拿到事件后做什么由消费方决定。
2. 宿主契约漂移: 通道名、实参与 waterfall 语义以 `docs/host/DSH-CTX-API.md` 为准, 开工与批次验收各对照一次; 某通道订阅失败只告警一次, 其余通道照常服务。
3. 置前只有组级语义: 本包对每个 hook 通道只注册一至两个宿主监听, 置前能保证「本包置前组先于本包常规组」与「先于第三方不带置前的监听」, 不能保证与第三方带置前的监听逐个排先; 需要逐订阅者严格先后的包应直连宿主。
4. 回调异常: notify 订阅者异常只记日志, 不中断同事件其他订阅者(宿主对 `session/event` 已收敛异常, 本包不依赖该行为); hook 订阅者异常按弃权处理, 由同链其他环节与宿主默认决定结果, 不静默吞掉宿主判定。
5. 已定口径（用户 2026-12-05 裁定）: 表外事件名与类别不符一律在注册期拒绝并告警一次; 理由是不在 5.5 表内无从定宿主通道, 静默不回调比报错更难查, 本包不按名前缀猜通道。

## 6. 验收口径

1. 18 个事件都能订阅: 每个名字经 `subscribe` 注册后能收到同通道的宿主实参, notify 原样、hook 原样加 `next`。
2. notify 原样转发: 12 个会话事件按 `event.type` 精确匹配分派, 不合并、不去重、不改载荷; 同类事件多次到达各回调一次。
3. hook 保留 `next` 与置前: 订阅者可透传或短路 `next()`, 返回值原样交回宿主; 置前组先于常规组收到同一实参。
4. 订阅者卸载后不再回调; 注销函数幂等; 服务实例销毁后宿主监听全部摘除。
5. 回调异常隔离: 同一事件多订阅者时一个抛错不影响其他订阅者, 也不把异常抛回宿主调用方。
6. 消费方与 5.5 表一致(本批为空); 本包不做频率控制、去重、合并; 本包 `check` / `build` / `test` 通过, 清空 `dist` 后按拓扑序构建通过。

本文件在实现期记录偏差; 接口增补同步 `IMPLEMENTATION.md` 5.0 与本节。

## 7. 实现偏差记录(实现期回写)

1. 宿主监听按「通道 + 组」计数, 不按事件计数: 12 个会话事件共用同一个 `session/event` 宿主监听, 故第 2 节第 3 条的「组空摘除」落在通道级 —— 通道内最后一个订阅者注销时才摘监听, 不同事件订阅进出不重复挂监听。
2. hook 支持异步判定: 订阅者返回 Promise 时原样交回宿主(宿主 `waterfall` 可为异步链), 异步异常同样按弃权(转下一环)处理; 第 2 节第 6 条只写了同步异常, 此处补异步一条。
3. notify 订阅者返回 Promise 时不等待: 本包只挂 `catch` 记日志, 避免未处理拒绝掀翻进程, 也不改变宿主对 `session/event` 的派发时序(第 5 节第 1 条的「只转交」口径)。
4. 注册期拒绝与置前忽略的告警按「原因 key」各记一次(`reject:<kind>:<event>` / `prepend:<event>`), 同一原因反复订阅只告警一次, 对应第 5 节第 5 条「告警一次」。
5. 卸载钩子用 `ctx.effect(() => () => 服务实例销毁)`; `ctx.effect` 缺失时只告警一次, 此时宿主 `ctx.on` 的 fiber 作用域仍会摘监听, 但订阅表残留(极简 ctx 才有此情形)。
6. `ChannelSpec` 增设 `argCount`(宿主实参个数, hook 不计 `next`)与 `family` 字段, 只作查表自检与用例断言, 不进公共接口面; `CascadeNext` 类型只文档化 hook 末位 `next`, 回调签名仍为 `(...args: unknown[])`, 不额外冻结各事件实参形状。
7. 第 5 节已定口径的执行结论: 表外事件名与类别不符在注册期抛 `CascadeChannelError` 并告警一次(用例 `c-cascade/tests/channels.test.ts` 覆盖); 置前只对 hook 生效, notify 传置前告警一次并忽略(用例 `c-cascade/tests/hook.test.ts` 覆盖); 本包不做频率控制 / 去重 / 合并。
8. 接口增补: 无。`cCascade.subscribe` 的方法名、参数与返回与 `IMPLEMENTATION.md` 5.0.1 一致, 未新增方法 / 工具 / 命令, 无需同步 `IMPLEMENTATION.md`。
9. 2026-12-14 订阅支持可选调用方 ctx：`subscribe` 选项增 `ctx?`，给了且带 `effect` 时把注销挂到调用方 ctx（随调用方释放自动撤销）；`effect` 抛错只告警一次，注销函数仍可由调用方自行调用（`src/types.ts`、`src/index.ts`；`tests/caller-ctx.test.ts` 4 例）。第 4 节第 4 条只列三个参数，保留作历史；用例后续增至 60。
