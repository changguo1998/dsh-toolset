# 新代实现 批次 3: 组合与执行（接取条目：docs/BACKLOG.md「新代实现 批次 3: 组合与执行」）

状态：完成　　开启：2026-12-05　　关闭：2026-12-05

本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。关闭后归档于 `docs/archived/`，只作批次 3 的过程记录与验收依据。
工作树：`.worktree/new-gen`（分支 `next`）。方案依据：`docs/new-generation/IMPLEMENTATION.md` 第 3 节层表、第 4 节批次表第 3 行、第 4.1 节批次内流程、第 5.0.1 节服务接口与 5.0.2 工具 I/O、5.0.3 命令树、5.10 / 5.11 / 5.12 / 5.13 / 5.19 各包要点；包边界见 `docs/new-generation/PACKAGES.md` 第 10–13、19 节。

## 目标

按层建组合与执行 5 个包：`c-channel`（共享 / 通信）/ `c-guide`（注入引导）/ `c-constrain`（约束）/ `c-push`（自主推进）/ `c-run`（脚本执行）。批次 1–2 已交付它们依赖的 `c-sync` / `c-memory` / `c-cascade` / `c-boundary` / `c-parse` / `c-tool` / `c-command`，本批直接用真实实现，不交桩。

## 计划改动文件清单

1. 新增包目录 5 个：`c-channel/`、`c-guide/`、`c-constrain/`、`c-push/`、`c-run/`。
2. 每包统一骨架：`package.json`（`@dsh-toolset/<包名>`、`dsh.bundle.patch`、`check` / `build` / `test` 脚本）、`tsconfig.json`、`cordis.patch.yml`、`LICENSE`、`src/index.ts`、`tests/skeleton.test.ts`、`README.md`。
3. 每包文档：`PLAN.md`、`TASKS.md`；按 `docs/PACKAGES.md` 口径判断轻重包，重包实现期另写 `DESIGN.md`。
4. 每包依赖安装产物：包内 `node_modules/`（忽略）与 `pnpm-lock.yaml`。
5. 文档：`docs/BACKLOG.md`（本条目）、`docs/new-generation/IMPLEMENTATION.md`（本批参数增补回写）、本文件。
6. 不动：批次 1–2 的九个包（接口已冻结）、根脚本与根清单、`docs/host/`、`docs/STATUS.md`。

## 接口与口径决定

1. 服务接口、工具 I/O 与命令树以 `IMPLEMENTATION.md` 第 5.0 节为准，本批不改接口清单；字段级校验与回执文案写各包 `PLAN.md`（重包另写 `DESIGN.md`）。
2. 依赖只向下或同层：`c-channel` → `c-sync`；`c-guide` → `c-cascade` + `c-memory`；`c-constrain` → `c-boundary`；`c-push` → `c-sync` + `c-cascade`；`c-run` → `c-parse` + `c-boundary` + `c-path`。
3. 工具登记一律经 `cTool.register`，命令登记一律经 `cCommand.register`；两者都是登记类引用，只声明服务名与结构类型，不 import 对方包的私有文件。
4. 模型面：`c-channel` 一个工具 `c_channel`（send / inbox / lookup 分派），`c-run` 一个工具 `c_run`；命令面：`c-guide` 的 `guide list`、`c-push` 的 `push on|off`；`c-constrain` 无模型面与命令面。
5. 构建与联调波次：本批五包互不依赖（同层引用只经服务面），无同批前置，可同波实现与构建。
6. 批次并行：5 个子代理各负责一个包目录与其两份文档；五包无同批被依赖关系，可并行实现。
7. 待裁定口径（决策项，实现前定稿）：消息 TTL 与清理策略（`c-channel`）、规则去重的判据粒度（`c-guide`）、注入送达方式与宿主的对接口径（`c-guide` / `c-push`）、`cRun.exec` 审批缺省与解释器探测范围（`c-run`）、溢写文件位置与清理（`c-run`）。

## 执行记录

