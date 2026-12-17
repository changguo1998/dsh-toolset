# 测试 / 检查 / 构建按包哈希跳过未变包（接取条目：`docs/BACKLOG.md`「测试 / 检查 / 构建按包哈希跳过未变包」）

状态：关闭　　开启：2026-12-18　　关闭：2026-12-18

本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

`check` / `build` / `test` 通过后记录各包输入哈希与对应缓存；再次运行时先算哈希，命中则跳过该包，未变包不再重复执行。`build` 额外校验本包 `dist` 摘要与记录一致；`TEST_CACHE=0` 强制全部重跑。

## 调研

1. 根 `package.json` 的 `check` / `build` / `test` 均委托 `scripts/test-parallel.sh`：默认 `default_pkgs` 21 包全跑，按核数（本机 16）并发；`build` 按 `scripts/pkg-order.sh` 拓扑分波，波间串行。
2. `scripts/test-one.sh` 是单包执行单元：读包内 `package.json` 的脚本原文，缺脚本记 `SKIP`，直接 `sh -c` 执行，日志 / 退出码 / 耗时写临时目录；不经 `pnpm run`（保留覆盖率环境变量）。
3. `scripts/test-parallel.sh` 结束按 `.exit` 聚合，解析日志 `pass N` / `fail N`；`test:e2e` 走独立 `scripts/test-e2e.sh`（固定 `--test-concurrency=4`），不经过本调度。
4. 各包脚本一致：`test` 用 `node --test 'tests/*.test.ts'` 读自身 `src/`；`check` 用 `tsc --noEmit`；`build` 用 `tsc` 输出 `dist/src/`。跨包用例经 `@dsh-toolset/*` 的 `main` 读依赖包 `dist`（如 `c-push/tests/fake-host.ts` 引 `c-sync`、`c-cascade`）；`c-path/tests/host-parity.test.ts` 还读自身 `dist/src/index.js`（缺则跳过该用例）。
5. 包内除代码与配置外还有文档（`README.md` / `PLAN.md` / `TASKS.md` / `docs/`）、运行时产物（`.fff-build-hash`、`.pi-glla/`）、锁文件 `pnpm-lock.yaml`；根 `node_modules/.cache/` 已被 `.gitignore` 的 `node_modules` 覆盖。

## 决策

- **D1 缓存范围：选定 (c) `test`、`check`、`build` 三者。** 选项：(a) 仅 test 与 test:integration；(b) test 与 check；(c) test、check 与 build。理由：用户选定三命令均接入；`test:integration` 当前无包注册脚本，`test:e2e` 不接入。
- **D2 默认开关：选定 (a) 默认开启，`TEST_CACHE=0` 关闭。** 选项：(a) 默认开启、环境变量关闭；(b) 默认关闭、环境变量开启。理由：用户选定；日常自动跳过，怀疑缓存时强制全跑。
- **D3 缓存位置：选定 (a) `node_modules/.cache/test-hash/`。** 选项：(a) `node_modules/.cache/test-hash/`；(b) 仓库根 `tmp/test-hash/`；(c) 系统临时目录。理由：用户选定；已被忽略规则覆盖，不污染工作区。
- **D4 哈希输入：选定 (a) 完整集合。** 选项：(a) 本包非 `dist` 文件 + 传递依赖 `@dsh-toolset` 包同口径文件 + 调度与单包脚本 + Node 版本与脚本命令；(b) 仅本包 `src/` / `tests/`；(c) 本包全部跟踪文件（含文档）。理由：用户选定；覆盖跨包 `dist` 依赖、脚本与工具链变化。
- **D5 命中与维护语义：选定 (a) 预执行哈希 + 失败清除。** 选项：(a) 运行前算哈希并查记录；命中即跳过；成功用运行前哈希写记录（`build` 同时记 `dist` 摘要），失败清除对应记录；`TEST_CACHE=0` 不读缓存、全部重跑，成功刷新记录、失败仍清除对应记录；(b) 运行后算哈希写记录，失败保留旧记录。理由：避免用例在包内生成临时文件导致前后哈希漂移；失败清除防止陈旧通过记录掩盖新失败。

