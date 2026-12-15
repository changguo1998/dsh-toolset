# 调整初始工具集（挂 ask_user_question、停挂 tool-todo / tool-goal、移出 bash 等）

状态：关闭　　开启：2026-12-15　　关闭：2026-12-15
本文件是本任务唯一的追踪文档与文档改动位置；计划外文件不改。

## 目标

按用户 2026-12-15 的裁定调整初始工具与工具面，共四项：

1. 初始工具定为 21 个：
   - 宿主 13 个：`ask_user_question` / `edit` / `glob` / `grep` / `job_kill` / `job_list` / `job_output` / `read` / `read_image` / `skill` / `write` / `web_search` / `web_fetch`。
   - 仓内登记 8 个：`c_tool_query` / `c_run` / `c_flow_*`（`c_flow_decompose` / `c_flow_run` / `c_flow_status`）/ `c_file_*`（`c_file_structure` / `c_file_search` / `c_file_refs`）。
   - `bash`、`c_channel`、`c_group`、`coagent` 移出初始（改为短说明 + 揭示）；其余未提及工具保持非初始。
2. 挂载 `ask_user_question`：TUI bundle 插入宿主 `tool-ask-user`（`@deepseek-ai/dsh-tool-ask-user`），并把它加入初始。
3. 停挂 `tool-todo`、`tool-goal`：模型面移除 `todo_write`、`create_goal`、`get_goal`、`update_goal`；`goal` 服务与 `/goal` 命令保留。
4. 三处 profile 同口径：`profiles/example/cordis.patch.yml`、`profiles/new-gen-batch7/cordis.patch.yml`、当前 `~/.dsh/profiles/fff/cordis.patch.yml`。

完成判据：`pnpm run check` / `build` / `check:docs` 全绿；受影响包与 TUI 测试全过（全量 `pnpm run test` 仅剩 c-spawn live 的既有 herdr socket 失败）；三处 profile 的停挂条目与 TUI bundle 的 `tool-ask-user` 落位；文档、BACKLOG 与完成索引收束。

## 调研

1. 当前会话首个请求头共 42 个工具（宿主 28 + 本仓 14）；其中完整定义 15 个 = 缺省 `initialTools` 命中的 11 个宿主工具 + 登记声明 `initial: true` 的 4 个（`c_tool_query` / `c_channel` / `c_group` / `coagent`）。缺省名单第 12 个 `ask_user_question` 未命中：`dsh-base` 不挂 `@deepseek-ai/dsh-tool-ask-user`（仅 `dsh-sdk-app` / `dsh-web-app` 挂），旧代由 TUI bundle 自插（`git show 72ff0f08:TUI/cordis.patch.yml`）。
2. 新代 TUI 已有问答面板与 `user-questions/request` waterfall 应答链（`TUI/src/app/adapter/host-question.ts`、`TUI/src/main.ts:426`），`dsh-base` 已挂 `user-questions` 服务；只缺模型侧 `tool-ask-user` 挂载。
3. 初始工具由两处决定：`c-tool` 的 `initialTools` 只对宿主工具生效（`c-tool/src/host.ts:429`）；经 `cTool.register` 登记的工具只认各自声明 `initial: true`（`c-tool/src/index.ts:275`）。`c_flow_*` / `c_file_*` / `c_run` 由包内登记，因此走方案二（各自声明初始）；`c_channel` / `c_group` / `coagent` 的初始来自各自代码的 `initial: true`，需去掉。
4. `web_search` / `web_fetch` 带宿主 `when`，当前在缺省 `plainWhenTools` 6 个中；加入初始名单后仍须留在 `plainWhenTools`，否则会被当作白名单外条件工具静态移出（`c-tool/src/host.ts:435-442`）。
5. `tool-todo`、`tool-goal` 由 `dsh-base` 挂载，只能在 profile 用户 patch 以 `- id:` + `disabled: true` 停用；`profiles/new-gen-batch4/cordis.patch.yml:85-90` 已有同款先例（该临时 profile 还多停了 `goal` / `goal-round-driver` / `command-goal`）。
6. `profiles/example` 是 `scripts/install.sh` 的资产模板（`scripts/install.sh:38`）；`fff` 主 profile 为 `file:` 快照，改仓库后需用户自行执行安装脚本刷新（`--sync` 只更新清单与 hmr 生成区，不会合并既有 `cordis.patch.yml`，故当前 `fff` patch 直接改）。
7. 现状 `profiles/example/cordis.patch.yml:72`、`~/.dsh/profiles/fff/cordis.patch.yml:72` 的 c-flow 注释写「停挂在部署层，不在本文件」；`profiles/new-gen-batch4/README.md:19` 写「在用 profile 的 goal / todo 停挂留到切换时」；`c-flow/DESIGN.md:12` 写「部署层停挂」——本次均需同步口径。

