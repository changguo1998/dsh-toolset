# TUI rc.4 余项：退出链环境隔离、config-hot-update 契约、live 集合、/tools 适配（接取条目：`docs/BACKLOG.md`「TUI 退出链 2 例测试对 `DSH_RESTART_FILE` / `DSH_TUI_RESTART_FILE` 敏感」；「TUI `config-hot-update.ts` 的 `internal/update` 签名与注释过时」；「TUI 空会话清理的 live 集合恒为空」；「TUI `/tools` 适配宿主 0.3.0-rc.4」）

状态：关闭　　开启：2026-12-19　　关闭：2026-12-19
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 退出链 2 例测试自隔离重启交接环境变量 `DSH_RESTART_FILE` / `DSH_TUI_RESTART_FILE`（保存、清空、结束后恢复），在带与不带这两个环境变量的环境下都通过；不改 `TUI/tests/helpers/appHarness.ts` 公共接口。
2. `TUI/src/app/config-hot-update.ts` 的 `internal/update` 监听按宿主 rc.4 两参 waterfall `(resolvedConfig, next)` 修正签名、参数名与注释（不调 `next` 即否决重启）；更新单测与装配测试的调用方式，保留 / 补守成断言锁定「不调 `next`」；行为保持不变。
3. 修复 `TUI/src/app/controller/lifecycle.ts` 空会话清理的 live 集合读取：按 rc.4 `ctx.sessions.list()` 会话对象的 `id` / `header.id` 收集，兼容旧 `sessionId`；补「live 会话不被清理」用例。
4. `TUI/src/app/adapter/host-panels.ts` 的 `/tools` 读面适配 rc.4：`asTools` / `readToolRows` 改读 `tools.getAll(scope?)` 并投影 `name/description/parameters`，`readToolDetail` 保留 `tools.get(name, scope?)`；更新 `TUI/tests/app-panel-family.test.ts`（缺面只 warn、Enter 详情、scope 传递）；核实 PTC 根下 `getAll()` 可见集合口径并写入报告供 lead 回写 README。
5. 验证：`pnpm -C TUI run check`；目标测试与 TUI 全量测试在「带 `DSH_RESTART_FILE` / `DSH_TUI_RESTART_FILE`」与「干净环境」下通过；`format` 改动 TS / MD；不 commit、不跑全仓 build；报告改动文件、原始输出、偏差与需 lead 回写的文档要点。

## 调研 （来源：宿主安装树源码与类型、cordis 4.1.0 源码、本仓源码 / 文档 / 基线实测，2026-12-19）

1. **退出链环境隔离现状**：
   - `restartHandoffPath()`（`TUI/src/app/adapter/exit-guards.ts:33-40`）每次调用现读环境变量：新名 `DSH_TUI_RESTART_FILE` 优先、旧名 `DSH_RESTART_FILE` 兜底，两者皆空视为无启动器。
   - 退出确认面板在 `restartHandoffPath() !== undefined` 时多列「重启 dsh」选项（`TUI/src/app/controller/lifecycle.ts:367-374`）；`/restart` 在无交接文件时只提示、有交接文件时写交接文件并以退出码 75 退出（`TUI/src/app/controller/panels.ts:280-289`、`lifecycle.ts:463-476`）。
   - 基线实测（`TUI/tests`，43 例目标测试）：干净环境全过（`tests 43 / pass 43 / fail 0`）；带上两个环境变量后仅两例失败，与 BACKLOG 描述一致：
     - `app-ctrl-c.test.ts:38`「窗口内第二次 Ctrl+C 打开退出确认面板（不直接退出）」：`AssertionError: 无交接文件时三选项  4 !== 3`；
     - `app-exit-commands.test.ts:33`「/restart 未声明交接文件时只提示、不退出」：`actual [75] / expected []`。
   - 两例均未清理环境变量；同文件另两例「声明交接文件」用例已自行保存 / 设置 / 恢复变量，故不受影响。
