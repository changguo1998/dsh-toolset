# c-path 计划（会话目录）

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

## 1. 目标与接口引用

一句话目标：把「宿主把会话目录放在哪」收敛成仓内唯一事实源，供后续批次按会话 id 取目录，不再各自推导路径。

服务面两条（引 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 的 c-path 段与 5.8 节；后续增补 `projectCwd`（第 8 节，批次 2）与 `ensureDir` / `listSessions`（第 9 节，2026-12-14））：

1. `cPath.resolve(sessionId)`：入参目标会话 id，返回该会话的目录路径；只算不建，不探测、不落盘。
2. `cPath.ensure(sessionId)`：入参同上，返回同一路径；按 0700 建出目录（`mkdir -p` + `chmod`），幂等，是本包唯一写盘入口。

## 2. 内部结构

1. `src/encode.ts`：纯函数面 —— `encodeSegment`（单段编码）、`projectKey`（项目键）、`projectDir`（项目桶）、`sessionDir`（会话目录），另加 `decodeSegment`，仅供用例做往返判据。
2. `src/root.ts`：`resolveRoot`（sessions 根归一：配置 `root` > `DSH_HOME/sessions` > `~/.dsh/sessions`，返回值一律绝对化）与 `readService`（守护读 `ctx.get`，读抛错按服务缺失处理）。
3. `src/index.ts`：`CPath` 服务面实现与 `apply`（现骨架已在位，实现期只填方法体）。

数据结构：无持存表；sessions 根在服务实例构造期归一一次；`cwd` 与目录串每次调用现算，不缓存。存续：服务实例随 cordis fiber 挂载与卸载；除 `ensure` 建目录外不落盘。

## 3. 实现步骤与顺序

1. `src/encode.ts`：从 `main` 分支 `session-paths/src/encode.ts` 逐字复制 `SAFE_CHAR` 与四个函数（含 `.` / `..` 特判、`~XXXX` 转义、`projectKey` 的 `--…--` 外壳与 251 字符截断），文件头注明宿主出处（`@deepseek-ai/dsh-session-persistence-jsonl` 的 `format.ts` 四个同名函数）。复制范围：编码算法、截断长度、`_no-cwd` 判据全部照旧；改写范围：无。
2. `src/root.ts`：`resolveRoot` 与 `readService` 从旧代 `session-paths/src/index.ts` 原样搬出（逻辑未变），拆成独立文件，配用例 `tests/root.test.ts`（显式配置 / `DSH_HOME` / 回落 `~/.dsh` 三条路径、空串视为缺省、相对路径按进程 cwd 绝对化）。
3. `src/index.ts`：`resolve` 取会话 `header.cwd`（经宿主 `sessions.get`）后调 `sessionDir`；`ensure` 为 `resolve` 加 `mkdir`（recursive、0700）与 `chmod` 0700。旧代 `sessionDirFor` / `ensureSessionDirFor` 两入口合并：前者归 `resolve`，后者归 `ensure`；旧代四个纯函数服务方法不再对外（不属 5.0.1 接口清单）。
4. `tests/encode.test.ts`：表驱动用例 —— 安全字符、`.`、`..`、`~`、非 ASCII、孤立代理项、空串抛错、分隔符归并、251 截断、`_no-cwd` 桶、解码往返。
5. `tests/service.test.ts`：假 ctx 五态（有 `cwd` / 无 `cwd` / `sessions` 缺失 / 会话取不到 / 空 id），加 `ensure` 的 0700 与幂等、`resolve` 调用前后目录都不存在。
6. 对照前置检查：确认根 `node_modules/@deepseek-ai/dsh/lib/profile-boot.js` 在位（`runProfile` 入口）；不在位时第 7 步记「未执行」，不算通过（`IMPLEMENTATION.md` 4.3 第 3 条）。
7. `tests/host-parity.test.ts`：真宿主对照用例，经 `@deepseek-ai/dsh/profile-boot` 的 `runProfile` 在临时 `DSH_HOME` 起会话，断 `dirname(sessionPersistence.stat(id).location.path)` 等于 `resolve(id)`；无真宿主会话时判 skip 并打印原因，全 skip 即记「未执行」。用例放 `tests/` 顶层，随 `npm test` 一起跑。
8. `tests/fixtures/host-encoding.json`：实现期录制的对照样本（会话 id、`header.cwd`、宿主给出的目录），配纯函数级等价判据，作为无宿主会话时的替代路径与守成测试基线。
9. `README.md` 状态段随实现更新；`npm run check` / `npm test` / `npm run build` 三样通过。