## 决策

已定（用户 2026-12-15 裁定）：

1. 初始集合与排除项：按上述 21 个；`bash` 明确移出；`c_channel` / `c_group` / `coagent` 移出。
2. 实现机制选方案二：不在 `initialTools` 里写通配符；宿主 13 个用完整名字，仓内 8 个由各自包登记声明 `initial: true`。
3. 挂载 `ask_user_question`：在 TUI bundle 的 `cordis.patch.yml` 插入 `tool-ask-user`（TUI 已有问答面板，挂载点归 TUI）。
4. 停挂 `tool-todo`、`tool-goal`：只停这两个模型面工具条目；`goal` 服务、`goal-round-driver`、`command-goal` 保留。
5. 三处 profile 都改：`profiles/example`、`profiles/new-gen-batch7`、当前 `~/.dsh/profiles/fff/cordis.patch.yml`。
6. 刷新由用户自行执行安装脚本；本任务不改写 `scripts/install.sh`，也不代为刷新。

## 规划

阶段一（登记）：BACKLOG 条目与追踪文档。

阶段二（初始列表）：`c-tool` 缺省 `initialTools` 改 13 个宿主全名（保留 `plainWhenTools` 6 个）；`c_flow` / `c_file` / `c_run` 登记声明 `initial: true`；`c_channel` / `c_group` / `c_spawn` 改为 `initial: false`；各包文档与测试同步。

阶段三（挂载与停挂）：TUI bundle 插入 `tool-ask-user` 并更新 TUI 文档、e2e 用例文案；三处 profile 停挂 `tool-todo` / `tool-goal` 并同步过时注释与文档。

阶段四（验收与收尾）：format、`check` / `build` / `check:docs`、TUI 与全量测试；追踪文档归档、BACKLOG 清理、完成索引追加；汇报并询问提交。

逻辑验收标准：

1. 缺省 `c-tool` `initialTools` 为 13 个宿主全名（含 `ask_user_question`、`web_search`、`web_fetch`，不含 `bash`），无通配符；`plainWhenTools` 仍为 6 个。
2. `c_flow_*`（3）、`c_file_*`（3）、`c_run` 的登记声明 `initial: true`；`c_channel`、`c_group`、`coagent` 的登记声明 `initial: false`。
3. TUI bundle 插入 `tool-ask-user`；三处 profile 均停挂 `tool-goal` 与 `tool-todo`。
4. 自动验收全绿（`c-spawn` live 既有失败除外）；文档与代码、配置一致。

## 计划改动文件清单