2. **`internal/update` rc.4 契约**：
   - 类型（`node_modules/.pnpm/@deepseek-ai+cordis@4.1.0.../@deepseek-ai/cordis/lib/types/events.d.ts:215`）：`'internal/update'(this: Fiber, resolvedConfig: any, next: () => Awaitable<void>): Awaitable<void>`；注释写明「Apply resolved config; omitting `next()` keeps the current instance.」
   - 派发（`cordis/lib/index.js:771`）：`fiber.context.waterfall(fiber, "internal/update", resolved, restart)`；`waterfall` 文档（同文件 `:903-916`）：「Listeners run outermost-first; a listener that does not call `next()` vetoes the rest of the chain, including the built-in behavior.」
   - 结果处理（`cordis/lib/index.js:772-781`）：`result === void 0` 时只 `publish()` 发布 `resolvedConfig` 并返回，不重启 fiber；调用 `next()` 才触发 `fiber.restart()`。
   - 本仓现状（`TUI/src/app/config-hot-update.ts:86-102`）：handler 写作 `(next, _noSave, _nextStep)`，把第一参（`resolvedConfig`）称作 `next`，把第二参（`next` 回调）忽略，第三参在 rc.4 不存在；因始终返回 `undefined` 且从不调回调，行为等价于否决重启，但命名 / 注释 / 单测替身（`config-hot-update.test.ts:28-32` 传 `(next, true, cb)`）与装配测试替身（`main-assemble.test.ts:324-328` 传 `({...}, true, cb)`）均按旧三参写。
3. **live 会话对象与清理链**：
   - rc.4 `ctx.sessions` 为 `dsh-session-store` 的 `SessionStore`；`list(): SessionInterface[]`（`dsh-session-store/lib/types/index.d.ts:224`）；会话对象（`Session` 类，同文件 `:61-80`）暴露 `get id(): SessionId` 与 `readonly header: SessionHeader`（`header.id`），不再有 `sessionId`。
   - 本仓 `TUI/src/app/controller/lifecycle.ts:259-264` 仅读 `entry.sessionId`，导致 `live` 集合恒为空；`startupCleanableIds`（`TUI/src/app/state/types.ts:329-342`）依赖该集合排除 live 会话，故 `sessions.list()` 中的 live 会话可能进入删除清单。
   - 空会话清理流程：`listSessionRecords`（`session-records.ts`）按 `sessionQuery.listSessions()` 的 `live` 字段与探针判 `isEmpty`；`cleanEmptySessions` 再叠加 `sessions.list()` 的 live 集合过滤（`lifecycle.ts:259-268`），删除走 `deleteSessionDir`（`session-paths.ts`：根顺序 `DSH_TUI_SESSION_ROOT` → `$DSH_HOME/sessions` → `~/.dsh-tui/sessions`，单段 id 白名单 + realpath 包含性校验）。测试可用 `DSH_TUI_SESSION_ROOT` 指向临时目录隔离删除目标。
4. **`/tools` 读面与 rc.4 工具服务**：
   - 宿主已移除 `ctx.tools.schemas`；`dsh-tools` 的 `ToolsService` 提供 `get(name, scope?)`、`getAll(scope?)`（`dsh-tools/lib/types/index.d.ts:158,169`）。`scope` 为 viewing Agent 或 preset；省略选 unscoped 视图；native 根列出该 scope 的注册（经遮蔽与限制后），PTC 根只列其程序入口 `run_code`（`dsh-tools/lib/types/index.d.ts:160-171`、`registry.d.ts:37-50`）。
   - `ToolDefinition extends ToolSchema`（`dsh-llm/lib/types/types.d.ts:496-507`：`name` / `description` / `parameters`），另有 `output` / `execute` 等执行字段；`/tools` 只应投影模型面三字段。
   - 作用域要点：agent 由 `createScope(loopCtx, this)` 建作用域（`dsh-agent-loop/lib/index.js:579-580`），`agent.ctx.get("tools")` 的注册落入该 Agent 作用域层；c-tool 接管时经 `agent.ctx` 注册影子短定义并传 `agent` 作为 scope 读 `getAll(agent)`（`c-tool/src/host.ts:178-185,342,755-761`）。因此 TUI 若要以当前活跃 Agent 的工具面展示（含 c-tool 影子），应传 `services.agent()` 作 scope；不传 scope 的 unscoped 视图不含该 Agent 作用域注册。
   - PTC 口径：base 默认启用 `tool-registry-native`、禁用 `tool-registry-ptc`（`dsh-base/cordis.patch.yml:544-549`），仓内三个 profile 与真实 `fff` 均未覆盖，故默认走 native 根；若启用 PTC 根，`getAll()` 只返回 `run_code` 程序入口，`get(name)` 仅解析根条目，程序内绑定的各工具不经服务读面暴露；c-tool 在根条目全为 `run_code` 时同样以 `phase=ptc` 跳过接管（`c-tool/src/host.ts:486-498`）。
   - 本仓现状（`host-panels.ts:31-35,61-63,217-242`）：`asTools` 要求 `schemas`，`/tools` 可用性检查与列表均报「宿主工具服务不可用」；`readToolDetail` 调 `tools.get(name)`。`TUI/src/app/controller/panels.ts:432,576` 调 `readToolDetail` / `readToolRows`；`TUI/tests/app-panel-family.test.ts:53-69,129-141` 替身仍用 `schemas`。
   - 计划外发现：`TUI/src/app/adapter/types/tools.ts:13-19` 的 `ToolsLike.schemas?` 与 `TUI/src/app/adapter/types/adapter-contract.ts:158` 的注释仍写 `schemas()`；两处均不在本任务写范围（且运行时未消费），登记为遗留项交 lead 处理。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

