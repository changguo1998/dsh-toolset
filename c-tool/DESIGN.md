# c-tool 设计：catalog、影子注册与冻结时序

> 职责：记录本包的状态与字段结构 —— catalog 条目与全文来源、影子注册与条件工具静态移出的时序、冻结与首条消息的先后、被拒登记表的字段与写入时序、失败回退判据。
> 不负责：接口清单与批次划分（见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1、5.0.2 第 3 条与 5.4）、实现步骤与验收命令（见 `c-tool/PLAN.md` 与 `c-tool/TASKS.md`）。
> 口径：本文件随实现同步；接口面以 `c-tool/src/types.ts` 为准。

## 1. 分工与边界

1. 本包接管登记入口：各包经 `cTool.register` 交完整说明与完整参数 schema，本包内部完成「判面可注册 → 短说明加宽松占位 → 全文收 catalog → 调宿主注册」。
2. 规则只做一条：未揭示的受管工具不许调用。规则本体在 `src/gate.ts`，钩子链由 c-boundary 统管（判别 id `c-tool:unrevealed`，时机 `pre-execute`，用途 `judge`）。
3. 本包不包装宿主工具的执行结果、不改写工具返回值、无库、无 slash 命令；catalog 只活在进程内、随服务实例销毁，会话授权集以进程内表为主，另把已揭示工具清单写进 cMemory 的 S 级（分类 `c-tool`、键 `revealed-tools`）以跨重启保留（落盘时机与降级见第 6 节）。

## 2. catalog 字段结构与全文来源

### 2.1 条目字段

| 编号 | 字段               | 来源                                    | 说明                                                         |
| ---- | ------------------ | --------------------------------------- | ------------------------------------------------------------ |
| 1    | `name`             | 登记声明 / 宿主定义                     | 工具名，键；同名后者覆盖前者                                 |
| 2    | `description`      | 登记声明的完整说明 / 宿主定义的说明     | 全文，揭示后原样投递                                         |
| 3    | `parameters`       | 登记声明的完整 schema / 宿主定义 schema | 完整参数 schema：派发前严格校验与揭示后投递都读它            |
| 4    | `shortDescription` | 派生                                    | 模型面首屏短说明：显式字段优先，缺省取全文首个非空行并补指向 |
| 5    | `initial`          | 登记声明 / 派生                         | 收编工具恒为 `false`；初始工具不进 catalog                   |
| 6    | `source`           | 登记声明的来源包 / 字面量 `host`        | 排查用：`host` 表示由宿主面收编，不是经 `cTool.register`     |
| 7    | `available`        | 登记声明                                | 可用条件按函数引用原样保存，不参与揭示                       |

### 2.2 全文来源与两条入径

1. 经 `cTool.register` 登记：`description` / `parameters` 取登记声明；模型面呈现短说明与宽松占位；`source` 取登记声明的来源包（缺省 `unknown`）。
2. 宿主面收编：`src/host.ts` 按根 Agent 作用域读 `getAll(agent)` 快照里「非初始、非条件、未登记」的工具，从宿主定义取全文与完整 schema，`source` 记 `host`；对该 Agent 注册同名影子。装配期通常没有 Agent，工具面要到 `agent/created` 才可见；rc.4 实测部分条件工具提供方（`tool-agent-team`）的 `agent/created` 监听器晚于本包运行，故新 Agent 的接入延后到当前宏任务末，并在首条 `agent/inbox/*` 前兜底。
3. 存取一律深拷贝（JSON 字段结构化克隆，`available` 按引用带走）；调用方改返回副本不影响 catalog。注销即移除条目，卸载即清空。

### 2.3 呈现口径

1. 短说明 = 显式短说明（trim 后非空）或全文首个非空行；未含 `c_tool_query` 时补一句「完整说明与参数 schema 经 c_tool_query 查询。」。
2. 宽松占位 = `{ type: "object", properties: {}, additionalProperties: true, description: "完整参数 schema 经 c_tool_query 查询" }`；每次造新对象。
3. 初始工具（宿主工具由 `initialTools` 命中，仓内登记工具由登记声明 `initial: true`；两者均记入初始集）保留完整说明与完整 schema，不进 catalog、不受门禁。

## 3. 严格校验覆盖项

自写 JSON Schema 子集校验器只覆盖 `type`（含类型名数组）/ `required` / `properties` / `additionalProperties`（false 与子 schema 两态）/ `enum` / `items`；不引宿主校验器包（PLAN 第 2 节第 13 条）。

1. 违规逐条收集（`参数路径: 说明`），抛 `ToolArgumentsError`（`code = TOOL_INVALID_ARGUMENTS`，带 `violations`），不调原执行回调。
2. 未覆盖项：`oneOf` / `anyOf` / `allOf` / `pattern` / `minimum` / `maximum` / `minLength` / `format` / `$ref` 一律不校验（放行）。取舍是零新依赖，代价是宽松占位放行的非法参数可能在工具内才暴露（PLAN 第 5 节第 3 条）。