## 规划

### 任务拆分

| 编号 | 任务           | 做法                                                                                                                                                               | 涉及文件                           | 验收                                                                           |
| ---- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- | ------------------------------------------------------------------------------ |
| 1    | 哈希与缓存工具 | 新增 Node 脚本：包文件 / 依赖闭包 / 根脚本清单 / 环境摘要 → SHA-256；`dist` 目录摘要；读写清除缓存记录；`build` 校验产物摘要                                       | `scripts/test-cache.mjs`           | 单独调用 `hash` / `hit` / `record` / `clear` 行为符合预期                      |
| 2    | 单包执行接入   | `test-one.sh` 先读脚本（缺则 SKIP）；`test` / `check` / `build` 且缓存开启时预哈希并查命中；命中记 `CACHE` 跳过；执行后成功写记录、失败清记录；`TEST_CACHE=0` 全跑 | `scripts/test-one.sh`              | 同包二次运行 `CACHE`；改源码 / 依赖 / `dist` / 脚本后重跑；`TEST_CACHE=0` 重跑 |
| 3    | 调度汇总       | 聚合输出新增 `CACHE` 行（与 `OK` / `SKIP` / `FAIL` 区分）；更新脚本头注释与 `TEST_CACHE` 说明                                                                      | `scripts/test-parallel.sh`         | 汇总行正确显示；失败包日志与退出码语义不变                                     |
| 4    | 文档           | 命令手动补缓存说明与清理方式；`AGENTS.md` 常用命令补一句指针                                                                                                       | `docs/DEVELOPMENT.md`、`AGENTS.md` | `pnpm run check:docs` 0 错 0 警                                                |
| 5    | 验证与收尾     | 场景验证（命中、源码、依赖、`dist`、`TEST_CACHE=0`）；全仓 `check` / `build` / `test` 两轮；归档追踪文档、登记完成索引、清理 BACKLOG 条目                          | 本文件、BACKLOG、完成索引          | 全仓命令通过；缓存二轮全 `CACHE`；文档检查通过                                 |

### 计划改动文件清单

