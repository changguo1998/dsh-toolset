# 真机验收余项核验与 TUI `/config` 文案修正（接取条目：`docs/BACKLOG.md`「真机验收余项核验与 TUI `/config` 文案修正」）

状态：关闭　　开启：2026-12-20　　关闭：2026-12-20
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 核验 2026-12-20 列出的 rc.4 真机验收余项中当前可做的部分：`c-spawn` 真会话、post-execute 判别者归属、pi-ai 模型配置、`/config` home patch 落盘目标。
2. 按核验结果修正 TUI `/config` 涉及「写 profile patch」的文案与注释，并补测试断言；同步 TUI README 与 `HOST-UPGRADE` 状态。
3. 明确记录暂不能做或需用户决定的项（`time-context` 显示口径、`origin: side/rewind`、workflow/子代理真机运行），不擅改行为。

## 调研 （来源：本仓源码 / 宿主源码与临时 `DSH_HOME` 真宿主探针 / 真机环境，2026-12-20 08:47–08:52）

1. **c-spawn 真会话**：`c-spawn/tests/live.test.ts` 在真实环境（`herdr` 可解析、`~/.config/herdr/herdr.sock` 存在）运行 `node --test tests/live.test.ts` → `tests 2 / pass 2 / fail 0`（真 `spawn` 拉起、`readPane` 可读、`kill` 关闭并清登记，未跳过）；测试内已 `dispose` 与关闭 tab。干净全量因测试命令设空 `XDG_CONFIG_HOME` 仍会跳过 1 例。
2. **post-execute 判别者归属**：检索本仓 `c-*/src`、`TUI/src`、`preference-analysis/src`：无任何包注册 `stage: "post-execute"` 判别者；`c-flow/src/gate.ts:19-20` 只注册 `pre-execute`（只读阶段拦写面）；`c-cascade/src/channels.ts:192-194` 仅把 `tools/post-execute` 作为观察通道。故 `c-boundary` 执行后 `block` 修复对仓内现有门禁无新增真实拦截点；`c-boundary/tests/host-integration.test.ts` 的真宿主 `block`/`deny` 正反对照已覆盖宿主行为。
3. **`/config` 落盘目标**：
   - 宿主 `dsh-config-editor/src/index.ts` 的 `entries()` 返回所有唯一 id 的活动条目；`target()` 在「条目声明在 home 层之下且 config 被 home patch 覆盖」时选 home patch，否则选 profile patch。
   - 临时 `DSH_HOME` 真宿主探针（profile 只挂 `dsh-base`，home patch 将 `agent-team` 的 `maxTasks` 覆盖为 128）：
     - `configEditor.edit(agent-team, …maxTasks: 64)` → home patch 出现 `maxTasks: 64`，profile `cordis.patch.yml` 未创建；
     - `configEditor.edit(session-title, …fallbackMaxWords: 7)` → profile patch 写入 `fallbackMaxWords: 7`，home patch 未变；
     - 探针退出后已 dispose 并删除临时目录。
   - 结论：TUI 现行文案「写 profile patch」「未写入 profile patch」「不是 profile 直属行」不准确；应为「配置 patch（一般 profile patch，被 home patch 覆盖时写 home patch）」与「可编辑集合内唯一 id 条目」。
4. **pi-ai 模型配置**：真实 `~/.dsh/profiles/fff/cordis.patch.yml:129-165` 只使用自定义 provider `tg`（`openai-completions`，`baseURL: http://127.0.0.1:8787/v1`）与显式声明的 `ds41f` / `glm53f`，未引用内置模型目录 ID，也无 Qwen 端点；`compat.supportsDeveloperRole: false` 仍是宿主 `dsh-llm-pi-ai/src/config.ts:309` 的合法字段（`catalog.ts:288` 标为 `offer`）。内置目录移除模型 ID 不影响该配置，无需改动。
5. **暂不能做 / 需决定项**：
   - `time-context`：实时路径 `host-events.ts` 仅认 notice form 与 `USER_BLOCK_INJECTION_KINDS`，`time-context` 均不命中 → 被忽略；历史路径 `history-normalize.ts:167-180` 按普通用户消息渲染（含 `<system-reminder>` 外框），两路不一致；需在「过滤 / 折叠为提示行 / 显式展示」中定口径。
   - `origin: side/rewind`：base 与真实 profile 未启用 side/rewind 功能；TUI 代码不读 `origin`，无法在当前环境构造真实侧会话/回溯会话验证；需先启用相关功能或另造 fixture。
   - workflow/子代理真机运行：需真实模型驱动 c-flow / workflow 节点与子代理；当前无法由只读检查或非交互探针覆盖，保留给真机人工验收。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. `/config` 文案口径：
   - a 选定：**统一改为「配置 patch（一般写 profile patch，条目被 home patch 覆盖时写 home patch）」；列表空态与不在集合提示去掉「profile 直属行」，改「可编辑集合内唯一 id 条目」；校验失败消息改「未写入配置 patch」**；
   - b 保留「profile patch」并加脚注。
   - 理由：a 与宿主 `target()` 行为及临时真宿主探针一致，文案短且不误导。
