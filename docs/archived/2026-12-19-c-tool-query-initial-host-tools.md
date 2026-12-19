# c-tool：`c_tool_query` 查宿主初始工具误报「catalog 里没有工具」（接取条目：`docs/BACKLOG.md`「`c_tool_query` 查宿主初始工具误报「catalog 里没有工具」」）

状态：调研 / 决策 / 规划　　开启：2026-12-19　　关闭：未关闭
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. `c_tool_query` 查询宿主初始工具（如 `apply_patch`、`read`）时回「是初始工具, 无需揭示即可调用」，而非「catalog 里没有工具」。
2. 未登记名与被静态移出的条件工具仍回「catalog 里没有工具」，不误判为初始。
3. 补覆盖用例并同步 c-tool 测试计数；不改变工具面与门禁行为。

## 调研 （来源：仓库源码 / 重启后实测 / 既有文档，2026-12-19）

1. 实测（重启后 `dsh --profile fff` 会话）：`c_tool_query({ name: "apply_patch" })` 与 `c_tool_query({ name: "read" })` 均返回 `c-tool: catalog 里没有工具 …（未登记, 或已被条件工具静态移出）`；两者都在重启后请求头 22 个初始完整工具内。
2. `c-tool/src/reveal.ts:183-197`：`catalog.get(toolName)` 未命中时，仅当 `deps.isInitial?.(toolName) === true` 才回「是初始工具」；否则回 catalog 缺失。
3. `c-tool/src/index.ts:528-536`：`isInitial` 目前为 `(name) => declaredInitial.has(name)`，只覆盖仓内登记声明 `initial: true` 的工具（`c_tool_query` / `c_run` / `c_flow_*` / `c_file_*`），未覆盖宿主 `initialTools` 命中的工具。
4. `c-tool/src/host.ts:286-294,441-473`：`HostSurfaces.initial` 已汇总各作用域的初始集，来源是 `config.initialTools` 精确名与通配展开、以及 `declaredInitial`；白名单外条件工具会在 `:612-621` 从 `localInitial` 删除并记为 `denied`。
5. `c-tool/src/config.ts:146-152`：`resolveConfig` 返回的 `resolved.initialTools` 含精确名与通配模式；精确名即使暂未出现在可见面也保留初始身份。
6. 既有用例：`c-tool/tests/reveal.test.ts:117-129` 用 mock `isInitial` 覆盖了 `revealTool` 分支；`apply.test.ts` / `host.test.ts` 覆盖初始集与工具面，但没有从 `apply` 装配面经 `c_tool_query` 查询宿主初始工具的接线用例。
7. `c-tool/README.md:22` 已声明口径：「查初始工具（宿主 `initialTools` 命中或登记声明 `initial: true`，保留完整定义、不进 catalog）时回『是初始工具, 无需揭示即可调用』，查未登记的名字才回『catalog 里没有工具』」；本次修复使实现与文档一致。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 宿主初始工具的判定来源：
   - a 选定：**优先用 `state.surfaces.initial`（含精确名、通配展开、已声明初始，并已扣除静态移出的条件工具）；`surfaces` 不可用或尚无作用域时，回退到 `config.initialTools` 的精确名（且不在 `surfaces.denied` 内）**；
   - b 只检查 `config.initialTools` 精确名；
   - c 在 `index.ts` 另建一份与 `host.ts` 重复的初始集计算。
   - 理由：`HostSurfaces.initial` 是运行时权威集合，已包含通配展开与条件工具扣除；精确名回退覆盖接管前/无作用域窗口，避免误报静态移出的条件工具；不重复实现初始集计算。
2. 接线方式：
   - a 选定：**在 `apply` 中把 `state` 声明提前到 `revealDeps` 之前，`isInitial` 闭包读取 `state.surfaces?.initial` 与 `configInitialExact`**；
   - b 等接管完成后重写 `revealDeps.isInitial`；
   - c 让 `revealTool` 直接读 host surfaces。
   - 理由：闭包读取实时 `state.surfaces`（接管成功/失败/卸载都会更新），改动最小，`revealTool` 接口不变。
3. 测试：
   - a 选定：**在 `c-tool/tests/integration.test.ts` 增加 1 条装配面用例**——查 `apply_patch` / `read` 回「是初始工具」，查静态移出的 `exit_plan_mode` 与未登记名回 catalog 缺失；
   - b 只加 `revealTool` 单测。
   - 理由：现有 `reveal.test.ts` 只测 mock 谓词，无法发现 `index.ts` 接线遗漏；装配面用例直接覆盖回归。
4. 范围：
   - 选定：修复 `c-tool` 源码与用例、同步 `c-tool/TASKS.md` 计数；不改宿主工具面、门禁、初始工具名单；不自动同步真实 profile（需另执行 `--sync` 并重启）。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务           | 做法                                                                                                                                        | 涉及文件                                               | 验收                                                                |
| ---- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------- |
| 1    | 接线修复       | `apply` 提前声明 `state` 与 `configInitialExact`；`isInitial` 合并 `declaredInitial`、`state.surfaces.initial`、精确名回退（排除 `denied`） | `c-tool/src/index.ts`                                  | `c-tool` check / build 通过；装配面查询宿主初始工具回「是初始工具」 |
| 2    | 回归用例       | 在 `integration.test.ts` 增加 1 条用例覆盖宿主初始工具、静态移出条件工具、未登记名                                                          | `c-tool/tests/integration.test.ts`                     | `pnpm -C c-tool run test` 全过（101 → 102）                         |
| 3    | 文档与流程收尾 | 同步 `c-tool/TASKS.md` 计数与追记；清理 BACKLOG 条目、登记完成索引、归档追踪文档                                                            | `c-tool/TASKS.md`、`docs/BACKLOG.md`、完成索引、本文件 | `check:docs:strict`、format、`git diff --check` 通过                |

