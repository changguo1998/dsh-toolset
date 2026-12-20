# c-tool 实现计划

> 职责: 单包文件划分、数据结构、实现步骤、同批接口与桩、风险与降级、验收口径
> 不负责: 接口与参数(见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 的 c-tool 段、5.0.2 第 3 条与 5.4)、逐项验证命令(见 `TASKS.md`)
> 口径: 本包属重包, `DESIGN.md` 在实现期另写, 承载 catalog 字段结构、影子注册时序与冻结时序; 本阶段只定计划。

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

## 1. 目标与接口引用

一句话目标: 接管工具登记入口, 把注册定义收成「短说明 + 宽松占位」呈现, 全文与完整参数 schema 收进进程内 catalog, 模型经 `c_tool_query` 按需揭示, 会话首条消息前冻结工具表。

1. `cTool.register`: 入参为工具名、完整说明、完整参数说明、执行回调(收工具参数、callId、agent 与会话 id)、短说明(可选, 缺省取完整说明首句)、可用条件(可选)与是否初始工具(可选); 返回工具句柄(名称与注销方法)。内部固定完成判面可注册、套精简呈现、收 catalog, 再调宿主注册。
2. `c_tool_query`: 入参为工具名; 返回工具完整说明与完整参数说明, 命中即写会话授权并投递全文。
3. 本包无库、无宿主包装、无 slash 命令, 不新增工具与命令; 工具可见性经 `cBoundary` 判别实现, 门禁口径由本包定义。服务面唯一增补是只读查询 `rejectedRegistrations()`(第 5 节第 8 条), 属 5.0.1 尚未列出的查询方法, 实现期回写 `IMPLEMENTATION.md` 5.0.1 与本节。

## 2. 内部结构

1. `src/types.ts`: 公共类型 `ToolRegistration` / `ToolHandle` / `CTool` / `ToolExecutionContext` / `CatalogEntry`, 由 `src/index.ts` 转发导出, 消费方只 `import type`; 骨架字段不改, 只补执行上下文与 catalog 条目的内部类型。
2. `src/config.ts`: 配置归一化 —— `scope`(管理范围, 缺省 `root`, 本批只实现 `root`, `all` 分支留待后续批次)、`initialTools`(fnmatch 通配名单)、`allowedWhenTools`(条件工具白名单)、`plainWhenTools`(条件豁免)、`enabled`; 非法值回退缺省并告警一次。
3. `src/catalog.ts`: 进程内 catalog, 键为工具名, 值为全文、完整参数 schema、短说明、是否初始工具、来源包与可用条件; 存取一律深拷贝; 装配期重建, 不落盘; 注销或卸载即移除条目。
4. `src/present.ts`: 短说明派生(显式字段优先, 缺省取完整说明首个非空行并补一句指向 `c_tool_query`)、宽松占位 schema、派发前按全文做 JSON Schema 子集校验(`type` / `required` / `properties` / `additionalProperties` / `enum` / `items`), 违规回结构化错误且不调原执行回调。
5. `src/reveal.ts`: 会话授权集(会话 id → 工具名集合, 会话内只增不减); 揭示正文为一行提示加 `description` 与 `input_schema` 的 JSON; 投递经 `ctx.get("cMemory")` 的 `memorize(owner, text)`, owner 取 `c-tool:revealed:<会话 id>:<工具名>`, 撤销时写空。
6. `src/gate.ts`: 经 `cBoundary.register` 注册执行前判别者, 判别 id 取 `c-tool:unrevealed`(位次表第 1 位, 见 `c-boundary/PLAN.md` 第 4 节); 受管且未揭示回 `{ verdict: "deny", reason }`, 其余回 `undefined` 弃权。
7. `src/tool.ts`: `c_tool_query` 定义(参数为工具名, 必填), 查 catalog、写授权、投递全文; 以 `initial: true` 经本包 `register` 登记。
8. `src/host.ts`: 宿主工具面(结构类型取 `ctx.get("tools")` 再退回 `ctx.tools`, 不 import 宿主包) —— 读 `definitions()`, 非初始工具只对根代理注册同名影子(子代理不动, `all` 分支留待后续批次), 条件工具分豁免 / 白名单保留 / 其余一次性静态移出, 自检与残留核对, 撤销影子即恢复原状。
9. `src/freeze.ts`: 冻结态与判定, 首条 `user/message` 之前可登记, 之后按第 5 节第 7 条忽略并记一条被拒登记; 表定死后不再增删。
10. 被拒登记表: 由 `src/freeze.ts` 持有, 经服务面投影为 `cTool.rejectedRegistrations()`; 返回项含工具名、来源包、时刻与原因, 记录上限按实现定, 只增不减, 随服务实例销毁; 字段结构与写入时序在 `DESIGN.md` 写明。
11. `src/index.ts`: `apply` 只做装配与卸载并返回 dispose, 含失败回退。
12. 存续与缓存: 全部进程内; catalog 装配期重建; 授权按会话 id; 影子、门禁、订阅与被拒登记随 ctx 释放而撤销; 不写盘、不缓存跨进程。
13. 依赖增补: 无。严格校验自写子集, 不引宿主校验器包 —— 该包不在本仓依赖树内, 引入需新增宿主内部包依赖并把版本钉到宿主。

