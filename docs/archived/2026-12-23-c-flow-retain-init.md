# c-flow 动态保持位初始化触发点（接取条目：`docs/BACKLOG.md`「c-flow：动态保持位缺少初始化触发点（新会话无「开始任务时优先建任务树」提示）」）

状态：关闭　　开启：2026-12-23　　关闭：2026-12-23
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

补齐 `c-flow` 动态保持位的初始化触发点：`c-flow` 挂载且 `c-memory` 可用时，新进程首个根会话首回合的保持位就有「开始任务时优先建任务树」；`session/created` 按当前根会话树刷新（新会话写常驻提示、恢复会话写当前清单）；暂停态回合末按当前会话树兜底刷新。不改 `c-memory` 保持位 owner 模型与接口、不改 `c-push`、不改推进 / 验收 / 门禁逻辑。

## 调研

1. 动态保持位写入入口：`c-flow/src/checklist.ts:113` 的 `refreshChecklist` 经 `store.memorizeChecklist` 调 `cMemory.memorize("c-flow", …)`；无活跃树写 `NO_TREE_CHECKLIST`「开始任务时优先建任务树」（`c-flow/src/checklist.ts:88`）。
2. 生产调用点只覆盖已有树操作与推进：`c-flow/src/index.ts:460`（建根）、`:517`（分解）、`:766`（回滚）、`:818`（`flow set`）、`:925`（`continue` 复位）与 `c-flow/src/engine.ts` 的 `runOnce` / 验收出口；装配期、会话创建、暂停态回合末均未刷新。`refreshChecklistFor`（`c-flow/src/checklist.ts:135`，现读树后刷新，无树写常驻提示）只在 `c-flow/tests/checklist.test.ts` 使用。
3. 新会话路径：`onTurnEnd` 在 `cPush.status().mode === "paused"` 时直接返回（`c-flow/src/engine.ts:870` 附近）；`c-push` 进程重启后默认 `paused`（`c-push/README.md:37`）；即使自动推进，`runOnce` 读到无树也直接返回而不刷新。故全新会话写不出常驻提示。
4. 本会话（`DSH_PROFILE=fff`，`DSH_SESSION_ID=tui-mxzzof3d-9pklt8iy`）实测：保持位只有 `c-tool:revealed:…:bash` 一条；会话 S 级库 `c-memory/session.db` 的 `entries` 表只有 `c-tool|revealed-tools`，无 `flow-*` 分类，确认 `c-flow` 已挂载（工具面有 `c_flow_*`）但从未触发保持位刷新。
5. 宿主事件面：`session/created` 与 `turn/end` 均在 `c-cascade` 18 事件表内，`session/created` 实参 `(session)`、notify（`c-cascade/src/channels.ts:44-50`、`docs/host/DSH-CTX-API.md:38`）；`c-flow` 已有 `isSubagentSession` / `isSideSession` / `sessionIdOf` 过滤工具（`c-flow/src/hosts.ts:124-155`）。
6. 测试面：`c-flow/tests/fake-host.ts` 提供假 `cCascade`（`emit` / `count`）与 `FakeMemory.memorizeCalls`；现有断言多取 `at(-1)`，仅 `checklist.test.ts` / `store.test.ts` 直接测纯函数时按绝对次数断言；`assemble.test.ts` 断言 `turn/end` 订阅数 1 / 卸载后 0。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 初始化触发点（用户 2026-12-23 选定「基本可以」的三处方案）：
   - a 选定：装配期种子 + `session/created` 按会话刷新 + 暂停态 `turn/end` 兜底。
   - b 仅装配期种子；
   - c 仅订阅 `turn/start` / 每回合刷新。
   - 理由：装配期种子保证 `c-memory` 可用时首回合必有提示；`session/created` 区分新会话与恢复会话并避免继承上一会话清单；暂停态回合末兜底覆盖恢复会话未触发 `session/created` 的情况；`turn/start` 异步写入与首步上下文装配存在竞态。
2. 装配期写入方式：
   - a 选定：`refreshChecklist(storeOf(), undefined, warner)` 直接写 `NO_TREE_CHECKLIST`。
   - b `refreshChecklistFor(storeOf(), undefined, warner)` 现读树。
   - 理由：装配期无会话 id，`refreshChecklistFor` 会按未指定会话读树（口径不明）；直接写常驻提示最确定，恢复会话由 `session/created` / 回合末校正。