用户 2026-12-19 裁定全部按推荐方案执行，本任务直接引用该裁定；各决策项如下：

1. 退出链 2 例的环境隔离方式：
   - a 选定：**在两个用例内部保存 / 清空 / `finally` 恢复 `DSH_TUI_RESTART_FILE` 与 `DSH_RESTART_FILE`，helper 放在各自测试文件内，不改 `appHarness` 公共接口**；
   - b 改 `appHarness` 公共接口统一注入环境；
   - c 只在测试脚本层 `env -u`。
   - 理由：用户裁定推荐方案 a；a 改动面最小，用例自身可独立在任意环境下运行；b 扩散到共享接口并影响并行 fork 任务；c 只覆盖脚本入口，直接 `node --test` 仍会失败。
2. `config-hot-update` handler 契约：
   - a 选定：**按 rc.4 两参 waterfall `(resolvedConfig, next)` 改签名、参数名与注释；保持一律不调 `next`、返回 `undefined`；同步更新单测与装配测试替身并补守成断言锁定 `next` 不被调用**；
   - b 仅在注释上说明、不改签名；
   - c 调 `next` 触发重启。
   - 理由：用户裁定推荐方案 a；a 与 cordis 4.1.0 类型 / 派发实现一致，语义与行为保持不变；b 留下签名与测试替身失配；c 会重建 fiber 并连带退出会话，违背「保留会话」口径。
3. live 集合字段读取：
   - a 选定：**按 `id` → `header.id` → 旧 `sessionId` 顺序取 live 会话 id（新字段优先、旧字段兜底），补「live 会话不被清理」用例（注入替身 + 临时 `DSH_TUI_SESSION_ROOT`，含非 live 空会话被清理的正向对照）**；
   - b 只读 `id`、不做旧字段兜底；
   - c 只改清理判据、不补用例。
   - 理由：用户裁定推荐方案 a；a 对齐 rc.4 `Session` 形状并兼容旧替身；b 对旧测试替身回归；c 无法锁定修复（旧实现下用例必失败）。
4. `/tools` 读面与 scope：
   - a 选定：**`asTools` 以 `getAll` 判定；`readToolRows(tools, filter, scope?)` 调 `getAll(scope?)` 并投影 `name/description/parameters`；`readToolDetail(tools, name, scope?)` 调 `get(name, scope?)`；`panels.ts` 两处 `/tools` 调用点传入当前活跃 agent 作为 scope（经 lead 确认，并与 agent-8 协调 panels.ts 写入顺序后落地）**；
   - b 不传 scope，仅调 `getAll()` / `get(name)`（不修改 `panels.ts`）；
   - c 保留 `schemas` 兼容分支。
   - 理由：用户裁定推荐方案 a；a 使 `/tools` 展示当前 Agent 可见工具面（含 c-tool 影子与条件工具限制），与模型可见工具面一致；b 在 native 根 + c-tool 接管下会看不到 Agent 作用域注册；c 对 rc.4 已移除的 `schemas` 无实际意义。