2. `/config` 真机核对方式：
   - a 选定：**用临时 `DSH_HOME` 真宿主探针验证 home patch / profile patch 两条落盘路径；不改真实 `fff` / `fff-test` profile**；
   - b 直接改真实 profile 验证。
   - 理由：b 会污染真实配置；a 已给出可复现证据，探针临时目录已清理。
3. 本轮范围：
   - 选定：**只做可核验项与 `/config` 文案（含断言、TUI README、c-spawn / c-boundary TASKS 追记、HOST-UPGRADE §3.2/§8 与 §5.3 第 18 行）；time-context、origin、workflow 只记录现状与选项，不改代码；不写真实 profile、不重启宿主、不 commit（待用户确认）。**

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务                 | 做法                                                                                                                                                                  | 涉及文件                                                                                                                                          | 验收                                                        |
| ---- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| 1    | 外部核验与记录       | c-spawn 真会话复跑；c-boundary 真宿主用例复跑；记录 post-execute 检索与 pi-ai 配置核对结论                                                                            | `c-spawn/TASKS.md`、`c-boundary/TASKS.md`                                                                                                         | 命令通过；结论写入追踪文档与 TASKS 追记                     |
| 2    | `/config` 文案与测试 | `command-actions.ts` / `host-config.ts` / `config-edit.ts` 文案与注释改「配置 patch」「可编辑集合唯一 id」；`config-edit.test.ts` 补断言                              | `TUI/src/app/controller/command-actions.ts`、`TUI/src/app/adapter/host-config.ts`、`TUI/src/app/config-edit.ts`、`TUI/tests/config-edit.test.ts`  | TUI check/build/test 通过；非法值提示含「未写入配置 patch」 |
| 3    | 文档回写             | `TUI/README.md` `/config` 两处；`HOST-UPGRADE` §3.2 第 8/12 行、§8 第 6 项、§5.3 新增第 18 行；`docs/BACKLOG.md` 清理条目、历史与基线；完成索引第 96 条；追踪文档归档 | `TUI/README.md`、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/BACKLOG.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`、本文件 | `check:docs:strict`、format、`git diff --check` 通过        |
| 4    | 未做项记录           | 在追踪文档与 `HOST-UPGRADE` §3.2/§8 保留 `time-context`、`origin`、workflow 待定说明；交用户决定 `time-context` 口径                                                  | 本文件、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`                                                                                                    | 无未说明的伪完成项                                          |

### 计划改动文件清单