3. `session/created` 过滤与锁：
   - a 选定：跳过子代理与 side 会话，取 `sessionIdOf([session])` 后刷新，不改 `rootSessionId` 锁。
   - b 在 `session/created` 抢占根会话锁。
   - 理由：锁语义现由 `turn/end` 首个根会话持有，改锁会扩大改动面；单槽覆盖问题登记为遗留。
4. 暂停态兜底位置：
   - a 选定：`onTurnEnd` 通过根会话锁与 `inFlight` 检查后，在 `cPush` 缺面、`status()` 抛错、`paused` 三条返回分支前调 `refreshChecklistFor`。
   - b 仅在 `paused` 分支调 / 不改 `engine.ts`。
   - 理由：三条分支都意味着本轮不推进，按当前会话树刷新保持位可覆盖恢复会话首回合；`inFlight` 时 `runOnce` 已自行刷新，跳过避免并发写。
5. 多根会话共用一个 `c-flow` 保持位：
   - a 选定：保持现状，本次不改；同进程多根会话后触发者覆盖前者登记为遗留风险。
   - b 改 `c-memory` 保持位按会话隔离。
   - 理由：b 涉及 `c-memory` 接口与渲染口径，超出本条目范围。
6. 流程：标准流程（改动涉及 3 个以上文件与超过 50 行）。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务             | 做法                                                                                                                                                                                                                                                                                                                                                                                          | 涉及文件                                                                                              | 验收                                                           |
| ---- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 1    | 装配期与订阅     | `index.ts`：`CascadeFace` 事件类型扩到 `"turn/end" \| "session/created"`；`refreshChecklistFor`、`isSubagentSession`、`isSideSession` 导入；新增装配种子（`storeOf()` 可用即写 `NO_TREE_CHECKLIST`，否则 `retryOnReady` 补写）；`cCascade` 接线增 `session/created` 订阅（过滤子代理 / side，取会话 id，记 `noteSession`，调 `refreshChecklistFor`），两订阅各自 try/catch 并推入 `disposers` | `c-flow/src/index.ts`                                                                                 | 装配后保持位写常驻提示；`session/created` 订阅注册且卸载后为 0 |
| 2    | 暂停态回合末兜底 | `engine.ts`：导入 `refreshChecklistFor`；`onTurnEnd` 在 `cPush` 缺面、`status()` 抛错、`paused` 三条分支返回前，`deps.getStore()` 可用时调 `refreshChecklistFor`；不改推进状态与节点                                                                                                                                                                                                          | `c-flow/src/engine.ts`                                                                                | 暂停态回合末按树刷新且节点状态不变                             |
| 3    | 用例             | 新增 `checklist-init.test.ts`：装配种子、`ready` 补写、`session/created` 无树 / 有树 / 子代理 / side / 无 id、暂停态 / 缺面 / `status` 抛错回合末兜底、卸载后不写；更新 `assemble.test.ts` 的 `session/created` 订阅计数断言；`hosts.ts` 补 `sessionIdOf` 注释（行为不变）                                                                                                                    | `c-flow/tests/checklist-init.test.ts`（新增）、`c-flow/tests/assemble.test.ts`、`c-flow/src/hosts.ts` | 新增用例与既有 `c-flow` 全量用例通过                           |
| 4    | 文档与收尾       | 回写 `c-flow/DESIGN.md` §4.2 刷新时机表与 §4.2 说明、`c-flow/README.md` 任务清单 / 接线口径、`c-flow/PLAN.md` 偏差（如有）；跑 `format`、`check`、`test`、`build`、`check:docs`；补本追踪文档测试与收尾节；关闭时移除 BACKLOG 条目并归档本文件                                                                                                                                                | `c-flow/DESIGN.md`、`c-flow/README.md`、`c-flow/PLAN.md`、本文件、`docs/BACKLOG.md`、`docs/archived/` | 门禁通过；文档与实现一致                                       |

### 计划改动文件清单