5. 范围：
   - 选定：**只改本追踪文档「计划改动文件清单」所列文件；不改 `TUI/README.md`、`TUI/docs/DESIGN.md`、`docs/BACKLOG.md`、完成索引、`docs/host/**` 与 `/fork` 相关文件；不 commit、不跑全仓 build。**

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务                   | 做法                                                                                                                                                                                                                                                                        | 涉及文件                                                                                                                                  | 验收                                                                                                              |
| ---- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 1    | 退出链 2 例环境隔离    | 两测试文件各加保存 / 清空 / 恢复 helper；在「窗口内第二次 Ctrl+C 打开退出确认面板」与「/restart 未声明交接文件时只提示、不退出」用例内包 `try/finally` 清空两环境变量                                                                                                       | `TUI/tests/app-ctrl-c.test.ts`、`TUI/tests/app-exit-commands.test.ts`                                                                     | 带两环境变量与干净环境下两文件均通过（10/10）                                                                     |
| 2    | config-hot-update 契约 | handler 改 `(resolvedConfig, next)`、注释写明 rc.4 waterfall 与「不调 `next` 即否决重启」；单测替身改传 `(config, next)`；装配测试监听调用改两参；补守成断言 `next` 零调用                                                                                                  | `TUI/src/app/config-hot-update.ts`、`TUI/tests/config-hot-update.test.ts`、`TUI/tests/main-assemble.test.ts`、`TUI/src/main.ts`（仅注释） | `config-hot-update` 与 `main-assemble` 测试全过；断言 `nextCalls === 0` 覆盖各分支；`check` 通过                  |
| 3    | live 集合修复          | `lifecycle.ts` 新增 live 会话 id 提取（`id` / `header.id` / 旧 `sessionId`）；`session-switch-cleanup.test.ts` 补「live 会话不被清理」用例（`id` / `header.id` / 旧字段 + 非 live 空会话被删正向对照），临时 `DSH_TUI_SESSION_ROOT` 隔离并恢复                              | `TUI/src/app/controller/lifecycle.ts`、`TUI/tests/session-switch-cleanup.test.ts`                                                         | 新用例在修复前失败（live 目录被删）、修复后通过；既有清理用例保持通过                                             |
| 4    | `/tools` 适配 rc.4     | `ToolsLike` 改 `getAll(scope?)` / `get(name, scope?)`；`asTools` 判 `getAll`；`readToolRows` 投影三字段；`readToolDetail` 透传 scope；`panels.ts` 两处调用点传 `services.agent()`（经 lead 确认）；更新并补测试（缺面只 warn、Enter 详情、scope 透传、PTC 只列 `run_code`） | `TUI/src/app/adapter/host-panels.ts`、`TUI/tests/app-panel-family.test.ts`、`TUI/src/app/controller/panels.ts`（仅 `/tools` 两行）        | `app-panel-family` 全过；`getAll`/`get` 收到当前 agent；缺面提示「宿主工具服务不可用」；PTC 口径有测试 / 报告记录 |
| 5    | 验证、格式化与追踪文档 | 跑 `pnpm -C TUI run check`、目标测试、TUI 全量（带 / 不带环境变量）；`format` 改动 TS / MD；补齐追踪文档实现记录、偏差、测试与证据、收尾                                                                                                                                    | 本文件与上述文件                                                                                                                          | 命令退出码 0 并记录原始计数；`git diff --check` 干净；工作区仅计划内改动                                          |

### 计划改动文件清单

1. `TUI/tests/app-ctrl-c.test.ts`
2. `TUI/tests/app-exit-commands.test.ts`
3. `TUI/src/app/config-hot-update.ts`
4. `TUI/tests/config-hot-update.test.ts`
5. `TUI/tests/main-assemble.test.ts`
6. `TUI/src/main.ts`（仅 config-hot-update 注释，经 lead 确认）
7. `TUI/src/app/controller/lifecycle.ts`
8. `TUI/tests/session-switch-cleanup.test.ts`
9. `TUI/src/app/adapter/host-panels.ts`
10. `TUI/tests/app-panel-family.test.ts`
11. `TUI/src/app/controller/panels.ts`（仅 `/tools` 调用点两行，经 lead 确认）
12. `docs/implementation/2026-12-19-tui-rc4-incremental.md`（本文件；关闭时由 lead 移入 `docs/archived/`）

