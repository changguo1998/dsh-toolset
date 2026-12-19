# c-spawn：`herdrSocketPath` 缺省路径缺少 `.config`（接取条目：`docs/BACKLOG.md`「c-spawn：`herdrSocketPath` 缺省路径缺少 `.config`」）

状态：关闭　　开启：2026-12-19　　关闭：2026-12-19
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 修正 `c-spawn` 的 `herdrSocketPath` 缺省回退链，使其与 README / PLAN / TASKS、真会话用例跳过判定和本机 herdr 实际路径一致（`$XDG_CONFIG_HOME` → `$HOME/.config` → 进程用户目录 `.config`，再拼 `herdr/herdr.sock`）。
2. 更新 `c-spawn/tests/config.test.ts` 的路径期望与用例名，使真会话用例前置与配置缺省口径一致。
3. 整理 `docs/BACKLOG.md` §1：把含多个子项的条目拆为独立条目、按工作量升序重排、清理已完成竞态条目与过时基线，并登记完成索引。

## 调研 （来源：仓库源码 / 本机实测 / 既有文档，2026-12-19）

1. **源码**：`c-spawn/src/config.ts:228-251` 先取 `XDG_CONFIG_HOME`，缺省取 `HOME`，两者皆缺省取 `homedir()`，再直接拼 `herdr/herdr.sock`；故无 `XDG_CONFIG_HOME` 时默认得到 `$HOME/herdr/herdr.sock`，漏掉 `.config`。
2. **实现内注释与类型**：同文件 `:41` 与 `:55` 写明「先挂 `$XDG_CONFIG_HOME`，再挂 `~/.config`」「再缺省 `~/.config/herdr/herdr.sock`」；代码与自身文档不一致。
3. **外部文档**：`c-spawn/README.md:35`、`c-spawn/PLAN.md:21`、`c-spawn/TASKS.md:4,19`、`c-spawn/cordis.patch.yml:5` 与 `c-spawn/tests/live.test.ts:36-44` 的跳过判定均按 `$XDG_CONFIG_HOME/herdr/herdr.sock` → `$HOME/.config/herdr/herdr.sock`；`TASKS.md:42` 将 2026-12-18 的失败记为「属环境限制」。
4. **本机实测**：直接导入 `c-spawn/dist/src/config.js` 调用 `resolveConfig({}, { env: { HOME, PATH } })` 得到 `/home/guochang/herdr/herdr.sock`；本机 `herdr` 0.9.5 的实际 socket 为 `/home/guochang/.config/herdr/herdr.sock`（`test -S` 通过）。
5. **测试期望**：`c-spawn/tests/config.test.ts:97-116` 的三级目录用例与 `:133-136`、`:205-215` 的缺省 / 非法回退断言都写成 `$HOME/herdr/herdr.sock`（`homedir()/herdr/herdr.sock`），把错误实现固化成了期望。
6. **失败链路**：`c-spawn/tests/live.test.ts:71-79` 用 `liveSocketPath()`（含 `.config`）判定前置，真实 socket 存在时进入真会话用例；随后 `resolveConfig` 给出 `$HOME/herdr/herdr.sock`，连接 fail-closed，导致该例失败（97/98）。
7. **BACKLOG 现状**：`docs/BACKLOG.md` §1 有 5 个条目，其中「测试环境外部依赖与隔离」含 3 个子项、「既有缺陷」含 3 个子项，混合了不同工作量的工作；并行负载两处时序竞态已由 `82dd07c2` 修复但条目仍列；基线注记仍写「真实 profile 未同步」。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 缺省路径修正方向：
   - a 选定：**修改 `resolveConfig`：`$XDG_CONFIG_HOME` 优先，其次 `$HOME/.config`，都缺省用 `homedir()/.config`，再拼 `herdr/herdr.sock`**；
   - b 改文档与测试跳过判定为 `$HOME/herdr/herdr.sock`；
   - c 同时探测 `~/.config/herdr/herdr.sock` 与 `~/herdr/herdr.sock`。
   - 理由：文档、测试前置与本机 herdr 实际 socket 均为 `.config`，只有 `resolveConfig` 缺 `.config`，属实现偏差；b 会与真实 herdr 冲突；c 引入无依据的猜测与额外分支。
2. 用例调整：
   - a 选定：**更新现有 4 处期望路径与用例名，不改 `live.test.ts` 的跳过判定**；
   - b 新增真会话联调用例或注入 socket 探测。
   - 理由：`live.test.ts` 的跳过判定已按 `.config`，修好 `resolveConfig` 后两侧口径自然一致；真会话联调依赖外部 herdr，不在本次机械验收中强行运行。
