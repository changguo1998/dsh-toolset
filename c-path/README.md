# @dsh-toolset/c-path

## 定位

DSH（DeepSeek Harness）进程内插件：会话目录 —— 复刻宿主目录编码，按会话 id 取 `header.cwd` 推导目录，`ensure` 是唯一写盘入口，另提供只读的会话目录列举 `listSessions`。目标是让「宿主把会话目录放在哪」在仓内只有一处事实源，后续包不再各自推导路径。

## 状态

批次 1（底座甲）已实现：服务面 `cPath` 可用，编码层与宿主逐字符对照通过（真宿主对照用例 + 录制样本），单包 `check` / `build` / `test` 全通过。实现契约见 `PLAN.md`，验收命令见 `TASKS.md`。

## 服务面

经 `ctx.get("cPath")` 取用，四条方法（`docs/new-generation/IMPLEMENTATION.md` 5.0.1 / 5.8；`projectCwd` 为批次 2 按用户裁定增补，`listSessions` 为 2026-12-14 增补）：

| 编号 | 方法           | 入参               | 返回                                               | 语义                                                                                     |
| ---- | -------------- | ------------------ | -------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 1    | `resolve`      | 会话 id            | 目录路径                                           | 只算不建：经宿主 `sessions` 取 `header.cwd`，算 `<root>/<项目桶>/<编码 id>`              |
| 2    | `ensure`       | 会话 id            | 目录路径                                           | 唯一写盘入口：同路径 `mkdir -p` + `chmod 0700`，幂等                                     |
| 3    | `projectCwd`   | 会话 id            | 项目目录                                           | 只算不建：返回该会话的 `header.cwd`，供需要「项目目录」的消费方用（如 c-memory 的 P 库） |
| 4    | `listSessions` | `{ cwd? }`（可选） | `{ sessionId, dir, mtimeMs }[]`，按 `mtimeMs` 倒序 | 只读列举磁盘上存在的会话目录（按桶或全部桶）；给 `cwd` 只列该项目桶；不建目录、不读内容  |

判据与失败语义：

1. `resolve` 不探测、不落盘；`ensure` 对新建与已存在目录都设 `0700`（用户 2026-12-05 裁定取 A）。
2. 会话无 `header.cwd` 时 `resolve` 落宿主的 `_no-cwd` 桶；`projectCwd` 则抛明示例外，不回落到 `_no-cwd`（P 级库不该落进该桶）；`cwd` 指向不存在的目录也不失败（本包不探盘）。
3. 空会话 id / 宿主 `sessions` 缺失 / 会话取不到，一律抛明示例外且不建目录。
4. `dirname(resolve(id))` 是会话侧项目桶目录；项目工作目录用 `projectCwd(id)` 取；全局库路径不由本包给。
5. `listSessions` 只认真正装着会话日志的目录（含 `session*.jsonl` / `.zstd` / `.gz` 文件）；目录名解不回来或 `stat` 失败的单条跳过，根或桶不存在回空数组；`cwd` 给定时按 `projectKey(cwd)` 定桶。

## 配置

profile 的 `cordis.patch.yml` 在本条目 `c-path` 下追加 `config`：

| 编号 | 键     | 类型   | 缺省                                                                    |
| ---- | ------ | ------ | ----------------------------------------------------------------------- |
| 1    | `root` | string | `DSH_HOME/sessions`；无 `DSH_HOME` 时回落 `~/.dsh/sessions`，一律绝对化 |

`root` 必须与宿主 `session-persistence-jsonl` 的 `root` 同值（`dsh-base` 配的是 `dshHomePath('sessions')`），错位时算出的目录整体偏移；本包不做装配期自检，错位由对照用例与批次验收暴露。

## 测试

```sh
cd c-path && npm run check   # tsc --noEmit
cd c-path && npm run build   # 编译到 dist/
cd c-path && npm test        # node --test 'tests/*.test.ts'
```

用例分工：

1. `tests/encode.test.ts`：编码表驱动对拍 + `tests/fixtures/host-encoding.json` 录制样本（真宿主给出，含不安全会话 id 与非 ASCII cwd）+ 解码往返。
2. `tests/root.test.ts`：根归一三条路径与宿主服务守护读。
3. `tests/service.test.ts`：假 ctx 五态、`resolve` 只算不建、`ensure` 的 0700 与幂等。
4. `tests/host-parity.test.ts`：真宿主对照 —— 临时 `DSH_HOME` 起 `dsh-base` + 本包，断 `dirname(sessionPersistence.stat(id).location.path)` 等于 `resolve(id)`。**该用例按 `main` 加载 `dist/src/index.js`，先 `npm run build`**；`dist` 不在位或宿主起不来时判 skip 并打印原因。
5. `tests/list-sessions.test.ts`：`listSessions` 分桶、`mtime` 倒序、`cwd` 过滤、坏目录跳过与只读性。

宿主升级后必跑第 4 项；编码漂移即回本包改 `src/encode.ts` 并重录样本（`PLAN.md` 第 5 节第 1 条）。

## 边界

1. 只读宿主 `sessions` 与 `sessionPersistence.stat()`（后者仅用例使用），不写宿主配置、不读 profile。
2. 除 `ensure` 建目录外不落盘；不校验目录可写性（`PACKAGES.md` 第 8 节已定边界）。
3. 编码函数是宿主内部实现的逐字复刻（宿主不对外导出），出处见 `src/encode.ts` 文件头。

## 文档

1. `PLAN.md`：目标、内部结构、实现步骤、同批接口与桩、风险与降级、验收口径（文末附实现偏差记录）。
2. `TASKS.md`：可机械验收的任务清单、验证命令与逐条执行结论。