### 明确不做

1. 不改 `appHarness.ts` 公共接口、不新增独立 helper 文件；不改退出链行为本身（面板选项、`/restart` 提示、退出码均保持）。
2. 不改变 config-hot-update 的行为（不新增可热应用键、不调用 `next`、不触发重建）。
3. 不改变空会话清理判据、删除安全线与清理时机；不触碰真实 `~/.dsh` 会话目录（测试只用临时 `DSH_TUI_SESSION_ROOT`）。
4. 不改 `TUI/src/app/adapter/types/tools.ts`、`adapter-contract.ts` 等计划外类型 / 注释文件；不改 `/fork` 相关代码与 `TUI/README.md`、`TUI/docs/DESIGN.md`、`docs/BACKLOG.md`、完成索引、`docs/host/**`。
5. 不跑全仓 `pnpm run build`（dist 由 lead 统一构建）；不 commit、不推送；不新增依赖。

## 实现记录 （按时间追加，含关键命令与结果）

1. 2026-12-19：登记 4 条目为〔进行中〕；建本追踪文档，完成调研 / 决策 / 规划。基线复现：带 `DSH_RESTART_FILE` + `DSH_TUI_RESTART_FILE` 跑 `app-ctrl-c` / `app-exit-commands` 为 8/10（两例失败，见「调研」第 1 条）；干净环境目标 6 文件 43/43 通过。
2. #1 退出链环境隔离：`TUI/tests/app-ctrl-c.test.ts` 与 `TUI/tests/app-exit-commands.test.ts` 各加文件内 `clearRestartEnv()`（保存两环境变量 → 删除 → 返回恢复函数）；「窗口内第二次 Ctrl+C 打开退出确认面板」与「/restart 未声明交接文件时只提示、不退出」用例包 `try/finally`，结束时先 `app.dispose({ exit: false })` 再恢复环境。不改 `appHarness.ts`。
3. #2 config-hot-update 契约：`TUI/src/app/config-hot-update.ts` 新增导出类型 `ConfigUpdateHandler = (resolvedConfig, next) => undefined`；handler 改两参 `(resolvedConfig, _next)`，比较基准 `accepted` 更新为 `resolvedConfig`，注释写明 rc.4 两参 waterfall 与「不调 `next` 即否决重启」；文件头注释同步。`TUI/tests/config-hot-update.test.ts` 替身改 `handler(resolvedConfig, next)`，补「守成：任何分支都不调第二参 next」用例（覆盖无变更 / 可热应用 / 需重启 / 混合 / 清空，断言 `nextCalls === 0`）。`TUI/tests/main-assemble.test.ts` 监听调用改两参并断言返回 `undefined` 且 `nextCalls === 0`。`TUI/src/main.ts:523-525` 注释补明 rc.4 两参 waterfall 口径（经 lead 与 agent-8 确认，仅注释）。
4. #3 live 集合：`TUI/src/app/controller/lifecycle.ts` 新增 `liveSessionId()`，按 `id` → `header.id` → 旧 `sessionId` 顺序取 id；`cleanEmptySessions` 的 live 集合改用它。`TUI/tests/session-switch-cleanup.test.ts` 补「live 会话不被清理」用例：临时 `DSH_TUI_SESSION_ROOT` + 注入替身，列表记录全报 `live:false`，`sessions.list()` 分别给 `{ id }` / `{ header: { id } }` / `{ sessionId }`，断言三 live 目录保留、非 live 空会话目录被删、清理计数为 1。自证：临时把 live 集合改回旧 `sessionId` 逻辑时该用例失败（`id 形态 live 会话不被清理 false !== true`），恢复后通过。
5. #6 `/tools` 读面：`TUI/src/app/adapter/host-panels.ts` 的 `ToolsLike` 改 `getAll(scope?)` / `get(name, scope?)`，`asTools` 判 `getAll`；新增 `ToolRowView` 与 `projectToolView()` 投影 `name/description/parameters`；`normalizeToolRows` 改收投影视图；`readToolRows(tools, filter, scope?)` 调 `getAll(scope?)` 并校验回执为数组；`readToolDetail(tools, name, scope?)` 调 `get(name, scope?)`。`TUI/tests/app-panel-family.test.ts` 更新并新增：`normalizeToolRows` 仅按名称过滤、`asTools` 不认旧 `schemas`、`readToolRows`/`readToolDetail` 投影与 scope 透传（含未传 scope 不带第二参）、PTC 根只列 `run_code`、`/tools` 缺面只 warn、`/tools` Enter 详情、`/tools` 以当前活跃 agent 为 scope（`getAll`/`get` 均收到 agent）。`TUI/src/app/controller/panels.ts:555`（`readToolDetail`）与 `:700`（`readToolRows`）传 `services.agent()`：按 lead 与 agent-8 协调，等 agent-8 完成 panels.ts fork 改动并通过 `check` 后重读文件再补；只改这两处 `/tools` 调用点，保留 agent-8 的 fork 改动，`format` 后复跑 `check` 退出码 0、目标测试 50/50 通过。另为防 rc.4 `tools.get()` 在根未就绪 / 歧义时同步抛错抛穿按键处理，`/tools` Enter 详情改为 `Promise.resolve().then(() => readToolDetail(...))`，抛错落入既有「详情读取失败」提示分支，并补用例 `/tools 详情读取抛错时只 warn「详情读取失败」，不崩`（`app-panel-family` 13/13 通过，目标 6 文件 51/51 通过）。
6. PTC 根口径核实（供报告与 README 回写）：`dsh-tool-registry-ptc` 的 `PtcToolRegistry.get(name)` 仅在 `name === entry.name`（默认 `run_code`）时返回程序入口、`getAll()` 返回 `[entry]`（`dsh-tool-registry-ptc/lib/types/index.js:72-77`）；`dsh-tools` 的 `ToolsService.getAll(scope)` / `get(name, scope)` 直接取所选根的条目（`dsh-tools/lib/index.js:660-674`）。故 PTC 根下 `ctx.tools.getAll(agent)` 只列程序入口 `run_code`，各工具作为程序内绑定不进服务读面；`get("bash")` 返回 undefined。native 根（本仓 base 默认启用，`dsh-base/cordis.patch.yml:544-549`）下 `getAll(agent)` 列该 Agent 可见定义；本仓 c-tool 接管后非初始工具为短说明 + 占位参数（`c-tool/src/host.ts:543-564`、`c-tool/src/present.ts:63-70`），初始工具为完整定义。
7. 2026-12-19 收尾验证（agent-8 冻结 task-7 后）：`pnpm -C TUI run check` 退出码 0；目标 6 文件在干净环境与带两环境变量下均 51/51 通过；TUI 全量（161 文件）在两环境下均 `tests 1353 / pass 1352 / fail 1`，唯一失败为 `focus-frame 基线：panel-completion@w60`（task-7 `commands.ts` 的 `/fork` 描述更新致冻结基线第 14 行失配，与 task-6 无关；按 lead 指示不改夹具）；`format` 本任务 TS / MD 改动文件通过；`pnpm run check:docs` 通过；`git diff --check` 退出码 0。

