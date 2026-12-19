# D4 `apply_patch` 裁定与 profile 配置核对（接取条目：`docs/BACKLOG.md`「`apply_patch` 等 D4 裁定与 profile 配置核对」）

状态：调研 / 决策 / 规划　　开启：2026-12-19　　关闭：未关闭
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 按用户裁定落地 D4：接受 rc.4 `apply_patch` 默认开启（profile 不写 `applyPatch: false`），并把 `apply_patch` 加入 `c-tool` 初始工具列表。
2. 按用户选定的推荐方案完成 profile 配置核对：`message-feedback` 冷会话、`workspace-changes.timeoutMs`、`subagent-model-selection-settings` 注释、`profiles/new-gen-batch7` 的 `task-engine` 陈旧行。
3. 只改仓内 `profiles/`，不同步真实 `~/.dsh/profiles/fff` / `fff-test`；同步 c-tool 文档、host 状态注记、根 README、BACKLOG 与完成索引。

## 调研 （来源：仓库源码 / 宿主 rc.4 包文档与源码 / 既有文档，2026-12-19）

1. **`apply_patch` 现状**：rc.4 `dsh-base` 删除 `tool-fs.applyPatch: false`，默认随 `edit` 开启；本仓三个 profile 均未覆盖 `tool-fs`。旧裁定 `docs/host/HOST-UPGRADE-0.2.2-rc.1.md:122` 与 rc.3 记录写明不启用，依据的旧代 `security-guard` / `hash_edit` 已不存在；`c-flow/src/gate.ts:24-30` 已把 `apply_patch` 列入只读阶段写类拦截名单。
2. **初始工具链**：`c-tool/src/config.ts:42-56` 的 `DEFAULT_INITIAL_TOOLS` 为 13 个宿主工具全名；`c-tool/cordis.patch.yml:15-28` 的 `initialTools` 显式重述同一份 13 个名单；仓内登记工具 8 个由各包 `initial: true` 决定（`c_tool_query` / `c_run` / `c_flow_*` 三件 / `c_file_*` 三件）。当前真机请求头 39 工具 = 21 初始完整（13 宿主 + 8 仓内）+ 18 短说明 / 占位。
3. **`apply_patch` 加入后的计数**：宿主初始 14 个（原 13 + `apply_patch`）+ 仓内 8 个 = 22 初始完整；非初始短说明 / 占位 18 → 17；请求头总数仍为 39。`apply_patch` 不在 `conditionalTools` / `plainWhenTools` 名单内，无需改条件名单。
4. **`message-feedback`**：rc.4 包文档说明其用途是在权威 Session 日志中保存已完成 assistant 消息的评分、分类与备注（`list` / `put` / `delete`），由 Web UI 逐消息 Like/Dislike 与反馈对话框消费；反馈不进入模型历史、不影响请求前缀。rc.4 中未挂载的存储会话需 `ctx.sessionController` 才能恢复解析，本仓 profile 未挂 `session-controller`，冷会话反馈会 `session/not-found`；TUI 不使用反馈 Remote，只消费 `feedback/record` 会话事件（`TUI/src/app/adapter/host-events.ts:1340`）。
5. **`workspace-changes.timeoutMs`**：rc.4 默认由 30000 降为 3000；`profiles/example` 与 `profiles/new-gen-batch4` 插入该行时未写 config；TUI 不展示改动卡片，尚无旧超时依赖方。
6. **`subagent-model-selection-settings`**：rc.4 源码 `model-selection-settings.ts` 的 `enabled` / `allowedModels` / `defaultModel` 均为 `Volatile`，`allowedRoutes()` 与 `defaultRoute()` 每次调用实时读取当前设置，改动对下一次委派立即生效；`defaultModel` 缺省为 `undefined`（子代理继承父路由）。`profiles/example/cordis.patch.yml:233` 注释「改完要新开会话才生效」已过时；启用但 `allowedModels` 为空或重复时调用会报 `INVALID_MODEL_SELECTION_SETTINGS`。
7. **`task-engine` 陈旧行**：`profiles/new-gen-batch7/cordis.patch.yml:47-50` 的 `task-engine` 行在 rc.5 与 rc.4 宿主均不存在，属无效 patch 行；该文件头部注释第 8 行仍写「任务引擎超时」。
8. **范围**：真实 `~/.dsh/profiles/fff` / `fff-test` 在仓库外，不在本次改动范围；仓内 `profiles/example`、`new-gen-batch4`、`new-gen-batch7` 为示例与冒烟 profile。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. `apply_patch`（D4）：
   - a 三个 profile 写 `applyPatch: false` 维持旧口径；
   - b 选定：**接受 rc.4 默认开启，不写 profile 覆盖，并把 `apply_patch` 加入 `c-tool` 初始工具列表**。
   - 理由：用户 2026-12-19 裁定「apply_patch 默认开启，并加入初始工具列表」；旧裁定依据的旧代写面守卫已不存在，`c-flow` 只读门禁已覆盖；初始工具保留完整定义、不走短说明与揭示，模型面直接可见完整 schema。