## 4. 影子注册时序

```text
apply
  → 校验 ctx / 归一配置 → 挂服务面 → 取 tools / cBoundary（缺一不接管）
  → 订阅 tools/change、session/event、session/disposed、agent/created、
         agent/inbox/inserted、agent/inbox/claimed、agent/disposed
  → attemptTakeover:
      自检 tools.getAll / tools.register
      → 根探测 getAll(): 根未就绪抛 phase=root → 置 rootPending 等 tools/change 重试
                    PTC 根（仅 run_code）抛 phase=ptc → 告警一次、保持宿主原样
      → 对已有根代理（agents.list()）逐个 admit:
          读 getAll(agent) → 显式 conditionalTools 分类 + plain/allowed
          → 初始集（精确名 + 通配展开 + declaredInitial, 去白名单外条件工具）
          → restrict({ deny }) 预先移出（接受尚未提供的名字）
          → 核对 getAll(agent) 无移出残留
          → 收编 + 注册同名影子（短说明 + 宽松占位 + 严格校验）
          → 核对影子说明等于短说明
      → installGate → 登记 c_tool_query（initial） → rePresentPending（等待期完整登记的工具转短）
  → 新根代理 agent/created: 延后到当前宏任务末 admit；首条 inbox/inserted / inbox/claimed 前兜底 admit
```

1. 作用域：根代理各自一份（`agents.list()` 过滤子代理；`scope: "all"` 含全部代理）。不再有插件级兜底影子；无代理时只做根探测，等 `agent/created` 或 inbox 兜底。
2. 名单来源：收编与判定一律按目标 Agent 的 `getAll(agent)` 快照（D3 选 a：不追运行期动态新增/撤回）。收编名单不能复用装配期视图：rc.4 装配期无 Agent，宿主工具要到 `agent/created` 才可见。
3. 条件工具分类（D2 选 c）：`conditionalTools` 显式名单（精确名一律列出，通配按可见名与 unscoped `getAll()` 展开）减去 `plainWhenTools`，再减去 `allowedWhenTools` 得移出集；精确名即使当前无人提供也预先 `deny`（rc.4 `restrict` 接受未知名）。`exit_plan_mode` 与 `document_*` 在缺省名单中默认移出；本仓 plan-mode 停挂，完全不使用宿主 plan-mode 工具。
4. 新根代理接入：`agent/created` 延后到当前宏任务末，避开晚于本包运行的条件工具提供方（rc.4 实测 `tool-agent-team` 在 c-tool 监听器之后才 `set(agent, names)`）；首条 `agent/inbox/inserted` / `agent/inbox/claimed` 在 `ToolStep.capture` 前兜底；接入成功后补投待判定的揭示全文并清理未提供授权（见第 6 节第 5 条）。失败只告警一次、该代理不接管。
5. 影子注册失败仍纳管（未揭示先拒绝，宁多拦不绕过门禁）；撤销影子与静态移出即恢复原状：`getAll(agent)` 与接管前逐名一致，catalog 收编条目移除。
6. 根未就绪重试（D4 选 a）：`TOOL_REGISTRY_UNAVAILABLE` 时只告警 `root-pending` 一次，`tools/change` 监听器不抛错（避免根选择回滚）；等待期 `cTool.register` 的工具按完整定义登记，接管成功后重呈现为短定义（冻结后不再改工具面）。
7. PTC（D5 保持现状）：不接管 PTC 根，不新增 PTC 配置/验收；TUI 手动 overlay 开 PTC 不属于本仓支持形态。
8. 缺省名单：`initialTools` 14 个（`read` / `glob` / `grep` / `ask_user_question` / `skill` / `write` / `edit` / `apply_patch` / `read_image` / `job_output` / `job_list` / `job_kill` / `web_search` / `web_fetch`；`apply_patch` 为 2026-12-19 D4 加入）；`conditionalTools` 10 个（`web_search` / `web_fetch` / `team_task_*` 四件 / `exit_plan_mode` / `document_*` 三件）；`plainWhenTools` 6 个（`web_*` 与 `team_task_*` 四件）；`allowedWhenTools` 空。仓内登记工具的初始身份由各包登记声明 `initial: true` 决定；显式配置整体替换缺省；精确初始名暂未可见也保留初始，通配未命中告警一次。

## 5. 冻结与被拒登记

### 5.1 冻结时序

