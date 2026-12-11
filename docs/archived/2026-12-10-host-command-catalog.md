# TUI 宿主原生命令进补全与 `/help`（接取条目：`docs/BACKLOG.md`「TUI：宿主原生命令未进补全与 `/help`」）

状态：关闭　　开启：2026-12-10　　关闭：2026-12-11
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。
工作树：`.worktree/new-gen`（分支 `next`）。

## 目标

宿主插件直接注册进 `ctx.commands` 的命令（`/compact` / `/feedback` / `/goal` / `/export` 等）在命令补全与 `/help` 两处都可见，与 `TUI/docs/DESIGN.md` 「宿主命令表只读、供 `/help` 与补全作第二来源」的口径一致。

完成判据：`state.registryCommands` 同时含 `cCommand.completions()` 与本仓之外的宿主命令；`/help` 命令段与补全候选都能看到 `/compact`；全仓 `check` / `build` / `test`、`check:docs` 全绿。

## 调研

1. 宿主 `/compact` 由 `@deepseek-ai/dsh-command-compact` 注册（`dsh-base/cordis.patch.yml:325` 挂载），descriptor 为 `name: "compact"`、`description: "Compact older conversation history"`（该包 `lib/index.js:93`），不经 `c-command`，故 `cCommand.completions()` 里没有。
2. 新代 `TUI/src/app/controller/lifecycle.ts:82` 的 `syncCommandCatalog` 只取 `cCommand.completions()`；`TUI/src/app/runtime/help.ts:38` 的 `helpCommandRows` 接受「宿主命令候选」形参，实际喂的是同一份 `cCommand` 投影。
3. 旧代是补全可见、`/help` 不可见：`adapter/dsh-panels.ts:165` 的 `commandList()` 读 `ctx.commands.list(agent)` 只取 `name` / `description` 写进 `state.registryCommands`；`runtime/commands.ts:429` 起的 `helpLines()` 是硬编码本地清单。
4. 新代适配契约仍留 `commandList?()` 声明（`adapter/types/adapter-contract.ts:76`），但无实现无调用，属迁移残留。
5. `c-command/src/host.ts:153-176` 用 `list.call(commands, undefined)` 读宿主已登记命令名做查重，注释写明「省略 agent 即全局视图」，可见全局视图可用且不依赖 agent 生命周期。

## 决策

决策项 1：宿主命令的来源口径

- (a) `commands.list(undefined)` 全局视图，启动同步一次
- (b) `commands.list(agent)` 按当前会话作用域，会话就绪后重新同步
- 选定 **(a)**。理由：宿主原生命令都注册在全局层，全局视图即可见；不引入 agent 生命周期依赖，也不需要在切会话时重同步。

决策项 2：同名冲突优先级

- (a) 宿主命令优先
- (b) 本地界面命令 > 本仓插件命令 > 宿主命令
- 选定 **(b)**。理由：与现有 `/help`（先排 `LOCAL_COMMANDS`）与补全（`LOCAL_COMMANDS + registryCommands`）的合并序一致，同名只留先到者，不改变已有行为。

## 规划

计划改动文件清单：

1. `TUI/src/app/controller/lifecycle.ts`：`LifecycleDeps` 增 `commands`（宿主命令表惰读）；`syncCommandCatalog` 改为按序合并两个来源（`cCommand.completions()` → `commands.list(undefined)`），同名去重，单个来源失败只告警不整体放弃。
2. `TUI/src/app/index.ts`：`#lifecycleDeps()` 传 `commands: this.#commands`。
3. `TUI/src/app/runtime/help.ts`：段标题与会尾注按三来源改写；文件头注释同步。
4. `TUI/tests/app-completion.test.ts`：新增用例——宿主命令进 `registryCommands` 与补全、与本地/插件同名时让位。
5. `TUI/tests/help.test.ts`：新增用例——宿主命令行进 `/help` 命令段。
6. `TUI/docs/DESIGN.md`：命令面一段补「两来源」的现状说明。
7. `docs/new-generation/IMPLEMENTATION.md`：第 8 节第 7 条按现状措辞对齐。
8. `docs/BACKLOG.md`、本文件。

明确不做：不改 `c-command`；不改宿主命令执行通路（仍走 `commands.execute`）；不改 `commandList?()` 残留声明（另案）。

## 实现记录

1. 2026-12-10 `TUI/src/app/controller/lifecycle.ts:76-190`：`syncCommandCatalog` 改为「两个来源按序合并」——新增 `collectPluginCommands`（原 `cCommand.completions()` 逻辑）、`collectHostCommands`（`commands.list(undefined)` 全局视图）、`pushCandidate`（同名只留先到者）；`LifecycleDeps` 增 `commands` 惰读字段。两个来源都取不到时不再 dispatch（保持原状）。
2. 2026-12-10 `TUI/src/app/index.ts:1355`：`#lifecycleDeps()` 传 `commands: this.#commands`（与 slash 派发同一个句柄）。
3. 2026-12-10 `TUI/src/app/runtime/help.ts:63-68`：段标题改「本地命令、插件命令与宿主命令：」，尾注改「未列出的 /name 仍交宿主命令表执行……」；文件头注释同步两来源。
4. 2026-12-10 `TUI/tests/app-commands.test.ts`：`fakeCommands` 增可选 `list`；新增用例「/help：宿主命令表的原生命令也列进命令表」（断言 `/compact`、宿主描述、段标题）。
5. 2026-12-10 `TUI/tests/app-completion.test.ts`：新增两例——宿主 `list` 原生命令并入 `registryCommands` 与补全且同名让位插件项；`list` 抛错只告警、插件目录照常。
6. 2026-12-10 回写 `TUI/docs/DESIGN.md` §4 补全来源一句、`docs/new-generation/IMPLEMENTATION.md` 第 8 节第 7 条。

## 测试与证据

1. `pnpm -C TUI run check`：退出码 0；`pnpm -C TUI run build`（随全仓 build）：退出码 0。
2. `sh scripts/test-parallel.sh TUI`：`pass 1120 fail 0`（改前 1117，新增 3 例）。
3. 全仓 `sh scripts/test-parallel.sh`：21 包全绿 2511 例（`TUI 1120`、`c-tool 81`、`c-flow 148`、`c-run 130` 等）。
4. `pnpm run check:docs`：`✓ 97 篇现行 Markdown / 644 个 .ts, 错误 0 / 警告 0`。
5. 可见效果（重装/重启后）：`/help` 命令段出现 `/compact`（描述 `Compact older conversation history`）等宿主原生命令；输入 `/com` 的补全候选同样出现。改动前两处都没有。

## 收尾

1. 已回写：`TUI/docs/DESIGN.md`、`docs/new-generation/IMPLEMENTATION.md`。
2. 2026-12-11 真机确认：`fnew` 已重装；启动期命令目录含 `compact` / `feedback` / `permission`，宿主原生命令已在目录内。
3. 2026-12-11 关闭：`docs/BACKLOG.md` 条目已移入 §1 已完成索引，本文件移入 `docs/archived/`。