3. 文档同步：
   - a 选定：**更新 `c-spawn/TASKS.md:42` 的 2026-12-18 复核注记，补充根因与修复追记；README / PLAN / cordis.patch.yml 已正确，不改**；
   - b 保留历史记录原文不改。
   - 理由：原文把根因误判为「环境限制」，保留会误导后续排查；补追记可保留历史并纠正结论。
4. BACKLOG 整理：
   - a 选定：**把「测试环境外部依赖与隔离」与「既有缺陷」中的子项拆为独立条目，连同 `e2e`、`/tools`、`/fork` 共 9 条按工作量升序重排；移除已完成竞态条目并登记完成索引；同步基线注记**；
   - b 只移动原 5 个条目、不拆分。
   - 理由：拆分后每条可独立接取、工作量可比较；竞态条目已完成，不应留在未完成清单；基线注记已与 2026-12-19 的真实 profile 同步 / 重启事实不符。
5. 范围：
   - 选定：**只改 `c-spawn` 源码 / 测试 / `TASKS.md` 与 `docs/BACKLOG.md`、完成索引、本追踪文档；不改 README / PLAN / `cordis.patch.yml` 与 `live.test.ts` 跳过判定；不执行真会话联调、不同步真实 profile、不提交。**

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务               | 做法                                                                                          | 涉及文件                                                                                 | 验收                                                                                 |
| ---- | ------------------ | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 1    | 缺省路径修正       | `resolveConfig` 的配置目录回退改为 `$XDG_CONFIG_HOME` → `$HOME/.config` → `homedir()/.config` | `c-spawn/src/config.ts`                                                                  | `c-spawn` check / build / test 通过；实测缺省路径为 `$HOME/.config/herdr/herdr.sock` |
| 2    | 用例与文档同步     | 更新 4 处路径期望与用例名；`TASKS.md` 补根因与修复追记                                        | `c-spawn/tests/config.test.ts`、`c-spawn/TASKS.md`                                       | `c-spawn` test 全过；跳过判定与配置缺省一致                                          |
| 3    | BACKLOG 整理与收尾 | 拆分 / 重排条目、移除已完成竞态条目、登记完成索引、更新基线注记、归档追踪文档                 | `docs/BACKLOG.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`、本文件 | `check:docs:strict`、format、`git diff --check` 通过                                 |

### 计划改动文件清单