1. `c-flow/src/index.ts`
2. `c-flow/src/engine.ts`
3. `c-flow/src/hosts.ts`
4. `c-flow/tests/checklist-init.test.ts`（新增）
5. `c-flow/tests/assemble.test.ts`
6. `c-flow/DESIGN.md`
7. `c-flow/README.md`
8. `c-flow/PLAN.md`
9. `docs/BACKLOG.md`
10. `docs/implementation/2026-12-23-c-flow-retain-init.md`（本文件，关闭后移入 `docs/archived/`）
11. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`（关闭时补记第 108 条；属收尾完成索引记账，不改代码）

### 明确不做

1. 不改 `c-memory` 保持位 owner 模型、接口与渲染；不改 `c-push`。
2. 不改推进、验收、门禁、命令与工具逻辑；不新增配置键。
3. 不自动同步或重启真实 `~/.dsh/profiles/fff`；真机确认由用户执行，或在用户批准后同步。
4. 不自动 commit / push。

## 实现记录

1. 2026-12-23：登记 `docs/BACKLOG.md` 条目为〔进行中〕，建本追踪文档；完成调研与决策 / 规划。
2. `c-flow/src/index.ts`：`CascadeFace.subscribe` 事件类型扩到 `"turn/end" | "session/created"`；导入 `refreshChecklistFor` 与 `isSubagentSession` / `isSideSession`；`cCascade` 接线增 `session/created` 订阅（跳过子代理与 side、取 `sessionIdOf([session])`、记 `noteSession`、`refreshChecklistFor(storeOf(), sessionId, warner)`），与 `turn/end` 订阅各自 try/catch 并推入 `disposers`；新增装配期 `seedInitialChecklist`（`storeOf()` 可用即 `refreshChecklist(store, undefined, warner)`，否则 `retryOnReady` 补写一次）。
3. `c-flow/src/engine.ts`：导入 `refreshChecklistFor`；`onTurnEnd` 通过根会话锁与 `inFlight` 检查后，在 `cPush` 缺面、`status()` 抛错、`paused` 三条不推进分支返回前调用 `refreshForSession()`（按当前 `sessionId` 现读树刷新保持位，不改节点与推进状态）。`c-flow/src/hosts.ts` 同步 `sessionIdOf` 注释。
4. `c-flow/tests/checklist-init.test.ts`（新增 10 例）：装配种子、`cMemory` 缺面后 `ready` 补写、`session/created` 新会话写常驻提示 / 恢复会话写当前清单 / 跳过子代理与 side 与无 id / `rewind` 仍刷新、暂停态回合末按树刷新且不推进、无树暂停兜底、`cPush` 缺面与 `status()` 抛错兜底、卸载后订阅注销且不再写。`c-flow/tests/assemble.test.ts` 补 `session/created` 订阅与注销断言。
5. 文档：`c-flow/DESIGN.md` §3.1 与 §4.2（刷新时机表补 9–11 行与初始化触发点说明）、`c-flow/README.md` 任务清单 / 依赖 / 目录结构（测试文件 22 → 23）、`c-flow/PLAN.md` 第 12 节追记。
6. 构建产物冒烟：直接用 `c-flow/dist/src/index.js` 装配（假 ctx / 假 cMemory / 假 cCascade），确认装配种子写 `NO_TREE_CHECKLIST`、`session/created` 回调触发读树刷新、子代理会话跳过；临时脚本未落盘。
7. 隔离真宿主验证（2026-12-23）：用临时 `DSH_HOME=tmp/e2e/dsh-home`、仓内 `profiles/new-gen-batch7`（`link:` 指向仓内已构建产物）与临时本地捕获模型服务（`--patch` 指向 `127.0.0.1:18787`）起一次 TUI，首帧后发送一句普通用户消息；捕获到的第 1 个模型请求体系统提示含 `[c-memory] 跨压缩保持项（1 条；本会话内一直有效）`，其中列出 `1. c-flow` 与 `开始任务时优先建任务树`，首回合未调用任何 `c_flow_*` 工具即生效。验证脚本为一次性内存脚本，临时 patch 与本次新建会话目录已清理，无残留进程 / 文件；因本地捕获服务 keep-alive 未退出，验证命令以超时结束，但断言输出在超时前全部取得。
8. 2026-12-23 询问点：用户选择暂不同步真实 `fff` profile、不现在提交（合并到关闭后一次提交）；改动留在工作区，待人工确认后进入关闭与收尾提交。
9. 2026-12-23 真机确认：用户自行同步真实 `fff` profile（`c-flow/dist` 快照 mtime 18:56）并重启宿主；检查确认：本会话保持位出现 `1. c-flow / 开始任务时优先建任务树`（未调用任何 `c_flow_*` 工具）；`~/.dsh/profiles/fff/node_modules/@dsh-toolset/c-flow/dist` 与仓内 `c-flow/dist` 逐文件一致（`diff -rq` 退出码 0）；`dist/src/index.js` 含 `session/created` 3 处、`dist/src/engine.js` 含 `refreshForSession` 4 处；`fff/cordis.patch.yml` 中 `c-flow` 条目启用。人工确认通过。

## 偏差

无。

## 测试与证据

1. 机械验收（2026-12-23，最终改动后）：
   - `pnpm -C c-flow run check`：退出码 0。
   - `pnpm -C c-flow run test`：`tests 240 / pass 240 / fail 0`（改动前 230 例，新增 10 例）。
   - `pnpm run check`：21 包通过（20 包 CACHE，`c-flow` OK；`c-flow-plan` / `c-flow-pipeline8` 因 c-flow 变更重跑，均 OK）。
   - `pnpm run build`：21 包通过（`c-flow` / `c-flow-plan` / `c-flow-pipeline8` OK）。
   - `pnpm run test`：`c-flow pass 240 fail 0`、`c-flow-plan pass 13 fail 0`、`c-flow-pipeline8 pass 13 fail 0`，其余 18 包 CACHE。
   - `pnpm run check:docs`：`✓ check:docs 通过: 97 篇现行 Markdown / 721 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
   - 改动文件已执行 `format`；`c-flow` 源文件与文档无格式差异。
