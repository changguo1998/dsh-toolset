# 新代实现 批次 6: 工具面（接取条目：docs/BACKLOG.md「新代实现 批次 6: 工具面」）

状态：完成　　开启：2026-12-07　　关闭：2026-12-07

本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。关闭后归档于 `docs/archived/`。
工作树：`.worktree/new-gen`（分支 `next`）。方案依据：`docs/new-generation/IMPLEMENTATION.md` 第 4 节批次表第 6 行、5.0.2 第 6–8 与第 12 条（工具 I/O）、5.14（c-file）、5.18（c-group）；`PACKAGES.md` 第 20、21 节。

## 目标

建 `c-file`（`c_file_structure` / `c_file_search` / `c_file_refs` 三个模型工具，以及 `read` / `edit` 包装）与 `c-group`（单工具 `c_group` 的八个 action）。批次判据：三个文件工具在 ts / md / py 上返回可用结果；编组与回报结算成立。

## 计划改动文件清单

1. 新增包目录 `c-file/`：骨架已建（`package.json` / `tsconfig.json` / `cordis.patch.yml` / `LICENSE` / `src/index.ts` / `tests/skeleton.test.ts` / `README.md`），实现期补 `src/` 各文件、`tests/`、`PLAN.md`、`TASKS.md`、`DESIGN.md`（按决策 6）。
2. 新增包目录 `c-group/`：同上（`DESIGN.md` 按决策 6）。
3. 文档：`docs/BACKLOG.md`（已登记进行中，收尾改完成）、`docs/new-generation/IMPLEMENTATION.md`（5.14 / 5.18 与 5.0.2 相关条目按决策回写）、`docs/new-generation/PACKAGES.md`（第 20、21 节如需）、本文件。
4. 不动：批次 1–5 的 17 个包、根脚本与根清单、`docs/host/`、`docs/STATUS.md`、`docs/ROADMAP.md`、在用 profile。

## 调研

来源：`c-parse` / `c-tool` / `c-channel` / `c-spawn` / `c-sync` / `c-boundary` 的源码只读核对（`next` 分支），`IMPLEMENTATION.md` 5.0.2 与 5.14 / 5.18。

1. 工具登记：经 `ctx.get("cTool")` 的 `register({ name, description, parameters, execute, shortDescription?, available?, initial?, source? })`，返回 `{ name, dispose() }`；执行上下文给 `callId` / `agent` / `sessionId`。同名冲突的判定在宿主：c-tool 不比对宿主已有工具名，`register` 直接转调宿主 `ctx.tools.register`，宿主抛错时 c-tool 原样上抛（`c-tool/src/index.ts:298`–`304`）；c-tool 自己的「被拒登记」列表只记冻结后的登记，不记重名。宿主口径见 `node_modules/@deepseek-ai/dsh/docs/subsystems/tools.zh.md:657`：`Scoped tools shadow globals; duplicates within one layer and the reserved run_code name fail.` —— 作用域内同名会遮蔽全局，同一层内重名失败。c-tool 用插件 ctx 注册，落在全局层，因此与宿主全局 `read` / `edit` 同名会在宿主侧失败。
2. `c-parse` 面只有三个方法：`detectLanguage` / `structure({ kind?: "symbols" | "sections" | "commandline" })` / `extractTargets({ symbol })`；**没有搜索方法**，且 `extractTargets` 的输入是单个文件（`ParseInput`），返回单文件内的调用点与引用点（`role: "call" | "reference"`）。单次结构节点上限 2000（超出置 `truncated`），目标命中上限 2000。
3. `c-boundary` 面只有 `register` / `list`；判别时机是 `pre-execute` / `approval` / `post-execute`，用途 `judge` / `observe`，判定词 `allow` / `deny` / `review`。**没有改写工具结果的能力**，`post-execute` 的观察者不能给宿主 `read` 的输出追加行锚点。
4. `c-channel` 面：`send({ target, text, replyTo? })` 回消息 id、`receive()` 一次全取本会话收件箱、`lookup(target)` 回在线目标；**没有广播方法**，也没有等待/订阅方法。
5. `c-spawn` 面：`spawn(options?)` 回 `SpawnReceipt`、`kill(target?)`；拉起后异步汇报就绪。
6. `c-sync` 面：`register` / `unregister` / `allocate` / `wake` / `exclusive` / `status` / `now` / `schedule` / `interval` / `report` / `aliasList` / `aliasClear`；不提供组状态存储，只有锁与定时器。
7. 两包骨架已建并验证：`check` / `build` / `test` 各包两条骨架用例全绿。