2. `message-feedback` 冷会话：
   - a 选定：**明确 TUI-only、不提供冷反馈，更新 profile 注释与文档；不增挂 `session-controller`**；
   - b 增挂 `@deepseek-ai/dsh-session-controller`；
   - c 停挂两处 `message-feedback` 插入行。
   - 理由：TUI 不使用反馈 Remote，当前无冷反馈需求；仅改注释与文档即可消除口径歧义，不增加控制面与依赖；后续有需求再升 b。
3. `workspace-changes.timeoutMs`：
   - a 选定：**接受 rc.4 默认 3000，不改配置，注释说明**；
   - b 显式写 `config: { timeoutMs: 30000 }`；
   - c 显式写其他值。
   - 理由：TUI 不展示改动卡片，无旧超时依赖；保留默认可少一处无收益配置。
4. `subagent-model-selection-settings`：
   - a 选定：**只更新过时注释为实时读取口径，不补 `defaultModel`**；
   - b 更新注释并补 `defaultModel`（需给 provider/model）；
   - c 不改。
   - 理由：`defaultModel` 一旦写入即绑定具体模型与端点，当前无默认路由需求；等有明确取值再加。
5. `task-engine` 陈旧行：
   - a 选定：**删除 `profiles/new-gen-batch7/cordis.patch.yml` 的 `task-engine` 行及对应注释，并更新头部注释**；
   - b 保留并确认宿主可忽略。
   - 理由：宿主 rc.5 / rc.4 均无该行，保留不会生效且易误导；`c-flow` 任务树不依赖它。
6. 改动范围：
   - a 选定：**只改仓内 `profiles/example`、`new-gen-batch4`、`new-gen-batch7` 与文档，不同步真实 `~/.dsh/profiles/fff` / `fff-test`**；
   - b 同时同步真实 profile 并重启真机验证。
   - 理由：先把仓内配置与文档定稿；真实 profile 属仓库外配置，改动与重启影响当前会话，需单独批准与安排。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务                 | 做法                                                                                                                                             | 涉及文件                                                                                                                                                                                    | 验收                                                                                  |