2. 构建产物冒烟：装配后保持位为 `开始任务时优先建任务树`；`session/created` 回调执行读树（假 cMemory 缺 `read` 时被 `refreshChecklistFor` 捕获并告警，不抛错）；子代理会话未触发刷新。
3. 隔离真宿主验证（2026-12-23）：新会话首回合请求体的系统提示出现 `[c-memory] 跨压缩保持项（1 条…）1. c-flow / 开始任务时优先建任务树`，证明装配 / 会话初始化在真宿主生效；屏幕同时出现首帧与模型回执。同进程新开会话、恢复有活跃树会话后回合末显示当前任务清单由 `checklist-init.test.ts` 覆盖。
4. 真机确认（2026-12-23 用户同步并重启后）：当前会话保持位已注入 `[c-memory] 跨压缩保持项` 第 1 条 `c-flow / 开始任务时优先建任务树`，首回合未调用任何 `c_flow_*` 工具；真实 `fff` 安装的 `c-flow/dist` 与仓内构建逐文件一致，源码特征（`session/created`、`refreshForSession`）在位，条目启用；确认生效。

## 收尾

1. 文档回写：`c-flow/DESIGN.md` §3.1 / §4.2、`c-flow/README.md` 任务清单 / 依赖 / 目录结构、`c-flow/PLAN.md` 第 12 节已与实现同步。
2. 完成登记与清理：`docs/BACKLOG.md` 条目标完成并移除，基线与历史段同步（§1 现无未完成条目）；`docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 追加第 108 条，BACKLOG 引用行号范围同步为第 61–127 行。
3. 归档：本文件从 `docs/implementation/2026-12-23-c-flow-retain-init.md` 移入 `docs/archived/2026-12-23-c-flow-retain-init.md`；`docs/implementation/` 空目录删除。
4. 遗留项：同进程多根会话共用 `c-flow` 单槽保持位，后触发者覆盖前者（现有设计限制，本次不改）；恢复会话未触发 `session/created` 时首回合可能先显示常驻提示，回合末兜底纠正（用例覆盖）。
5. 临时物清理：隔离真宿主验证的临时 patch 与新建会话目录已清理，无残留进程 / 文件；`tmp/e2e` 既有夹具未动。
6. 提交：按用户选择合并为关闭后一次提交（`fix(c-flow): 补齐保持位初始化触发点`），不 push。