## 偏差 （未做 / 与计划不一致的项 + 原因 + 证据；没有就写「无」）

1. 计划内但需协调落地的项：`TUI/src/app/controller/panels.ts` 与 `TUI/src/main.ts` 同时在 task-7（`/fork`）写范围内；已按 lead 要求与 agent-8 协调顺序——待其 panels.ts fork 改动完成并通过 `check` 后重读文件，只补 `/tools` 调用点两处（`:555`、`:700`）与 main.ts 注释三行（`:523-525`），未覆盖 fork 改动；agent-8 另在 `local-commands.ts` / `adapter-contract.ts` 做过注释级更新，与本任务无冲突。
2. 计划外的稳健性补充（位于 lead 已确认的 `/tools` 调用点内）：`/tools` Enter 详情改为 `Promise.resolve().then(() => readToolDetail(...))`，因 rc.4 `tools.get()` 会抛 `ToolRegistryUnavailableError` / `ToolCompositionError`，避免同步异常抛穿按键处理；补用例 `/tools 详情读取抛错时只 warn「详情读取失败」，不崩`。正常路径行为不变（仍由既有 `.then` 分支提示详情或「详情读取失败」）。
3. 未改的计划项：无。计划清单第 12 项为本文件；其余 11 项均按计划落实（`TUI/src/main.ts` 仅注释）。
4. 计划外发现、未顺手改（交 lead 处理）：
   - `TUI/src/app/adapter/types/tools.ts:13-19` 的 `ToolsLike.schemas?` 与 `TUI/src/app/adapter/types/adapter-contract.ts:158` 注释仍写 `schemas()`（当前运行时未消费）；不在本任务写范围。
   - `TUI/tests/app-exit-commands.test.ts:4` 文件头注释仍写「未声明时同样退出 75」，与实际「只提示、不退出」不符；不在本次 #1 要求内，未顺手改。
   - `focus-frame 基线：panel-completion@w60` 冻结基线失配（见「测试与证据」第 4 条）；按 lead 指示不改夹具，待用户许可后由 lead 统一重冻。
