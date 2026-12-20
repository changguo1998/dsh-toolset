# @dsh-toolset/c-tool

## 定位

DSH（DeepSeek Harness）进程内插件：工具注册与咨询 —— 统一登记入口（短说明加宽松占位呈现、全文与完整 schema 进 catalog）加 `c_tool_query` 按需揭示，会话首条消息前冻结工具表。

## 状态

批次 2 实现完成，并已按 `dsh 0.3.0-rc.4` 工具根注册表适配（2026-12-18；仅适配 `0.3.0-rc.4`，不兼容 `0.2.2-rc.5`）：登记入口、catalog、`c_tool_query`、未揭示门禁、宿主工具面影子注册与冻结全部落地；机制与时序见 `DESIGN.md`。2026-12-19 D4 裁定 `apply_patch` 默认开启并加入初始工具集：宿主初始 14 个 + 仓内登记初始 8 个 = 22 个初始完整工具，短说明 / 占位 17 个，请求头总数仍为 39。

宿主工具的收编与影子注册按**根 Agent 作用域**重读 `getAll(agent)`：`c-tool` 装配期通常还没有 Agent，工具面要到 `agent/created` 才可见；rc.4 实测部分条件工具提供方（如 `tool-agent-team`）的 `agent/created` 监听器晚于 `c-tool` 运行，故新 Agent 的接管延后到当前宏任务末尾，并会在首条 `agent/inbox/inserted` / `agent/inbox/claimed` 前兜底补做。条件工具按显式 `conditionalTools` 名单（缺省覆盖 rc.4 已知条件工具）+ `plainWhenTools` / `allowedWhenTools` 分类；白名单外的条件工具在 Agent 作用域用 `restrict({ deny })` 预先移出（`deny` 接受尚未提供的名字）。本包不接管 PTC 工具面：检测到 PTC 根（仅 `run_code`）时只告警一次并保持宿主原样。宿主工具根未就绪（`TOOL_REGISTRY_UNAVAILABLE`）时暂不接管，监听 `tools/change` 重试，期间 `cTool.register` 的工具先按完整定义登记、接管成功后重呈现为短定义。

## 服务面

`ctx.get("cTool")`：

1. `register(registration)`：登记工具，返回 `{ name, dispose() }`。入参为工具名、完整说明、完整参数 schema、执行回调、短说明（可选）、可用条件（可选）、是否初始工具（可选）与来源包（可选）。
2. `rejectedRegistrations()`：只读查询冻结后被拒的登记（`name` / `source` / `at` / `reason`，只增不减，上限 64 条）。

## 模型工具

1. `c_tool_query`（本包登记，初始工具）：参数为工具名；首次命中即写本会话授权，并经 `cMemory.memorize(...)` 把「一行提示 + `description` 与 `input_schema` JSON」投进保持位，同时把授权落 S 级（分类 `c-tool`、键 `revealed-tools`，正文是工具名 JSON 数组），重启后首见会话自动读回、不必重新揭示，并按当前 catalog 重新投递揭示全文（catalog 尚未就绪时挂起，待接管 / `admit` 或后续会话事件重试）；重复查询只回 `already-revealed`、不重复投递。查初始工具（宿主 `initialTools` 命中或登记声明 `initial: true`，保留完整定义、不进 catalog）时回「是初始工具, 无需揭示即可调用」，查未登记的名字才回「catalog 里没有工具」。会话释放与插件卸载时再落一次 S 级并撤销保持位。

## 配置

profile 的 `cordis.patch.yml` 在本条目 `c-tool` 下追加 `config`：

| 编号 | 键                 | 缺省      | 说明                                                                                                     |
| ---- | ------------------ | --------- | -------------------------------------------------------------------------------------------------------- |
| 1    | `enabled`          | `true`    | 总开关                                                                                                   |
| 2    | `scope`            | `"root"`  | 管理范围：`root` 只管根代理、子代理会话跳过；`all` 把子代理作用域一并接管（初始作用域与 `admit` 都放宽） |
| 3    | `initialTools`     | 14 个全名 | 初始工具名单（fnmatch 支持 `*` / `?`；精确名一律视为初始，通配模式按已知工具名展开、未命中告警一次）     |
| 4    | `conditionalTools` | 10 个全名 | 条件工具显式名单（精确名或通配；缺省覆盖 rc.4 已知条件工具），未列入名单的可见工具按普通工具收短         |
| 5    | `allowedWhenTools` | `[]`      | 条件工具白名单：命中者保留宿主原样（不静态移出、不注册影子）                                             |
| 6    | `plainWhenTools`   | 6 个      | 条件豁免名单：命中者按普通工具处理（初始保留完整定义，非初始收短并揭示）；缺省见下文                     |

