# c-tool 缺省初始工具与条件豁免名单沿用旧代（接取条目：`docs/BACKLOG.md`「c-tool：缺省初始工具与条件豁免名单沿用旧代」）

状态：关闭　　开启：2026-12-10　　关闭：2026-12-11
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。
工作树：`.worktree/new-gen`（分支 `next`）。

## 目标

把旧代（`main` 分支 `tool-consult`）的两份默认名单按原样迁进 `c-tool`，使重装后默认面与旧代一致：

1. `initialTools` 12 个：`bash` / `read` / `glob` / `grep` / `ask_user_question` / `skill` / `write` / `edit` / `read_image` / `job_output` / `job_list` / `job_kill`。
2. `plainWhenTools` 6 个：`web_search` / `web_fetch` / `team_task_create` / `team_task_list` / `team_task_get` / `team_task_update`。

完成判据：`resolveConfig()` 的缺省值即上述两份名单；`c-tool` 与全仓 `check` / `build` / `test`、`check:docs` 全绿。

## 调研 （来源：旧代源码 + 新代源码 + 真宿主探针）

1. 旧代 `tool-consult/src/config.ts:64` `DEFAULT_INITIAL_TOOLS` 为 12 项；`tool-consult/cordis.patch.yml` 里同样列了 12 项，并额外把 `team_task_*` 四件写进 `plainWhenTools`；`config.ts:96` 的 `DEFAULT_PLAIN_WHEN_TOOLS` 为 `web_search` / `web_fetch`。
2. 旧代 `nameList` 是「显式给即整体替换」，故代码缺省与 bundle 补丁不叠加；本任务把两份名单在两边写成一致内容，避免替换后少项。
3. 新代 `c-tool/src/config.ts` 的 `DEFAULT_INITIAL_TOOLS` / `DEFAULT_ALLOWED_WHEN_TOOLS` / `DEFAULT_PLAIN_WHEN_TOOLS` 曾全为空数组，`c-tool/cordis.patch.yml` 也未带 `config`——迁移时漏掉。
4. 真宿主探针（`new-gen-batch7` 临时 profile）确认：任其生效时条件工具共 6 个（`team_task_create` / `team_task_get` / `team_task_list` / `team_task_update` / `web_fetch` / `web_search`），在 `allowedWhenTools` 与 `plainWhenTools` 皆空时会被静态移出模型面。

## 决策

决策项 1：名单写在哪

- (a) 只写代码缺省
- (b) 代码缺省与 bundle 的 `cordis.patch.yml` 各写一遍，内容一致
- 选定 **(b)**。理由：旧代就是双处（代码缺省 + bundle 补丁），且 profile 用户层覆盖时以 bundle 为可见样例；两边内容一致可避免「替换语义」少项。

决策项 2：`web_*` 与 `team_task_*` 的分处

- (a) 照旧代：代码缺省只放 `web_*`，`team_task_*` 放 bundle
- (b) 两份名单（12 与 6）在代码与 bundle 完全一致
- 选定 **(b)**。理由：旧代把 `team_task_*` 单放 bundle 会因「显式给即替换」把 `web_*` 顶掉；内容一致后不存在这个陷阱。

## 规划

计划改动文件清单：

1. `c-tool/src/config.ts`：`DEFAULT_INITIAL_TOOLS` 12 项、`DEFAULT_PLAIN_WHEN_TOOLS` 6 项，注释写口径来源。
2. `c-tool/cordis.patch.yml`：`config` 段显式列两份名单（内容与代码缺省一致）。
3. `c-tool/tests/config.test.ts`（新增）：缺省名单断言、显式配置整体替换、按当前工具面展开（未命中只告警）。
4. `c-tool/tests/host.test.ts`、`c-tool/tests/apply.test.ts`：机制用例一律显式传空名单（`EMPTY_LISTS`），避免缺省名单干扰机制断言。
5. `c-tool/README.md`：配置表缺省值改为「旧代 12 个」/「6 个」并补名单与替换语义。
6. `c-tool/DESIGN.md`：§4 补一条缺省名单口径。
7. `docs/BACKLOG.md`、本文件。

明确不做：不改 `allowedWhenTools`（仍为空）；不改揭示与门禁机制；不动 `fnew` profile（重装另案）。

## 实现记录

1. 2026-12-10 `c-tool/src/config.ts`：两份缺省名单按旧代补齐并写注释（初始 12 项、豁免 6 项）；`DEFAULT_ALLOWED_WHEN_TOOLS` 保持空。
2. 2026-12-10 `c-tool/cordis.patch.yml`：新增 `config` 段，显式列 `initialTools`（12）与 `plainWhenTools`（6）。
3. 2026-12-10 `c-tool/tests/config.test.ts`（新增 3 例）：缺省名单、显式替换语义、`expandInitialTools` 对未挂载名字只算未命中。
4. 2026-12-10 `c-tool/tests/host.test.ts`、`apply.test.ts`：`install()` 与 `apply()` 调用显式传 `{ initialTools: [], plainWhenTools: [] }`（`EMPTY_LISTS`），机制用例与缺省解耦。
5. 2026-12-10 回写 `c-tool/README.md`（配置表与缺省名单段）与 `c-tool/DESIGN.md`（§4 第 8 条）。

## 偏差

1. 计划说两边内容一致；实际 `cordis.patch.yml` 只列 `initialTools` 与 `plainWhenTools` 两项，未重复 `allowedWhenTools`（缺省为空，列出无信息量）。
2. 未在 `profiles/*/cordis.patch.yml` 里写名单：bundle 缺省已生效，profile 只需在要覆盖时写。

## 测试与证据

1. `sh scripts/test-parallel.sh c-tool`：`pass 81 fail 0`（改前 78，新增 3 例）。
2. `pnpm -C c-tool run check` / `run build`：退出码 0。
3. 全仓 `TEST_SCRIPT=check`：21 包全 OK；`TEST_SCRIPT=build`：退出码 0；`sh scripts/test-parallel.sh`：21 包全绿 2508 例（`c-tool 81`、`TUI 1117` 等）；`pnpm run check:docs`：`97 篇现行 Markdown / 644 个 .ts, 错误 0 / 警告 0`。
4. 缺省名单的可见效果（重装后）：初始工具 12 个 + 登记声明的 4 个（`c_tool_query` / `c_channel` / `c_group` / `coagent`）共同保留完整定义；`web_*` 与 `team_task_*` 走短说明 + 揭示，不再被静态移出。

## 收尾

1. 已回写：`c-tool/README.md`、`c-tool/DESIGN.md`。
2. 2026-12-11 真机确认：`fnew` 已由用户重装，`dsh --profile fnew --dump-config` 的 `c-tool` 段为 `initialTools` 12 项、`plainWhenTools` 6 项，与本文件目标一致。
3. 2026-12-11 关闭：`docs/BACKLOG.md` 条目已移入 §1 已完成索引，本文件移入 `docs/archived/`。