## 决策

已定（用户 2026-12-07）：

1. 不做哈希锚定。包装宿主 `read` / `edit` 的目的就是补行锚点与整批原子，锚定取消后包装一并取消 —— `c-file` 只保留 `c_file_structure` / `c_file_search` / `c_file_refs` 三个只读查询工具，宿主 `read` / `edit` 保持原样，`c-flow` 的只读门禁名单无需改动。

补充调研（供下列条目裁定）：

1. `c-channel` 的 `receive()` 一次全取、不分页、无游标、不删消息（`c-channel/src/service.ts:6`），后台每 5 秒拉取一次（`poller.ts`）；按收件箱统计回报可重复读。
2. `c-spawn` 的 `spawn(options?)` 只回 `{ tabId, pid? }`（`c-spawn/src/index.ts` 的 `SpawnReceipt`），不含会话 id；要会话 id 只能经 `cSync.aliasList()` 或 `cChannel.lookup(tabId)` 解析。
3. `c-path` 面：`resolve(sessionId)` / `ensure(sessionId)` / `projectCwd(sessionId)`；`projectCwd` 取宿主 `header.cwd`，会话没有该字段时抛错。
4. `c-parse` 的 `structure` 节点上限 2000、`extractTargets` 命中上限 2000，超出置 `truncated` 不抛错。

待定条目（13 条）：

1. 三个查询工具的位置表示法（统一口径）
   - (a) 返回结构化对象（`path`、起止行列、可选符号名），文本渲染成 `path:起行-止行`
   - (b) 只返回 `path:行号` 字符串
   - (c) 按文件分组给行号数组
   - 选定 **(a)**（按用户 2026-12-07 裁定）；理由：结构化同时满足模型阅读与工具间复用，行号与范围两种信息都不丢。
2. `c_file_search` 的实现基础（`c-parse` 没有搜索方法）
   - (a) 本包自实现：结构类模式走 `c-parse.structure` 比对，文本类规则逐行正则，两路都按上限截断
   - (b) 只做 YAML 规则式文本检索
   - (c) 借 `cRun.exec` 调外部命令
   - 选定 **(a)**（按用户 2026-12-07 裁定）；理由：无外部命令依赖且两类都能覆盖；(c) 与「读写不经 c-run」的口径冲突。
3. `c_file_refs` 的范围与索引
   - (a) 按 `path` 逐文件调 `c-parse.extractTargets` 现算，不建索引，文件数与命中数有上限
   - (b) 只支持单文件
   - (c) 建进程内引用索引并随文件变化失效
   - 选定 **(a)**（按用户 2026-12-07 裁定）；理由：依赖面只到单文件；(c) 的失效策略本批做不扎实。
4. `outline` 口径（`c-parse` 只有 symbols / sections）
   - (a) 由本包组合：代码取符号树、文档取节树，压成带行号的两层大纲
   - (b) 直接映射到 `symbols` / `sections`
   - 选定 **(a)**（按用户 2026-12-07 裁定）；理由：5.0.2 已把「outline 由 c-file 组合」写进契约。
5. 文件遍历设施与上限
   - (a) 一个遍历器供搜索与引用共用：忽略目录名单、文件数上限、命中上限三个配置键，遍历深度用固定常量
   - (b) 各工具各自实现上限，全部硬编码
   - 选定 **(a)**（按用户 2026-12-07 裁定）；理由：搜索与引用共用同一遍历，配置键只留真正要现场调的三项。