1. `docs/BACKLOG.md`、`docs/implementation/2026-12-15-tool-initial-set.md`（本文件）。
2. `c-tool/src/config.ts`、`c-tool/cordis.patch.yml`、`c-tool/README.md`、`c-tool/DESIGN.md`、`c-tool/tests/config.test.ts`、`c-tool/tests/host.test.ts`（按需）、`c-tool/tests/apply.test.ts`（按需）。
3. `c-flow/src/tools.ts`、`c-flow/tests/tools.test.ts`、`c-flow/DESIGN.md`。
4. `c-file/src/types.ts`、`c-file/src/tools.ts`、`c-file/tests/apply.test.ts`。
5. `c-run/src/tool.ts`、`c-run/tests/tool.test.ts`。
6. `c-channel/src/tool.ts`、`c-channel/tests/tool.test.ts`、`c-channel/README.md`。
7. `c-group/src/tool.ts`、`c-group/tests/tool.test.ts`、`c-group/README.md`、`c-group/TASKS.md`。
8. `c-spawn/src/tool.ts`、`c-spawn/tests/tool.test.ts`。
9. `TUI/cordis.patch.yml`、`TUI/README.md`、`TUI/docs/DESIGN.md`、`e2e/new-gen.test.ts`。
10. `profiles/example/cordis.patch.yml`、`profiles/new-gen-batch7/cordis.patch.yml`、`profiles/README.md`、`profiles/new-gen-batch4/README.md`、当前 `~/.dsh/profiles/fff/cordis.patch.yml`。
11. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`（收尾追加第 70 条）。

明确不做：

1. 不改 `c-tool` 初始工具判定机制（不把 `initialTools` 扩到仓内登记工具；维持方案二）。
2. 不停挂 `goal` 服务、`goal-round-driver`、`command-goal`（仅停 `tool-todo` / `tool-goal`）。
3. 不改 `c_log`、`c_memory`、`c_memory_retain`、`team_task_*`、子代理 / 工作流 / working_directory 等未提及工具的非初始状态。
4. 不改 `c-file` / `c-run` / `c-flow` 的工具功能与参数，只加初始声明。
5. 不代为刷新 `fff` profile（用户自行执行安装脚本）；不提交（收尾后询问）。

## 实现记录

1. 2026-12-15 a1：`docs/BACKLOG.md` 登记条目；建本追踪文档（目标 / 调研 / 决策 / 规划 / 计划改动文件清单 / 明确不做）。
2. 2026-12-15 a2：`c-tool/src/config.ts` 与 `c-tool/cordis.patch.yml` 的 `initialTools` 改 13 个宿主全名（去 `bash`、加 `web_search` / `web_fetch`、保留 `ask_user_question`），`plainWhenTools` 保持 6 个；注释、README、DESIGN 同步；`config.test.ts` 缺省名单与展开断言更新；`host.test.ts` 增缺省名单回归（`web_*` 同属初始与豁免时保留完整定义、`bash` 走短说明）；`scope-all.test.ts` 初始样例由 `bash` 改 `read`；`apply.test.ts` 注释改 13 个。
3. 2026-12-15 a3：`c-flow/src/tools.ts` 三工具加 `initial: true`；`c-file/src/types.ts` 与 `tools.ts` 三工具加 `initial: true`；`c-run/src/tool.ts` 的 `c_run` 加 `initial: true`；`c-channel`、`c-group`、`c-spawn` 的工具声明改 `initial: false`；对应 README / `c-group/TASKS.md` / 测试断言同步。
4. 2026-12-15 a4：`TUI/cordis.patch.yml` 在 insert 列表加 `tool-ask-user`（`@deepseek-ai/dsh-tool-ask-user`）；`TUI/README.md` 问答面板与 `TUI/docs/DESIGN.md` 装配节补挂载说明；`e2e/new-gen.test.ts` 审批面板提示由「先揭示 c_run 再调」改为直接调 `c_run`。
5. 2026-12-15 a5：`profiles/example/cordis.patch.yml` 与 `profiles/new-gen-batch7/cordis.patch.yml` 新增 `tool-goal` / `tool-todo` 的 `disabled: true`；`profiles/new-gen-batch4/cordis.patch.yml`、`profiles/README.md`、`profiles/new-gen-batch4/README.md`、`c-flow/DESIGN.md` 的过时口径同步。`fff` profile 写入先被沙箱拒绝（见偏差 1），用户回复「允许写」后已补写同样两条（`~/.dsh/profiles/fff/cordis.patch.yml:80-83`）。三处均已 grep 核对；a5 机械验收首次失败（见偏差 2）。
6. 2026-12-15 修复 a5 验收阻塞（用户提示「指定解释器为 bash」）：`c-flow/src/accept.ts` 与 `c-flow/src/executor.ts` 调 `cRun.exec` 时显式传 `language: "bash"`（`RunFace.exec` 入参与测试假面同步）；`accept.test.ts` / `executor.test.ts` 断言补 `language: "bash"`；`c-flow/README.md` 与 `DESIGN.md` 同步；`c-flow` check 与 201 例通过。`docs/BACKLOG.md` 保留 c-run 自动识别误判条目（直接经 `c_run` 仍会触发；c-flow 已规避）。
7. 2026-12-15 a6：`format` 改动 TS/MD；`pnpm run check`、`pnpm run build`、`pnpm run check:docs` 全绿；用户 `/flow set root2/a5 done` 人工放行 a5 后，复跑 `pnpm run test:tui`（1255/1255）与全量 `pnpm run test`（20 包 OK + c-spawn 97/98 既有失败），结果见「测试与证据」。
8. 2026-12-15 收尾：追踪文档关闭并移入 `docs/archived/2026-12-15-tool-initial-set.md`；`docs/BACKLOG.md` 移除本条并更新完成范围（保留新登记的 c-run 自动识别条目）；完成索引追加第 70 条；未提交，等待用户确认；`fff` profile 刷新由用户自行执行安装脚本。

## 偏差

1. 当前 `fff` profile（仓库外 `/home/guochang/.dsh/profiles/fff/cordis.patch.yml`）首次写入被沙箱拒绝（`edit` 申请 `danger-full-access` 被拒），按规则暂停并请求用户处理；用户回复「允许写」后重试成功，已在 c-flow 块后补 `tool-goal` / `tool-todo` 两条 `disabled: true`（第 80–83 行）。
2. a5 机械验收失败（第 1 次）：验收命令是 `node -e '...'` 形式的 JS 脚本，被 c-run 自动识别为 node 脚本并做语法检查，c-parse 报语法错（`c-run: 语法检查未通过(node): cParse 报语法错`）；实际三处 profile 停挂已用 grep 逐文件核对通过。用户提示「你可以指定解释器为 bash」后，已在 `c-flow/src/accept.ts` 与 `executor.ts` 显式传 `language: "bash"`（新代码需刷新 profile 或重启才生效）；当前运行旧快照的 a5 由用户 `/flow set root2/a5 done` 人工放行后继续。c-run 自动识别误判保留为 `docs/BACKLOG.md` P2 条目。
3. 用户新增要求「打开 c-push 的心跳功能」：c-push 的 `schedule` 不设缺省间隔（`delayMs` / `intervalMs` 至少给一个，否则抛 `TypeError`），且无配置键与调用方（`c-flow` 只调 `advance` / `pause`）；用户已执行 `/push on`（自动推进已开）。若需定时心跳仍待确认间隔与落点，未纳入本任务实现。
4. 缺省初始名单不再沿用旧代 12 个，按 2026-12-15 用户裁定改为 13 个宿主全名 + 仓内登记声明（方案二）；`c-group/TASKS.md` 原记录同步为 `initial: false`。
5. `c-tool/tests/scope-all.test.ts` 的初始工具样例由 `bash` 改 `read`（`bash` 已移出初始）；`c-tool/tests/apply.test.ts` 注释改 13 个。

## 测试与证据

1. a2：`pnpm -C c-tool run check && pnpm -C c-tool run test` → `pass 92 / fail 0`。
2. a3：`c-flow` 201、`c-file` 43、`c-run` 130、`c-channel` 95、`c-group` 68、`c-spawn` 非 live 41 全通过；六包 `check` 全过。
3. a4：`pnpm -C TUI run check` 通过；`pnpm -C TUI run test` → `tests 1255 / pass 1255 / fail 0`。
4. a6：`pnpm run check` 21 包 OK；`pnpm run build` 21 包 OK；`pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 694 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`pnpm run test:tui` → `tests 1255 / pass 1255 / fail 0`。
5. 全量 `pnpm run test`：20 包 OK；`c-spawn` `pass 97 / fail 1`（`tests/live.test.ts:90` 真会话用例失败：`c-spawn: herdr socket 不在（/home/guochang/herdr/herdr.sock）`，基线既有环境失败）；合计 2751 通过 / 1 失败。
6. 三处 profile 停挂核对：`profiles/example/cordis.patch.yml:80-83`、`profiles/new-gen-batch7/cordis.patch.yml:42-45`、`~/.dsh/profiles/fff/cordis.patch.yml:80-83` 均含 `tool-goal` / `tool-todo` 的 `disabled: true`。
7. a5 验收失败与放行记录：`node -e '...'` 命令被 c-run 判为 node 脚本，c-parse 报语法错（`c-run: 语法检查未通过(node): cParse 报语法错`）；三处 profile 用 grep 人工核对通过；c-flow 已改为显式 `language: "bash"`（`c-flow` check 与 201 例通过）；当前旧快照的 a5 由用户 `/flow set root2/a5 done` 人工放行，a6 复跑通过。

## 收尾

1. 已回写：`c-tool`、`c-flow`、`c-file`、`c-run`、`c-channel`、`c-group`、`c-spawn`、`TUI` 各 README / DESIGN / TASKS 与 `profiles/README.md`、`profiles/new-gen-batch4/README.md`；`docs/BACKLOG.md` 移除本条并补记 c-run 自动识别条目。
2. 追踪文档已关闭并移入 `docs/archived/2026-12-15-tool-initial-set.md`；完成索引追加第 70 条。
3. 遗留：`fff` profile 的代码刷新由用户自行执行 `scripts/install.sh --profile fff --sync` 并重启 TUI；真机验收（新初始集合、`ask_user_question` 问答面板、`todo_write` / goal 工具消失）待用户刷新后确认；c-push 定时心跳间隔与落点待用户确认（schedule 无缺省间隔）；c-run 自动识别误判见 BACKLOG。
4. 未提交，等待用户确认提交范围。