1. 2026-12-05: 接取条目并建本追踪文档；`docs/BACKLOG.md` §2 登记批次 3 条目。
2. 2026-12-05: 建 5 包骨架（统一 `package.json` / `tsconfig.json` / `cordis.patch.yml` / `LICENSE` / `src/index.ts` 桩 / `tests/skeleton.test.ts` / `README.md`），各包 `pnpm install --ignore-workspace --store-dir ../.pnpm-store` 通过；骨架下 `check` / `build` / `test` 五包全绿（各 3 项用例），`check:docs` 通过（64 篇 Markdown / 173 个 `.ts`，0 错误 0 警告）。
3. 2026-12-05: 按 `docs/PACKAGES.md` 的 `DESIGN.md` 口径判定本批五包均为轻量包，不写 `DESIGN.md`，机制变厚时再补。
4. 2026-12-05: 5 名文档作者并行写各包 `PLAN.md` 与 `TASKS.md`（`c-channel` 162 + 22 行、`c-guide` 162 + 40 行、`c-constrain` 117 + 26 行、`c-push` 171 + 36 行、`c-run` 163 + 39 行）；各包 `PLAN.md` 均含第 1 至 6 节加「待决」节，`TASKS.md` 均为八列（编号 / 任务 / 涉及文件 / 做法 / 验证命令 / 预期结果 / 依赖 / 执行结论），执行结论列全 `待填`。
5. 2026-12-05: 主线按五类审阅清单逐包审阅，全部通过、无需退回：① 结构：五包 `PLAN.md` 六节加待决齐备，`TASKS.md` 与 PLAN 第 3 节步骤编号一一对应；② 可执行性：验证命令一律 `pnpm -C <包> run check|build|test` 或 `sh scripts/test-parallel.sh`，判据写退出码与 `fail 0`，外部依赖（Redis / 真宿主 / 解释器）均写前置与「未执行」口径；③ 文档规范：`check:docs` 与 `--strict` 均 0 错误 0 警告（74 篇 Markdown / 173 个 `.ts`）；④ 事实核对：抽验 `c-sync` 的 `ManualClock` / `createCSyncService` / `exclusive` / `status`、`c-boundary` 的 `runPreExecuteChain`、`c-parse` 的 `structure({ text, language, kind })`、`c-command.register`、宿主 `ctx.approval` 与 `ctx.agents` 均在实现与 `docs/host/DSH-CTX-API.md` 中对得上；⑤ 抽检：`pnpm -C c-constrain run check` 退出码 0，`command -v bash python3 node` 三者就位。
6. 2026-12-05: 五包共 30 条待裁定口径已汇总为决策项交用户裁定（消息 TTL / 落盘 / 定时间隔 / 游标；去重判据 / 投递方式 / 规则配置位置；约束名单合并与缺面姿态；推进定时与状态隔离、抑制窗；执行审批缺省、语法检查降级、溢写位置、拦截范围、超时口径），另含 5 处只增不改的接口参数增补待回写 5.0.1。
7. 2026-12-05: 30 条决策项与衍生口径全部定稿（见下节）；按裁定回写规划文档：`IMPLEMENTATION.md` 的 5.0.1（c-channel 去游标与保留期限、c-guide 频控改 `timesPerTurn` / `turnsPerTime` 并加 `source`、c-constrain 加 `list`、c-push 的 `schedule` 必填与根会话口径）、5.0.2（`c_channel` 去游标、`c_run` 审批缺省与 `timedOut`）、批次 3 增补段、5.2（动态内容走 C 级保持位）、5.5（`turn/start` 消费方补 c-push）、5.10 / 5.11 / 5.12 / 5.13 / 5.19 落地要点与完成判据、第 3 节层表（c-run 增 c-path）；`PACKAGES.md` 第 10 / 11 / 12 / 13 / 19 节同步；`check:docs` 0 错误 0 警告。

## 验收

按 `IMPLEMENTATION.md` 第 4 节批次表第 3 行与第 9 节「验收口径」执行，实测结果如下（全部通过）。

| 编号 | 判据                                | 实测                                                                                                         |
| ---- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 1    | 五包 `check`                        | `TEST_SCRIPT=check sh scripts/test-parallel.sh c-channel c-guide c-constrain c-push c-run` 五包全 `OK`       |
| 2    | 五包 `build`（先清空 `dist`）       | 删五包 `dist` 后 `TEST_SCRIPT=build ...` 五包全 `OK`                                                         |
| 3    | 五包 `test`                         | 全 `OK`：`c-channel 92` / `c-guide 89` / `c-constrain 62` / `c-push 63` / `c-run 122`，合计 428 项，`fail 0` |
| 4    | 各包 `TASKS.md` 全部命令            | 五包 `TASKS.md` 执行结论列已逐项回填；主线按批次验收命令复跑通过                                             |
| 5    | 两进程收发消息                      | `c-channel/tests/live.test.ts` 6 项真 Redis 用例实跑通过（含父子两进程收发与跨进程别名解析）                 |
| 6    | 注入规则命中并去重                  | `c-guide` 89 项含匹配、按「正文 + 投递方式」去重、`timesPerTurn` / `turnsPerTime` 各自生效                   |
| 7    | 静态拦截生效                        | `c-constrain` 62 项含真 `BoundaryRegistry` 与 `runPreExecuteChain` 的位次叠加用例                            |
| 8    | 自动推进可开可停                    | `c-push` 63 项含两态机、回合末与定时触发、活跃时定时跳过、pause 后不再注入                                   |
| 9    | 脚本执行、语法检查与 bash 直调拦截  | `c-run` 122 项含真解释器执行、语法错不执行、检查不可用放过、超时 124 与 `timedOut`、拦截命中与不命中         |
| 10   | 批次 1–2 守成                       | 九包复跑 640 项 `fail 0`（`check` 与 `test` 均通过）                                                         |
| 11   | `pnpm run check:docs` 与 `--strict` | 均通过：74 篇现行 Markdown / 274 个 `.ts`，错误 0 / 警告 0                                                   |