1. `scripts/test-cache.mjs`（新增）
2. `scripts/test-one.sh`
3. `scripts/test-parallel.sh`
4. `docs/DEVELOPMENT.md`
5. `AGENTS.md`
6. `docs/BACKLOG.md`
7. `docs/implementation/2026-12-18-test-cache-hash-skip.md`（本文件；关闭时移入 `docs/archived/`）
8. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`（收尾追加完成登记）

### 明确不做

- `test:e2e`、`test:smoke`、`run-new-gen.sh` 不接入缓存。
- 不缓存单包直跑（`pnpm -C <包> run test`）与 `test:tui`；仅根调度三命令接入。
- 不改包内 `package.json` 脚本、不改构建拓扑与并发调度；不做跨机器缓存共享。
- 不把 `TEST_CACHE` 写入根 `package.json` 或 profile。

## 实现记录

1. 2026-12-18：新增 `scripts/test-cache.mjs`。命令面 `hash` / `hit` / `record` / `clear`；缓存记录写 `node_modules/.cache/test-hash/<包>__<脚本>.json`（字段 `version` / `pkg` / `target` / `inputHash` / `recordedAt`，`build` 另记 `outputDigest`），以同目录临时文件 + `rename` 原子落盘。输入哈希组成：`schema`、包名、目标、Node 版本、平台与架构、脚本原文、本包代码与配置文件摘要（`src/`、`tests/`、`package.json`、`tsconfig.json`、`cordis.patch.yml`、`pnpm-lock.yaml` 等，排除顶层 `*.md`、`docs/`、`dist/`、`node_modules/`、`.pi-glla/`、`.fff-build-hash`、`tmp/`、`.git/`）、`test` 目标的本包 `dist` 摘要、传递依赖的 `@dsh-toolset/*` 包代码摘要与 `dist` 摘要、根 `package.json` / `pnpm-lock.yaml` / `pnpm-workspace.yaml` / `scripts/{test-parallel,test-one,test-cache.mjs,pkg-order.sh}` 摘要。`dist` 摘要递归按相对路径 + 内容合并，缺失记 `absent`；`build` 命中前核对本包当前 `dist` 摘要非 `absent` 且等于记录值。
2. 2026-12-18：改 `scripts/test-one.sh`。先读包内脚本原文（缺脚本仍 `SKIP`）；脚本名为 `test` / `check` / `build` 时计算运行前哈希：缓存开启（缺省，`TEST_CACHE=0` 关闭）时先查 `hit`，命中写 `CACHE <包> <脚本> <哈希>` 日志并直接返回；未命中执行脚本；成功后用运行前哈希 `record`（`TEST_CACHE=0` 也刷新），失败 `clear`。脚本路径改为基于脚本自身目录解析，单包执行仍在包目录内。`test:integration` 等其他脚本不进入缓存分支。
3. 2026-12-18：改 `scripts/test-parallel.sh`。汇总在 `SKIP` 之后新增 `CACHE` 行（`CACHE %-20s %4s ms`）；头注释补缓存与 `TEST_CACHE` 说明；调度、拓扑分波、失败日志与退出码语义不变。
4. 2026-12-18：文档同步 `docs/DEVELOPMENT.md`（命令段补缓存口径、输入范围、清理方式与不接入范围）与 `AGENTS.md`（常用命令补一句指针）。
5. 2026-12-18：实现期修正一处：初版把本包 `dist` 摘要并进 `build` 输入哈希，导致删 `dist` 重建后下一次仍不命中（`b3` 重建后 `b4` 为 `OK` 而非 `CACHE`）；改为本包 `dist` 仅进 `test` 输入哈希，`build` 只以 `outputDigest` 校验产物（见「测试与证据」）。修正后 `b4` 命中。

## 偏差

1. **无实质偏差**：计划改动文件与实现一致；收尾类改动（归档本文件、完成索引登记、BACKLOG 清理）按流程留到关闭时执行。
2. 口径补充：包内哈希文件集合按「代码与配置、排除文档与运行时产物」落地为排除顶层 `*.md`、`docs/`、`dist/`、`node_modules/`、`.pi-glla/`、`.fff-build-hash`、`tmp/`、`.git/`；保留 `LICENSE` 与 `pnpm-lock.yaml`，根脚本含 `scripts/pkg-order.sh`。
3. `TEST_CACHE=0` 语义按开工方案正文落地为「不读缓存、全部重跑，成功刷新记录、失败清除记录」；D5 原措辞已同步补上成功刷新。

## 测试与证据

1. **缓存命中与全仓门禁（最终脚本）**：清空 `node_modules/.cache/test-hash` 后依次执行：
   - `pnpm run check`：21 包全 `OK`，退出码 `0`；再跑一次 21 包全 `CACHE`（单包约 53–76 ms），退出码 `0`。
   - `pnpm run build`：21 包全 `OK`，退出码 `0`；再跑一次 21 包全 `CACHE`（单包约 49–64 ms），退出码 `0`。
   - `pnpm run test`：21 包全 `OK`，退出码 `0`，合计 `pass 2872 fail 0`（`c-push 92`、`c-flow 219`、`TUI 1337` 等）；再跑一次 21 包全 `CACHE`，退出码 `0`。
   - `TEST_CACHE=0 pnpm run test`：21 包全 `OK`，退出码 `0`；之后 `pnpm run test` 21 包全 `CACHE`，退出码 `0`。
2. **源码变化失效**：`printf '\n// cache-invalidate-probe\n' >> c-boundary/src/index.ts` 后 `TEST_SCRIPT=test sh scripts/test-parallel.sh c-boundary` → `OK ... pass 63 fail 0`（未命中）；`git checkout -- c-boundary/src/index.ts` 后首跑 `OK`、再跑 `CACHE`。
3. **依赖源码变化失效**：`printf '\n// cache-invalidate-dep-probe\n' >> c-sync/src/index.ts` 后 `TEST_SCRIPT=test sh scripts/test-parallel.sh c-push` → `OK ... pass 92 fail 0`（未命中）；还原后首跑 `OK`、再跑 `CACHE`。
4. **`build` 产物校验**：`c-boundary` 首跑 `build` → `OK`，再跑 `CACHE`；`rm -rf c-boundary/dist` 后 `build` → `OK`，再跑 `CACHE`；向 `c-boundary/dist/src/index.js` 追加注释后 `build` → `OK`，再跑 `CACHE`。
5. **`test` 读本包 `dist` 失效**：向 `c-path/dist/src/index.js` 追加注释后 `TEST_SCRIPT=test` → `OK ... pass 50 fail 0`（未命中）；`TEST_SCRIPT=build` → `OK`，再跑 `CACHE`；`TEST_SCRIPT=test` 重新执行后 `CACHE`。
6. **失败清除记录**：临时向 `c-boundary/tests/host.test.ts` 追加失败用例，`TEST_SCRIPT=test` → 退出码 `1`、`FAIL`，`node_modules/.cache/test-hash/c-boundary__test.json` 不存在；手动 `record` 后以 `TEST_CACHE=0` 跑失败 → 该记录被删除；还原测试文件后 `OK`，再跑 `CACHE`。
7. **`TEST_CACHE=0` 刷新记录**：清除 `c-boundary__test.json` 后 `TEST_CACHE=0 TEST_SCRIPT=test sh scripts/test-parallel.sh c-boundary` → `OK`，记录文件重新生成；随后正常跑 → `CACHE`。
8. **边界**：`TEST_SCRIPT=test:integration sh scripts/test-parallel.sh c-boundary` → `SKIP`（未接入缓存，退出码 `0`）；`test:e2e` / `test:smoke` 未改动。
9. **文档检查**：`pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 710 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
10. **清理**：临时验证文件 `tmp/host.test.ts.bak`、`tmp/fail-run.log`、`tmp/fail-run2.log` 已删除；临时追加的源码 / 测试改动均已还原，`git status` 仅列计划内文件。

## 收尾

1. 回写文档：`docs/DEVELOPMENT.md` 命令段补缓存口径、输入范围、清理方式与不接入范围；`AGENTS.md` 常用命令补一句指针。
2. BACKLOG 清理：`docs/BACKLOG.md` 移除本条目并恢复「当前无未完成项」，历史完成句补本条目、完成索引范围改为第 61–100 行。
3. 完成登记：`docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 追加第 81 行（测试 / 检查 / 构建按包哈希跳过未变包）。
4. 追踪文档归档：本文件从 `docs/implementation/` 移入 `docs/archived/2026-12-18-test-cache-hash-skip.md`。
5. 临时物清理：`tmp/host.test.ts.bak`、`tmp/fail-run.log`、`tmp/fail-run2.log` 已删除；临时追加的源码 / 测试改动已还原；`node_modules/.cache/test-hash/` 位于已忽略的 `node_modules` 下，保留供后续复用，不随提交。
6. 遗留风险：① 哈希只覆盖计划内输入，未纳入仓库外环境变化（如 `~/.dsh` 配置）；若遇环境相关异常，用 `TEST_CACHE=0` 或删除 `node_modules/.cache/test-hash/`；② 缓存粒度为整包，包内任一文件变化重跑该包全部测试；③ 依赖包 `dist` 被手动修改会通过摘要失效，但若只改依赖源码未重建，依赖方仍按旧 `dist` 测试（哈希会触发重跑但结果基于旧产物），与既有「改代码后先 `build`」流程一致；④ `test:integration` / `test:e2e` / `test:smoke` 不缓存；⑤ 重装依赖（`node_modules` 被清）后首次全量运行重建缓存。
7. 关闭点提交：待用户确认；提交为本次变更最后一次提交。