| ---- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 1    | `apply_patch` 初始集 | `DEFAULT_INITIAL_TOOLS` 与 `c-tool/cordis.patch.yml` 加 `apply_patch`；更新单测、README / DESIGN / PLAN / TASKS 的名单与计数                     | `c-tool/src/config.ts`、`c-tool/cordis.patch.yml`、`c-tool/tests/config.test.ts`、`c-tool/tests/apply.test.ts`、`c-tool/README.md`、`c-tool/DESIGN.md`、`c-tool/PLAN.md`、`c-tool/TASKS.md` | `pnpm -C c-tool run check / build / test`；默认名单 14 宿主项含 `apply_patch`         |
| 2    | profile 配置核对     | 按决策 2-6 更新 `profiles/example`、`new-gen-batch4` 注释；删除 `new-gen-batch7` 的 `task-engine` 行并更新头部注释；更新 `profiles/README.md`    | `profiles/example/cordis.patch.yml`、`profiles/new-gen-batch4/cordis.patch.yml`、`profiles/new-gen-batch7/cordis.patch.yml`、`profiles/README.md`                                           | YAML 可解析；`--dump-config` 无 `task-engine` 报错（若执行）；diff 仅注释与删除陈旧行 |
| 3    | 文档与状态注记       | 更新 host 2.x/3.2/3.3/5.1/5.2/5.3/8、旧升级注记、`HOST-PACKAGES`、`AGENT-COMPOSITION`、`new-generation` 计数、根 README 双语、BACKLOG 与完成索引 | 见下方清单                                                                                                                                                                                  | `pnpm run check:docs:strict` 通过；无旧口径残留                                       |
| 4    | 验证与收尾           | `check` / `build` / `test`、`check:docs:strict`、`format`、`git diff --check`；归档追踪文档、清理 BACKLOG 条目、登记完成索引                     | 本文件、BACKLOG、完成索引                                                                                                                                                                   | 全仓验证通过；文档与索引一致                                                          |

### 计划改动文件清单