| 编号 | 事件                               | 冻结态变化 | 登记结果                                          |
| ---- | ---------------------------------- | ---------- | ------------------------------------------------- |
| 1    | 装配完成、首条 `user/message` 之前 | 未冻结     | 正常登记（判面、呈现、catalog、宿主注册）         |
| 2    | 任一会话的首条 `user/message`      | 转冻结     | 冻结时刻与触发会话 id 记下（只生效一次）          |
| 3    | 冻结之后的任意登记                 | 不变       | 忽略 + 告警恰一次 + 空句柄无副作用 + 一条被拒登记 |
| 4    | 卸载后的登记                       | 不变       | 同第 3 行（服务面已失效，同样记一条被拒登记）     |

1. 事件识别只看 `session/event` 的第二个实参：`event.type === "user/message"` 才冻结；`assistant/message`、`step/start` 等不触发。
2. 冻结后重新挂载插件不重算已冻结会话的工具表（避免缓存前缀失效）；新实例从头计（PLAN 第 5 节第 4 条）。
3. 揭示只投递全文，不增删工具：揭示前后宿主工具名集合一致、被拒登记条数不变。

### 5.2 被拒登记表字段

| 编号 | 字段     | 类型   | 说明                                    |
| ---- | -------- | ------ | --------------------------------------- |
| 1    | `name`   | 字符串 | 尝试登记的工具名（非法名按 `(未命名)`） |
| 2    | `source` | 字符串 | 尝试登记的来源包（缺省 `unknown`）      |
| 3    | `at`     | 数字   | 拒绝时刻（Unix 毫秒）                   |
| 4    | `reason` | 字符串 | 固定原因文案 `FROZEN_REASON`            |

1. 只增不减，上限 64 条（超过丢最早的），随服务实例销毁（`clear()` 卸载时清空，但 `frozen` 标记保留）。
2. 只读投影 `cTool.rejectedRegistrations()` 返回副本：调用方改返回值不回写。

## 6. 揭示与投递时序

1. `c_tool_query` 命中 catalog → 写会话授权（会话 id → 工具名，只增不减）→ 经 `ctx.get("cMemory")` 取面并调 `memorize(owner, text)`，`owner = "c-tool:revealed:<会话 id>:<工具名>"`；首次揭示（`state: "revealed"`）再把该会话已揭示工具名 JSON 数组写进 cMemory 的 S 级（分类 `c-tool`、键 `revealed-tools`），异常退出（不发 `session/disposed`）也不丢授权（`src/reveal.ts` 的 `persistGrants`）。
2. 正文 = 一行「已揭示工具 X」提示 + `JSON.stringify({ description, input_schema })`；投递的是全文与完整 schema，不是模型面的短说明。
3. 重复查询只回 `already-revealed`，不重复投递、也不再写 S 级；未命中 catalog 回 `{ ok: false, error }` 且不写授权；缺会话 id 回明确失败。
4. cMemory 缺席或 `memorize` 抛错：授权照写、门禁放行，只告警一次（`delivered: false`）。
5. 首见会话读回：`session/event` 里每个会话首次出现时调 `loadGrants`（每会话只读一次），从 S 级 `c-tool` / `revealed-tools` 解析工具名清单写回进程内授权集，重启后不必重新揭示；读面缺失按空处理，读取抛错只告警一次（`load-grants-failed`）并按无授权继续。catalog 就绪（接管成功且已有根代理接入，`HostSurfaces.targets` 非空）后调 `redeliverGrants`：当前已是初始工具的跳过并保留授权；其余工具按当前 catalog 补投揭示全文；catalog 里没有的已授权工具视为本次未提供，按会话聚合告警一次并从进程内授权集移除、重写 S 级清单；投递失败只告警，不移除授权、不重试。catalog 尚未就绪时先按会话挂起，在接管成功、`admit`（`agent/created` 定时与收件 / 认领兜底）就绪后补投并判定一次；会话释放与卸载清空待判定会话集合。
6. 会话释放（`session/disposed`）：先把该会话当前授权清单落 S 级（空数组也照写，撤销后重启读回不会被旧清单复活），再逐工具写空撤销保持位并清该会话授权；卸载时对所有已知会话各落一次 S 级，再全量撤销保持位并清空授权集与 catalog（`frozen` 标记保留）。
7. S 级写口降级：cMemory 缺席或没有 `write` 面时只告警一次（`no-c-memory-write`），授权只存进程内、重启后需重新揭示；写入同步抛错或异步拒绝（如会话释放后 `cPath` 已无法解析会话目录）也只告警一次（`persist-failed`），不向上抛、不阻塞会话切换与工具使用；首次揭示已落盘的授权不受后续释放失败影响。

## 7. 失败回退判据