## 3. 实现步骤与顺序

1. 类型面与配置: `src/types.ts`、`src/config.ts` 定稿类型与归一化, `src/index.ts` 转发导出。
2. catalog: `src/catalog.ts` 建条目、深拷贝、按名查询、注销移除。
3. 精简呈现与严格校验: `src/present.ts` 收短说明与宽松占位、派发前严格校验(5.4 第 1 条「统一入口」)。
4. 揭示: `src/reveal.ts` 写会话授权、经 cMemory 保持位投递全文, cMemory 缺席只告警一次(5.4 第 2 条「catalog 保存与揭示」前半)。
5. 门禁: `src/gate.ts` 注册 `c-tool:unrevealed` 判别者, 未揭示即拦(5.4 第 2 条后半)。
6. 工具面: `src/tool.ts` 定义 `c_tool_query`, 初始工具口径见第 4 节。
7. 宿主工具处理: `src/host.ts` 非初始工具只对根代理注册同名影子(子代理沿用宿主原定义, `all` 分支留待后续批次)、条件工具分三类、自检与撤销(5.4 第 3 条)。
8. 冻结: `src/freeze.ts` 首条消息前定死, 之后注册按第 5 节第 7 条忽略、告警一次并返回可 dispose 的空句柄, 同时写一条被拒登记(5.4 第 4 条)。
9. 装配与失败回退: `src/index.ts` 接服务面、门禁与订阅; 任一自检、静态移除或残留失败即整体不接管、回退宿主默认并告警一次(5.4 第 5 条)。
10. 用例与回写: `c-tool/tests/` 按第 6 节逐条建用例, 在本文件记偏差并回填 `TASKS.md`。

## 4. 同批接口与桩

1. 本包交给本批: `cTool` 服务面(先交桩: `register` 报「未实现」且不静默成功); c-memory 的 `c_memory` / `c_memory_retain` 与 c-spawn 的 `coagent` 都经本包 `register` 登记, 本批实现期真实联调, 不只过桩。
2. 本包消费 c-boundary(运行时依赖, `package.json` 已 link): `cBoundary.register({ id: "c-tool:unrevealed", use: "judge", stage: "pre-execute", callback })`; 缺 cBoundary 按门禁不成立处理, 计入失败回退。
3. 本包对 c-memory 是调用期取服务: `ctx.get("cMemory")` 取 `memorize(owner, text)`, 不进 `inject`、不列入 `package.json` 依赖(已定, 见 `IMPLEMENTATION.md` 第 3 节末段); 类型用本包局部结构声明, 不 import 对方包。
4. 登记面结构约定(对其他包的要求): 工具名唯一且非空; `parameters` 为 JSON Schema 对象; `execute(input, context)` 中 context 带 `callId` / `agent` / `sessionId`; `available()` 回 false 时不登记且不进 catalog; 同名重复登记在冻结前按后者替换 catalog 条目。
5. 初始工具口径: `initial: true` 保留宿主完整定义、不走短说明与宽松占位、不受未揭示门禁; 缺省非初始。初始名单另可由 `initialTools` 通配展开, 未命中的模式告警一次; 条件工具不因在初始名单里就免掉白名单核对。
6. 桩的失败语义: 桩调用一律抛「未实现」错误, 不返回伪造成功; 消费方按错误走自身降级, 不得据此认为登记成功。

