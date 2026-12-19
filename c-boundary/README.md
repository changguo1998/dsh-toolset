# @dsh-toolset/c-boundary

## 定位

DSH（DeepSeek Harness）进程内插件：边界。订阅宿主 `tool/call` 会话事件与工具执行链三个步骤（执行前 / 审批时 / 执行后），按 `callId` 与 agent 把一次工具调用聚合成一份上下文，到时机整份交给注册者，再按时机把判定转交宿主相应通道。

本包只提供判别链与观察者框架，不定义规则：静态名单归 c-constrain，阶段门禁归 c-flow，工具未揭示归 c-tool。各包自带规则，经 `register` 接入。

## 能力

1. 三时机判别链：执行前拦截与送审、审批时裁定、执行后拦下。
2. 观察者：同一时机先于判别链拿到同一份上下文，只观察、不参与判定。
3. 上下文聚合：工具名、原始参数、摘要、收到 `tool/call` 的时刻、回合 / step、agent 与会话 id；审批时附审批请求，执行后附执行结果；审批请求不带参数时从这份上下文回查。
4. 顺序：判别者按预留位次表（c-tool → c-constrain → c-run → c-flow）加注册序执行，表外排末位；观察者不计入判别顺序。
5. 存续：全部进程内，不落盘；会话内表按 TTL 与 LRU 清理，待审批条目在审批结束前固定不清理；注册随 ctx 释放。

## 服务面

`ctx.get("cBoundary")`，两个方法：

1. `register({ id, use?, stage, callback })`：登记判别者或观察者，返回注销函数。`use` 缺省 `judge`；`stage` 为 `pre-execute` / `approval` / `post-execute`。
2. `list()`：单列表，每项含 `id` / `owner` / `use` / `stage` / `order`；观察者 `order` 为 `null`。某个宿主观测面订阅失败时，列表末尾追加 `{ kind: "face-unavailable", face, stage?, reason }` 报告项。

判别者回调返回 `{ verdict, reason? }`（`allow` / `deny` / `review`），弃权返回 `undefined`；观察者回调返回值被忽略。回调可返回 Promise。

## 注册约定

1. 判别 id 写成 `<包名>:<用途>`，注册者取 `:` 之前部分；无冒号时与 id 同值。
2. 执行前只允许判别链末位（现为 c-flow）返回 `review`；非末位返回送审按拦处理并告警一次。新增需要送审的判别者必须排到末位，不得在送审之后追加硬拦。
3. 判空与纯净判定：判别者回 `allow` 只表示不否决，全部无拦才放行。

## 时机与返回词

| 时机   | 拦           | 送审                       | 放                         |
| ------ | ------------ | -------------------------- | -------------------------- |
| 执行前 | 拒绝该调用   | 交宿主审批（仅末位判别者） | 不否决，全放才放行         |
| 审批时 | 任一拦即拒绝 | 不否决                     | 不否决，全无拦交下一应答者 |
| 执行后 | 拦下结果     | 按拦下处理并告警一次       | 不短路，全放才接受         |

> 宿主口径（dsh `0.3.0-rc.4` 与 `0.2.2-rc.5` 一致）：执行前拦下映射为 `{ kind: "deny", reason }`（`PreToolDecision`）；执行后拦下映射为 `{ kind: "block", feedback: [{ type: "text", text: reason }] }`（`PostToolDecision`），宿主据此把结果改判为 `isError`，`content` 为 feedback 文本块、`error.message` 取该文本。

## 审批取消

审批请求的 `signal` 已中断时直接按取消返回，不再调用观察者、判别者或 `next()`；判定前后各检查一次。

## 配置

本包无配置键（TTL 与上限为内部常量，见 `c-boundary/DESIGN.md` 2.4）。

## 测试

```sh
cd c-boundary && npm run check   # 类型检查
cd c-boundary && npm run build   # 编译到 dist/
cd c-boundary && npm test        # 用例（假 ctx 单测 + 真宿主集成用例）
```

`tests/host-integration.test.ts` 经仓库根 devDep `@deepseek-ai/dsh` 的 `profile-boot` 起临时 `DSH_HOME` 真宿主（只挂 `dsh-base` 与本包），真实执行探针工具并断言 post-execute block 生效；须先 `npm run build` 使 `dist` 就位，缺 `dist` 或宿主起不来时该用例判 skip 并打印原因。

## 边界

1. 不定义规则、不读规则配置、不包装宿主工具、不新增模型工具与 slash 命令。
2. 钩子订阅失败按 fail-open 处理：只告警一次，服务面仍可用，`list()` 报告该面不可用。
3. 判别者回调异常按弃权处理，观察者异常只记日志，都不拦死工具。

## 文档

1. [DESIGN.md](DESIGN.md)：上下文聚合状态机与三时机判定链的时序契约。
2. [PLAN.md](PLAN.md)：目标、内部结构、实现步骤、风险与降级、验收口径、实现偏差记录。
3. [TASKS.md](TASKS.md)：可机械验收的任务清单与验证命令。
4. 批次接口清单：[docs/new-generation/IMPLEMENTATION.md](../docs/new-generation/IMPLEMENTATION.md) 5.0.1 与 5.3。