缺省名单（初始与豁免名单沿用 2026-12-15 用户裁定，初始名单另含 2026-12-19 D4 加入的 `apply_patch`；条件工具名单为 2026-12-18 D2 选 c 的显式口径）在代码 `config.ts` 与 bundle 的 `cordis.patch.yml` 各写一遍并保持一致：

1. `initialTools`（14 个宿主工具全名）：`read` / `glob` / `grep` / `ask_user_question` / `skill` / `write` / `edit` / `apply_patch` / `read_image` / `job_output` / `job_list` / `job_kill` / `web_search` / `web_fetch`。精确名即使暂未出现在可见面也保留初始身份（如异步到达的 `web_*`）；通配模式未命中时告警一次。
2. `conditionalTools`（10 个 rc.4 已知条件工具）：`web_search` / `web_fetch` / `team_task_create` / `team_task_list` / `team_task_get` / `team_task_update` / `exit_plan_mode` / `document_render` / `document_convert` / `document_recalculate`。其中 `web_*` 与 `team_task_*` 同时在 `plainWhenTools`，按普通工具处理；`exit_plan_mode` 与 `document_*` 默认被静态移出。本仓 profile 停挂官方 plan-mode，即使挂载也不会使用其工具（`exit_plan_mode` 已在缺省条件名单中预先 deny）。
3. `plainWhenTools`（6）：`web_search` / `web_fetch` / `team_task_create` / `team_task_list` / `team_task_get` / `team_task_update`。其中 `web_*` 同时在初始名单，留在本名单只为不被当作白名单外条件工具静态移出；`team_task_*` 非初始，走短说明 + 揭示。
4. 经 `cTool.register` 登记的仓内工具不走 `initialTools`：初始身份由各自登记声明 `initial: true` 决定（当前 `c_tool_query` / `c_run` / `c_flow_*` / `c_file_*`）；`c_channel` / `c_group` / `coagent` 不声明初始。
5. 显式给任一名单即整体替换缺省（不做并集）；新增宿主条件工具时须同步 `conditionalTools`（D2 选 c 的维护代价），否则其可见时会被当普通工具收短。

## 依赖与降级

1. c-boundary 是硬依赖：缺面或门禁注册失败即整体不接管、回退宿主默认并告警一次。
2. c-memory 只在揭示与重启补投时用 `ctx.get("cMemory")` 取，不进 `inject`、不列入 `package.json` 依赖；缺面时揭示仍写授权、只告警一次且不阻断；缺 S 级写口只告警一次并按「授权只存进程内」处理。S 级写入同步抛错或异步拒绝（如会话释放后 `cPath` 已无法解析目录）也只告警一次，不向上抛、不影响会话切换与工具使用；首次揭示时已落盘的授权不受后续释放失败影响。重启读回授权后按当前 catalog 补投揭示全文；catalog 里没有的已授权工具（非初始工具）按会话聚合告警一次，并从进程内授权集与 S 级清单移除、重写 S 级；catalog 尚未就绪（根代理尚未接入）时先按会话挂起，接管 / `admit` 就绪后补投并判定；投递失败只告警，不移除授权、不重试。
3. 宿主工具面缺失、自检失败、静态移出失败或残留核对失败：整体不接管，宿主工具表保持默认。根未就绪（`TOOL_REGISTRY_UNAVAILABLE`）例外：等待 `tools/change` 重试（只告警 `root-pending` 一次）；PTC 根只告警 `ptc-unsupported` 一次并保持宿主原样，不做 PTC 适配。

## 测试

`cd c-tool && npm run check` / `npm test` / `npm run build`。用例用假宿主 ctx 覆盖 catalog 隔离、短说明与严格校验、揭示投递、门禁判定、影子注册与撤销、冻结与被拒登记、失败回退、重启授权读回、全文补投与未提供工具清理（含未就绪挂起），以及与 c-memory 两个工具（`c_memory` / `c_memory_retain`）真实签名的联调。

## 文档

1. `PLAN.md`：目标、内部结构、实现步骤、同批接口与桩、风险与降级、验收口径。
2. `TASKS.md`：可机械验收的任务清单、验证命令与执行结论。
3. `DESIGN.md`：catalog 字段结构、影子注册时序、冻结与被拒登记时序、失败回退判据。