## 5. 风险与降级

1. 宿主契约漂移: 工具面(`definitions` / `register` / `restrict` / `schemas`)与 `session/event` 载荷只按结构访问, 开工与批次验收各对照 `docs/host/DSH-CTX-API.md` 一次; 缺字段按缺省容忍, 不抛。
2. 缺面降级: cMemory 缺席时揭示仍写授权, 全文不投递并告警一次, 不阻断; cBoundary 缺席或门禁注册失败时整体不接管(未揭示调用无法拦, 接管即成门禁漏洞)。
3. 自写校验器覆盖面小于宿主完整校验器, 宽松占位放行的非法参数可能在工具内才暴露; 只在 `DESIGN.md` 记明覆盖项, 不加依赖。
4. 冻结与热重载: 插件重新挂载时不重算已冻结会话的工具表, 避免缓存前缀失效; 新会话重新定死。
5. 影子注册失败仍纳管: 注册同名影子失败时该工具仍按受管未揭示拒绝, 宁可多拦也不绕过门禁。
6. 已定口径(用户 2026-12-05 裁定): 影子注册只做根的 —— 只覆盖根代理看到的工具表, 子代理沿用宿主原定义; `CToolConfig.scope` 缺省 `root`, `all` 只作为显式配置项保留, 不在本批实现路径上。取舍是失败面小且与骨架缺省一致, 代价是子代理仍见完整参数。
7. 已定口径(用户 2026-12-05 裁定): 冻结后登记忽略并告警恰一次、返回可 dispose 的空句柄。理由: 晚挂载是装配期常见情形, 不该让一个工具注册拖垮宿主启动。
8. 已定口径(用户 2026-12-05 裁定): 被拒登记只读记录 —— `cTool` 暴露 `rejectedRegistrations()`, 返回项含 `name` / `source` / `at` / `reason`, 记录上限按实现定; 只增不减、随服务实例销毁, 供事后排查「为什么某工具没出现」; 字段与时序在 `DESIGN.md` 写明。取舍是排查有据, 代价是一条只读查询进了服务面(第 1 节第 3 条的回写项)。

## 6. 验收口径

对批次 2 的「工具冻结与揭示成立」逐条落成:

1. 模型面只见短说明(限根代理): 根代理的宿主 `schemas()` 投影里非初始工具的说明等于短说明、参数为宽松占位, 全文不出现在模型面; 子代理按第 5 节第 6 条沿用宿主原定义, 不在本条判据内。
2. catalog 收到全文与完整参数 schema, 按名可查且深拷贝隔离。
3. `c_tool_query` 命中后写会话授权, 并经 cMemory 保持位投递全文; 重复查询只回「已揭示」, 不重复投递。
4. 未揭示调用被拦: `c-tool:unrevealed` 判别返回拦与固定原因; 已揭示、初始工具与白名单外已移出工具均不拦。
5. 首条消息后注册不生效: 冻结前登记成功; 冻结后再登记返回可 dispose 的空句柄(调用其 dispose 无副作用)、告警恰一次、宿主工具名集合不变, 且 `rejectedRegistrations()` 恰多一条并含 `name` / `source` / `at` / `reason`。
6. 揭示只投递全文, 不增删工具: 揭示前后宿主工具名集合一致, 被拒登记条数不变。
7. 撤销影子后宿主工具恢复原状: 撤销后 `schemas()` 与接管前逐名一致。
8. 失败回退: 任一自检、静态移除或残留失败时整体不接管、宿主保持默认, 且告警恰一条。