## 决策项定稿

用户 2026-12-05 逐项裁定（第 1 至 18 项与三项衍生口径）；第 19 至 30 项待继续。

1. 第 1、2、5 项（c-channel 消息存储）：不设保留期限、不做后台清理轮；消息不写 cMemory 任何一级；会话启动后不读历史消息。默认不清理，只有接收端主动清理时（启动时清空、退出时清理）才删。
2. 第 5 项与衍生问 1（存储实现）：消息存在 cSync 的 Redis 里；取「在 c-channel 内按会话与序号拼键、复用现有队列资源」的做法，不改 c-sync 接口，不回改批次 1。登记队列时不传存活时长（`ttlMs`），键不过期，退出时经注销删除。
3. 衍生问 2（退出清理时机）：取「轮询宿主会话状态」——`ctx.sessions.get(会话 id)` 取不到即视为会话已退出并清理（`ctx.sessions: SessionStore` 有 `get` / `list`，见 `docs/host/DSH-CTX-API.md` 第 1 节）。
   3.1. 与 5.10 的偏差：完成判据「离线目标的消息在重连后可读」改为「消息只在双方会话存活期间有效」；实现期回写 5.10。
4. 衍生问 3（崩溃残留）：取「启动时先清空本会话收件箱」，与「启动后不读历史消息」一致。
5. 第 3 项：后台每 5 秒拉一次收件箱。
6. 第 4 项：收件箱不分页、不设游标，`receive` 与 `c_channel` 的 `inbox` 去掉起始游标参数与 `nextCursor`；取回不设条数上限，一次全取。
7. 第 6 项：按「只和根会话交流」设计——`send` / `receive` 不加深会话 id，本会话固定取根会话；原有 `send` 的目标参数（对方会话 id 或别名）保留。
   7.1. 第 6 项补充：发给已退出或不存在的会话，直接向发送方报错（发送前用 `lookup` 判在线）；不静默丢弃、不写入无人清理的键。
