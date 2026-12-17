# @dsh-toolset/c-tool

## 定位

DSH（DeepSeek Harness）进程内插件：工具注册与咨询 —— 统一登记入口（短说明加宽松占位呈现、全文与完整 schema 进 catalog）加 `c_tool_query` 按需揭示，会话首条消息前冻结工具表。

## 状态

批次 2 实现完成：登记入口、catalog、`c_tool_query`、未揭示门禁、宿主工具面影子注册与冻结全部落地；机制与时序见 `DESIGN.md`。

宿主工具的收编与影子注册按**目标作用域**重读 `definitions(scope)`：装配期全局视图可能为空，宿主工具通常要到根代理出现（`agent/created`）时才可见；无作用域时无法 `restrict`，条件工具只告警（`deny-unscoped`）并保持宿主原样。

## 服务面

`ctx.get("cTool")`：

1. `register(registration)`：登记工具，返回 `{ name, dispose() }`。入参为工具名、完整说明、完整参数 schema、执行回调、短说明（可选）、可用条件（可选）、是否初始工具（可选）与来源包（可选）。
2. `rejectedRegistrations()`：只读查询冻结后被拒的登记（`name` / `source` / `at` / `reason`，只增不减，上限 64 条）。

## 模型工具

1. `c_tool_query`（本包登记，初始工具）：参数为工具名；首次命中即写本会话授权，并经 `cMemory.memorize(...)` 把「一行提示 + `description` 与 `input_schema` JSON」投进保持位，同时把授权落 S 级（分类 `c-tool`、键 `revealed-tools`，正文是工具名 JSON 数组），重启后首见会话自动读回、不必重新揭示；重复查询只回 `already-revealed`。查初始工具（宿主 `initialTools` 命中或登记声明 `initial: true`，保留完整定义、不进 catalog）时回「是初始工具, 无需揭示即可调用」，查未登记的名字才回「catalog 里没有工具」。会话释放与插件卸载时再落一次 S 级并撤销保持位。

## 配置

profile 的 `cordis.patch.yml` 在本条目 `c-tool` 下追加 `config`：

| 编号 | 键                 | 缺省      | 说明                                                                                                     |
| ---- | ------------------ | --------- | -------------------------------------------------------------------------------------------------------- |
| 1    | `enabled`          | `true`    | 总开关                                                                                                   |
| 2    | `scope`            | `"root"`  | 管理范围：`root` 只管根代理、子代理会话跳过；`all` 把子代理作用域一并接管（初始作用域与 `admit` 都放宽） |
| 3    | `initialTools`     | 13 个全名 | 初始工具名单（fnmatch 支持 `*` / `?`；缺省为 13 个宿主工具全名），未命中模式告警；缺省见下文             |
| 4    | `allowedWhenTools` | `[]`      | 条件工具白名单：命中者保留宿主原样，其余一次性静态移出                                                   |
| 5    | `plainWhenTools`   | 6 个      | 条件豁免名单：命中者按普通工具处理（初始保留完整定义，非初始收短并揭示）；缺省见下文                     |

缺省名单（2026-12-15 用户裁定）在代码 `config.ts` 的 `DEFAULT_INITIAL_TOOLS` / `DEFAULT_PLAIN_WHEN_TOOLS` 与 bundle 的 `cordis.patch.yml` 各写一遍并保持一致：

1. `initialTools`（13 个宿主工具全名）：`read` / `glob` / `grep` / `ask_user_question` / `skill` / `write` / `edit` / `read_image` / `job_output` / `job_list` / `job_kill` / `web_search` / `web_fetch`。
2. `plainWhenTools`（6）：`web_search` / `web_fetch` / `team_task_create` / `team_task_list` / `team_task_get` / `team_task_update`。其中 `web_*` 同时在初始名单，留在本名单只为不被当作白名单外条件工具静态移出；`team_task_*` 非初始，走短说明 + 揭示。
3. 经 `cTool.register` 登记的仓内工具不走 `initialTools`：初始身份由各自登记声明 `initial: true` 决定（当前 `c_tool_query` / `c_run` / `c_flow_*` / `c_file_*`）；`c_channel` / `c_group` / `coagent` 不声明初始。
4. 显式给任一名单即整体替换缺省（不做并集）；宿主没挂的工具名只会触发一次「未命中」告警。

## 依赖与降级

1. c-boundary 是硬依赖：缺面或门禁注册失败即整体不接管、回退宿主默认并告警一次。
2. c-memory 只在揭示时用 `ctx.get("cMemory")` 取，不进 `inject`、不列入 `package.json` 依赖；缺面时揭示仍写授权、只告警一次且不阻断；缺 S 级写口只告警一次并按「授权只存进程内」处理。S 级写入同步抛错或异步拒绝（如会话释放后 `cPath` 已无法解析目录）也只告警一次，不向上抛、不影响会话切换与工具使用；首次揭示时已落盘的授权不受后续释放失败影响。
3. 宿主工具面缺失、自检失败、静态移出失败或残留核对失败：整体不接管，宿主工具表保持默认。

## 测试

`cd c-tool && npm run check` / `npm test` / `npm run build`。用例用假宿主 ctx 覆盖 catalog 隔离、短说明与严格校验、揭示投递、门禁判定、影子注册与撤销、冻结与被拒登记、失败回退，以及与 c-memory / c-spawn 登记声明的联调。

## 文档

1. `PLAN.md`：目标、内部结构、实现步骤、同批接口与桩、风险与降级、验收口径。
2. `TASKS.md`：可机械验收的任务清单、验证命令与执行结论。
3. `DESIGN.md`：catalog 字段结构、影子注册时序、冻结与被拒登记时序、失败回退判据。