1. `c-spawn/src/config.ts`
2. `c-spawn/tests/config.test.ts`
3. `c-spawn/TASKS.md`
4. `docs/BACKLOG.md`
5. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`
6. `docs/implementation/2026-12-19-c-spawn-socket-default.md`（本文件；关闭时移入 `docs/archived/`）

### 明确不做

1. 不改 `c-spawn/README.md`、`c-spawn/PLAN.md`、`c-spawn/cordis.patch.yml`（现有口径正确）；不改 `c-spawn/tests/live.test.ts` 的跳过判定。
2. 不运行依赖真 herdr 的 `live.test.ts:90` 真会话联调；验证时用空 `XDG_CONFIG_HOME` 让外部依赖用例跳过。
3. 不改真实 `~/.dsh`、`~/.config/herdr` 或任何仓库外配置。
4. 不处理其他 BACKLOG 条目（仅做排序与拆分登记）。
5. 不提交、不推送（按标准流程检查点询问）。

## 实现记录

1. 2026-12-19：登记本条目为〔进行中〕，建本追踪文档并完成调研 / 决策 / 规划；同步整理 `docs/BACKLOG.md` §1。
2. 2026-12-19：`c-spawn/src/config.ts` 修正——配置目录回退改为 `$XDG_CONFIG_HOME` → `$HOME/.config` → `homedir()/.config`，再拼 `herdr/herdr.sock`；保留 `XDG_CONFIG_HOME` 命中时不读取 `HOME` 的短路语义。
3. 2026-12-19：`c-spawn/tests/config.test.ts` 更新 4 处期望路径与用例名；`c-spawn/TASKS.md:42` 补 2026-12-19 根因与修复追记。
4. 2026-12-19：`docs/BACKLOG.md` §1 拆分并重排为 #1–#9（本条目标 #1 标〔进行中〕）；完成时移除本条，剩余 8 条重排为 #1–#8，历史区补完成记录与范围「第 61–107 行」；基线注记更新为真实 profile 已同步并于 23:16 重启验收、完成索引补至第 86 条；完成索引追加第 87 条（竞态修复）与第 88 条（本条）。
5. 2026-12-19：机械验收——`pnpm -C c-spawn run check` / `build` 退出码 0；`XDG_CONFIG_HOME=/tmp/dsh-test-no-herdr pnpm -C c-spawn run test` → `tests 98 / pass 97 / fail 0 / skipped 1`；`TEST_CACHE=0 pnpm run check` / `build` 21 包全 `OK`；隔离环境全量 `pnpm run test` → 21 包全 `OK`（`pass 2879 / fail 0 / skipped 1`）；构建后实测 `resolveConfig` 缺省为 `/home/guochang/.config/herdr/herdr.sock` 且 `test -S` 通过。

## 偏差

1. **未运行真会话联调**：`c-spawn/tests/live.test.ts:90` 依赖真 herdr 与拉起真 tab，本次验证用空 `XDG_CONFIG_HOME` 使其跳过；缺省路径改由构建后直接调用 `resolveConfig` 与 `test -S` 核对。残留风险：真实 socket 下的真会话链路未在本次实测。
2. **文档范围**：`c-spawn/README.md`、`c-spawn/PLAN.md`、`c-spawn/cordis.patch.yml` 与 `c-spawn/tests/live.test.ts` 跳过判定原本已按 `.config`，未改。
3. **BACKLOG 整理**：拆分 / 重排与已完成竞态条目清理是按用户「按工作量从小到大排序」指示顺带完成；其余 8 条未改内容，仅重排编号；`c-path` inotify 告警仅保留原观察并注明单包复测未再现，未处理。
4. **真实 profile 未同步**：本次只重建仓库内 `c-spawn/dist`，未执行 `install.sh --sync`；真实 `fff` / `fff-test` 的安装副本仍为旧构建，需另行批准同步并重启后生效。
5. **未提交**：按标准流程停在关闭点询问，未 commit / push。

## 测试与证据

1. **c-spawn**：`pnpm -C c-spawn run check` → 退出码 0；`pnpm -C c-spawn run build` → 退出码 0；`XDG_CONFIG_HOME=/tmp/dsh-test-no-herdr pnpm -C c-spawn run test` → 退出码 0、`tests 98 / pass 97 / fail 0 / skipped 1`（跳过项为依赖真 herdr socket 的 `live.test.ts:90`）。
2. **缺省路径实测**：构建后执行 `node --input-type=module -e 'import { resolveConfig } from "./c-spawn/dist/src/config.js"; ...'`（仅传 `HOME` / `PATH`）→ 输出 `/home/guochang/.config/herdr/herdr.sock`；`test -S "$HOME/.config/herdr/herdr.sock"` 通过，缺省路径与本机 herdr socket 一致。
3. **全仓**：`TEST_CACHE=0 pnpm run check` → 21 包全 `OK`；`TEST_CACHE=0 pnpm run build` → 21 包全 `OK`；`env -u DSH_RESTART_FILE -u DSH_TUI_RESTART_FILE XDG_CONFIG_HOME=/tmp/dsh-test-no-herdr TEST_CACHE=0 pnpm run test` → 退出码 0、21 包全 `OK`（合计 `pass 2879 / fail 0 / skipped 1`）。
4. **文档与差异检查**：改动文件已执行 `format`；`pnpm run check:docs:strict` → `✓ check:docs 通过: 97 篇现行 Markdown / 710 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`git diff --check` 退出码 0。

## 收尾

1. 回写文档：`c-spawn/TASKS.md` 根因与修复追记；`docs/BACKLOG.md` 基线注记、§1 排序与历史完成句；完成索引第 87、88 条。
2. BACKLOG 清理：`docs/BACKLOG.md` §1 移除「c-spawn：`herdrSocketPath` 缺省路径缺少 `.config`」条目，剩余 8 条按工作量顺序重排为 #1–#8。
3. 完成登记：`docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 追加第 87 条（竞态修复）与第 88 条（本条）；BACKLOG 历史完成句范围改为第 61–107 行。
4. 追踪文档归档：本文件从 `docs/implementation/` 移入 `docs/archived/2026-12-19-c-spawn-socket-default.md`。
5. 临时物清理：无仓内临时文件新增；`c-spawn/dist/` 已重建（位于已忽略目录）；未改真实 `~/.dsh`、`~/.config/herdr` 或仓库外配置。
6. 遗留风险：① 真会话联调用例未在真实 socket 下实测；② c-path inotify `ENOSPC` 告警仍作为环境限制条目留在 BACKLOG #5（单包复测未再现）；③ 其他条目未改动。
7. 关闭点提交：待用户确认；提交范围与粒度由用户决定。