6. 是否加 `c-path` 依赖，搜索缺省根取哪
   - (a) 加依赖：缺省搜索根取 `cPath.projectCwd(sessionId)`，取不到时回退 `process.cwd()`
   - (b) 不加依赖：一律 `process.cwd()`
   - 选定 **(a)**（用户 2026-12-07 裁定「加」）：`c-file/package.json` 的 `dependencies` 加 `"@dsh-toolset/c-path": "link:../c-path"`，运行期经 `ctx.get("cPath")` 取 `projectCwd(sessionId)` 作搜索缺省根，取不到回退 `process.cwd()` 并告警一次。理由：多会话可能处于不同项目目录。
7. 组与连接状态存哪
   - (a) 进程内内存，回执写明「本进程内有效」
   - (b) `cMemory` 的 S 级存续
   - (c) `c-sync` 的锁与状态面
   - 选定 **(a)**（按用户 2026-12-07 裁定）；理由：编组是会话期内编排，重启后成员必然失效。
8. 成员标识归一（会话 id / 别名 / `c-spawn` 的 tab id）
   - (a) 组内统一存会话 id；入参允许别名与 tab id，入口处解析成会话 id，解析不到直接报错
   - (b) 原样存调用方给的标识，用的时候再解析
   - 选定 **(a)**（按用户 2026-12-07 裁定）；理由：`SpawnReceipt` 不含会话 id，(a) 把解析集中在入口。
9. `instruct` 等回报的机制
   - (a) 发出后按定时器轮询本会话收件箱，按 `replyTo` 或约定前缀匹配，命中或到达等待上限（缺省 60 秒，可配）返回
   - (b) 只发不等，等下一次结算
   - (c) 用 `c-sync.wake` 由对端唤醒
   - 选定 **(a)**（按用户 2026-12-07 裁定）；理由：`receive` 不删消息且已有 5 秒后台拉取，(a) 成本低。
10. 指令记录与结算口径
    - (a) 每次 `instruct` / `broadcast` 记一条指令记录（成员、内容、消息 id、时间）；`settle` 按记录汇总每人的回报条数、最后一条摘要与在线状态；`close` 只标记关闭并保留记录
    - (b) 不记指令，`settle` 只统计收件箱条数；`close` 删除记录
    - 选定 **(a)**（按用户 2026-12-07 裁定）；理由：没有记录就分不清「谁没回」；`c-channel` 无广播方法，只能逐成员发送，成败要落在记录里。
11. 成员在线校验
    - (a) `add-member` 时经 `cChannel.lookup` 校验在线，不在线拒绝；查询时再核对并标出离线
    - (b) 不校验，投递失败再报错
    - 选定 **(a)**（按用户 2026-12-07 裁定）；理由：早失败可读，也为结算的在线状态提供来源。
12. 缺面降级与 `c-group` 配置键
    - (a) 缺 `c-tool` 面只告警一次、不登记工具、装配不失败；`c-group` 只开一个配置键（`instruct` 等待上限，缺省 60000 毫秒）
    - (b) 缺面即抛错；不开配置键
    - 选定 **(a)**（按用户 2026-12-07 裁定）；理由：与批次 2–5 的降级口径一致。
13. 两包是否写 `DESIGN.md`
    - (a) 都写
    - (b) 都不写
    - 选定 **(a)**（按用户 2026-12-07 裁定）；理由：`c-file` 有遍历与解析降级链，`c-group` 有指令记录与等待超时。

## 执行记录

1. 2026-12-07: 接取条目，`docs/BACKLOG.md` §2 登记「进行中」；建本追踪文档。
2. 2026-12-07: 派子代理建两包最小骨架（各 7 个文件），`pnpm --dir <包> install --ignore-workspace --store-dir ../.pnpm-store` 成功，两包 `check` / `build` / `test` 全绿（各 2 项）。
3. 2026-12-07: 决策 13 条全部定稿（不做哈希锚定、包装取消；第 6 条按用户裁定加 `c-path` 依赖）。
4. 2026-12-07: 两个实现子代理并行；`c-group` 首个子代理中途崩，留下 `types.ts` / `group.ts` / `config.ts` 可用，按断点派续做代理补齐 `service.ts` / `tool.ts` / `index.ts` / 用例 / 文档。
5. 2026-12-07: `c-file` 完成：`src/` 8 个文件、7 个用例文件、43 例；`c-group` 完成：`src/` 7 个文件、8 个用例文件、60 例。

