# @dsh-toolset/c-constrain

## 定位

DSH（DeepSeek Harness）进程内插件：约束。收上层登记的「工具名单 + 固定提示」静态规则, 汇总成一张进程内规则表, 在 cBoundary 的「工具执行前」判别里按名单判定, 命中即拦并把固定提示回给模型。

本包只承接能表达成「工具名单 + 提示」的静态规则: 不读阶段、命令、参数或会话上下文。需要按阶段 / 参数 / 会话判定的规则由所属包直连 cBoundary。

## 能力

1. 静态拦截: 登记的工具名在每次调用前被拦下, 提示原样回给模型; 即使该工具已被揭示也照拦。
2. 名单归一并登记: 单名与名单同义, 逐项去首尾空白、去重保序; 空名单、空白项、非字符串项与非空提示校验不过一律抛 `TypeError`, 不写规则表。
3. 匹配口径: 按去首尾空白后精确匹配, 不折叠大小写、不做别名; 名单项含大写字母时登记期告警一次。
4. 多处登记同一工具: 都拦, 提示按登记顺序拼接（先登记者在前, 分隔符取换行）。
5. 只读视图: `list()` 列出已登记的工具名单与固定提示; 不记来源字段。
6. 生命周期: 登记随调用方 ctx 释放（注销函数幂等）; 本包卸载后规则表清空、判别摘除; 命中不写日志。

## 服务面

`ctx.get("cConstrain")`, 两个方法:

1. `register({ tools, message })`: 登记静态约束, 返回幂等注销函数。`tools` 为单个工具名或工具名数组, `message` 为拦截时回给模型的固定提示。
2. `list()`: 只读返回规则视图, 每项 `{ tools, message }`, 按登记顺序排列。

登记示例:

```ts
const cConstrain = ctx.get("cConstrain");
const off = cConstrain.register({
  tools: ["bash", "spawn"],
  message: "禁止直接执行: 请改用 c_run.exec",
});
// 调用方 ctx 释放时:
off();
```

## 判别接线

1. 本包向 cBoundary 注册执行前判别者, 判别 id 为 `c-constrain:tool-list`, 用途 `judge`, 时机 `pre-execute`。
2. 判别链位次固定第 2 位: c-tool（未揭示） → c-constrain（静态名单） → c-run（解释器直调） → c-flow（阶段门禁）。同一工具既未揭示又在名单内时先由 c-tool 拦, 模型看到的是「未揭示」提示。
3. 本包只回「拦」, 从不回「送审」, 因此不受「执行前送审仅末位可用」的约束。

## 装配与失败语义

1. `apply(ctx)`: 挂服务面 `cConstrain`（cordis `provide` 优先, 极简 ctx 退回属性挂载并告警）、接线判别、返回幂等卸载函数。
2. cBoundary 判别面不可用（取不到服务面或判别注册抛错）时服务面照挂, 但 `register` 一律抛 `c-constrain: cBoundary 判别面不可用, 静态约束无法登记`（fail-closed, 不静默登记一张永不生效的规则）; 装配期告警一次。
3. 本包卸载后再调 `register` 抛同一个错误; `list()` 始终可调用。
4. ctx 不合法时只向 stderr 告警, 返回空卸载函数。

## 配置

本包无配置键。

## 测试

```sh
cd c-constrain && pnpm run check   # 类型检查
cd c-constrain && pnpm run test    # 用例（假 ctx 与真 cBoundary 注册表驱动, 不起宿主进程）
cd c-constrain && pnpm run build   # 编译到 dist/
```

用例覆盖: 名单归一与非法入参、规则表分桶与索引、判别回调拦与放行、多包同工具的提示拼接、`list()` 返回、cBoundary 缺面时 `register` 抛错、注销与 ctx 释放、卸载幂等; `tests/integration.test.ts` 用真 `BoundaryRegistry` 与 `runPreExecuteChain` 验证与 c-tool 判别的叠加顺序。

## 边界

1. 不定义需要阶段 / 命令 / 参数 / 会话上下文的规则; 不决定拦哪些工具、回什么提示（归登记方）; 不改系统提示。
2. 不订阅宿主钩子（钩子链由 c-boundary 统一持有）、不包装宿主工具、无模型工具 / 库 / slash 命令。
3. 登记方漏调注销函数时规则留到本包卸载（进程级残留）, 本包不主动探测调用方, 也不设 TTL。

## 文档

1. [PLAN.md](PLAN.md)：目标、内部结构、实现步骤、风险与降级、验收口径、定稿结论与实现偏差。
2. [TASKS.md](TASKS.md)：可机械验收的任务清单与验证命令。
3. 批次接口清单：[docs/new-generation/IMPLEMENTATION.md](../docs/new-generation/IMPLEMENTATION.md) 5.0.1 与 5.12; 功能边界见 `docs/new-generation/PACKAGES.md` 第 12 节。