| 编号 | 失败点                                               | 判据                                   | 处置                                                           |
| ---- | ---------------------------------------------------- | -------------------------------------- | -------------------------------------------------------------- |
| 1    | `ctx` 不可用 / 配置 `enabled: false`                 | 挂载入口判断                           | 只告警（或不动作）后返回空卸载函数                             |
| 2    | 宿主工具面缺失（无 `tools.register` / `getAll`）     | 取面失败                               | 整体不接管，登记按宿主默认，告警一次                           |
| 3    | cBoundary 缺失或 `register` 不可用                   | 取面失败                               | 整体不接管（未揭示调用无法拦），告警一次                       |
| 4    | 自检失败（缺 `getAll` / `register`）                 | `HostSurfaceError.phase = self-check`  | 整体不接管，回退宿主默认，告警一次                             |
| 5    | 静态移出失败（缺 `restrict` 或抛错）                 | `phase = deny`                         | 整体不接管，已装登记回退，告警一次                             |
| 6    | 残留核对失败（`getAll(agent)` 不可读或仍有移出工具） | `phase = residual`                     | 整体不接管，已装登记回退，告警一次                             |
| 7    | 门禁注册失败                                         | `cBoundary.register` 抛错              | 整体不接管，回退宿主工具面，告警一次                           |
| 8    | `c_tool_query` 登记失败                              | 宿主 `register` 抛错                   | 整体不接管，摘门禁与影子，告警一次                             |
| 9    | 新根代理接入失败                                     | 延后 `admit` 阶段的 `HostSurfaceError` | 只告警一次，该代理不接管，其他代理照常                         |
| 10   | 影子注册失败                                         | 宿主 `register` 抛错                   | 不整体回退：仍纳管该工具，告警一次                             |
| 11   | 订阅失败（`ctx.on` 缺失或某事件抛错）                | 订阅返回值                             | 不整体回退：缺订阅只影响冻结与生命周期清理                     |
| 12   | 工具根未就绪（`TOOL_REGISTRY_UNAVAILABLE`）          | `phase = root`                         | 只告警 `root-pending` 一次；等 `tools/change` 重试，不整体回退 |
| 13   | PTC 根（`getAll()` 仅 `run_code`）                   | `phase = ptc`                          | 只告警 `ptc-unsupported` 一次；保持宿主原样，不接管 PTC 工具面 |
| 14   | 等待期登记的 cTool 工具重呈现失败                    | `register` 抛错                        | 回退该工具完整定义并告警一次；其余工具照常                     |

「整体不接管」= 门禁不注册、影子与静态移出全部撤销、登记入口按宿主默认落完整定义；每类失败只告警一次（`warnOnce` 按原因去重）。

## 8. 实现的增补与偏差

1. 新增 `src/diagnostics.ts`（PLAN 第 2 节未列）：承载服务面防御式读取、`warnOnce` 去重与异常文本归一，供 index / host / reveal 共用。
2. `ToolRegistration` 增补可选 `source`（来源包）：`rejectedRegistrations()` 与 catalog 的「来源」字段需要它；缺省 `unknown`。
3. 执行回调入参为单对象 `{ arguments, callId, agent, sessionId }`，第二个实参是同内容的执行上下文；与 c-memory 的 `input.arguments` / `input.sessionId` 读法一致。
4. 宿主注册需要 `output { schema, render }`：登记声明不声明输出契约时，本包按 `schema: {}` 加文本呈现合成一份（值按字符串或 JSON 文本呈现）。
5. 适配 `dsh 0.3.0-rc.4`（D1 选 b：仅 rc.4，不兼容 `dsh 0.2.2-rc.5`）：移除 `definitions` / `schemas` / `executable` 旧读面；条件工具改为 `conditionalTools` 显式名单（D2 选 c）；按 Agent 快照接管（D3 选 a）；根未就绪重试（D4 选 a）；PTC 不接管（D5 保持现状）。rc.4 实测条件提供方晚于本包运行，故新 Agent 接入延后到宏任务末并加 inbox 兜底（见第 4 节）。
6. 揭示授权跨重启保留（后续增补）：`reveal.ts` 增 `persistGrants` / `loadGrants`，首次揭示、会话释放与卸载时把该会话已揭示工具名 JSON 数组写进 cMemory S 级（分类 `c-tool`、键 `revealed-tools`），`session/event` 首见会话时读回；无 `write` 面或写入同步抛错 / 异步拒绝只告警一次、不向上抛（见第 6 节第 7 条）。
7. 重启后补投揭示全文与清理未提供授权（2026-12-20 后续增补）：`reveal.ts` 增 `redeliverGrants`，首见会话读回授权后按当前 catalog 重建 `revealText` 并 `memorize` 回 C 级保持位；catalog 里没有且非初始的已授权工具按会话聚合告警一次，移出进程内授权集并重写 S 级清单；`src/index.ts` 以按会话待判定集合在 catalog 就绪（接管成功且已有根代理接入）后补投并判定一次，未就绪时挂起；移除按工具名重试与投递失败重试；投递失败只告警、不移除授权（见第 6 节第 5 条）。