本文件在实现期记录偏差; 接口增补同步 IMPLEMENTATION.md 5.0 与本节。

## 7. 实现偏差记录(实现期追加)

### 7.1 文件划分

1. 新增 `src/diagnostics.ts`(第 2 节未列): 服务面防御式读取(`ctx.get` 再退回属性)、`warnOnce` 去重与异常文本归一, 由 `src/index.ts`、`src/host.ts`、`src/reveal.ts` 共用; 不新增对外接口。
2. `src/host.ts` 兼含「宿主定义 → 宿主注册定义」的投影(`buildHostDefinition` / `hostOutput`)与执行上下文归一(`contextFromExec`), 不另开文件。

### 7.2 接口增补

1. `ToolRegistration` 增补可选 `source`(来源包): 第 2 节第 10 条的被拒登记与 catalog 的「来源包」字段需要它; 缺省 `unknown`。已在 `IMPLEMENTATION.md` 5.0.1 的 `rejectedRegistrations` 返回项里对应(工具名、来源包、时间、原因)。
2. 执行回调签名定为单对象 `(input, context?)`: `input` 形如 `{ arguments, callId, agent, sessionId }`, `context` 是同内容的执行上下文。这样 c-memory 现有读法(`input.arguments` / `input.sessionId`)与 c-spawn 的直接读参数表都成立。

### 7.3 机制取舍

1. 宿主 `register` 需要 `output { schema, render }`; 登记声明不带输出契约时, 本包合成 `{ schema: {}, render: 文本呈现 }`, 不把输出契约纳入公共类型面。
2. 条件工具识别依赖宿主 `executable(name)`(第 2 节未点名该方法); 该方法缺失时按「无条件工具」处理, 不分类也不静态移出, 并在 `DESIGN.md` 第 8 节记明。
3. 影子注册的作用域来源: 优先 `agents.list()` 里的根代理(判据 `session.header`); 无代理注册表时退回插件级工具面(只有一份, 即根代理视图)。宿主 `restrict` 只允许在 agent 作用域调用, 故静态移出也依赖同一作用域来源。
4. 冻结判定取「任一会话的首条 `user/message`」为全进程一次(宿主工具表本就全局), 不按会话分别冻结; 与第 2 节第 9 条「首条消息前定死」一致。
5. 新增 `src/present.ts` 的严格校验器覆盖项: `type` / `required` / `properties` / `additionalProperties` / `enum` / `items` 全覆盖, 其余关键字不校验(第 5 节第 3 条的取舍), 覆盖项写进 `DESIGN.md` 第 3 节。

### 7.4 已定口径落地结论

1. 影子注册只做根的(第 5 节第 6 条): `installHostSurfaces` 只对根代理作用域注册影子与静态移出; 用例 `tests/host.test.ts` 断言子代理 `schemas()` 逐名与接管前一致。`scope: "all"` 只在配置层保留, 命中时告警一次并按 `root` 处理。
2. 冻结后登记忽略 + 告警恰一次 + 可 dispose 空句柄 + 一条被拒登记(第 5 节第 7 条): `src/index.ts` 的 `CToolService.register` 在 `freeze.frozen` 时走 `emptyHandle` 并 `freeze.reject(...)`; 用例 `tests/freeze.test.ts` 断言宿主工具名集合不变、`logger.warn` 恰一条、空句柄 `dispose` 无副作用、被拒记录含 `name` / `source` / `at` / `reason`。
3. 被拒登记只读投影(第 5 节第 8 条): 服务面暴露 `rejectedRegistrations()`, 返回副本, 上限 64 条, 只增不减, 随服务实例销毁; 用例 `tests/freeze.test.ts` 覆盖上限与副本隔离。

## 9. 后续变更追记（2026-12-14 / 2026-12-18 / 2026-12-19 / 2026-12-20）