5. 未执行项：未跑全仓 `pnpm run build`（dist 由 lead 统一构建）；未 commit / push；未改 `TUI/README.md`、`TUI/docs/DESIGN.md`、`docs/BACKLOG.md`、完成索引、`docs/host/**`。

## 测试与证据 （命令 + 输出 / 真机现象 / 残留检查）

1. 类型检查：`pnpm -C TUI run check` → 输出 `$ tsc -p tsconfig.json --noEmit`，退出码 0。
2. 目标 6 文件（`app-ctrl-c` / `app-exit-commands` / `config-hot-update` / `main-assemble` / `session-switch-cleanup` / `app-panel-family`，共 51 例）：
   - 干净环境（删除 `DSH_TUI_RESTART_FILE` / `DSH_RESTART_FILE`）：`tests 51 / pass 51 / fail 0`（退出码 0）；
   - 带 `DSH_RESTART_FILE=/tmp/tui-restart-full.txt` 与 `DSH_TUI_RESTART_FILE=/tmp/tui-restart-full-new.txt`：`tests 51 / pass 51 / fail 0`（退出码 0）；
   - 修复前对照（带两环境变量跑退出链两文件）：`tests 10 / pass 8 / fail 2`，失败原文为 `窗口内第二次 Ctrl+C 打开退出确认面板（不直接退出）`（`AssertionError: 无交接文件时三选项  4 !== 3`）与 `/restart 未声明交接文件时只提示、不退出`（`actual [75] / expected []`）；两文件在「仅旧名」「仅新名」环境下亦 10/10 通过。
3. live 集合自证：临时把 `cleanEmptySessions` 的 live 集合读取还原为旧 `entry.sessionId` 逻辑，`node --test --test-name-pattern "live 会话不被清理" tests/session-switch-cleanup.test.ts` → `tests 1 / pass 0 / fail 1`，断言 `AssertionError [ERR_ASSERTION]: id 形态 live 会话不被清理  false !== true`；恢复修复后该文件 4/4 通过。
4. TUI 全量（`node --test tests/*.test.ts`，161 文件）：
   - 干净环境：`tests 1353 / pass 1352 / fail 1`，唯一失败 `focus-frame 基线：panel-completion@w60`（冻结基线第 14 行 text：actual `…（sessionD` vs expected `…（sessions`，由 task-7 `commands.ts` 的 `/fork` 描述变更引起，非 task-6）；
   - 带 `DSH_RESTART_FILE` + `DSH_TUI_RESTART_FILE`：`tests 1353 / pass 1352 / fail 1`，唯一失败同上（退出链 2 例均通过）。