### 计划改动文件清单

1. `c-tool/src/index.ts`
2. `c-tool/tests/integration.test.ts`
3. `c-tool/TASKS.md`
4. `docs/BACKLOG.md`
5. `docs/implementation/2026-12-19-c-tool-query-initial-host-tools.md`（本文件；关闭时移入 `docs/archived/`）
6. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`

### 明确不做

1. 不改 `c-tool/README.md` 口径（现有描述正确，修复后一致）；不改 `revealTool` 接口与门禁逻辑。
2. 不改初始工具名单或条件工具名单。
3. 不自动同步真实 `~/.dsh/profiles/fff` / `fff-test`、不重启真实宿主；如需在真实 profile 生效另行执行 `--sync` 并重启。
4. 不提交、不推送（按标准流程检查点询问）。

## 实现记录

1. 2026-12-19：登记 `docs/BACKLOG.md` 条目为〔进行中〕，建本追踪文档并完成调研 / 决策 / 规划；决策文档合并到关闭后提交。
2. 2026-12-19：`c-tool/src/index.ts` 修复——把 `state` 声明提前到 `revealDeps` 之前；新增 `configInitialExact`（`resolved.initialTools` 中不含 `*` / `?` 的精确名）与 `isInitialTool`：仓内 `declaredInitial` → `state.surfaces.initial` → 精确名回退（排除 `surfaces.denied`）；`revealDeps.isInitial` 指向 `isInitialTool`。
3. 2026-12-19：`c-tool/tests/integration.test.ts` 新增 1 条装配面用例：查 `apply_patch` / `read` 回「是初始工具」；查静态移出的 `exit_plan_mode` 与未登记 `no_such_tool` 仍回 catalog 缺失。`c-tool/TASKS.md` 补后续修复追记并更新计数 101 → 102。
4. 2026-12-19：`pnpm -C c-tool run check` 退出码 0；`pnpm -C c-tool run test` → `tests 102 / pass 102 / fail 0`；`pnpm run check` 与 `pnpm run build` 21 包通过；隔离环境全量 `TEST_CACHE=0 pnpm run test` → 21 包全 `OK`（c-tool 102，合计 `pass 2879 / fail 0 / skipped 1`）。

## 偏差

1. 真实 profile 未同步：当前 `~/.dsh/profiles/fff` 的 `c-tool` 快照仍是修复前构建（`c_tool_query` 仍会误报）；待另行执行 `pnpm run build` + `sh scripts/install.sh --profile fff --sync` 并重启后生效（`fff-test` 为 `link:`，新窗口已可见新 dist）。
2. `c-tool/README.md:22` 已有正确口径，本次未改；`c-tool/DESIGN.md`、`c-tool/PLAN.md` 无需变更（未记录该内部判据）。
3. 未做真机重启验证（仅装配面单测与全仓测试作为机械验收）；未改工具面、门禁与初始名单。

## 测试与证据

1. **c-tool**：`pnpm -C c-tool run check` → 退出码 0；`pnpm -C c-tool run test` → `tests 102 / pass 102 / fail 0`（新增用例覆盖：`apply_patch` / `read` 回「是初始工具」，`exit_plan_mode` 与 `no_such_tool` 回 catalog 缺失）。
2. **全仓**：`pnpm run check` → 21 包 `OK`；`pnpm run build` → 21 包 `OK`；Node `v26.15.1` 隔离环境 `TEST_CACHE=0 pnpm run test` → 退出码 0、21 包全 `OK`（合计 `pass 2879 / fail 0 / skipped 1`）。
3. **文档与差异检查**：本次改动 Markdown 与 TS 已执行 `format`；`pnpm run check:docs:strict` → `✓ check:docs 通过: 97 篇现行 Markdown / 710 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`git diff --check` 退出码 0。

## 收尾

1. 回写文档：`c-tool/TASKS.md` 追记与计数；BACKLOG 历史完成句与完成索引第 86 条；基线不变。
2. BACKLOG 清理：`docs/BACKLOG.md` 移除「`c_tool_query` 查宿主初始工具误报「catalog 里没有工具」」条目。
3. 完成登记：`docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 追加第 86 条；BACKLOG 历史完成句范围改为第 61–105 行。
4. 追踪文档归档：本文件从 `docs/implementation/` 移入 `docs/archived/2026-12-19-c-tool-query-initial-host-tools.md`。
5. 临时物清理：无仓内临时文件新增；`tmp/` 为空；未改真实 profile 与仓库外配置；`c-tool/dist/` 已重建（位于已忽略目录）。
6. 遗留风险：① 真实 `fff` 快照仍为修复前版本，需 `--sync` + 重启后才生效；② 初始工具判据依赖 `HostSurfaces.initial` 与 `config.initialTools` 精确名，通配模式在接管前无法判定（接管后由 `surfaces.initial` 覆盖）；③ 未做真机重启验证。
7. 关闭点提交：待用户确认；提交范围与粒度由用户决定。