## 验收

按 `IMPLEMENTATION.md` 第 4 节批次表第 6 行与第 9 节「验收口径」执行，实测结果如下（全部通过）。

| 编号 | 判据                                       | 实测                                                                                                                                                                                                     |
| ---- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 两包 `check` / `build` / `test`            | 两包三条命令退出码均 0；`c-file` 43 例、`c-group` 60 例，`fail 0`                                                                                                                                        |
| 2    | 三个文件工具在 ts / md / py 上返回可用结果 | `c-file` 用例覆盖三种 `kind`、文本与结构两路搜索、单文件与目录引用（含传递闭包）、上限截断与 `truncated`；作者另用真 `c-parse` 跑过一次联调（outline 折叠、命中上限、`symbols:collectFiles`、refs 分组） |
| 3    | 编组与回报结算成立                         | `c-group` 用例覆盖 8 个动作的正常与错误路径（含离线拒绝、解析失败、instruct 命中与超时、broadcast 部分失败、已关闭组仍可 settle）                                                                        |
| 4    | 根 `check` / `build` / `test`              | 19 个包全部 `OK`，`check` / `build` 各 19 条 `OK`，`fail 0`                                                                                                                                              |
| 5    | 根 `check:docs`                            | 退出码 0：「93 篇现行 Markdown / 345 个 `.ts`, 规则 0 项, 错误 0 / 警告 0」                                                                                                                              |
| 6    | 决策落地                                   | 纯只读三工具（无 `read` / `edit` 包装）、结构化位置、自实现搜索、现算引用、三配置键、`c-path` 取搜索缺省根；`c-group` 进程内状态、成员归一、指令记录与结算、轮询等回报、单配置键                         |

## 偏差

1. `c_file_search` 增可选 `kind`（`text` / `symbols` / `sections`），与 `symbols:` / `sections:` 前缀同义；5.0.2 第 7 条的「YAML 规则」写法不承接，改为字面量 / 正则两路加结构前缀。已回写 5.0.2 与 5.14。
2. `c_file_refs` 的文档 / 锚点目标本期回 `unsupported-target`；草案未给参数名，口径定稿后再补。
3. 5.14 原「`read` / `edit` 多出锚点」与「宿主包装」两条按裁定作废，已回写 `IMPLEMENTATION.md` 5.14 与 `PACKAGES.md` 第 14 节。
4. 三个固定常量不入配置：遍历深度 12、大纲条目 200、传递闭包层数 2。
5. `c-group` 的 `service.ts` 增只读访问器 `groupOf()`（供用例断言组内成员为会话 id），实现期增补，不影响工具面。
6. `c-file` 的 `package.json` 增 `@dsh-toolset/c-path` 依赖并同步 `pnpm-lock.yaml`（按决策 6）。

## 收尾

1. 回写文档：`docs/new-generation/IMPLEMENTATION.md`（5.0.2 第 6–8 条、5.14、5.18 新增第 5 条）、`docs/new-generation/PACKAGES.md`（总表第 14 行与第 14 节、第 18 节无需改）、两包 `PLAN.md` / `TASKS.md` / `README.md` / `DESIGN.md`；`docs/STATUS.md` 未改。
2. BACKLOG：本条目在 §1 登记为批次 6 完成，并从 §2 清理移除。
3. 追踪文档移入 `docs/archived/2026-12-07-new-gen-batch6.md`。
4. 遗留项：`c-flow` 与两包的真机联调仍未执行（按用户 2026-12-07 指示放后面）；`c_file_refs` 的文档 / 锚点目标待参数口径定稿。
5. 提交：待用户确认后提交，且为本次变更最后一次提交。