1. c-tool：`c-tool/src/config.ts`、`c-tool/cordis.patch.yml`、`c-tool/tests/config.test.ts`、`c-tool/tests/apply.test.ts`、`c-tool/README.md`、`c-tool/DESIGN.md`、`c-tool/PLAN.md`、`c-tool/TASKS.md`。
2. profiles：`profiles/example/cordis.patch.yml`、`profiles/new-gen-batch4/cordis.patch.yml`、`profiles/new-gen-batch7/cordis.patch.yml`、`profiles/README.md`。
3. host 文档：`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/host/HOST-UPGRADE-0.2.2-rc.1.md`、`docs/host/HOST-UPGRADE-0.2.2-rc.3.md`、`docs/host/HOST-PACKAGES.md`、`docs/host/AGENT-COMPOSITION.md`。
4. 方案与根文档：`docs/new-generation/IMPLEMENTATION.md`、`docs/new-generation/PACKAGES.md`、`README.md`、`README.zh.md`。
5. 流程文档：`docs/BACKLOG.md`、`docs/implementation/2026-12-19-d4-apply-patch-profile.md`（本文件；关闭时移入 `docs/archived/`）、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`。

### 明确不做

1. 不同步真实 `~/.dsh/profiles/fff` / `fff-test`，不重启真实宿主、不修改仓库外配置。
2. 不增挂 `session-controller`、不停挂 `message-feedback`、不写 `workspace-changes.timeoutMs`、不补 `defaultModel`。
3. 不改 `c-flow` 门禁、不改 `tool-fs` 行、不改 `apply_patch` 工具实现（宿主提供）。
4. 不处理 TUI `/tools`、`/fork`、e2e 重跑、两处测试竞态与环境依赖项。
5. 不提交、不推送（按标准流程检查点询问）。

## 实现记录

1. 2026-12-19：登记 `docs/BACKLOG.md` 条目为〔进行中〕，建本追踪文档并完成调研 / 决策 / 规划；用户裁定 D4「apply_patch 默认开启并加入初始工具列表」，其余 5 项按推荐方案；决策文档合并到关闭后提交。
2. 2026-12-19：`c-tool/src/config.ts:35-58` 的 `DEFAULT_INITIAL_TOOLS` 增 `apply_patch`（13 → 14，位置在 `edit` 后）；`c-tool/cordis.patch.yml:15-29` 的 `initialTools` 同步增 `apply_patch`，注释改为 14 个并注明 2026-12-19 D4；`c-tool/tests/config.test.ts` 更新缺省名单断言（含 `apply_patch`、长度 14、未命中数 11 → 12）；`c-tool/tests/apply.test.ts` 注释同步。
3. 2026-12-19：`c-tool/README.md`（状态、`initialTools` 表与清单、D4 计数 22 初始完整 + 17 短说明 / 占位）、`c-tool/DESIGN.md`（缺省名单）、`c-tool/PLAN.md`（§9 追记第 3 条）、`c-tool/TASKS.md`（真机验证段后补后续变更）同步。
4. 2026-12-19：`profiles/example/cordis.patch.yml` 与 `profiles/new-gen-batch4/cordis.patch.yml` 在 insert 段补 D6 注释（`message-feedback` TUI-only、冷会话 `session-not-found`；`workspace-changes` 接受默认 3000）；`profiles/example` 子代理白名单注释改为 rc.4 实时采样口径（无需新开会话、不写 `defaultModel` 即继承父路由）；`profiles/new-gen-batch7/cordis.patch.yml` 删除 `task-engine` 行与注释并更新头部注释。
5. 2026-12-19：`docs/host/HOST-UPGRADE-0.3.0-rc.4.md` 同步（实装注记、profile 兼容结论 1/3/4/5/6、§3.2 第 2–5 项、§3.3 第 4 项、§5.1 D4/D6、§5.2 状态、§5.3 第 2/7 行与新增第 9 行、§8 第 5 项与未确认项 5/6）；其余文档由 agent-7 并行同步（见后）。
6. 2026-12-19：YAML 解析验证：`profiles/example`（19 项）、`profiles/new-gen-batch4`（18 项）、`profiles/new-gen-batch7`（11 项）、`c-tool/cordis.patch.yml`（1 项）均通过 Python `yaml.safe_load`；`c-tool/cordis.patch.yml` 的 `initialTools` 14 项与 `DEFAULT_INITIAL_TOOLS` 一致，`apply_patch` 不在 `conditionalTools`。
7. 2026-12-19：`pnpm run check` 21 包 `OK`；`pnpm run build` 21 包 `OK`；`pnpm -C c-tool run test` → `tests 101 / pass 101 / fail 0`；构建产物 `c-tool/dist/src/config.js` 的 `DEFAULT_INITIAL_TOOLS` 14 项含 `apply_patch`。
8. 2026-12-19：agent-7 同步 9 篇文档——`README.md` / `README.zh.md` 去掉 rc.4 后续项中的 `apply_patch` 与 profile 配置核对；`docs/new-generation/IMPLEMENTATION.md` 与 `PACKAGES.md` 计数改 22 初始完整 + 17 短说明 / 占位；`profiles/README.md` 待核对项改为 D4/D6 已裁定口径；`docs/host/HOST-PACKAGES.md`、`AGENT-COMPOSITION.md` 计数与状态同步；`HOST-UPGRADE-0.2.2-rc.1.md`、`rc.3.md` 的 D4 注记更新。
9. 2026-12-19：全仓收尾检查——隔离环境 `TEST_CACHE=0 pnpm run test` 21 包全 `OK`；`pnpm run check:docs:strict`、`git diff --check` 与 `format` 通过；BACKLOG 条目清理、完成索引第 85 条、追踪文档归档与临时物清理完成。

## 偏差

1. 真实 profile 未同步：按 D6 选 a，仅改仓内 `profiles/example`、`new-gen-batch4`、`new-gen-batch7` 与文档；真实 `~/.dsh/profiles/fff` / `fff-test` 未改、未重启验收。
2. 未做真机验证：`apply_patch` 初始工具与 profile 注释改动未在真实宿主重启验证；以 `c-tool` 101 例、构建产物默认名单探针、YAML 解析与全仓测试作为机械验收。
3. `apply_patch` 旧裁定文本保留作历史：`HOST-UPGRADE-0.2.2-rc.1.md:122` 与 `rc.3` 的当时结论保留，仅在注记中说明已由 D4 取代；未重写历史记录。
4. 条目范围外未做：`pi-ai` 模型目录与真实 profile 配置核对、`time-context` 显示、`configEditor` 落盘、e2e 重跑与 TUI `/tools`、`/fork` 均未处理。

## 测试与证据

1. **c-tool**：`pnpm -C c-tool run check` → 退出码 0；`pnpm -C c-tool run test` → `tests 101 / pass 101 / fail 0`（配置断言：`DEFAULT_INITIAL_TOOLS` 14 项含 `apply_patch`，原 `unknown.length` 11 → 12）。
2. **全仓静态与测试**：`pnpm run check` → 21 包 `OK`；`pnpm run build` → 21 包 `OK`；Node `v26.15.1` 隔离环境（`env -u DSH_RESTART_FILE` + 空 `XDG_CONFIG_HOME`）`TEST_CACHE=0 pnpm run test` → 退出码 0、21 包全 `OK`（`pass 2878 / fail 0 / skipped 1`，TUI 1337、c-tool 101）。
3. **YAML 与产物探针**：3 份 profile 与 `c-tool/cordis.patch.yml` 经 Python `yaml.safe_load` 解析通过（19 / 18 / 11 / 1 项）；`c-tool/cordis.patch.yml` 的 `initialTools` 14 项与 `DEFAULT_INITIAL_TOOLS` 一致；`node` 加载 `c-tool/dist/src/config.js` 输出 `14 true read,glob,grep,ask_user_question,skill,write,edit,apply_patch,read_image,job_output,job_list,job_kill,web_search,web_fetch`。
4. **文档与差异检查**：改动 Markdown 与 TS 已执行 `format`（带注释 YAML 按其例外不格式化，仅做 YAML 解析）；`pnpm run check:docs:strict` → `✓ check:docs 通过: 97 篇现行 Markdown / 710 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`git diff --check` 退出码 0。
5. **范围检查**：`git grep` 核对旧口径——`21 初始完整 + 18 短说明` 仅保留在 `c-tool/PLAN.md`、`c-tool/TASKS.md` 历史记录与 `HOST-UPGRADE` 历史/已注明处；`task-engine` 仅保留 TUI 旧代只读槽位、旧升级文档历史与 `profiles/example` 迁移对照注释；`profiles/new-gen-batch7/cordis.patch.yml` 已无 `task-engine` 行；真实 profile 未改。