8. 第 7 项：去重键取「注入正文 + 投递方式」。
9. 第 8 项：缺省投递方式取 `steer`。
10. 第 9 项：频控两个参数二选一，由配置指定 `timesPerTurn`（每回合最多 N 次）或 `turnsPerTime`（每隔 M 回合一次），不同时生效；取消布尔开关 `oncePerTurn`，回写 5.0.1 与 `PACKAGES.md` 第 11 节。
11. 第 10 项：边界类节点挂 4 个事件。
12. 第 11 项：规则写在 bundle 条目的 `config` 段，不引入独立配置文件。
13. 第 11 项补充（追问后收窄）：配置段只承载静态规则；随会话进度变化的动态内容（如任务清单）不写配置、不经 c-guide，走 c-memory 的 C 级保持位（5.2 第 2、3 条：每个包一个位置、内容更新即替换、写空即撤销、注入经宿主运行时上下文快照）。写入方是持有状态的上层包；c-guide 的 `retain` 只把登记文本写进自己的位置。
14. 第 12 项：加一个参数（B）——`cGuide.register` 增可选 `source`（缺省 `service`），配置段入表规则固定写 `config`；`cGuide.list` 保留「来源」列。回写 5.0.1。
15. 第 13 项：增补 `cConstrain.list()`，回写 5.0.1 与 `PACKAGES.md` 第 12 节。
16. 第 14 项：多包登记同一工具时都拦，提示按登记顺序拼接。
17. 第 15 项：工具名去首尾空白后精确匹配，名单含大写时登记期告警一次。
18. 第 16 项：命中不记日志。
19. 第 17 项：判别服务不可用时 `register` 抛明确错误。
20. 第 18 项：c-constrain 不加来源字段。
21. 第 19 项：`schedule` 专做定时；延时与间隔不设缺省值，调用方必须至少指定一个（都不给即拒绝并抛明示例外）。给延时不给间隔表示触发一次；给间隔表示重复。回写 5.0.1 与 `c-push/PLAN.md`。
22. 第 20 项：会话级（B），后经第 27 条原则收窄为「只有根会话那一份状态」——推进状态不分多会话、只对根会话生效，子代理会话不参与；`push on` / `off` 命令也作用于根会话。
23. 第 21 项：回调回 `inject: true` 但正文为空时，取 A——跳过这次注入并告警一次，不替上层编文案。
24. 第 22 项：由第 20 项裁定覆盖——`push on` / `off` 只作用于与用户直接交互的根会话，不是全部会话。
25. 第 23 项：会话处于活跃（回合进行中）时定时触发不生效，只由回合结束触发；不做注入间隔窗合并。
26. 第 23 项的活跃判定：取 A——c-push 订阅 `turn/start` 与 `turn/end`，按会话维护活跃标志，定时到期时若活跃即跳过；5.5 表里 `turn/start` 的消费方补上 c-push，不改 c-cascade。
27. 第 20 项补充（用户 2026-12-05 原则）：c-push 只管理根会话，根会话再去管理子会话。推进状态只有一份（根会话那份），子代理会话不推进。
28. 第 24 项：A 增补取消（`advance` / `pause` / `schedule` 不加会话 id）；B 保留（回调可返回 Promise，按注册序 `await` 保序）；三条小口径照写：单次回调超时 5 秒跳过并告警一次、回调抛错捕获后继续问下一个、同一会话正在判定时后到的触发跳过。
29. 第 25 项（c-run 审批）：取 A——缺省 `never`，配置可改 `ask`。
30. 第 29 项（超时）：取 A，但缺省改成 1 分钟；上限 10 分钟，先 SIGTERM、3 秒后对整组 SIGKILL，回 `code: 124`。
31. 第 30 项：取 C——回执只加可选 `timedOut`；超时原因用 stderr 一行说明，不写具体细节。
32. 第 26 项：语法检查不可用时放过并告警，不打断执行——装配期只告警一次，`exec` 照常执行并在 stderr 给一行说明；回执不加字段。
33. 第 27 项：溢写写会话目录下的 `c-run/tmp/`，为此新增对 c-path 的依赖（5.19 依赖表要补）；会话目录不可写时降级到系统临时目录。
34. 第 28 项：保留 bash 直调拦截判别（c-boundary 依赖保留），将来若开放 bash 仍要用。

## 遗留项

1. `c-channel`：消息只进 Redis，不设保留期限与清理轮；「启动清空」用启动位做逻辑清空并释放本进程登记的历史消息，别的进程登记的读不到也删不掉；「退出清理」只摘本进程登记的句柄（防误删别的进程的数据）；新增可选配置 `sessionId`（多顶层会话时的兑底取值）与 `keyPrefix`（用例隔离）；本地缓冲按消息 id 合并去重（上限 1024）。依赖已去掉 c-memory，文档同步。
2. `c-guide`：真宿主 `ctx.agents` 的实际投递与宿主消息字段未实测，本批用 duck type 加假 agent 覆盖。
3. `c-constrain`：规则表改为「一次登记一桶」加登记序（去来源字段后无键可分）；拼接分隔符取换行；大写告警按工具名去重；卸载后 `register` 抛与缺面相同的错误；`list` 为同步方法。
4. `c-push`：内部文件由 8 个扩到 13 个；判定超时做成配置 `judgeTimeoutMs`（缺省 5000 毫秒）；`cCascade` 缺面时从 `agents.list()` 补认根会话，认不到才告警并跳过；`intervalMs` 必须为正、`delayMs` 可为 0。
5. `c-run`：`exec` 无会话 id 入参（接口冻结），会话 id 由工具面上下文记在服务实例上，仅用于溢写路由；语言省略时识别次序为 cParse → 脚本内容粗判 → bash；node 原生检查写临时文件后 `node --check`；`uv` 与版本管理器 shim 探测、非 POSIX 分支只有代码路径与单测，未做端到端。
6. 文档侧补记：`IMPLEMENTATION.md` 第 3 节层表与 5.10 依赖改为 c-channel→c-sync（去掉 c-memory），5.19 依赖补 c-path；`PACKAGES.md` 第 10 节依赖与 `send` 描述同步。