5. 相关回归子集：`exit-flow` / `app-session-switch-backfill` / `config` / `tui-config-merge` / `app-list-panels` / `app-list-refresh` / `main-continue` / `app-rename` / `app-session-switch-content` → `tests 64 / pass 64 / fail 0`。
6. 格式与文档检查：`format` 处理本任务改动 TS 文件（11 个 TUI 源文件 / 测试文件）与追踪文档，退出码 0；`pnpm run check:docs` → `✓ check:docs 通过: 97 篇现行 Markdown / 712 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`git diff --check` 退出码 0。
7. 残留检查：测试临时 `DSH_TUI_SESSION_ROOT` 目录由 `finally` 删除（`/tmp/tui-session-root-*` 无残留）；`/tmp/tui-restart-*.txt` 无残留；未触碰真实 `~/.dsh` 会话目录；未产生仓库临时文件。

## 收尾 （回写了哪些文档、遗留项、是否移入 archived/、BACKLOG 已完成条目的清理）

1. 文档回写：本任务只写本追踪文档，未改其他文档；需 lead 回写要点见下。
   - `TUI/README.md:127` `/tools` 行：改为 rc.4 读面（`tools.getAll(agent)` 列当前 Agent 可见工具面；`Enter` 经 `tools.get(name, agent)` 看描述与参数 schema），去掉「`tools.schemas` 已移除、暂不可用」；并注明 PTC 根下 `getAll()` 只列程序入口 `run_code`（默认名）、程序内绑定工具不经服务读面；native 根 + c-tool 接管时非初始工具显示短说明 + 占位参数。
   - `TUI/README.md:143` 已知不可用提示：移除 `/tools` 项（`/fork` 以 task-7 结果为准）；`TUI/docs/SPEC.md:137` 同；`TUI/docs/SPEC.md:182` 去掉「`/tools` 在 rc.4 暂不可用」。
   - `TUI/README.md` 退出链段（`session.autoCleanEmpty` 判据）：可补「live 集合取 `sessions.list()` 的 `id` / `header.id`（旧 `sessionId` 兜底）」。
   - `TUI/README.md` 配置热更新段：可注明 `internal/update` 按 cordis rc.4 两参 waterfall `(resolvedConfig, next)` 监听、不调 `next` 即否决重启。
   - `docs/BACKLOG.md` 4 个条目标完成并清理、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.1 第 2 项 / §3.2 第 14 项 / §3.3 第 3 项状态注记、完成索引新增条目由 lead 统一处理，本任务未改这些文件。
2. 遗留项：
   - `TUI/tests/fixtures/focus-frame-legacy.json` 冻结基线待 lead 获用户许可后重冻（task-7 `/fork` 描述变更导致 `panel-completion@w60` 第 14 行失配）；
   - `TUI/src/app/adapter/types/tools.ts` 与 `adapter-contract.ts:158` 旧 `schemas` 类型 / 注释待清理；
   - `TUI/tests/app-exit-commands.test.ts:4` 文件头注释过时；
   - `TUI/dist` 旧产物（含旧 `config-hot-update.d.ts` 等）由 lead 统一 `build` 刷新。

## 关闭与 lead 追记（2026-12-19）

1. 冻结基线重冻后，TUI 全量在干净环境与带 `DSH_RESTART_FILE` / `DSH_TUI_RESTART_FILE` 下均 `tests 1353 / pass 1353 / fail 0`；本任务目标 6 文件在两环境下均 51/51。
2. Lead 清理本任务列出的计划外注释残留：`TUI/src/app/adapter/types/tools.ts`（`ToolsLike` 改 `getAll`/`get` 与 `ToolSchemaLike.parameters`）、`TUI/src/app/adapter/types/adapter-contract.ts:158`（`schemas()` → `getAll(agent)` / `get(name, agent)`）、`TUI/tests/app-exit-commands.test.ts:4` 文件头（未声明只提示、不退出）；`TUI/dist` 已随全仓 `pnpm run build` 刷新。
3. 文档回写：`TUI/README.md`、`TUI/docs/DESIGN.md`、`TUI/docs/SPEC.md`、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`（§3.1 第 2 项、§3.2 第 14 项、§3.3 第 3 项、§5.3 第 14 行）、`docs/host/DSH-CTX-API.md`；`docs/BACKLOG.md` 四条已清理并登记完成索引第 90 条；本追踪文档归档至 `docs/archived/2026-12-19-tui-rc4-incremental.md`。
4. 集成验证：全仓 check / build 21 包 OK；干净环境全量 `pass 2898 / fail 0 / skipped 1`；e2e 四例通过。
5. 归档：本追踪文档关闭时由 lead 移入 `docs/archived/`；本次未移动。
6. BACKLOG：4 个条目已处于〔进行中〕，完成登记与清理由 lead 关闭时统一处理（写范围禁止改 `docs/BACKLOG.md`）。
7. 临时物：已确认无残留（见「测试与证据」第 7 条）；未 commit / 未 push。