## 收尾

1. 回写文档：`c-tool` 8 文件、3 份 profile YAML、`profiles/README.md`、host 5 篇、new-generation 2 篇、根 README 双语；BACKLOG 基线与历史完成句同步。
2. BACKLOG 清理：`docs/BACKLOG.md` 移除「`apply_patch` 等 D4 裁定与 profile 配置核对」条目，完成记录补入历史完成句。
3. 完成登记：`docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 追加第 85 条；BACKLOG 历史完成句范围改为第 61–104 行。
4. 追踪文档归档：本文件从 `docs/implementation/` 移入 `docs/archived/2026-12-19-d4-apply-patch-profile.md`。
5. 临时物清理：无仓内临时文件新增；`tmp/` 为空；未改真实 profile、tmux 会话或仓库外配置；`c-tool/dist/` 重建产物位于已忽略目录。
6. 遗留风险：① 真实 `fff` / `fff-test` 仍用旧 `c-tool` 安装副本与旧 profile（不写 `applyPatch:false`，但 `apply_patch` 仍以短说明/占位呈现），需用户择时同步并重启后才会变成 22 初始完整 + 17 短说明 / 占位；② `c-tool` 初始工具在 `apply_patch` 尚未提供时（例如宿主未挂 `tool-fs`）不告警、保留初始身份，与既有精确名口径一致；③ 未做真机验证。
7. 关闭点提交：待用户确认；提交范围与粒度由用户决定。