1. `TUI/src/app/controller/command-actions.ts`
2. `TUI/src/app/adapter/host-config.ts`
3. `TUI/src/app/config-edit.ts`
4. `TUI/tests/config-edit.test.ts`
5. `TUI/README.md`
6. `c-spawn/TASKS.md`
7. `c-boundary/TASKS.md`
8. `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`
9. `docs/BACKLOG.md`
10. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`
11. `docs/archived/2026-12-20-rc4-leftover-verification.md`（本文件；关闭时由 `docs/implementation/` 移入）

### 明确不做

1. 不改 `time-context` 实时/历史行为（需用户先选口径）。
2. 不为 `origin: side/rewind` 添加未验证的过滤逻辑，不启用相关宿主功能。
3. 不改 pi-ai 配置或真实 `fff` / `fff-test` profile；不执行 `install.sh --sync`、不重启宿主。
4. 不做 workflow/子代理真机运行；不 commit（待用户确认）。

## 实现记录

1. 2026-12-20：登记条目为〔进行中〕，建本追踪文档并完成调研 / 决策 / 规划。
2. 外部核验：
   - `c-spawn`：`node --test tests/live.test.ts` → 2/2（真 herdr spawn/read/kill）；`pnpm -C c-spawn run test` → 98/98（skipped 0）。追记 `c-spawn/TASKS.md`。
   - `c-boundary`：`pnpm -C c-boundary run test` → 66/66（含真宿主 `block` 与执行前 `deny` 对照）。追记 `c-boundary/TASKS.md`。
   - post-execute 归属：检索 `c-*/src` / `TUI/src` / `preference-analysis/src` 无 `stage: "post-execute"` 判别者注册；`c-flow/src/gate.ts` 仅 `pre-execute`，`c-cascade/src/channels.ts` 仅观察。
   - pi-ai：核对真实 `fff/cordis.patch.yml:129-165` 与宿主 `dsh-llm-pi-ai/src/{config,catalog}.ts`；仅自定义 `tg` 显式模型 `ds41f` / `glm53f`，无内置模型 ID / Qwen，`compat.supportsDeveloperRole` 合法可选；无需改动。
   - `/config`：临时 `DSH_HOME`（profile 只挂 `dsh-base`，home patch 将 `agent-team.maxTasks` 覆盖为 128）起真宿主探针：`configEditor.edit(agent-team, …64)` 写 home patch、profile patch 未创建；`configEditor.edit(session-title, …7)` 写 profile patch、home 未变；探针 dispose 并删除临时目录。
3. `/config` 文案与断言：
   - `TUI/src/app/controller/command-actions.ts`：注释补「配置 patch（一般 profile patch，被 home patch 覆盖时写 home patch）」；不在集合提示改「不存在或无法唯一定位」；校验失败改「未写入配置 patch」。
   - `TUI/src/app/adapter/host-config.ts`：注释补落盘目标由宿主决定；不在集合提示同上。
   - `TUI/src/app/config-edit.ts`：列表空态改「活动条目里没有唯一 id 的条目」；列表脚注改「改写配置 patch（一般 profile，被 home 覆盖时写 home）」。
   - `TUI/tests/config-edit.test.ts`：`formatConfigEntries` 断言 `/改写配置 patch/`；非法值用例改捕获结果并断言 `/未写入配置 patch/`。
   - `TUI/README.md`：`/config` 两处说明同步为「配置 patch（一般 profile patch，被 home patch 覆盖时写 home patch）」。
4. 文档回写：`HOST-UPGRADE` 头部、§3.2 第 8/10/12/13 行、§5.2 状态行、§5.3 新增第 18 行、§8 第 6 项；`docs/BACKLOG.md` 清理条目、更新顺序说明 / 基线 / 完成历史（第 61–115 行）；完成索引第 96 条；本追踪文档归档。

## 偏差

1. 计划内补充：`/config` 相关文案还涉及 `config-edit.ts` 的列表空态 / 脚注与 `host-config.ts` 错误提示，与主文案同属一套口径，已一并更新；均已列入计划文件清单。
2. `/config` 落盘目标用临时 `DSH_HOME` 真宿主探针核对，未在真实 `fff` / `fff-test` profile 写盘（避免污染真实配置），探针未固化为常驻测试；宿主集成测试仍由 `c-boundary` 真宿主角例与 TUI 文案断言共同覆盖。
3. pi-ai 核对为配置与宿主源码只读核对，未另外发起模型请求；真实会话已使用 `tg/ds41f` 运行，宿主 schema 接受该配置。
4. 本轮只改 TUI 代码与相关文档；仅跑根 `check` / `build`、TUI 全量测试、`c-spawn` / `c-boundary` 全包测试，未重跑全仓 21 包测试（前序全仓 2904/2904 与本轮无关）。
5. 未做：`time-context` 行为（需用户选口径）、`origin: side/rewind`（宿主未启用且 TUI 不读 origin）、workflow/子代理真机运行（需真实模型交互）。

## 测试与证据

1. `node --test tests/live.test.ts`（`c-spawn/`）：`tests 2 / pass 2 / fail 0 / skipped 0`，diag `herdr 通道就绪: bin=/home/guochang/.local/bin/herdr, socket=/home/guochang/.config/herdr/herdr.sock`。
2. `pnpm -C c-spawn run test`：`tests 98 / pass 98 / fail 0 / skipped 0`。
3. `pnpm -C c-boundary run test`：`tests 66 / pass 66 / fail 0 / skipped 0`（含真宿主集成用例）。
4. 临时真宿主 `/config` 探针（`cwd` 仓库根，`DSH_HOME` 临时目录；已清理）输出：`after agent-team edit: home has maxTasks 64? true profile patch exists? false`；`after session-title edit: home changed? false profile has fallbackMaxWords 7? true`。
5. `node --test tests/config-edit.test.ts`（`TUI/`）：`tests 8 / pass 8 / fail 0`。
6. `pnpm -C TUI run check` 退出码 0；`pnpm -C TUI run build` 退出码 0；TUI 全量（干净环境）`tests 1359 / pass 1359 / fail 0 / skipped 0`。
7. `TEST_CACHE=0 pnpm run check` 21 包全 `OK`；`pnpm run build` TUI `OK`（其余缓存跳过）。
8. `pnpm run check:docs:strict` → `✓ check:docs 通过: 97 篇现行 Markdown / 712 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`git diff --check` 退出码 0；`format` 作用于改动文件。

## 收尾

1. 文档回写：`TUI/README.md`、`c-spawn/TASKS.md`、`c-boundary/TASKS.md`、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/BACKLOG.md`、完成索引第 96 条；本追踪文档归档至 `docs/archived/2026-12-20-rc4-leftover-verification.md`。
2. 遗留 / 待用户决定：
   - `time-context` 显示口径：实时路径忽略、历史路径显示普通用户块（含 `<system-reminder>` 外框）；候选为过滤 / 折叠为提示行 / 显式展示，需用户选定后另立条目实现。
   - `origin: side/rewind`：宿主未启用该功能、TUI 未读取 `origin`；待功能启用后另验。
   - workflow/子代理真机运行：需真实模型驱动 c-flow workflow 节点与子代理，保留人工真机验收。
   - 真实 `fff` 快照 TUI 仍为 08:32 构建，`04c5971a` 与本轮 `/config` 文案修正需 `--sync` + 重启后生效；`fff-test` link 已指向仓库新构建。