## 4. 同批接口与桩

1. 本批消费本包的包：无（批次 1 六包互不依赖本包）。
2. 本包被消费方：批次 2 的 `c-memory`（经 `ctx.get("cPath")` 定位会话库）；本批无同批被消费方，本批验收重点是「与宿主路径对照一致」。
3. 已交桩：现 `src/index.ts` 的 `CPath` 接口与 `provide = ["cPath"]`；桩方法体一律抛 `c-path: resolve 未实现` / `c-path: ensure 未实现`，不静默返回空串或假路径。
4. 对宿主要求：`sessions.get(id)` 可读 `header.cwd`（可选读，缺失即抛明示例外）；`sessionPersistence.stat(id).location.path` 仅验收期使用，实现不依赖。
5. 对 `c-memory` 的提示：项目桶目录用 `dirname(resolve(id))`；全局库路径不由本包给（`resolve` 除会话 id 外无入参）；`_no-cwd` 桶下 `dirname` 是 `_no-cwd` 而非真实项目目录。

## 5. 风险与降级

1. 宿主目录编码漂移：编码函数未从宿主包入口导出，只能复刻；深导入宿主源码已实测不可行 —— `node` 报 `Stripping types is currently unsupported for files under node_modules`。降级：升级 DSH 后必跑第 6 节第 3 条对照，不一致即回本包改编码并重录样本。
2. `DSH_HOME` 回落：配置 `root` 缺省读 `DSH_HOME/sessions`，再回落 `~/.dsh/sessions`；宿主 `session-persistence-jsonl` 的 `root` 必填、取值来自部署配置。两者不一致时算出的目录整体错位，对照判据会失败，故把对照列入批次验收门禁，不静默兜底。
3. 权限与 `cwd` 缺失：会话无 `header.cwd` 时落 `_no-cwd` 桶（与宿主同语义）；`ensure` 对已存在目录也 `chmod 0700`（幂等，但会改宿主建的目录权限）。
4. 失败语义：空会话 id / `sessions` 缺失 / 会话取不到，一律抛明示例外且不建目录；`ensure` 不校验目录可写性（`PACKAGES.md` 第 8 节已定边界）。
5. 已定口径（用户 2026-12-05 裁定）：`ensure` 权限口径取 A —— 新建与已存在目录都 `chmod 0700`（幂等）。得失：权限口径与旧代统一，代价是会改宿主已建目录的权限。
6. 已定口径（用户 2026-12-05 裁定）：装配期 `root` 对齐告警取 A —— 不做装配期自检，`apply` 只注册服务面、不读 profile。得失：不越界读宿主内部文件，代价是 `root` 错位只能在批次验收的宿主对照判据上暴露。

## 6. 验收口径

1. 编码层：四个编码函数对固定样本表给出预期值（用例全 pass）；空串抛错、`.` / `..` 特判、251 截断成立。
2. 只算不建：`resolve` 调用前后目标目录都不存在（用例断言）。
3. 与宿主路径对照一致（批次表第 1 行），两条判据均机械可判：
   1. 有真宿主会话时：同一会话 id 的 `ctx.sessionPersistence.stat(id).location.path` 所在目录等于 `ctx.get("cPath").resolve(id)`。
   2. 无宿主会话时（或作守成测试基线）：`resolve` 对 `tests/fixtures/host-encoding.json` 的样本逐条相等，样本同时断言解码往返。
4. `ensure`：目录权限 `0o700`（已存在目录也归一到 0700）、连跑两次幂等、`_no-cwd` 桶可建出、`cwd` 不存在也不失败（本包不用 `cwd` 探盘）。
5. 单包 `check` / `build` / `test` 通过，`pnpm run check:docs` 通过。

本文件在实现期记录偏差；接口增补同步 `IMPLEMENTATION.md` 5.0 与本节。

## 7. 实现偏差记录