1. 2026-12-14：`scope: "all"` 实现（root 与 all 两种口径、新代理补做），去掉「scope=all 尚未实现」告警；新增首见会话读回授权、会话释放与卸载前把授权写 S 级（分类 `c-tool`、键 `revealed-tools`）；`src/reveal.ts` 增 `persistGrants` / `loadGrants`，缺 S 级写口时只告警一次并退回纯内存；新增 `tests/scope-all.test.ts` 与 `tests/reveal-persist.test.ts`，用例 89。第 5 节第 6 条、第 8 节第 1 条「all 留待后续 / 只做根」与 `TASKS.md` 任务 7 的「all 分支留待后续批次」保留作历史。
2. 2026-12-18：适配 `dsh 0.3.0-rc.4` 工具根注册表（仅 rc.4，不兼容 rc.5）：移除 `definitions` / `schemas` / `executable` 旧读面，改 `get` / `getAll` 与 `AgentToolRegistry.set` 按 Agent 快照接管；条件工具改 `conditionalTools` 显式名单；根未就绪重试；PTC 不接管。真实 `fff` / `fff-test` 重启验收：请求头 39 工具（21 初始完整 + 18 短说明 / 占位）、`c_tool_query` 在位、S 级授权读回与 bash 门禁通过；追踪文档 `docs/archived/2026-12-18-c-tool-rc4-takeover.md`。
3. 2026-12-19：按 D4 裁定接受 `apply_patch` 默认开启并加入初始工具集：`DEFAULT_INITIAL_TOOLS` 与 bundle `cordis.patch.yml` 的 `initialTools` 增 `apply_patch`（宿主初始 13 → 14，加仓内登记初始 8 个共 22 初始完整；短说明 / 占位 18 → 17，请求头总数仍 39）；单测与 README / DESIGN 同步；旧代 `apply_patch` 不启用裁定在 host 升级文档中更新。当时真实 profile 未同步（D6 选 a）；后续经用户批准同步真实 `fff` / `fff-test` 并重启验收。
4. 2026-12-19：`c_tool_query` 查宿主初始工具误报「catalog 里没有工具」——`src/index.ts` 的 `isInitial` 原只检查仓内 `declaredInitial`，现并入 `HostSurfaces.initial` 与 `config.initialTools` 精确名（排除静态移出条件工具）；新增装配面用例 1 条，单测 101 → 102 例全过；构建同步真实 `fff` / `fff-test` 后于 23:16 重启验收（PID 1713344，39 工具 = 22 初始完整 + 17 短说明 / 占位，`apply_patch` / `read` 回「是初始工具」）。
5. 2026-12-20：重启后已揭示工具缺完整 schema——`src/reveal.ts` 增 `redeliverGrants`，首见会话读回 S 级授权后按当前 catalog 补投揭示全文；`src/index.ts` 以进程内待补投表在接管成功、`admit` 与后续 `session/event` 重试，跳过当前初始工具，重复查询仍不重投；补单测与装配面用例（107 → 110 例）；同步真实 `fff` 后 16:17:55 重启验收通过（首请求 `runtime-context` 含 `[c-memory]` 完整 `description` + `input_schema`；`c_tool_query bash` 回 `already-revealed`），追踪文档 `docs/archived/2026-12-20-c-tool-redeliver-after-restart.md`。
6. 2026-12-20：重启补投时告警并清理未提供的已授权工具——`src/reveal.ts` 的 `RevealGrants` 增 `remove`，`redeliverGrants` 改为 catalog 就绪后判定：缺条目且非初始的已授权工具按会话聚合告警一次，移出授权集并重写 S 级清单；投递失败只告警、不移除、不重试；`src/index.ts` 以按会话待判定集合（`HostSurfaces.targets` 非空才判定）替换按工具名待补投表，去掉后续 `session/event` 重试，保留接管成功与 `admit` 就绪后补投一次；用例 110 → 113；同步真实 `fff` 后 16:47:38 重启核对通过（首请求未追加新 runtime-context：16:19:57 快照 3260 字符已含 bash 完整 schema，宿主按变化才追加；S 级仍 `["bash"]`，`c_tool_query bash` 回 `already-revealed` / `delivered:false`），追踪文档 `docs/archived/2026-12-20-c-tool-prune-missing-grants.md`。