1. 对照样本存相对路径：`tests/fixtures/host-encoding.json` 的每条样本存 `hostRelative`（相对 sessions 根的路径，如 `--tmp-x--/<编码 id>`），不存绝对目录。原因：录制用的临时 `DSH_HOME` 每次不同，绝对路径不可复现。判据等价 —— 用例断言 `sessionDir(fixture.sessionsRoot, cwd, id)` 等于 `join(fixture.sessionsRoot, hostRelative)`，强度不降。
2. 真宿主对照的建会话路径：宿主 `sessionPersistence.stat().location.path` 只在写句柄物化后给出，`sessions.create` 不触发落盘（`stat` 回 pending 快照、无 `location`）。用例改用宿主真实创建路径 `ctx.agents.create({ sessionId, meta: { cwd } })`（agent 工厂向 `sessionPersistence` 取写句柄），再 `sessions.flush` + `persistence.flush` + 轮询等 `location.path`。判据未改：仍断 `dirname(location.path)` 等于 `resolve(id)`。
3. 空会话 id 的报错文案：改成本包自有文案 `cPath.<方法>: 会话 id 不能为空`，不复用宿主的 `cannot encode an empty path segment`。原因：本包错误面统一带方法名便于定位。判据（抛错且不建目录）不变。
4. 真宿主对照用例依赖本包 `dist`：profile 按 `package.json` 的 `main` 加载 `dist/src/index.js`，故 `TASKS.md` 第 7 项的验证命令在实现期先跑 `npm run build` 再 `npm test`；`dist` 不在位时该用例判 skip 并打印原因（不记为通过）。
5. 编码函数的出处行号：`src/encode.ts` 文件头按本仓根 devDep `@deepseek-ai/dsh-session-persistence-jsonl` 0.3.0-rc.4 的 `src/format.ts` 记（`encodeSegment` :202-217、`projectKey` :228-248、`projectDir` :257-260、`sessionDir` :270-272；rc.5 行号为 :199-214 / :225-245 / :254-257 / :267-269），旧代记的是压缩产物 `lib/index.js` 行号；函数名、语义与逐字符等价不变。

接口增补：无（当时服务面只有 `resolve` / `ensure`（后续增补见第 8 节与第 9 节）；`decodeSegment`、`CPathService`、`SessionStoreLike` 是包内导出，不属服务方法，不需同步 `IMPLEMENTATION.md`）。

## 8. 批次 2 接口增补（用户 2026-12-05 裁定，回到本批重验）

1. 增补 `cPath.projectCwd(sessionId)`：只算不建，返回该会话的 `header.cwd`（项目工作目录）。动因：`c-memory` 的 P 库按用户裁定落 `<项目工作目录>/.dsh/memory/project.db`，而 `resolve` 只能给会话侧目录、除会话 id 外无入参。
2. 失败语义：空会话 id / `sessions` 缺失 / 会话取不到时与 `resolve` 同文案（前缀 `cPath.projectCwd`）；会话有登记但无 `header.cwd` 时抛明示例外，不回落到 `_no-cwd` 桶（P 级库不该落进该桶）。
3. 同步改动：`docs/new-generation/IMPLEMENTATION.md` 5.0.1 的 c-path 段加 `projectCwd`；`README.md` 服务面表加一行；`tests/service.test.ts` 加 4 条用例（有 cwd / 无 cwd / 三类失败 / 只算不建）。
4. 重验口径：本包 `check` / `build` / `test`（45 项）+ 批次 1 六包全量复跑（379 → 383 项，`fail 0`）+ `pnpm run check:docs`，全部重跑通过；接口增补不改变 `resolve` / `ensure` 行为，故守成用例不变。

## 9. 后续变更追记（2026-12-14）

1. 服务面新增 `ensureDir(dir)` 与只读 `listSessions({ cwd? })`：`ensureDir` 把一个目录建成 0700（幂等），供 `c-memory` 的 G / P / S 父目录统一经 cPath 建目录（`46f749d2`）；`listSessions` 只读列举磁盘上存在的会话目录（按 `mtimeMs` 倒序，给 `cwd` 只列该项目桶），供 TUI `-c` 回落使用（`94c86e01`）。连同第 8 节的 `projectCwd`，`CPath` 当前共 5 个方法；见 `c-path/src/index.ts`、`README.md` 服务面表、`tests/list-sessions.test.ts` 4 例。
2. 用例规模后续增至 50（`service.test.ts` 21 例、`list-sessions.test.ts` 4 例等）；第 8 节第 4 条的 45 项与 `TASKS.md` 任务 5 的 16 例为当时实录。
