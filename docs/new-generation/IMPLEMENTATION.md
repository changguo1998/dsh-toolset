# 实现方案(新代)

> 落地状态（2026-12-18 注记）: 本文件是规划期方案存档; 批次 0–8 已于 2026-12-05 至 2026-12-12 完成（登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`）。文中「工作树隔离」「主分支保持原样」「本分支不预写」等为规划期约定; 现状以各包代码、`README.md` 与 `docs/` 为准。已知未做项见下方 2026-12-23 注记与第 8 节风险; 规划期计数与部分口径已被后续实现更新（TUI 本地命令 40 条、c-tool 接管后请求头工具面 39 个、TUI 接管唯一标题 provider；批次 7 当时的两项未达已在批次 8 / 2026-12-12 修复）。
>
> 2026-12-23 待办整理注记: `preference-analysis` 骨架包已删除（本仓 20 包 = TUI + 19 插件）；组 5 规则包最终处理——`auto-approve` / `term-check` / `symbol-normalizer` 已登记 `docs/BACKLOG.md` §1，`behavior-correction` / `escalation-hint` / `md-table-check` 与旧代 `command-template` 模板体系、`code-map` callees、`md-logic` 按节替换、`md-map` 断链检查、`fs-digest` pruned 头尾裁剪、`ast-tools` AST 替换均不再承接；`output-compress` 改为新包条目挂起于 `docs/BACKLOG.md` §5；`c_file_refs` 的 `doc` / `anchor` 最小口径已于 2026-12-24 落地（见 5.0.2 第 8 条与 5.14）；TUI 批次 B 余项不做。本文历史正文保留规划期 21 包口径。

## 目的

把 `docs/new-generation/PACKAGES.md` 的 21 包规划落成一套可独立开发、独立验证的新版本: 分层与依赖、批次划分、逐包接口与落地要点、与现状的对照、风险与验收。

> - 范围: 只写方案与接口, 不写代码; 服务接口清单与参数、模型工具 I/O、slash 命令树写到本文, 单包实现步骤与任务留给 `PLAN.md` / `TASKS.md`; 字段级校验、回执文案与实现细节留到各包 `DESIGN.md` 定稿。
> - 层级: `PACKAGES.md` 定需求, 本文定接口清单与参数(契约见 5.0), 每包 `PLAN.md` 定开发计划, 每包 `TASKS.md` 定可机械验证的任务; 后两者在新工作树内按批次生成, 本分支不预写。
> - 起点: 从主分支切出独立工作树(放在 `.worktree/`, 配独立分支), 在工作树里清空现状 41 个包, 按批次从零新建 21 个包。
> - 终点: 21 包全部建成、全量检查通过后, 分支完成并交付; 主分支保持原样。
> - 切换: 分支完成后的部署、数据迁移与在用 profile 切换, 是独立动作, 不在本方案。
> - 取舍: 规划未写明的实现取舍由本文取定, 逐条标「本方案取」; 与规划冲突时以规划为准。

## 1. 总体策略

1. 工作树隔离: 从主分支切独立工作树(`.worktree/` 已被忽略)与独立分支; 开发期间主分支不动, 现状 41 包与在用 profile 继续工作。工作树内的改动不碰主工作区。
2. 工作树内清空: 删除 41 个包目录, 把根清单、自检计数、e2e 与文档口径一次改到 21 包; 旧包只作为 `main` 上的历史参考, 需要时按路径从主分支读或复制模块与测试, 不在工作树里保留旧包副本。
3. 自底向上推进: 先建无新代内部依赖的底座包, 再建依赖它们的包, 最后流程、固定模式、工具面与业务级。每批建成即可装进临时 profile 与已建成的包联调, 不做「先搭架子后补实现」。
4. 一批一验收: 批次验收不通过不进入下一批; 批次之间不留半成品接口。
5. 收尾前置: 全量 check / build / test、端到端、文档检查在分支上全部通过, 分支才算完成; 主分支保持原样。
6. 完成判据: 新分支按 21 包通过同样的检查(`preference-analysis` 只过骨架检查, 功能验收暂缓); 部署与数据切换另案。

## 2. 工程骨架(批次 0)

1. 工作树: `.worktree/` 下新建工作树(本方案取 `new-gen`)与分支(本方案取 `next`), 从主分支最新提交切出; 工作树内首装依赖, 不与主工作区共用 `node_modules`。
2. 清空与改口径: 删 41 个包目录; `scripts/test-parallel.sh` 的 `default_pkgs`、`scripts/install.sh` 的 `canonical_pkgs`、`scripts/test-install.sh` 的包数与旧包专用用例改成 21 包口径; `test-install.sh` 里 `term-check` / `session-title-cutoff` / `clock-base` / `plan-mode` 等旧包用例逐一改写或删除; `install.sh` 的 `--take-over-title` 生成区逻辑随旧 `session-title-cutoff` 删除, 标题 provider 改由 TUI 自带并在 profile patch 里停用官方包; 根 `e2e/` 旧用例按第 12 条重写, `demo`、`smoke` 里对旧包的引用一并清理或改写; 旧包名不得再出现在清单、脚本、根 README 与包索引里, 本方案与归档文档可保留对照。
3. 包目录的创建时机: 批次 0 不建 21 个包目录, 只固定包清单与根骨架; 批次 1–7 开工时给该批包建目录与最小骨架。根清单从第一天就列全 21 名, 用于校验命名与顺序; 未建的包不进当批 check / build / install。批次内安装与联调用 `install.sh --plugins <已建包列表>`, 不用默认 `all`; 默认 `all` 只在批次 8 的 21 包齐备后使用。批次 0 没有包目录, 不跑根 `check` / `build` / `test`; 根检查从批次 1 起跑。
4. 最小骨架: 每个包开工时写入 `package.json`(名 `@dsh-toolset/<包名>`, `type` 为 `module`, `main` / `types` 指向 `dist/src/index.js` 与 `dist/src/index.d.ts`(与现状一致), `files` 白名单含 `dist` 与 `cordis.patch.yml`, 界面另含 `bin` 与运行资产, `dsh.bundle.patch` 指 `cordis.patch.yml`, `scripts` 至少含 `check` / `build` / `test`; 包间依赖写 `link:../<包名>`, 装 profile 时换成 `file:`)、`tsconfig.json`(基线四项 `strict` / `noUncheckedIndexedAccess` / `rewriteRelativeImportExtensions` / `verbatimModuleSyntax`, 与现状一致)、`cordis.patch.yml`(`insert` 一条)、`README.md`、`src/index.ts`(最小入口, 导出空插件)、`tests/`(起步一条最小用例, 目录与现状一致)。
5. 清单与构建序: 21 包名平铺根目录, 目录名与规划一致(界面用 `TUI`); `default_pkgs` 与 `canonical_pkgs` 按第 3 节层序同序; 包目录随批次出现; 构建序不再写死包名, 批次 0 把 `test-parallel.sh` 与 `install.sh` 里 `code-map` / `md-map` 的旧特例删掉, 改为读各包 `package.json` 的 `@dsh-toolset/*` 依赖做拓扑排序: 无依赖的包并行, 有依赖的包等前置 `dist` 完成; 批次 0 在 `scripts/` 下加一个拓扑排序小脚本, 两个入口共用, 不各自复制逻辑; 登记类引用只用本地结构类型, 不 import 对方包, 不产生构建边; 清单顺序同时是服务激活序。
6. 服务挂载: 一律挂 `ctx.cXxx`(如 `ctx.cSync`), 方法名与 5.0 的接口清单对齐; 不额外造别名。装配顺序由 cordis 的 `inject` 决定, 清单顺序只保证底层先可用。
7. 登记类依赖: 命令与工具在装配期交给 c-command / c-tool, 按 `inject` 等对方服务就绪, 不改依赖方向; 同批互引的包先按 `PLAN.md` 冻结接口, 唯一例外是 c-tool 对 c-memory 用调用期 `ctx.get` 读, 理由见 5.4。
8. 模型面: 14 个仓内工具在装配期一次注册完成, 清单与所属包见第 6 节（rc.4 接管后请求头工具面共 39 个：22 初始完整 + 17 短说明/占位，见 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`）。
9. 计划、任务与包文档: 每批开工时, 先在包目录写 `<包名>/PLAN.md` 与 `<包名>/TASKS.md`(要求见 4.1 与 4.3), 再写代码; 本分支不预写这两份文件; 包内 `README.md` 面向使用者; 出现跨组件协议 / 状态机 / 时序契约的包另写 `DESIGN.md`(口径沿用现状 `docs/PACKAGES.md` 的轻重包判定); 根 `docs/PACKAGES.md`、`README.md`、`README.zh.md`、`AGENTS.md` 的包数、清单、`DESIGN.md` 轻重包清单与命令面在批次 0 一并改到 21; `STATUS.md` 由用户择时更新。
10. 环境前置: 开发机备好 Redis、tree-sitter 预编译包与 herdr; 批次 1 的跨进程判据要求 Redis 可用, 缺环境只跑单测与降级路径, 不算批次通过; 临时 profile 用独立名字, 不写在用 profile。
11. 校验: 每批只跑该批包的 check / build / test; 批次 0 只跑 `sh -n scripts/*.sh`、旧包名检索、`install.sh --help` 冒烟与 `check:docs`, 不跑根 `check` / `build` / `test`; 根 `test-install.sh` 的全量 21 包目录断言留到批次 8; 文档改动跑 `check:docs`; `files` 里的 `dist` 需先 build 才存在, `check:docs` 放在 build 之后跑。
12. 测试: 架构沿用现状(`node --test`、`tests/` 与 `tests/integration/`、夹具与脚本); 原样复用的模块(尤其 TUI 排版 / 布局)连同测试从 `main` 复制, 重写模块的测试同步重写, 与旧包行为绑定且新包不保留的用例删除; 完成判据的行为点都要有对应用例, 空 test 不算通过; 旧 `e2e/` 不直接沿用, 按第 9 节第 5 条的场景随相关批次补齐(最晚批次 7)。

## 3. 分层与依赖

层号沿用规划第「层级」节的 7 层; 层内按依赖顺序装配, 同层允许互相引用(含运行时依赖), 工具 / 命令经 inject 登记不计层。

| 编号 | 层         | 包含包                                                         | 主要依赖                                                                                                                                           |
| ---- | ---------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 底座甲     | c-sync / c-boundary / c-cascade / c-command / c-path / c-parse | 宿主与外部依赖(Redis / tree-sitter); c-command→c-parse(同层)                                                                                       |
| 2    | 底座乙     | c-memory / c-tool / c-spawn                                    | c-memory→c-path; c-tool→c-boundary + c-memory(调用期); c-spawn→c-sync + herdr                                                                      |
| 3    | 组合与执行 | c-channel / c-guide / c-constrain / c-push / c-run             | c-channel→c-sync; c-guide→c-cascade + c-memory; c-constrain→c-boundary; c-push→c-sync + c-cascade; c-run→c-parse + c-boundary + c-path             |
| 4    | 流程       | c-flow                                                         | c-push + c-cascade + c-guide + c-run + c-memory + c-boundary; 宿主 subagents / workflowEngine                                                      |
| 5    | 固定模式   | c-flow-plan / c-flow-pipeline8                                 | c-flow                                                                                                                                             |
| 6    | 工具面     | c-file / c-group                                               | c-file→c-parse; c-group→c-sync + c-channel + c-spawn                                                                                               |
| 7    | 业务级     | preference-analysis(骨架) / TUI                                | preference-analysis→c-cascade + c-memory + 宿主 subagent; TUI→c-sync + c-memory + c-channel + c-guide + c-command + c-boundary + c-flow + 宿主事件 |

上表未列 c-command / c-tool 的登记引用: 带命令或工具的包在装配期把声明交给二者, 属 inject 登记, 不计层。依赖全部向下或同层, 没有上层被下层反向调用。同层引用分两类: 运行时依赖(c-command→c-parse; c-tool→c-memory 的调用期取服务)与登记类引用。登记类只声明服务名与结构类型, 不 import 对方包, 按 cordis 的 `inject` 等对方就绪, 因而不改构建序; 运行时依赖直接 `import type` 提供方导出的公共类型, 构建按依赖拓扑序。跨包公共类型由提供方在 `src/index.ts` 导出, 消费方只 `import type`, 不复制字段定义。c-tool 对 c-memory 是唯一的调用期取服务: 揭示全文要写 cMemory 保持位, 而 c-memory 的工具登记又要经 c-tool, 放进 `inject` 会成环, 故用 `ctx.get` 在调用期读。c-flow 的宿主 `subagents` / `workflowEngine` 为可选取用面, 缺面按 fail-closed, 列入第 8 节风险; 它们不改变层号。

## 4. 批次划分

批次按层划分: 同一批的包只依赖已建成批次或同批已冻结的接口, 因此可以并行实现。批次 0 只做骨架, 批次 1–7 每批对应一层, 批次 8 做全量收尾。

| 编号 | 批次       | 包含包                                                         | 依赖批次 | 并行单元 | 批次验收                                                                                                                                                                                  |
| ---- | ---------- | -------------------------------------------------------------- | -------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | 骨架       | 工作树、清空 41 包、21 包清单、脚本与文档                      | 无       | 主线     | 21 包清单与脚本一致; `sh -n scripts/*.sh` 与旧包名检索通过; `install.sh --help` 冒烟通过; `check:docs` 通过                                                                               |
| 1    | 底座甲     | c-sync / c-boundary / c-cascade / c-command / c-path / c-parse | 0        | 6        | 六包 check / build / test; 清空 `dist` 后按拓扑序构建通过; c-path 与宿主路径对照一致; 命令路由与补全可用; c-sync 两进程互通; c-boundary 短路                                              |
| 2    | 底座乙     | c-memory / c-tool / c-spawn                                    | 1        | 3        | 四级记忆读写正确; 工具冻结与揭示成立; 常驻会话可拉起与退出                                                                                                                                |
| 3    | 组合与执行 | c-channel / c-guide / c-constrain / c-push / c-run             | 1–2      | 5        | 两进程收发消息; 注入规则命中并去重; 静态拦截生效; 自动推进可开可停; 脚本执行、语法检查与 bash 直调拦截成立                                                                                |
| 4    | 流程       | c-flow                                                         | 1–3      | 1        | 建树 → 推进 → 验收 → 回滚全链路走通; command 后端经 `cRun.exec` 且审批传 `never`                                                                                                          |
| 5    | 固定模式   | c-flow-plan / c-flow-pipeline8                                 | 4        | 2        | 两模式按「`c_flow_run new` 建根 → `c_flow_decompose` 带模式参数建骨架」两步建成; `switch` 后按新模式推进                                                                                  |
| 6    | 工具面     | c-file / c-group                                               | 1–3      | 2        | 三个文件工具返回结构 / 位置 / 引用; 编组与回报结算成立                                                                                                                                    |
| 7    | 业务级     | TUI / preference-analysis(骨架)                                | 1–4      | 1        | TUI 7a 最小闭环、7b 命令 / 面板、7c cache / 标题 / 用量依次通过; preference-analysis 骨架 check / build / test 通过（已通过 2026-12-07，见 `docs/archived/2026-12-07-new-gen-batch7.md`） |
| 8    | 收尾       | 无新包                                                         | 1–7      | 主线     | 全量 check / build / test、`test-install.sh`、e2e、`check:docs` 通过; 旧包名无残留                                                                                                        |

批次 0 无包目录, 根 `check` / `build` / `test` 从批次 1 起跑; 批次 0 的验收按上表第 0 行执行。批次 7 的 TUI 分 7a / 7b / 7c 三段: 7a 输入 / 流式渲染 / 工具区 / 审批面板 / 状态行, 7b 命令 / 面板 / 主题, 7c cache 段 / 标题 / 用量统计; 段间串行, 仍属同一批次。`preference-analysis` 在批次 7 只由主线建最小骨架与最小用例, 不派子代理、不注册命令与工具; 功能标 deferred, 批次 8 的 21 包 check / build / test 仍包含它。

### 4.1 批次内流程

1. 建目录与最小骨架: 按该批包清单在仓库根新建 `<包名>/`, 写入第 2 节第 4 条的 `package.json` / `tsconfig.json` / `cordis.patch.yml` / `README.md` / `src/index.ts` / `tests/`; 该包先能单独 check / build / test(起步一条用例)。
2. 写 PLAN.md 与 TASKS.md: 在新建的包目录写 `<包名>/PLAN.md` 与 `<包名>/TASKS.md`。本分支不预写这两个文件, 到新工作树内按批次生成。`PLAN.md` 至少含: 目标与接口引用(第 5.0 节与 5.x 该包契约及依赖的接口名)、内部结构(模块划分 / 数据结构 / 存续与缓存)、实现步骤与顺序、同批接口与桩、风险与降级、验收口径。`TASKS.md` 至少含可执行任务清单, 每项写编号、任务、涉及文件、做法、验证命令、预期结果与依赖; 验证命令必须机械可判(退出码或固定输出), 不写「检查是否正确」这类人工判断。
3. 冻结接口: 同批包互相引用时, 以第 5.0 节的服务接口、工具 I/O、命令树与各包 `PLAN.md` 的契约为准。调用方按契约写代码, 被调方先交最小桩(导出公共类型 + 空实现, 空实现明确报未实现), 调用方只依赖桩; 批次验收把桩替换为真实实现。接口改名或增删必须同步改调用方、`PLAN.md` 与本文第 5.0 节, 并在批次末复验。
4. 构建与联调波次: 同批运行时依赖按 `package.json` 的 `@dsh-toolset/*` 依赖做拓扑排序, 前置包先 build; 批次 1 按 c-parse → c-command → c-sync 命令面三波, 批次 2 按 c-tool → c-memory 两波; 实现可并行, 构建与联调按波次。
5. 派发并行实现: 每个包一个子代理(批次 7 的 `preference-analysis` 骨架由主线建, 不派子代理), 输入是该包 `PLAN.md`、`TASKS.md`、本文第 5.0 节与 5.x 该包契约及 `PACKAGES.md` 对应节; 子代理只改自己的包目录与该包的两份文档, 不碰其他包、根清单、共享脚本与规划文档。
6. 批次验收: 全部子代理结束后, 按各包 `TASKS.md` 逐项执行验证命令, 再跑该批包的 check / build / test 与批次联调用例; 同批引用(c-command→c-parse、c-sync 的命令登记→c-command、c-memory↔c-tool)必须真实联调, 不能只过桩。未通过则回到对应包修, 不进入下一批。
7. 记录与下一批: 在 `TASKS.md` 勾选完成状态并附验证命令输出, 在 `PLAN.md` 记实现偏差; 批次全部通过后才开下一批。

### 4.2 并行边界

1. 同一批内包之间只经第 5.0 节声明的服务面 / 注入面交互, 不共享内部模块, 不跨包 import 私有文件。
2. 同批依赖不改串行: 接口先冻结, 实现并行, 构建与联调按波次; 不能因为 c-command 依赖 c-parse 就把整批拆成串行。
3. 子代理不写根清单、不改其他包、不改 `PACKAGES.md` 与本文; 发现规划问题记入该包 `PLAN.md` 的「待决」, 由主线统一处理。
4. 批次未通过验收, 下一批不启动; 已通过批次的包不再改接口, 除非回到该批重验。
5. 批次 0 与批次 8 由主线执行, 不派子代理; 批次 1–7 的并行单元数见上表, 单包批次只派一个。
6. 表中的并行单元是派发子代理数, 不是构建波次数; 构建按 `package.json` 依赖拓扑序收窄, 派发数不因此减少。
7. 批次 5 / 6 / 7 在批次 4 后互不依赖, 验收容量允许时可并成一批; 默认仍按表串行, 避免同时开太多验收面。

### 4.3 文档层级与机械验证

四层文档各管一段, 下层不改上层:

| 编号 | 层级 | 文件                | 写什么                                                               | 不写什么                           |
| ---- | ---- | ------------------- | -------------------------------------------------------------------- | ---------------------------------- |
| 1    | 需求 | `PACKAGES.md`       | 包的功能边界、技术方案、接口工具                                     | 实现步骤、任务拆解                 |
| 2    | 接口 | `IMPLEMENTATION.md` | 分层、批次、每包接口契约、依赖、验收口径                             | 单包模块与任务拆解、字段级实现细节 |
| 3    | 计划 | `<包名>/PLAN.md`    | 单包模块、数据结构、实现步骤、同批接口与桩、风险、测试策略、验收口径 | 改接口、改需求                     |
| 4    | 任务 | `<包名>/TASKS.md`   | 可执行任务、涉及文件、验证命令、预期结果                             | 规划决策、人工判断                 |

1. `PLAN.md` 与 `TASKS.md` 每包各一份, 在新工作树内按批次创建; 本分支只写本文的接口与批次, 不预写这两份文件。
2. `TASKS.md` 的每项任务要有机械判据: 至少一条可直接执行的命令, 判据是退出码或固定输出; 命令示例 — `pnpm -C <包名> run check`、`pnpm -C <包名> run build`、`pnpm -C <包名> run test`、`node --test <用例路径>`。
3. 依赖外部环境的任务(Redis / tree-sitter / herdr)要写前置条件与不可用时的处理; 前置不满足只能记「未执行」, 不能算通过。
4. `TASKS.md` 的任务与 `PLAN.md` 的步骤一一对应; 批次验收按 `TASKS.md` 逐项执行, 全部命令通过才算该包完成。
5. 实现中发现接口或需求问题, 停在该包, 回到本文或 `PACKAGES.md` 改; 不在 `TASKS.md` 里自行改接口名或行为。
6. 每项任务只做一件事, 验证命令与该任务一一对应; 不把多个目的塞进一项。
7. 验证失败即停在该任务, 修完重跑同一条命令; 不跳过失败项进入下一项。
8. 接口清单冻结: 5.0 的服务方法名、14 个工具名与命令树在批次 1 前定稿, 未定稿不得派发并行实现; 参数随批次增补并同步本文与该包 `PLAN.md`, 不算改接口; 接口增删回对应批次重验。

## 5. 逐包实现要点

每包给五组: 接口列表(与 `PACKAGES.md` 的接口工具组逐条对齐)、落地要点(怎么做)、依赖、参考(现状可借用的实现)、完成判据(可判定的性质)。服务接口、工具 I/O、命令树统一见 5.0; 字段级校验、回执文案与实现细节留在该包 `PLAN.md` 与 `DESIGN.md` 定稿。

### 5.0 公共接口契约

本节定跨包接口的服务方法与参数、模型工具 I/O 与 slash 命令树, 用自然语言写, 不写类型代码; 字段级校验、回执文案与实现细节留各包 `DESIGN.md`。接口清单(服务方法 / 工具 / 命令)以 `PACKAGES.md` 为准, 不新增; 确需新增时先经用户同意并写进 `PACKAGES.md`, 再改本文。参数为当前草案, 实现时可增补, 增补后同步本文与该包 `PLAN.md`。跨包公共类型由提供方在 `src/index.ts` 导出, 消费方只 `import type`。

#### 5.0.1 服务接口

按包列服务方法与参数。接口清单(方法名)以 `PACKAGES.md` 为准, 不新增; 参数为当前草案, 实现时可增补, 增补后同步本文与该包 `PLAN.md`。参数只写含义与必填 / 可选, 不写类型代码。

- c-sync:
  - `register`: 登记共享资源。
    - 资源种类: 会话状态 / 队列 / 锁 / 时间 / 别名。
    - 资源键: 资源标识。
    - 持有者: 登记方标识。
    - 存活时长(可选): 到期自动释放的时间。
    - 返回: 资源句柄。
  - `unregister`: 释放登记。
    - 资源句柄: `register` 返回的句柄。
    - 返回: 无。
  - `allocate`: 取号, 数量不足时等待。
    - 资源句柄: 目标资源。
    - 数量(可选): 一次取几个号, 缺省 1。
    - 截止时间(可选): 等待上限。
    - 返回: 号码列表; 未取到时返回超时或已关闭。
  - `wake`: 向资源投信号。
    - 资源句柄: 目标资源。
    - 信号内容(可选): 随唤醒投递的数据。
    - 返回: 无。
  - `exclusive`: 跨进程互斥。
    - 锁键: 互斥标识。
    - 租约时长: 持锁上限。
    - 心跳间隔(可选): 续期间隔。
    - 返回: 租约(键、令牌与释放方法)。
  - `status`: 只读快照。
    - 资源种类(可选): 过滤条件。
    - 资源键(可选): 过滤条件。
    - 返回: 资源、持有者、等待队列与更新时间。
  - `now`: 读当前时间。
    - 参数: 无。
    - 返回: 当前时间。
  - `schedule`: 延时触发一次。
    - 延时: 多久后触发。
    - 到点回调: 触发时执行。
    - 返回: 可取消句柄。
  - `interval`: 按固定间隔重复触发。
    - 间隔: 重复周期。
    - 回调: 每次触发时执行。
    - 返回: 可取消句柄。
  - `report`: 会话上报。
    - 会话 id: 上报方会话。
    - 返回: 分配到的别名。
  - `aliasList`: 列全部别名。
    - 参数: 无。
    - 返回: 别名、会话 id 与在线状态。
  - `aliasClear`: 清除别名。
    - 别名(可选): 按别名清除。
    - 会话 id(可选): 按会话清除。
    - 返回: 清除数量。
- c-memory:
  - `read`: 读 G / P / S 三级内容。
    - 等级列表: G / P / S。
    - 分类(可选): 过滤条件。
    - 会话 id(可选, 批次 2 增补): S 级与 P 级按它定位会话目录与项目目录; 缺省按本进程唯一活跃会话兜底, 多会话且未给时 S 级抛错。
    - 返回: 条目列表(等级、分类、键、正文、更新时间)。
  - `search`: 关键词检索。
    - 关键词: 检索词。
    - 等级列表(可选): 限定等级。
    - 分类(可选): 限定分类。
    - 条数(可选): 返回上限。
    - 会话 id(可选, 批次 2 增补): 同 `read`。
    - 返回: 命中条目与得分。
  - `recall`: 取 C 级保持项快照。
    - 参数: 无。
    - 返回: 保持项快照(所有者、正文、更新时间)。
  - `write`: 写入 G / P / S 条目。
    - 等级: G / P / S。
    - 分类: 条目分类。
    - 键: 条目键。
    - 正文: 条目内容。
    - 标签(可选): 附加标签。
    - 会话 id(可选, 批次 2 增补): 同 `read`。
    - 返回: 写入条目。
  - `delete`: 删除 G / P / S 条目。
    - 等级: G / P / S。
    - 分类: 条目分类。
    - 键(可选): 指定条目; 缺省删整个分类。
    - 会话 id(可选, 批次 2 增补): 同 `read`。
    - 返回: 删除数量。
  - `memorize`: 写 C 级保持位。
    - 所有者: 保持位归属, 每个包一个位置。
    - 正文: 注入内容; 写空表示撤销。
    - 返回: 无。
- c-boundary:
  - `register`: 注册判别或观察者。
    - 判别 id: 注册方自定义标识。
    - 用途(可选): 判别 / 观察; 缺省判别。
    - 时机: 工具执行前 / 审批时 / 工具执行后。
    - 回调: 判别者接收上下文, 返回放 / 拦 / 送审与原因或提示; 观察者只收上下文, 不返回判定; cBoundary 等观察者回调完成后才继续, 观察者异常只记日志。
    - 返回词表(按时机): 执行前 放→放行、拦→拒绝、送审→交宿主审批; 审批时 放 / 送审不否决, 任一拦→拒绝, 全部无拦→下一应答者; 执行后 放→接受, 拦 / 送审→拦下(送审告警一次)。
    - 上下文: 会话历史上下文; 按 callId 关联原始工具调用(工具名、原始参数、摘要、时间)、所在回合 / step、agent 与会话 id; 审批时附审批请求, 执行后附执行结果; 审批请求本身不带参数时从这里回查; callId 缺失时仅当该 agent 与工具名只有一个未完成调用才回退, 多个候选不猜, 只带审批请求字段并告警一次。
    - 摘要 / 时间: 摘要暂取 `工具名` 与 `原始参数` 首行(最多 120 字符), 后续再定是否加入工具说明首句; 时间取收到 `tool/call` 事件的时刻。
    - 审批取消: 审批请求的 `signal` 中断时直接按取消返回, 不再调用观察者、判别者或 `next()`。
    - 返回: 注销函数。
  - `list`: 列已登记判别与观察者。
    - 参数: 无。
    - 返回: 单列表, 每项含判别 id、注册者、用途、时机与顺序; 顺序只对判别者计, 观察者该项为空。
- c-tool:
  - `register`: 登记工具。
    - 工具名: 模型面名称。
    - 说明: 完整说明, 收进 catalog。
    - 参数说明: 完整参数说明。
    - 执行回调: 接收工具参数、callId、agent 与会话 id。
    - 短说明(可选): 模型面首屏呈现, 缺省取说明首句。
    - 可用条件(可选): 满足时才登记。
    - 是否初始工具(可选): 初始工具保留完整定义。
    - 来源包(可选, 批次 2 增补): 登记方标识, 供 catalog 的来源字段与被拒登记使用; 缺省 `unknown`。
    - 返回: 工具句柄(名称与注销方法)。
  - `rejectedRegistrations`: 只读查询被拒登记(批次 2 增补, 用户 2026-12-05 裁定)。
    - 参数: 无。
    - 返回: 冻结后登记的记录列表, 每项含工具名、来源包、时间与原因; 只增不减, 随服务实例销毁。
- c-cascade:
  - `subscribe`: 订阅事件。
    - 事件名: 订阅的事件。
    - 类别: notify / hook。
    - 回调: notify 收事件载荷; hook 收宿主实参与 `next`, 返回宿主判定对象(第 13 至 16 行的 `PreStepDecision` / `ApprovalOutcome` / `PreToolDecision` / `PostToolDecision`), 本包原样交回, 不改载荷、不改判定。
    - 事件载荷: 字段以宿主事件定义为准, 见 `docs/host/DSH-CTX-API.md`。
    - 置前(可选): hook 注册时置前, 对应宿主 `prepend`。
    - 返回: 注销函数。
- c-command:
  - `register`: 登记命令。
    - 命令名: 宿主命令名。
    - 说明: 命令说明。
    - 参数表(可选): 每个参数的名称、类型、是否必填、枚举与提示。
    - 子命令树(可选): 多级子命令。
    - 执行回调(可选): 接收子命令路径、解析后参数、原始输入与附件。
    - 校验回调(可选): 接收同上, 返回通过或错误提示。
    - 返回: 注销函数。
  - `completions`: 补全投影。
    - 前缀(可选): 过滤前缀。
    - 返回: 命令树(名称、说明、参数与子命令)。
- c-spawn:
  - `spawn`: 拉起常驻会话。
    - 工作目录(可选): 会话工作目录。
    - 模型(可选): 指定模型。
    - 权限(可选): 指定权限。
    - 首条指令(可选): 拉起后随附的指令。
    - 返回: tab id 与可选进程 id; 立即回执, 就绪经 `cSync.report`。
  - `kill`: 退出常驻会话。
    - 会话 id(可选): 目标会话。
    - 别名(可选): 目标别名。
    - tab id(可选): 目标 tab。
    - 返回: 无。
- c-path:
  - `resolve`: 解析会话目录。
    - 会话 id: 目标会话。
    - 返回: 会话目录(只算不建)。
  - `ensure`: 建会话目录。
    - 会话 id: 目标会话。
    - 返回: 会话目录(0700、幂等)。
  - `projectCwd`: 取项目工作目录(批次 2 增补, 用户 2026-12-05 裁定)。
    - 会话 id: 目标会话。
    - 返回: 该会话的 `header.cwd`(只算不建); 会话无 `header.cwd` 时抛明示例外, 不回落到 `_no-cwd` 桶。
- c-parse:
  - `detectLanguage`: 识别语言。
    - 路径(可选): 按文件内容识别。
    - 文本(可选): 按文本内容识别。
    - 返回: 语言与置信度。
  - `structure`: 取规范化结构。
    - 路径(可选): 输入文件。
    - 文本(可选): 输入文本。
    - 语言(可选): 指定语言; 缺省自动识别。
    - 结构种类(可选): 符号树 / 节树 / 命令行。
    - 返回: 语言、种类、节点树与可选截断标记。
  - `extractTargets`: 取调用点与引用点。
    - 路径(可选): 输入文件。
    - 文本(可选): 输入文本。
    - 符号名: 要查的符号。
    - 语言(可选): 指定语言。
    - 返回: 目标位置(路径、范围、调用 / 引用)与可选截断标记。
- c-channel:
  - `send`: 投递消息（只和根会话交流：发送方固定为本会话的根会话）。
    - 目标: 对方会话 id 或别名（须在线, 不在线直接报错）。
    - 正文: 消息内容。
    - 回复目标(可选): 回复的消息 id。
    - 返回: 消息 id。
  - `receive`: 读本会话收件箱（不分页、无游标、不设条数上限，一次全取）。
    - 参数: 无。
    - 返回: 消息列表(id、发送方、接收方、正文、时间); 读取不删除, 调用方按消息 id 去重。
  - `lookup`: 解析目标。
    - 目标: 会话 id 或别名。
    - 返回: 在线目标或空。
- c-guide:
  - `register`: 注册注入规则。
    - 规则 id: 注册方自定义标识。
    - 匹配文本: 字符串或字符串列表。
    - 节点列表: user-message / assistant-text / tool-call / tool-result / boundary。
    - 注入内容: 命中后注入的文本。
    - 投递方式(可选): followup / steer / retain; 缺省 `steer`（用户 2026-12-05 裁定）。
    - 频控(可选, 二选一): `timesPerTurn`（每回合最多注入几次）或 `turnsPerTime`（每隔几回合注入一次）; 两者不同时生效。
    - 来源(可选): 登记方标识, 缺省 `service`; 配置段入表的规则固定写 `config`。
    - 返回: 规则句柄。
  - `list`: 列规则。
    - 参数: 无。
    - 返回: 规则视图(规则字段与来源)。
- c-constrain:
  - `register`: 登记静态约束。
    - 工具名单: 要拦的工具名（去首尾空白后精确匹配; 含大写时登记期告警一次）。
    - 固定提示: 拦截时回给模型的提示。
    - 返回: 注销函数。
  - `list`: 列已登记静态约束。
    - 参数: 无。
    - 返回: 规则只读视图(工具名单、固定提示); 多个包登记同一工具时都拦, 提示按登记顺序拼接。
- c-push:
  - `register`: 登记推进正文(可选)。本包是推进心跳: 回合末与心跳触发都由推进模式同时开关; 心跳按配置 `heartbeatIntervalMs`(缺省 10000 毫秒 = 10 秒)或 `/heartbeat <秒>` 覆盖的间隔触发; 无登记方时用固定正文「继续当前任务：查询并完成正在进行的任务」(2026-12-24 调整, 取代批次 4 的「默认不轮询」口径)。
    - 判定回调: 接收触发时机(回合结束 `turn-end` / 心跳 `heartbeat`)与会话 id, 返回是否注入与注入内容; 可返回 Promise, 本包按注册序逐个 `await`; 无人给出正文即用固定推进消息。
    - 返回: 注销函数。
  - `registerTurnEndGate`: 登记回合末前置门闸(可选, 2026-12-18 增补)。回合末周期在模式闸与重入闸之后、判定链之前按注册序 `await` 全部门闸, 再复查模式决定是否注入; 用于等上层(如 c-flow)本轮验收 / 推进结算; 心跳触发不等待门闸。
    - 门闸回调: `() => void | Promise<void>`; 单个抛错告警一次后继续下一道。
    - 返回: 注销函数。
  - `advance`: 开启自动推进（只对根会话生效, 子代理会话不参与）; 同时开启回合末与心跳触发, 按当前心跳间隔排期。
    - 参数: 无。
    - 返回: 无。
  - `pause`: 暂停自动推进并撤销心跳定时句柄（只对根会话生效）; 同时停止回合末与心跳触发。
    - 参数: 无。
    - 返回: 无。
  - `setHeartbeatInterval`: 设置心跳间隔（毫秒, 至少 1）。
    - 只改间隔、不改推进模式: 自动推进态立即按新间隔重排; 暂停态只记录, 恢复推进时生效; 非法值抛 `TypeError` 且不改状态。
    - 返回: `PushStatus`（`{ mode, heartbeatIntervalMs }`）。
  - `status`: 只读快照 `{ mode, heartbeatIntervalMs }`（当前 `paused` / `automatic` 与生效心跳间隔, 不改状态）。
- c-flow:
  - `register`: 注册固定模式。
    - 模式名: 模式标识; 本方案取 `plan` / `pipeline8`。
    - 说明(可选): 模式说明。
    - 阶段列表: 每项含阶段名、顺序、只读 / 门禁与验收口径; 固定模式必填。
    - 构建回调: 接收任务与阶段声明, 返回根节点。
    - 返回: 注销函数。
  - `decompose`: 展开当前任务节点(永不建根)。
    - 父节点(可选): 挂载位置; 缺省取当前任务, 指向别的节点即拒绝。
    - 模式(可选): 指定固定模式, 在当前任务下按阶段表建阶段骨架; 与节点列表二选一。
    - 节点列表(可选): 每个节点含目标与验收方式(mechanical 带验收命令, semantic 带验收标准; semantic 可另带验收命令作验收前先跑的证据命令), 可选执行规划与执行后端。
    - 约束: 没有任务树时直接报错(建根唯一入口是 `c_flow_run new`); 子节点继承父节点阶段, 显式阶段即整次拒绝; 验收方式取 `skipped` 或缺声明同样整次拒绝; 语义验收标准只写仓库内可核对的事实, 用户确认类改用机械验收或由用户经 `flow set` 人工置 `done`。
    - 返回: 子节点树; 当前任务前移到第一个新子节点, 推进状态不变。
  - `status`: 查任务树与推进状态。
    - 根节点 id(可选): 指定任务树。
    - 返回: 根节点、当前节点、当前节点目标与循环状态、未完成的节点列表(`pending`)与是否全部完成(`allDone`, 批次 4 增补)、阶段记录、变更日志与暂停状态。回合末即以这份未完成清单判断是否全部完成。
  - `select`: 列流程候选(按类型过滤; 唯一候选选定, 多候选回清单)。
    - 任务: 任务描述。
    - 流程类型(可选): 限定候选。
    - 返回: 选定的模式与可选理由。
- c-run:
  - `exec`: 执行命令或脚本。
    - 语言(必填): bash / python / node; 不做自动识别。
    - 脚本正文: 要执行的命令或脚本。
    - 工作目录(可选): 执行目录。
    - 审批方式(可选): never / ask; 缺省按配置。
    - 环境变量(可选): 追加到执行环境。
    - 超时(可选): 执行上限。
    - 返回: 标准输出、标准错误、退出码、可选截断标记与可选溢写路径。

批次 1 参数增补(实现期回写, 2026-12-05; 方法名与工具名未变, 只补参数与返回字段):

1. `cParse.structure` 返回增 `reason?`(`grammar-unavailable` / `parse-error` / `unknown-language` / `empty-input` / `read-error`)与 `commands?`(命令位 `{ word, depth, source }`); `extractTargets` 返回增 `reason?`, `targets[]` 增 `path?`; 结构节点增可选 `level` / `href` / `lang` / `path` / `value`。
2. `cSync.register` 增 `capacity?`(仅队列, 号位上限, 缺省 1); `exclusive` 增 `waitMs?`(等锁上限, 缺省 2000); `allocate` 未取到时经错误对象 `code` 表述(`timeout` / `closed` / `invalid` / `unavailable`), 返回仍是号码列表; 配置增 `retryIntervalMs` / `pollIntervalMs`。
3. `cBoundary` 的上下文增 `stage` / `agent` / `session` / `turn` / `step` / `approval` / `result` 字段(取不到的省略); `list` 返回项增 `kind` 判别位, 判别面订阅失败时追加 `face-unavailable` 报告项; `order` 在每个时机链内从 1 起算。
4. `cCommand.register` 的声明增 `definitionId` / `attachments` / `recordInput` 三个可选字段, 对应宿主 `CommandDefinition` 的同名字段。

批次 3 参数增补与口径收窄(用户 2026-12-05 裁定; 方法名、工具名与命令树未变):

1. `cChannel` 只和根会话交流: `send` / `receive` 不加会话 id 参数, 本会话固定取根会话; `send` 的目标须在线, 不在线直接报错; `receive` 去掉起始游标与 `nextCursor`, 不分页、不设条数上限; 消息不设保留期限、不写 cMemory, 存 cSync 的 Redis, 只在接收端主动清理(启动清空、退出清理)时删。
2. `cGuide.register` 的频控改两个参数二选一(`timesPerTurn` / `turnsPerTime`), 取消布尔开关 `oncePerTurn`; 增可选 `source`(缺省 `service`, 配置段入表固定 `config`); 缺省投递方式取 `steer`。
3. `cConstrain` 增 `list`(只读返回名单与提示); `register` 名单按去空白后精确匹配, 多包登记同一工具时都拦、提示按登记顺序拼接; 不加来源字段。
4. `cPush.setHeartbeatInterval` 的心跳间隔至少 1 毫秒, 配置 `heartbeatIntervalMs` 缺省 10000 毫秒; `advance` / `pause` / `setHeartbeatInterval` 不加会话 id(只对根会话生效); 回合末与心跳触发只由推进模式同时开关, 无任务树时照常触发; 判定回调可返回 Promise, 按注册序 `await`; 单次回调超时 5 秒跳过、抛错捕获后继续、同一会话正在判定时后到的触发跳过; 会话活跃时心跳触发不生效, 活跃标志由本包订阅 `turn/start` 与 `turn/end` 维护。
5. `cRun.exec` 的审批缺省 `never`; 超时缺省 1 分钟、上限 10 分钟、先 SIGTERM 后对整组 SIGKILL、回 `code: 124`; 回执增可选 `timedOut`; 语法检查不可用时放过并告警; 溢写落会话目录下 `c-run/tmp/`(不可写时降级到系统临时目录), 依赖增 c-path。

c-file / c-group / preference-analysis / TUI 无服务面; 其模型工具见 5.0.2, 命令见 5.0.3; `preference-analysis` 本分支仅骨架。上面的服务方法与参数为当前草案; 类型与字段设计由各包在 `src/index.ts` 与 `PLAN.md` 定稿, 本文不展开。

#### 5.0.2 模型工具 I/O

工具清单与所属包以 `PACKAGES.md` 为准; 参数为当前草案, 实现时可增补, 增补后同步本文与该包 `PLAN.md`。每个工具下列动作与各参数的含义; 参数只写含义与必填 / 可选, 不写类型代码。

1. `c_memory`: 记忆读写, 按 action 分派。
   - action: 必填, 取 query / note / delete。
   - query 的关键词: 检索词。
   - query 的等级(可选): 限定 G / P / S。
   - query 的分类(可选): 限定分类。
   - query 的条数(可选): 返回上限。
   - note 的等级: G / P / S。
   - note 的分类: 条目分类。
   - note 的键: 条目键。
   - note 的正文: 条目内容。
   - delete 的等级: G / P / S。
   - delete 的分类: 条目分类。
   - delete 的键(可选): 指定条目; 缺省删整个分类。
   - 返回: query 为命中条目; note 为写入条目; delete 为删除数量。
2. `c_memory_retain`: 上下文保持, 登记或撤销 C 级保持项。
   - action: 必填, 取 hold / release。
   - hold 的归属: 保持位归属。
   - hold 的正文: 注入内容; 写空等同撤销。
   - release 的归属: 要撤销的归属。
   - 返回: 保持位状态 `{ owner, held, updatedAt }`(批次 2 定稿)。
3. `c_tool_query`: 查询并揭示工具全文。
   - 工具名: 要查询的工具。
   - 返回: 工具完整说明与完整参数说明; 命中即写会话授权并投递全文。
4. `coagent`: 常驻会话管理, 按 action 分派。
   - action: 必填, 取 spawn / list / kill。
   - spawn 的首条指令: 拉起后随附的指令。
   - spawn 的工作目录(可选): 会话工作目录。
   - spawn 的模型(可选): 指定模型。
   - spawn 的权限(可选): 指定权限。
   - list: 无参数, 返回本会话的记录。
   - kill 的会话 id(可选): 目标会话。
   - kill 的别名(可选): 目标别名。
   - 返回: spawn 为 tab id 与可选进程 id(进程 id 经 `pane process-info` 取, 取不到即省略), 就绪后异步汇报(未上报就绪记为 `unclaimed` 并由 list 显示原因, 批次 2 定稿); list 为记录; kill 无。
5. `c_channel`: 消息通信, 按 action 分派。
   - action: 必填, 取 send / inbox / lookup。
   - send 的目标: 对方会话 id 或别名（须在线, 不在线直接向发送方报错）。
   - send 的正文: 消息内容。
   - send 的回复目标(可选): 回复的消息 id。
   - inbox: 无参数, 一次全取本会话收件箱(不分页、无游标、不设条数上限)。
   - lookup 的目标: 会话 id 或别名。
   - 返回: send 为消息 id; inbox 为消息列表; lookup 为在线目标。
6. `c_file_structure`: 理解代码或文档结构。
   - 路径: 文件路径。
   - 种类(可选): symbols / sections / outline; 缺省按内容选择。
   - 返回: 结构树; outline 由 c-file 在符号树与节树上组合, 不要求 c-parse 新增种类。
7. `c_file_search`: 搜索代码或文档位置。
   - 路径(可选): 搜索根; 缺省取会话项目目录(cPath.projectCwd), 取不到回退进程工作目录。
   - 匹配模式: 字面量或正则; 以 `symbols:` / `sections:` 前缀时改为结构检索(等同于给 `kind`)。
   - 种类(可选): text / symbols / sections; 缺省按匹配模式判断。
   - 语言(可选): 指定语言; 缺省自动识别。
   - 条数(可选): 命中上限。
   - 返回: 命中位置(结构化: path 与起止行列; 文本渲染成 path:起行-止行)。
8. `c_file_refs`: 查询引用位置。
   - 目标种类(可选): 符号 / 文档 / 锚点; 缺省符号。
   - 符号名(可选): 目标种类为符号时必填。
   - 文档路径(可选): 目标种类为文档 / 锚点时必填; 相对项目根(缺省搜索根)解析, 也可传绝对路径。
   - 锚点文本(可选): 目标种类为锚点时必填; 取 `#` 后原文(URL 解码, 区分大小写), 可带前导 `#`。
   - 路径(可选): 限定文件或目录(搜索根); 缺省取会话项目目录。
   - 传递闭包(可选): 仅目标种类为符号时支持; 文档 / 锚点传 true 回 invalid-arguments。
   - 返回: 符号为目标入边(按文件分组), 传递闭包按固定层数上限展开; 文档 / 锚点为指向该文档 / 锚点的 Markdown 引用(按文件分组, 带 `doc` / `anchor?` 与位置)。
   - 文档 / 锚点口径(最小口径, 2026-12-24 补): 只扫 `.md` / `.markdown`; 认标准链接 `[x](目标)`、wiki 链接 `[[目标#锚点]]` 与行内代码路径; 相对路径按当前文件与项目根解析(`/` 开头按项目根), 无扩展名补 `.md` / `.markdown`; `doc` 忽略锚点, `anchor` 要求锚点匹配(含目标文档内纯 `#锚点` 自引用); 不做断链 / 影响面 / 报告与代码内路径引用。
9. `c_flow_run`: 运行流程。
   - 动作: 必填, 取 new / continue / pause。
   - new 的目标(可选): 自由根的目标; 缺省取「当前任务」。
   - 返回: 根节点与推进状态; new 是唯一建根入口(建自由根, 建完即暂停推进); continue 开启推进, 当前任务已 `failed` / `blocked` 时先置回 `pending`、重试清零再跑一次; pause 只暂停推进。
10. `c_flow_decompose`: 展开任务节点。
    - 父节点 id(可选): 挂载位置; 缺省取当前任务, 指向别的节点即拒绝。
    - 模式(可选): 指定固定模式, 在当前任务下按阶段表建阶段骨架; 与节点列表不可同给。
    - 节点列表(可选): 子任务列表, 每项必填目标与验收方式(mechanical 带验收命令, semantic 带验收标准; semantic 可另带验收命令作验收前先跑的证据命令), 可选执行规划与执行后端。
    - 约束: 没有任务树时直接报错(先 `c_flow_run new` 建根); 子节点继承父节点阶段, 显式声明阶段即整次拒绝; 验收方式取 `skipped` 或缺声明同样整次拒绝; 语义验收标准只写仓库内可核对的事实, 用户确认类改用机械验收或由用户经 `flow set` 人工置 `done`。
    - 返回: 子节点树; 当前任务前移到第一个新子节点, 推进状态不变。
11. `c_flow_status`: 查会话里的全部树与推进状态。
    - 根节点 id(可选): 指定活跃树的根 id; 与活跃树不符即报错。
    - 返回: `trees`(活跃树在前、其余按建树时间倒序; 每棵给根 id、目标、状态、是否活跃、建树时间、节点统计与节点明细)、推进状态、活跃树的阶段记录与变更日志。一个会话最多一棵活跃树(根节点未完成), 已完成的树保留在 S 级不占名额。
12. `c_group`: 群组编排, 按 action 分派。
    - action: 必填, 取 create / add-member / connect / instruct / broadcast / settle / remove-member / close。
    - create 的组名: 新组名称。
    - create 的成员(可选): 初始成员, 取会话 id 或别名。
    - add-member 与 remove-member 的组: 目标组。
    - add-member 与 remove-member 的成员: 会话 id 或别名。
    - connect 的组: 目标组。
    - connect 的成员: 要连接的成员。
    - connect 的方式: 主从或平等。
    - connect 的主方(可选): 主从连接的主方; 缺省把发起连接者视为主方。
    - instruct 的组: 目标组。
    - instruct 的成员: 接收指令的成员。
    - instruct 的指令: 指令内容; 发出后等待回报。
    - instruct 的等待上限(可选): 等待回报的时限; 缺省按配置。
    - broadcast 的组: 目标组。
    - broadcast 的内容: 广播内容。
    - settle 的组: 目标组。
    - settle 的成员(可选): 结算范围, 缺省全组。
    - close 的组: 目标组。
    - 返回: 组、成员、连接或结算结果。
13. `c_run`: 执行命令或脚本。
    - 语言(必填): bash / python / node; 不做自动识别。
    - 脚本正文: 要执行的命令或脚本。
    - 工作目录(可选): 执行目录。
    - 审批方式(可选): never / ask; 缺省 `never`, 配置可改 `ask`(批次 3 定稿)。
    - 环境变量(可选): 追加到执行环境。
    - 超时(可选): 执行上限; 缺省 1 分钟, 上限 10 分钟。
    - 返回: 标准输出、标准错误、退出码、可选截断标记、可选溢写路径与可选 `timedOut`(批次 3 增补)。
14. `c_log`: 读日志(取代旧代 `tui_local_log` / `notice_history` 两个工具, 2026-12-12 用户裁定)。
    - 来源: 必填, 取 shell / notice。
    - 条数(可选): 返回上限。
    - 起始时间(可选): 只取该时间之后的日志。
    - 返回: 日志原文。

#### 5.0.3 slash 命令树

1. `lived-sessions`: 无参数; 输出在线会话与别名。
2. `memory`: `search <keyword> [--level G|P|S] [--category <name>] [--limit <n>]`; `show <G|P|S> [--category <name>]`; `delete <G|P|S> <category> [--key <key>]`。
3. `guide`: `list`; 只读列出规则。
4. `push`: `on` / `off`; 对应 `cPush.advance` / `cPush.pause`(off 暂停并撤销心跳定时但保留已设间隔, on 按当前间隔恢复; 回合末与心跳同时开关)。`heartbeat`: `<秒>` 直接设置心跳间隔(必填正数秒, 只设间隔、不改推进模式; 无 `on` / `off`, 不提供 `off`; 自动态立即重排, 暂停态只记录)(2026-12-24 用户裁定, 取代 2026-12-15 的 `on|off` 口径)。
5. `flow`: `rollback <nodeId>`; 须由用户下指令触发。`set <nodeId> <state>` 人工把某个节点置为 `pending` / `done` / `failed` / `blocked`（越过自动判据, 有未完成子节点也能置 `done` 并由回执注明; 追加一条 `source=manual` 的 `advance` 日志、不写阶段记录、置 `pending` 清重试、置 `failed` / `blocked` 同时暂停推进、刷新清单、不动 `currentNodeId`; 用户 2026-12-14 裁定）。
6. `switch`: `<mode>`(`plan` / `pipeline8`); 切换流程, 只记「下次分解的缺省模式」。
7. `task`: 无参数; 只读任务树与推进状态。
8. `goal` / `loop`: 只读视图; `goal` 显示当前节点目标, `loop` 显示当前节点循环状态; 参数同 `task`, 不做循环开关。
9. `preference`: `list`; `accept <id>`; `delete <id>`; 本分支暂缓, 不注册。
10. TUI 本地命令规划期 36 条、落地后 40 条（含 6 个旧代别名）, 清单见 5.21 与 `TUI/README.md`; 批次 7 的 `TASKS.md` 固化逐条行为; `main` 中未列入 `PACKAGES.md` 的别名(如 `clean`)删除, 其余转发宿主注册表的命令不列。

#### 5.0.4 宿主包装

1. `read`: 入参与宿主 `read` 同形, 固定补行锚点; 输出原文与锚点。
2. `edit`: 入参与宿主 `edit` 同形, 整批原子; 输出改写结果。

#### 5.0.5 契约约束

1. 本节只定服务接口、工具参数与命令树; 类型设计、字段级校验与回执文案留各包 `src/index.ts`、`PLAN.md` 与 `DESIGN.md`。
2. 命令树既是 `cCommand.register` 的输入, 也是 TUI 补全与帮助的来源; 改命令树必须同步改本文。
3. 命令声明必须有执行回调或非空子命令; 两者都空在注册期拒绝。
4. 接口清单以 `PACKAGES.md` 为准, 不新增; 参数为当前草案, 实现时可增补; 新增服务 / 工具 / 命令须先经用户同意并写进 `PACKAGES.md`, 再改本文与代码。

### 5.1 c-sync(同步)

- 接口:
  - 服务: `cSync.register` 登记 / `cSync.unregister` 释放 / `cSync.allocate` 取号(含等待) / `cSync.wake` 唤醒 / `cSync.exclusive` 串行化 / `cSync.status` 快照 / `cSync.now` 读钟 / `cSync.schedule` 定时 / `cSync.interval` 节律 / `cSync.report` 会话上报 / `cSync.aliasList` 别名列表 / `cSync.aliasClear` 别名清除
  - 模型: 无
  - 库: 无
  - 宿主包装: 无
  - slash 命令: `lived-sessions` 在线会话
- 落地要点:
  1. Redis 键空间按资源类型分区 — 登记 / 等待队列 / 锁 / 时间 / 别名各一个前缀与 TTL 口径; 别名映射单独命名空间, 无 TTL。
  2. 两套实现同一服务面: 进程内串行用 promise 链, 跨进程用 Redis 锁(TTL 租约 + 心跳续期), 调用方不区分。
  3. 等待队列按到达时间与序号排(有序集合), 到号经 `wake` 通知; 截止时间用 TTL 表达, 超时回「等了没等到」。
  4. 会话上报与别名: 会话启动后经 `cSync.report` 上报自身 id, 本层分配别名并写 Redis; `aliasList` / `aliasClear` 读写同一映射, 退出时撤销。
  5. 读钟与排期: `now` / `schedule` / `interval` 走进程内底座; 跨进程到点信号经 Redis 时间资源。
  6. 降级口径(本方案取): Redis 连不上时只服务进程内资源并告警一次, 调用方拿到可用结果或明确失败, 不阻塞。
  7. `status` 只读快照直接读键空间, 不做缓存。
  8. 命令面在 cCommand 就绪后登记(见第 6 节); 只声明服务名与结构类型, 不 import 对方包。
- 依赖: 宿主 `ctx` 生命周期; Redis; 无新代依赖; 命令面登记面见第 6 节。
- 参考: 现状 `session-channel` 的 Redis 接入与别名映射、`clock-base` 的读钟与排期。
- 完成判据: 两个独立进程能经同一 Redis 完成登记、取号等待与唤醒; 锁到期自动释放; 会话上报后别名可查, 退出后撤销。

### 5.2 c-memory(多级记忆)

- 接口:
  - 服务: `cMemory.read` 读取 / `cMemory.search` 检索 / `cMemory.recall` 快照 / `cMemory.write` 写入 / `cMemory.delete` 删除 / `cMemory.memorize` 保持
  - 模型: `c_memory` 记忆读写(query / note / delete) / `c_memory_retain` 上下文保持
  - 库: 无
  - 宿主包装: 无
  - slash 命令: `memory` 记忆管理
- 落地要点:
  1. SQLite 三个库(全局 / 项目 / 会话)惰性打开。G 库路径由本包配置 `root` 决定(缺省 `DSH_HOME/c-memory/global.db`, 不由任何会话推导); P 库落 `<项目工作目录>/.dsh/memory/project.db`, 项目工作目录经 `cPath.projectCwd` 取; S 库落会话目录 `cPath.resolve` / `cPath.ensure` 下。
  2. C 级保持项是进程内表: 每个包一个位置, 内容更新即替换注入内容, 写空则跳过注入。随会话进度变化的动态内容(任务清单、阶段记录这类表)也走这里: 由持有状态的上层包在每次变更后渲染并重写自己的位置, 不写配置文件、不经 c-guide; 一个包需要多张表时在位置名后加后缀区分(如 `c-flow:tasks` 与 `c-flow:stage`)。
  3. 注入通道(本方案取, 用户 2026-12-05 裁定): 经宿主 `ctx.systemPrompt.context()` 注册一段运行时上下文快照(`name` 取 `c-memory:retain`, `order` 介于内置 `SUBAGENT_DELEGATION` 与 `HARNESS_SOURCE` 之间, `required: true`), 由宿主按内容比较决定是否重投 —— 快照不变不重发, 变更时发新快照并在正文声明取代旧版与压缩摘要里的旧版, 故跨压缩可用; 保持位写空时该段渲染成空串, 全部段为空时由宿主投清场消息。本包不调 `session.append` / `flush`, 不自行写会话日志。`systemPrompt` 面缺失时降级为经 `cCascade` 订阅 `agent/pre-step`(hook)与 `compaction/end`(notify)自行注入并告警一次。
  4. 服务面: `read` / `search` / `recall` / `write` / `delete` / `memorize`; `search` 按关键词查 G / P / S, 可限定等级 / 分类与条数; `recall` 取 C 级保持项快照, 供 TUI 展示。
  5. 模型面是薄壳 — `c_memory` 按 action 分派: query 调 `cMemory.search`, note 调 `cMemory.write`, delete 调 `cMemory.delete`; `c_memory_retain` 登记与撤销 C 级保持项(撤销即写空); 二者都只调服务面。
  6. 两个模型工具经 cTool 登记, 命令面经 cCommand; 两者都按 inject 等就绪, 不 import 对方包。
- 依赖: c-path; c-tool 与 c-command 的登记面。
- 参考: 现状 `memory-base` 的三层库与检索、`pin-note` 的保持位与去重折叠。
- 完成判据: 三级内容写入后重启可读回; 检索能跨级返回命中; C 级内容跨轮与跨压缩仍在; 写空后下一次装配不再注入。

### 5.3 c-boundary(边界)

- 接口:
  - 服务: `cBoundary.register` 注册判别或观察者 / `cBoundary.list` 列出已登记判别与观察者
  - 模型: 无
  - 库: 无
  - 宿主包装: 无
  - slash 命令: 无
- 落地要点:
  1. 订阅宿主 `tool/call` 与工具执行链三个步骤(执行前 / 审批时 / 执行后), 按 `callId` 与 agent 从会话历史聚合原始工具调用、参数、摘要、时间、所在回合 / step、审批请求与执行结果; 到判别或观察时机整份交给注册者。摘要暂取 `工具名` 与 `原始参数` 首行(最多 120 字符), 后续再定是否加入工具说明首句, 时间取收到 `tool/call` 事件的时刻; 审批请求本身不带参数时, 从这份上下文回查; `callId` 缺失时仅当该 agent 与工具名只有一个未完成调用才回退, 多个候选不猜, 只带审批请求字段并告警一次。上下文按会话与 `callId` 建有限表, 按 TTL / LRU 清理, 待审批的 `callId` 在审批结束前固定不清理, TTL 从最后一次访问起算; 不复制整段会话历史。审批监听置前, 保证观察者先于 TUI 应答者拿到上下文。
  2. 观察者在同一时机、判别链之前收到上下文, 不参与判定; cBoundary 等待观察者回调完成后才继续, 观察者异常只记日志, 不影响判定。
  3. 判定链与时机: 执行前多判别者按注册序串行, 「拦 / 送审」短路, 「放」不否决, 全部放行才放行; 审批时逐个执行判别者, 「放 / 送审」不短路, 任一拦即拒绝(原因取首个拦者), 全部无拦后交下一应答者(`next()`); 执行后逐个执行判别者, 「放」不短路, 遇到「拦」或「送审」即拦下(送审告警一次), 全部放才接受。审批请求的 `signal` 已中断时直接按取消返回, 不再调用观察者、判别者或 `next()`; 调用前后各检查一次。执行前与执行后同时命中时原因取先注册者; 审批时拒绝原因取首个拦者。判定结果按此时机映射转交宿主相应通道, 本包不定义规则: 简单静态规则汇总在 c-constrain, 需要阶段 / 参数 / 会话上下文的规则由所属包直接注册。
  4. `cBoundary.list` 返回单列表, 每项含判别 id / 注册者 / 用途 / 时机 / 顺序; 顺序只对判别者计, 观察者该项为空。
  5. 注册随调用方 ctx 释放, 注销即从链上摘除。
  6. 判别注册顺序(本方案取): c-tool(未揭示) → c-constrain(静态名单) → c-run(解释器直调) → c-flow(阶段门禁); 同一工具多处命中时按此次序取先注册者原因; 观察者不计入判别顺序。执行前只允许判别链末位(现为 c-flow)返回送审; 新增判别者若需送审, 必须成为新的末位, 不得在送审之后追加硬拦。批次 4 加多方同时命中的联调用例; 实际装配顺序与此不符时, 以本节为准调整注册。
- 依赖: 宿主 `tool/call` 事件与工具链钩子; 无新代依赖。`PACKAGES.md` 顶层依赖表的“宿主钩子”为概括, 含 `tool/call` 会话事件。
- 参考: 现状 `rule-engine` 的消费者框架、`behavior-correction` 的执行前判别、`escalation-hint` 的执行后订阅。
- 完成判据: 同一时机多个判别者按注册序执行; 观察者不参与判定, 回调完成后才继续, 异常不影响判定; 审批时先于下一应答者、其他时机先于判别链收到同一份上下文; 审批时能取到原始工具参数, `callId` 缺失且唯一匹配时按回退规则取, 多候选不猜; 三个时机的判定映射与逐个执行规则符合定义, 审批时无判别者、全放行或全送审不误绕过面板, 执行后放不短路、拦 / 送审可按序命中; 审批取消后不再调用观察者 / 判别者 / `next()`; 执行前送审只由末位判别者使用; 执行后步骤能看到执行结果, 送审按拦下处理并告警; 摘要 / 时间按定义生成; 上下文按 TTL / 上限清理且待审批不清理; `list` 的判别部分与登记顺序一致、观察者各项为空; 多方同时命中时原因符合第 6 条。

### 5.4 c-tool(工具注册与咨询)

- 接口:
  - 服务: `cTool.register` 登记 / 包装
  - 模型: `c_tool_query` 查询并揭示
  - 库: 无
  - 宿主包装: 无
  - slash 命令: 无
- 落地要点:
  1. 接管登记入口: 各包经 `cTool.register`, 内部完成判面可注册、短说明 + 宽松占位、全文与完整参数 schema 收入 catalog, 再调宿主接口注册。
  2. catalog 由本包进程内保存(装配期重建, 不落盘); 揭示写会话授权与全文, 经 cMemory 保持位注入 — cMemory 只在调用期用 `ctx.get` 取, 不进 `inject`, 避免与 c-memory 的工具登记成环; 未揭示的工具调用经 cBoundary 判别拦截。
  3. 宿主工具处理: 读已注册定义, 非初始工具注册同名影子; 条件工具分三类 — 豁免 / 白名单保留 / 其余一次性静态移出; 管理范围可配只到根代理或含全部代理; 撤销影子即恢复原状。
  4. 冻结: 工具列表在首条消息前定死, 之后的注册被拒绝或忽略; 揭示只投递全文, 不增删工具。
  5. 失败回退: 任一自检、静态移除或残留失败即整体不接管, 回退宿主默认并告警一次。
- 依赖: c-boundary(硬依赖); c-memory(调用期取, 不进 inject, 不列入 `package.json` 依赖)。
- 参考: 现状 `tool-surface` 的 catalog 与影子注册、`tool-consult` 的揭示授权与全文投递。
- 完成判据: 模型面只见短说明; `c_tool_query` 命中后全文进上下文; 未揭示调用被拦; 首条消息后注册不生效; 影子注册撤销后宿主工具恢复原状。

### 5.5 c-cascade(事件订阅)

- 接口:
  - 服务: `cCascade.subscribe` 订阅
  - 模型: 无
  - 库: 无
  - 宿主包装: 无
  - slash 命令: 无
- 落地要点:
  1. 订阅面分两类: 通知类(notify)原样转发事件; 钩子类(hook)按宿主 `(payload, next)` 透传, 保留 `prepend` 与判定 / 改写语义; 类别由注册方声明, 本包不设事件白名单。
  2. 与 c-boundary 分工: c-boundary 直接订阅宿主 `tool/call` 与工具链钩子, 服务判别者与观察者; 本包服务事件订阅者, 不替代 c-boundary 的判别链。
  3. 下表 18 个事件都在订阅面内; 第 1 至 12、17、18 为 notify, 第 13 至 16 为 hook。消费方只列新代消费方; 现状直连不逐行列明, 旧包订阅只作事件存在佐证, 不进入新代实现。
  4. 订阅随调用方 ctx 释放; 事件回调异常不影响其他订阅者。
  5. 只转交事件, 不定义动作, 不做定时调度, 不做频率控制 / 去重 / 合并; 这些归负责注入的包(c-guide)。

| 编号 | 事件                 | 类别   | 新代消费方                                    |
| ---- | -------------------- | ------ | --------------------------------------------- |
| 1    | `session/created`    | notify | c-guide(边界节点)                             |
| 2    | `turn/start`         | notify | c-guide(边界节点) / c-push(活跃标志)          |
| 3    | `turn/end`           | notify | c-push                                        |
| 4    | `step/start`         | notify | c-guide(边界节点)                             |
| 5    | `step/end`           | notify | c-guide(边界节点)                             |
| 6    | `user/message`       | notify | c-guide(文本节点) / preference-analysis(暂缓) |
| 7    | `assistant/message`  | notify | c-guide(文本节点)                             |
| 8    | `tool/call`          | notify | c-guide(文本节点)                             |
| 9    | `tool/result`        | notify | c-guide(文本节点)                             |
| 10   | `compaction/end`     | notify | c-memory(保持位)                              |
| 11   | `approval/asked`     | notify | —                                             |
| 12   | `approval/decided`   | notify | —                                             |
| 13   | `agent/pre-step`     | hook   | c-memory(保持位) / TUI(直连)                  |
| 14   | `approval/request`   | hook   | TUI(直连)                                     |
| 15   | `tools/pre-execute`  | hook   | —                                             |
| 16   | `tools/post-execute` | hook   | —                                             |
| 17   | `session/disposed`   | notify | c-flow / TUI(直连, 清理)                      |
| 18   | `developer/message`  | notify | —                                             |

第 1、17 为宿主 context 事件; 第 13 至 16 为 agent / 工具链 waterfall; 其余为 session/event。边界节点指 `session/created` / `turn/start` / `step/start` / `step/end`; 文本节点指 `user/message` / `assistant/message` / `tool/call` / `tool/result`。现状直连不逐行列明, 旧包订阅只作事件存在佐证, 不进入新代。`preference-analysis` 新代只消费 `user/message`(本分支暂缓, 骨架不订阅); `session/disposed` 由 c-flow / TUI 做清理; `developer/message` 新代无消费者, 只为订阅面完整保留。消费方列为空不表示事件无效, 不为凑消费方新增依赖。TUI 的会话 / 回合 / 工具事件经宿主 `session/event` 聚合流消费, 审批与 `agent/pre-step` 等 context 事件直连; 表中 TUI 只在直连的 context 事件行标 `直连`, 不逐行重复会话事件。

补充口径(批次 1 定稿): c-boundary 不经本包 —— 它按 5.3 直接订阅宿主 `tool/call` 会话事件与 `tools/pre-execute` / `tools/post-execute` / `approval/request` 三个钩子, 故第 8、15、16 行的消费方列不列它, 第 14 行只留 TUI(直连)。第 3 行的 12 个会话事件名在宿主侧不是独立 ctx 事件, 订阅方经 `session/event` 按 `event.type` 精确匹配分派, 实参 `(session, event)`; 第 1、2 行为两个独立 context 事件, 实参 `(session)`; 第 4 至 7 行各对应一个 waterfall 通道。hook 的返回值是宿主判定对象, 不是载荷改写, 本包原样交回、不改判定; 表外事件名与类别不符在注册期拒绝并告警一次。

补充口径(批次 2 定稿): c-memory 的 C 级保持位主通道是宿主运行时上下文快照(`ctx.systemPrompt.context`, 见 5.2 第 3 条), 只在 `systemPrompt` 面缺失时回退经本包订阅 `agent/pre-step` 与 `compaction/end`; 第 10、13 行把 c-memory 列为消费方对应的是这条回退路径, 正常路径不经本包。

- 依赖: 宿主事件。
- 参考: 现状各包自行订阅的写法(分散在 `rule-engine` / `pin-note` / `cache-hit-monitor`); 新代收敛为一处。
- 完成判据: 上表 18 个事件都能订阅; notify 原样转发; hook 保留 `next` 与 `prepend`; 订阅者卸载后不再回调; c-cascade 消费方与表一致; TUI 的直连 context 事件按表标注, 会话事件流不逐行列出; 不为凑消费方新增依赖; 本包不做频率控制 / 去重 / 合并。

### 5.6 c-command(命令注册)

- 接口:
  - 服务: `cCommand.register` 登记 / `cCommand.completions` 补全投影
  - 模型: 无
  - 库: 无
  - 宿主包装: 无
  - slash 命令: 无(本包只提供注册机制)
- 落地要点:
  1. 纯数据树形声明(命令名 + 多级子命令 + 参数 schema + 校验规则 + 每个子命令的回调), 不用文法串。
  2. 命令行经 `cParse.structure` 解析成词段, 先精确匹配子命令、再按参数处理; 两路都不中才报错。
  3. 注册期查得出的冲突(枚举取值与子命令重名等)直接拒绝; 查不出的靠写法避开。
  4. 入口沿用宿主 `ctx.commands.execute`, 本包作为已注册命令的 handler 接住并路由; `definitionId` 取声明插件标识。
  5. `completions` 把结构投影为补全表, 供界面补全到子命令一级。
- 依赖: c-parse。
- 参考: 现状 `command-template` 的 `/playbook` 子命令手写分派(模板体系不承接)、`TUI/src/app/commands.ts` 的本地命令表。
- 完成判据: 多级子命令与参数能正确路由; 冲突声明在注册期被拒; 补全表与声明一致。

### 5.7 c-spawn(增员)

- 接口:
  - 服务: `cSpawn.spawn` 创建常驻会话 / `cSpawn.kill` 退出常驻会话
  - 模型: `coagent` 常驻会话管理(spawn / list / kill)
  - 库: 无
  - 宿主包装: 无
  - slash 命令: 无
- 落地要点:
  1. 拉起: 先经 herdr 开 tab, 再在 tab 内运行命令启动会话; 就绪以 cSync 的 `report` 上报信号为准, 不以进程启动为准; `cSpawn.spawn` 立即回执, 不等就绪。失败分两种结局(批次 2 定稿): 通道失败即抛以 `c-spawn:` 起头的明确错误; 已开 tab 但未上报就绪则不抛错, 记录转 `unclaimed` 并留原因, 由 `coagent` 的 list 显示(该 list 只列本进程拉起的常驻会话, 跨进程寻址经 cSync 别名表); 进程 id 经 `pane process-info` 取, 取不到即省略。`kill` 的会话 id / 别名 / tab id 三者至少给一个, 全缺或反查不到回明确失败。
  2. 身份登记: 被拉起会话启动后经 `cSync.report` 上报自身 id 并取得别名; 退出时停止进程并清理生命周期登记, cSync 侧同步撤销。
  3. 模型面只给 `coagent`(拉起 / 查记录 / 收尾), 经 cTool 登记; 终端操作不开放给模型。
  4. 查询经 `cSync.status` 读登记, 不另设接口。
- 依赖: c-sync; c-tool(工具登记); 外部 herdr。
- 参考: 现状 `coagent` 的拉起与认领、`herdr-use` 的 tab 与命令执行、`herdr-integration` 的面板桥。
- 完成判据: 能拉起一个新会话并在 cSync 看到上报与别名; kill 后进程退出且登记清除; 拉起失败有明确回执。

### 5.8 c-path(会话目录)

- 接口:
  - 服务: `cPath.resolve` 解析 / `cPath.ensure` 建目录 / `cPath.listSessions` 只读列举会话目录(按目录 mtime 倒序, 供 `-c` 回落)
  - 模型: 无
  - 库: 无
  - 宿主包装: 无
  - slash 命令: 无
- 落地要点:
  1. 复刻宿主目录编码(分段编码 / 项目键 / 项目目录 / 会话目录), 做成纯函数加服务面。
  2. 按会话 id 取 `header.cwd` 推导目录; 根路径与宿主持久化同值, 部署时对齐。
  3. `resolve` 只算不建; `ensure` 是唯一写盘入口(0700、幂等)。
  4. 升级复核: DSH 升级后按「同一会话 id 的 `sessionPersistence.stat()` 回 `location.path`, 其所在目录是否等于本包算出的目录」跑一次对照。
- 依赖: 宿主 `sessions` 与根路径配置。
- 参考: 现状 `session-paths`(几乎可整段复用其编码逻辑)。
- 完成判据: 抽样会话的目录与宿主一致; `ensure` 幂等且权限 0700; 不存在的 cwd 上也不写盘。

### 5.9 c-parse(解析)

- 接口:
  - 服务: `cParse.detectLanguage` 语言识别 / `cParse.structure` 结构访问 / `cParse.extractTargets` 调用点 / 引用点提取
  - 模型: 无
  - 库: 无
  - 宿主包装: 无
  - slash 命令: 无
- 落地要点:
  1. tree-sitter 集成: 语法包按语言懒加载并缓存句柄, 文件级解析树缓存带失效策略。
  2. 规范化输出层: 符号树 / 节树 / 命令行的词与操作符, 不暴露语法节点名。
  3. 调用点与引用点提取: 与结构访问同源输出, 供 c-file 的引用查询(入边与传递闭包)直接消费, 不另建引用索引。
  4. 语言识别按扩展名加内容嗅探; 通用骨架先覆盖 ts / js / py / md / json / yaml / shell, 其余语言渐进扩充。
  5. 失败语义: 处理不了的内容回明确信号(unknown / 空结构 / 空目标)并提示可用模型解析, 不自行调模型。
- 依赖: 宿主; tree-sitter 原生包。
- 参考: 现状 `ast-tools`(AST 查询与大纲)、`md-logic`(节树)、`md-map`(引用与影响面)、`code-map`(符号与调用图)、`shell-parse`(命令行词法)。
- 完成判据: 七类语言各一份样本能返回结构; 无法解析时回 unknown; 命令行解析能识破引号拼接、管道与替换。

### 5.10 c-channel(共享 / 通信)

- 接口:
  - 服务: `cChannel.send` 消息传递 / `cChannel.receive` 消息接收 / `cChannel.lookup` 寻址
  - 模型: `c_channel` 消息通信(send / inbox / lookup)
  - 库: 无
  - 宿主包装: 无
  - slash 命令: 无
- 落地要点:
  1. 发送经 cSync 队列资源入队后立即返回; 消息本体存在 cSync 的 Redis 里(按会话与序号拼键, 复用队列资源, 不写 cMemory、不设保留期限); 只和根会话交流, `send` 的目标须在线, 不在线直接报错。
  2. 接收由本包后台定时器拉取本会话收件箱(每 5 秒一次), 不推送、不唤醒; 一次全取本次会话期间到达的消息, 不分页、不设条数上限, 不删除消息, 调用方按消息 id 去重。
  3. 清理只由接收端主动触发: 会话启动时先清空本会话收件箱, 会话退出时(轮询 `ctx.sessions.get` 取不到即视为已退出)清理发给该会话的消息; 不做后台清理轮。
  4. 寻址把会话 id / 别名解析为在线目标, 别名读 cSync 的共享映射。
  5. 不设共享 KV; 多会话共享内容直接经 cMemory 加 cSync 一致性。
- 依赖: c-sync; c-tool(工具登记)。消息不写 cMemory, 故不依赖 c-memory。
- 参考: 现状 `session-channel` 的收发与别名、`coagent` 的 peers 认领。
- 完成判据: 两会话互发消息可收(消息只在双方存活期间有效); 发给已退出或不存在的会话直接报错; 一次全取且按消息 id 去重; 启动清空与退出清理生效; 别名解析准确。

### 5.11 c-guide(注入引导)

- 接口:
  - 服务: `cGuide.register` 注册注入规则 / `cGuide.list` 列出已登记规则
  - 模型: 无
  - 库: 无
  - 宿主包装: 无
  - slash 命令: `guide` 查看规则
- 落地要点:
  1. 注册表加配置声明: 条件(匹配文本)与注入内容都在配置里, 不为每个条件单独写包; 规则可挂多个节点, 边界节点无条件命中。配置段只承载静态规则; 随进度变化的动态内容走 c-memory 的 C 级保持位, 不经本包。
  2. 匹配对象为文本类节点(user-message / assistant-text / tool-call / tool-result); 节点与事件的对应见 5.5 表, 规则字段见 `cGuide.register` 的参数说明。
  3. 投递按内容性质二选一: 一次性经宿主 Agent 的 `followup` / `steer`(规划记作 `agents.*`, 宿主面由会话的 agent 实例提供), 缺省取 `steer`; 持久经 `cMemory.memorize` 写保持位。
  4. 频率控制归本包: `timesPerTurn`(每回合最多几次)与 `turnsPerTime`(每隔几回合一次)二选一, 由配置指定, 不同时生效; 同一回合内多处命中时按「注入正文 + 投递方式」去重并合并为一条, 只注入一次; 合并限同一投递方式内, 不同方式各自投递; 不依赖 cCascade 做节流 / 去重。
  5. `cGuide.list` 与 `guide` 命令只读列出规则(含来源列, 来源由 `register` 的 `source` 参数携带, 配置段入表的规则固定写 `config`)。
- 依赖: c-cascade、c-memory; c-command(命令面)。
- 参考: 现状 `rule-engine`(字符串匹配到注入的框架)、`pin-note`(保持位)。
- 完成判据: 配置的规则命中即注入; 同一规则多处命中只注入一次; 不同投递方式各自投递; 频控按 `timesPerTurn` 或 `turnsPerTime` 之一生效; 规则列表可只读查看。

### 5.12 c-constrain(约束)

- 接口:
  - 服务: `cConstrain.register` 登记禁用
  - 模型: 无
  - 库: 无
  - 宿主包装: 无
  - slash 命令: 无
- 落地要点:
  1. 只收静态规则: 上层登记要拦的工具名单与固定提示; 不读阶段、命令、参数或会话上下文。
  2. 判定在 cBoundary 的「工具执行前」判别里按名单做, 不另开接口; 命中即拦并回设定提示(即使该工具已被揭示)。
  3. 名单按去首尾空白后精确匹配, 不折叠大小写、不做别名; 名单项含大写字母时登记期告警一次。多个包登记同一工具时都拦, 提示按登记顺序拼接(取先登记者为首)。
  4. 登记随调用方 ctx 释放; 不设阶段切换或撤销接口; 命中不另记日志。
  5. `cConstrain.list` 只读返回规则视图(工具名单与固定提示), 供 TUI 展示。
  6. 需要阶段 / 参数 / 会话上下文的规则由所属包直连 cBoundary, 不经过本包。
- 依赖: c-boundary。
- 参考: 现状 `security-guard` 的静态规则表与工具拦截、`plan-mode` 的阶段拦截(阶段类规则现由 c-flow 直连 c-boundary)。
- 完成判据: 名单内工具被拦且提示正确; 名单外工具不受影响; 登记随 ctx 释放后不再判定; `list` 可只读查看。

### 5.13 c-push(自主推进)

- 接口:
  - 服务: `cPush.register` 登记 / `cPush.registerTurnEndGate` 回合末门闸 / `cPush.advance` 推进 / `cPush.pause` 暂停 / `cPush.setHeartbeatInterval` 设置心跳间隔 / `cPush.status` 只读快照
  - 模型: 无
  - 库: 无
  - 宿主包装: 无
  - slash 命令: `push` 开关 / `heartbeat <秒>` 设置心跳间隔
- 落地要点:
  1. 本包是推进心跳: 只负责不让会话停下来, 不管任务状态。回合末与心跳两个触发时机都由推进模式同时开关: `automatic` 时都开, `paused` 时都关; 心跳间隔由配置 `heartbeatIntervalMs`(缺省 10000 毫秒)或 `/heartbeat <秒>` 覆盖; 无任务树时两者也照常触发。会话处于活跃(回合进行中)时心跳触发不生效, 只由回合结束触发, 活跃标志由本包订阅 `turn/start` 与 `turn/end` 维护(2026-12-24 用户裁定, 取代批次 4 的「默认不轮询」与 2026-12-15 的 `/heartbeat on|off` 口径)。
  2. 注入正文: 有登记方给出正文即用其正文; 无人给出正文时用固定推进消息「继续当前任务：查询并完成正在进行的任务」; 登记方回 `inject: true` 但正文为空时跳过并告警一次, 不替上层编文案, 也不混用固定消息。任务内容不在本包: 归 c-flow 组织, 经 c-guide 投递与 c-memory 保持位交给模型。
  3. 只管理根会话: 推进状态只有一份, 子代理会话不参与, `push on` / `off` 与 `heartbeat <秒>` 命令即作用于根会话。
  4. 状态只有两个: 自动推进与暂停; `advance` 开启, `pause` 关闭(由上层如 c-flow 在叶节点全通过或重试达上限时调), 两者同时开关回合末与心跳; `/heartbeat <秒>` 只设置心跳间隔, 不改变该状态, 也不提供单独启停或 `off`。
  5. 心跳经 cSync 的 `interval` 取得时间, 到点由本包定时回调触发; 缺面退回进程内 `unref` 定时器; 不对外开唤醒接口。slash 命令 `/heartbeat <秒>` 以秒为单位且必填, 只设间隔不改模式; `/push off` 保留间隔、`/push on` 按当前间隔恢复心跳(2026-12-24 用户裁定)。
  6. 判定回调可返回 Promise, 按注册序逐个 `await` 保序; 单次回调超时 5 秒跳过并告警一次, 抛错捕获后继续问下一个(都无正文则用固定推进消息); 同一会话正在判定时后到的触发直接跳过。c-flow 不登记判定回调, 它经 c-cascade 订阅 `turn/end` 自行推进, 并向 `cPush.registerTurnEndGate` 登记 `() => engine.whenSettled()`(2026-12-18 增补); 回合末门闸在模式闸与重入闸后、判定链前按注册序 `await`, 单个抛错告警一次后继续, 定时触发不等待门闸。
  7. 回合末续推时机与结束原因(2026-12-15 裁定, 2026-12-18 增补): 回合末周期先等上层门闸再复查模式(等待期间 `pause` 则本次跳过), 门闸全过且仍为自动推进时才跑判定链; 判定出正文后先等宿主 agent 空闲(`Agent.whenIdle`; 缺面或等待失败退回一拍宏任务), 等空闲后再次复查模式(暂停即跳过)再 `followup`, 避免 `turn/end` 后同步判 inbox / `kick` 转 idle 的收尾竞态; 定时触发不等待门闸与空闲. `completed` / `max-tokens` 与网络连接类 `error`(`TRANSPORT` / `TIMEOUT` / `STREAM_CLOSED` / `SERVER` / `RATE_LIMIT` / `EMPTY_RESPONSE` / `MALFORMED_RESPONSE`、`HTTP_408` / `429` / `5xx`)续推; `aborted` / `blocked` / 其余 `error` / `interrupted` / `forked` 跳过并告警一次; c-flow 停住口径不变(整树完成 / blocked / failed 当回合 `pause`, 零收尾回合)。
- 依赖: c-sync、c-cascade; c-command(命令面)。
- 参考: 现状 `task-engine` 的推进注入、`flow-track` 的阶段记录、`background-daemon` 的定时投递。
- 完成判据: 开启后回合结束即注入(无登记方时注入固定推进消息); 会话活跃时心跳不额外注入; 心跳按当前间隔到点注入; pause 后两者都不再注入; 有登记方时注入内容取其返回值; 子代理会话不被推进; `/heartbeat <秒>` 只设间隔(自动态立即重排、暂停态记录、不改模式、无 `on` / `off`), 配置 `heartbeatIntervalMs` 缺省 10000 生效; 回合末先等门闸(如 c-flow 本轮推进结算)再复查模式, 等待期间暂停则跳过; 回合末先等 `whenIdle` 再复查模式并注入, `completed` / `max-tokens` / 网络类 `error` 续推, `aborted` / `blocked` / 其余 `error` 跳过; 门闸未放行前不判定不注入、单个抛错告警后继续、心跳触发不等待门闸。

### 5.14 c-file(文件交互)

- 接口:
  - 服务: 无
  - 模型: `c_file_structure` 理解语义 / `c_file_search` 搜索语义 / `c_file_refs` 引用查询
  - 库: 无
  - 宿主包装: 无(本包只读, 不包装宿主 `read` / `edit`)
  - slash 命令: 无
- 落地要点:
  1. 三个只读模型工具: `c_file_structure`(符号树 / 节树 / 大纲)、`c_file_search`(字面量 / 正则文本检索, 或以 `symbols:` / `sections:` 前缀做结构检索)、`c_file_refs`(按符号取入边, 可选传递闭包; 文档 / 锚点目标按最小口径查 Markdown 互链与行内代码路径引用, 2026-12-24 补), 符号与结构经 c-parse 现算、文档 / 锚点自扫 Markdown, 不建索引。
  2. 不包装宿主 `read` / `edit`: 包装的目的本是补行锚点与整批原子, 哈希锚定取消后包装没有理由(批次 6 定稿)。
  3. 语言与格式由内部按扩展名与内容识别, 不按语言或格式拆包。
  4. 不做文件级增删移动(归 bash)。
- 依赖: c-parse; c-tool(工具登记); c-path(搜索缺省根取 `projectCwd`)。
- 参考: 现状 `ast-tools` / `md-logic` / `code-map` / `fs-digest` / `hash-edit`。
- 完成判据: 三类工具在 ts / md / py 上返回可用结果; 位置口径结构化且文本渲染为 `path:起行-止行`; 搜索与引用按上限截断并置 `truncated`。

### 5.15 c-flow(流程控制)

- 接口:
  - 服务: `cFlow.register` 注册固定模式 / `cFlow.decompose` 展开 / `cFlow.status` 状态查询 / `cFlow.select` 选择
  - 模型: `c_flow_run` 运行(new / continue / pause) / `c_flow_decompose` 展开 / `c_flow_status` 状态
  - 库: 无
  - 宿主包装: 无
  - slash 命令: `flow` 回滚 / `switch` 切换流程 / `task` 任务树 / `goal` / `loop` 只读视图
- 落地要点:
  1. 任务树模型: 每个节点带目标、执行规划、验收命令、验收标准与执行后端; 执行后端分 command / subagent / workflow — command 经 `cRun.exec` 执行, 与验收命令同一条链, 审批传 `never`; subagent 用宿主 `ctx.subagents.startActivation`; workflow 用宿主 `ctx.workflowEngine.start`(`parent` 必填、须等 `result` 再 `dispose`); 本批后两类只做到「拉起并等结束」, 不做预算与模型参数(批次 4 决策 8); 缺面回明确失败并把节点标 `blocked`, 运行失败记 `failed`(决策 9)。验收次序只看有无子节点: 有子节点就要等子节点全部 `done` 之后才可验收。当前任务 = 先序 DFS 的第一个「状态非 `done` 且(无子节点或子节点全部 `done`)」的节点, 即第一个未完成叶子; 子节点全部 `done` 的父节点优先于其后的兄弟; `failed` / `blocked` 仍是当前任务(用户 2026-12-13 裁定)。建根只有 `c_flow_run new` 一个入口(自由根), 固定模式的骨架由 `c_flow_decompose` 在当前任务下按阶段表建。
  2. 推进时机: 本包不登记 c-push 的判定回调, 自己经 `cCascade.subscribe("turn/end", "notify", …)` 拿时机; c-push 是心跳, 只负责不让会话停下(批次 4 决策 20、21)。回合末先看推进门控: `cPush.status().mode === "paused"` 或 cPush 缺面时不推进(缺面按暂停处理)。每次回合末只推进一个节点, 同一会话同时只跑一个推进任务(`inFlight` 标记), 卸载与回滚时中止。2026-12-18 增补: 装配时向 `cPush.registerTurnEndGate` 登记 `() => engine.whenSettled()`（装配时 cPush 尚未就绪则首次回合末补登记，装配顺序无关）; c-push 回合末注入前先等本轮推进结算, 再复查模式决定是否注入, 终态(`paused`)零收尾回合。
  3. 任务清单: 由任务树机械生成, 只写当前任务一段(当前节点的目标与执行规划条目, 不下发完整任务树, 批次 5 后续小修), 不经模型; 每次推进后写 `cMemory.memorize("c-flow", 清单)` 动态保持位, 每步在场、压缩后重注; 没有活跃工作(从未建树, 或活跃树已整棵完成)时保持位写「开始任务时优先建任务树」(用户 2026-12-14 裁定), 有活跃树时不写这句。整树进度由 `cFlow.status` 的未完成清单承担; 进入节点与打回原因这类非终态一次性提示经 `cGuide.register` 投递(2026-12-18 起终态停住 / 完成提示改为追加进保持位: 有活跃树附清单末尾, 整树完成时在「开始任务时优先建任务树」之前; 终态不登记一次性提示并摘旧规则)。进入节点的提示 = 目标 + 阶段文案 + 验收命令/标准 + 分支行(用户 2026-12-14 裁定): 阶段文案由模式声明的阶段项给(`FlowStageDecl.note`, 纯静态、不做占位符, 建节点时抄进 `FlowNodeStage.note`), 阶段名与执行规划首条都不进提示; 分支行两种 —— 叶子「先判断本节点能否拆分: 能就用 `c_flow_decompose` 拆分当前节点, 不能就按验收口径执行」, 父节点验收轮(子任务已全部完成)「现在做验收: 按验收命令/标准逐条核对」; 投递时机三处: 验收通过后前移、建树后进入根节点、分解后进入首个子节点。
  4. 验收循环: 回合末刷新清单后对当前节点执行验收 — 机械命令经 `cRun.exec({ language: "bash", approval: "never" })`, 需要语义判断的节点用一次性子代理验收(节点带 `acceptCommand` 时先经 `cRun.exec` 跑证据命令: 退出码 0 才起子代理并把命令 / 退出码 / 输出摘要写入判定提示词, 非 0 直接打回且不起子代理, 缺 `cRun` 回 `blocked`; 子代理回执只取正文块, 忽略 `reasoning` 块); 语义验收标准只写仓库内可核对的事实, 用户确认类改用机械验收或由用户经 `flow set` 人工置 `done`; 通过则写阶段记录、当前节点前移、刷新清单; 不通过则打回(重试计数 +1、写阶段记录、经 c-guide 投递失败原因, 清单保持原样重做), 重试达上限(缺省 8)置 `failed` 并调 `cPush.pause()` 停住(停住提示写保持位); 验收方式为 `skipped` 的节点视为通过并记一条 `skipped`(分解时缺声明已整次拒绝, 批次 4 决策 5、23), 但例外是异常叶子(无子节点 + `command` 后端无脚本 + 验收 `skipped` 且无验收标准): 判 `blocked`、写阶段记录与日志、刷清单(停住说明写保持位)、停 `cPush`, 不静默通过(用户 2026-12-14 裁定「要么拆分、要么执行, 否则属异常」); 有子节点的父节点验收轮不算异常。全部完成判定与 `status` 面同源: 未完成清单(状态非 `done` 的节点)为空即整树完成, 此时刷新一次清单(完成提示写保持位)并调 `cPush.pause()` 停掉推进循环。当前任务已是 `failed` / `blocked` 时回合末不再重跑: 自动推进停下并调 `cPush.pause()`, 停住提示写保持位(可分解它或用 `continue` 重跑一次), 不改节点状态与重试计数。执行后端 `failed` / `blocked` 同样当回合 `pause` 并把停住提示写保持位(2026-12-18 补齐 `blocked` 原先漏调的 `pause`)。
  5. 变更日志逐步记录(改了哪些节点与字段), 回滚 = 删目标节点之后的节点、把目标节点置回未验收、追加一条 `rollback` 记录, 不可逆, 只由用户下指令触发(决策 18)。
  6. 存续经 cMemory 的 S 级(会话级), 细分到每条一条: `flow-meta` / `meta`、`flow-node` / `node/<id>`、`flow-stage` / `stage/<序号>`、`flow-log` / `log/<序号>`; 重启后按会话恢复; 跨会话共享任务树不在本期(决策 1、2)。
  7. 服务面: `register`(固定模式注册) / `decompose` / `status` / `select`(按任务与流程类型列模式: 无任务描述回候选清单, 唯一候选直接选定, 多候选回清单交调用方显式指定; 分解模式切换由 `switch` 记待用模式承担); 接口见 5.0.1。
  8. 命令面: `flow`(回滚与人工置状态, 须用户下指令; `set` 见 5.0.3 第 5 条) / `switch`(切换流程, 只记「下次分解的缺省模式」) / `task`(只读任务树) / `goal` / `loop`(只读视图: 当前节点目标 / 循环状态); 数据取 `status`, 不做开关; 命令树见 5.0.3。
  9. 与 c-push: 本包逻辑上包含 c-push, c-push 是节点内部的操作-检查循环; 本包经其服务面驱动, `c_flow_run` 的 continue / pause 分别调 `cPush.advance` / `cPush.pause`; 回合末是否推进以 `cPush.status().mode` 为准; 用户也可经 `push` 命令直接暂停。2026-12-18 增补: 本包向 `cPush.registerTurnEndGate` 登记 `() => engine.whenSettled()`, 让 c-push 回合末注入等本轮推进结算后再复查模式; 终态 `pause` 后不再有收尾回合。
  10. 阶段拦截: 本包直接向 cBoundary 注册「工具执行前」判别, 回调按当前阶段判定; 只读阶段拦内置写类工具名单并整体拦 `bash` 与 `c_run`(不做命令解析), 返回 `deny`; 不经过 c-constrain, 也不按阶段反复登记。
  11. 不决定执行者: 本包只定任务是什么; 多智仆的拉起、编组与投递归 c-group, 执行者由上下文或其他包安排。
  12. 宿主 goal 与 todo 在测试 profile 里停挂, 由本包承担同等能力; 在用 profile 的停挂留到切换时。
  13. 建根与阶段骨架(用户 2026-12-13 裁定): 分两步 —— 先 `c_flow_run new` 建自由根(根记录最终任务目标, 建完即暂停推进, 写一条 `create` 变更日志), 再 `c_flow_decompose({ mode })` 在当前任务(此时即根)下按模式阶段表建「每阶段一个子节点」(写一条 `expand` 变更日志)。阶段子节点目标取「父目标 / 阶段名」, 按语义验收(验收标准取该阶段 `accept` 文本, 为空取阶段名), 带阶段属性, 同父顺序按阶段 `order` 升序。`switch <mode>` 只记「下次分解的缺省模式」: 不给 `parentId` 也不给 `mode` 时按它分解。分解只针对当前任务, 不改推进状态, 建完当前任务前移到第一个新子节点。
- 依赖: c-push、c-cascade、c-guide、c-run、c-memory、c-boundary; c-tool / c-command 的登记面; 宿主 `subagents` / `workflowEngine`(可选, 缺面 fail-closed)。
- 参考: 现状 `task-engine`(树与推进)、`flow-track`(流程定义与回滚)、`plan-mode`(阶段与门禁)、`flow-arbiter`(流程仲裁)、`goal-contract`(完成条件)。
- 完成判据: 建树后能推进到节点验收; 验收失败打回并重做, 达上限停住; command 后端经 `cRun.exec` 且不弹审批; 回滚可回到任一节点; 重启后按会话恢复任务树; 阶段记录与变更日志可查; 任务清单在保持位里随推进刷新; 心跳注入后回合末自动推进; `goal` / `loop` 只读且与 `status` 一致; 回合末门闸等本轮推进结算后再由 c-push 复查模式, 终态(整树完成 / blocked / failed)零收尾回合且停住 / 完成提示写保持位、不登记一次性提示。

### 5.16 c-flow-plan(三段模式)

- 接口:
  - 服务: 无(经 c-flow 服务面注册)
  - 模型: 无(模式经 `c_flow_decompose` 的参数指定)
  - 库: 无
  - 宿主包装: 无
  - slash 命令: 无
- 落地要点:
  1. 模式本体写成声明(规划 / 执行 / 验收三段, 模式名 `plan`), 结构见 `cFlow.register` 的参数说明: 只给 `stages`(每段含名称、顺序、只读属性与 `accept` 验收口径)与 `description`, 不提供 `build`; 带 `mode` 分解时由 c-flow 在当前任务下生成阶段节点(5.15 第 13 条)。
  2. 经 `cFlow.register` 注册; 入口两步: `c_flow_run new` 建根, 再 `c_flow_decompose({ mode: "plan" })` 在当前任务下建三段骨架。
  3. 不承担推进与验收; 阶段属性(只读 / 门禁 / 验收口径)由 c-flow 定义并执行。
- 依赖: c-flow。
- 参考: 现状 `plan-mode`(三段流程定义与只读切换)。
- 完成判据: 经 `new` 与带 `mode` 的分解两步建出「根 + 三段子节点」的骨架; 不指定模式时不受影响。

### 5.17 c-flow-pipeline8(八段模式)

- 接口:
  - 服务: 无(经 c-flow 服务面注册)
  - 模型: 无(模式经 `c_flow_decompose` 的参数指定)
  - 库: 无
  - 宿主包装: 无
  - slash 命令: 无
- 落地要点:
  1. 模式本体写成声明(目标 / 调研 / 决策 / 规划 / 任务 / 执行 / 验收 / 收尾八段, 模式名 `pipeline8`), 结构见 `cFlow.register` 的参数说明: 只给 `stages`(含只读属性与 `accept` 口径)与 `description`, 不提供 `build`; 带 `mode` 分解时由 c-flow 在当前任务下生成阶段节点(5.15 第 13 条)。
  2. 注册与入口同三段模式(先 `new` 建根, 再带 `mode: "pipeline8"` 分解); 两模式互不干扰, 同一会话可切换。
  3. 阶段属性(只读 / 门禁 / 验收口径)由 c-flow 定义并执行; 本包只注册模式声明。
- 依赖: c-flow。
- 参考: 现状 `flow-track`(八阶段定义)。
- 完成判据: 经 `new` 与带 `mode` 的分解两步建出「根 + 八段子节点」的骨架; `switch` 后再分解改用新模式建骨架。

### 5.18 c-group(编排合作)

- 接口:
  - 服务: 无
  - 模型: `c_group` 群组编排(建组 / 加成员 / 建连接 / 发指令与等待回报 / 广播 / 结算查询 / 移除成员 / 关闭组)
  - 库: 无
  - 宿主包装: 无
  - slash 命令: 无(会话发现与别名分配归 cSync 服务面)
- 落地要点:
  1. 成员来源: 已在线会话, 或经 cSpawn 拉起; 本包只负责组合与投递, 不决定任务内容与执行者。
  2. 组与连接: 建组、加成员、建主从或平等连接、发指令与等待回报、广播、结算查询、移除成员、关闭组, 全部收进单工具 `c_group` 的 action 分派。
  3. 回报确认: c-channel 只投递一条消息(类似 UDP), 本包在发指令后确认回复, 保证任务发布后有结果。
  4. 通信与拉起只经底座(c-sync / c-channel / c-spawn), 不另设模型面工具。
  5. 落地定稿(批次 6): 组、成员、连接与指令记录只存进程内内存, 回执写明「本进程内有效」; 组内成员一律存会话 id, 入参的别名与 tab id 在入口解析(别名经 cSync.aliasList, 其余经 cChannel.lookup), 解析不到即报错; add-member 时校验在线; instruct 发出后轮询 cChannel.receive(该面不删消息、后台 5 秒拉取), 按 replyTo 或正文里的指令 id 匹配回报, 到等待上限(配置键 instructTimeoutMs, 缺省 60000 毫秒)即返回并写明超时; broadcast 逐成员投递并汇总成败; settle 按指令记录汇总回报条数与在线状态, close 只标记并保留记录。
- 依赖: c-sync、c-channel、c-spawn; c-tool(工具登记)。
- 参考: 现状 `agent-group`(组 / 成员 / 连接 / 结算)。
- 完成判据: 建组并下发指令后能收到回报; 成员退出后结算可用; 广播到全组。

### 5.19 c-run(脚本执行)

- 接口:
  - 服务: `cRun.exec` 执行
  - 模型: `c_run` 命令与脚本执行
  - 库: 无
  - 宿主包装: 无
  - slash 命令: 无
- 落地要点:
  1. 服务面: `cRun.exec` 是统一执行入口, 模型工具 `c_run` 是薄壳; 接口见 5.0.1, 返回 stdout / stderr / 退出码。
  2. 解释器: `language` 必填(bash / python / node), 不做自动识别; python / node 等按语言走对应入口; 按工作目录解析(项目 `.venv` / `uv` / 版本管理器)。
  3. 语法检查: 执行前用 cParse 或语言原生检查; 语法错直接回错, 不执行; 两种检查都不可用时放过并告警一次, 照常执行(stderr 给一行说明), 不打断工作。
  4. 审批: 调用方指定 `approval: never | ask`, 缺省 `never`(配置可改 `ask`); c-flow 的契约命令传 `never`。
  5. 拦截: 经 cBoundary 注册「工具执行前」判别, 拦下在宿主 bash 里直接调解释器的调用; 本包未正常加载时不注册, 这类调用照常由 bash 执行。宿主 bash 工具当前默认不开放, 这条判别保留备用。
  6. 围栏: 沙箱走宿主面; 输出超限只留尾部并落盘, 落盘写会话目录下 `c-run/tmp/`(会话目录不可写时降级到系统临时目录), 不走 c-file 的读写路径; 目录权限与清理见 PLAN。
  7. 超时: 缺省 1 分钟、上限 10 分钟, 先 SIGTERM, 3 秒后对整组 SIGKILL, 回 `code: 124` 并置 `timedOut`; 超时原因用 stderr 一行说明。
  8. 单次执行不保状态, 回 stdout / stderr / 退出码; 不建虚拟环境、不改项目环境、不开常驻进程。
- 依赖: c-parse、c-boundary、c-path(取会话目录放溢写文件); c-tool(工具登记)。
- 参考: 现状 `script-interpreter`(受控执行、解释器选择与审批)。
- 完成判据: py / node 脚本可执行并回三样输出; 显式 bash 入口可用; 语法错不执行; 语法检查不可用时放过并告警; bash 直调解释器被拦; 超限输出落盘且回执指路; 超时回 `code: 124` 并置 `timedOut`; `approval: never | ask` 按调用方指定生效。

### 5.20 preference-analysis(内容分析)

`PACKAGES.md` 第 20 节描述完整目标态; 本分支只建最小骨架(`package.json` / `tsconfig` / 空插件 / 最小用例), 不注册 `preference` 命令、不实现下列行为; 下列为实现时口径, 本分支不落地; 功能与命令留待后续补。

- 接口:
  - 服务: 无
  - 模型: 无
  - 库: 无
  - 宿主包装: 无
  - slash 命令: `preference` 管理(本分支暂缓, 骨架不注册)
- 落地要点:
  1. 只订阅 `user/message`; 输入到达时在后台起一次性子代理分析, 主循环感知不到; 审批与工具事件的旧观测不在本期(见 5.5 事件表与说明)。
  2. 输入含偏好性语言即提取为一条提案, 落 cMemory 候选待审; 确认后接入, 撤销即删。
  3. 不在主循环做分析, 不直接改模型行为, 建议经 cMemory 与注入通道生效; 命令树见 5.0.3。
- 依赖: c-cascade、c-memory; c-command(命令面); 宿主 `subagent`。
- 参考: 现状 `preference-analysis`。
- 完成判据: 本分支只要求骨架 `check` / `build` / `test` 通过; 功能判据(含偏好的输入产生一条候选; 候选不自动生效; 确认后进入注入路径)留到后续补。

### 5.21 TUI(终端界面)

- 接口:
  - 服务: 无
  - 模型: `c_log` 读日志原文(来源 shell / notice; shell 读会话目录 `shell.log` 与 `.1` 轮转副本, notice 读宿主会话事件里的 notice 原文; 参数 `source` / `limit` / `since`; 经 `cTool.register` 登记, 取代旧代 `tui_local_log` / `notice_history`, 2026-12-12 落地)
  - 库: 无
  - 宿主包装: 无
  - slash 命令(本地处理, 不注册宿主): 落地后 40 条（含 6 个旧代别名：`cls` / `exit` / `thinking` / `usage` / `context` / `clean`）—— `help` / `quit` / `settings` / `config` / `theme` / `clear` / `collapse` / `verbose` / `model` / `provider` / `effort` / `policy` / `permission` / `session` / `new` / `continue` / `stats` / `rename` / `task` / `guard` / `agents` / `memory` / `files` / `jobs` / `skills` / `tools` / `search` / `copy` / `init` / `symbol-unify` / `fork` / `detect-char-width` / `cleanquit` / `restart` 及上述别名; 清单与现状见 `TUI/README.md`
- 落地要点:
  1. 位置与命名: 目录 `TUI`, 包名 `@dsh-toolset/tui`; 不声明 `bin`(决策 3b), 用户经 `dsh --profile <p>` 起界面, 自有参数经 `ctx.get("cmdlineArgs")` 解析。
  2. 自研渲染层: 不依赖第三方运行时, 单一渲染路径, 按布局装配后输出。
  3. 事件接入: 直接订阅宿主事件, 本代实际接入 `session/event` 内的 `turn/begin`、`turn/end`、`step/start`、`step/end`、`tool/call`、`tool/result`、`assistant/message`、`user/message`、`session/title`、`goal/change`、`goal/activation-changed`、`todo/write`、`sandbox/mode`、`approval/policy`、`model/selection`、`agent-preset/selected`、`compaction/start`、`compaction/end`, 另有 `agent/assistant-stream`、`agent/status`、`approval/request`、`user-questions/request`; `session/event` 带 `seq` 守卫。审批面板以观察者身份向 `cBoundary` 注册在 `approval` 时机并只缓存历史上下文(`adapter/host-approval.ts:83`), 面板数据另从 `approval/request` 取; 单活跃会话。
  4. cache 段: 取 `assistant/message` 的 `usage`, 口径 `ctx = input + cacheRead`、`cache% = cacheRead / (input + cacheRead)`, 分母 0 给 `n/a`; 窗口上限取 `llm.resolveModelInfo` 并按 `provider/model` 缓存。原定的「请求前上下文快照估算」未采用。
  5. 标题: TUI 接管唯一标题 provider（`tui-title-cutoff`；bundle 停挂 base `session-title-llm`）, 用宿主 `sessionTitle.rename(live Session, title)` 写路径与 `session/title` 事件链路刷新, `/rename` 为手动覆盖入口（规划期原口径为不注册标题 provider, 后已变更）。
  6. 用量统计: `/stats` 双口径(最近一次调用与本会话累计), 取自 `usage` 事件求和, 上下文 = `input + cacheRead`; 原定的「折叠会话日志产出 token 分桶」未采用。
  7. 命令面: 落地后 40 条界面命令本地处理（含 6 个旧代别名）; 自 2026-12-12 起不再登记进 `cCommand`(按旧代口径只读宿主命令目录, 供 `/help` 与补全第二来源); 命令目录按 `cCommand.completions()` 与宿主 `commands.list(undefined)` 两来源合并(2026-12-10 补: 宿主原生命令 `/compact` / `/feedback` / `/goal` 不经 `cCommand`, 未并时两处都看不到); 其余 slash 行交宿主命令表, 宿主侧未命中即 fail-close 提示未知命令, 不再把该行当用户消息发给模型。
  8. 状态恢复: 模型按「宿主日志 `model/selection` → `Agent.model.current()` 兜底」恢复; 显示开关(主题、状态列显隐、下半区、符号统一)落 `<会话目录>/tui-state.json`, 400ms 合并写, 切换会话与 `dispose` 前 flush。
  9. 只读回读: `c_log` 已实现(见「接口」小节模型一行)——shell 读会话目录 `shell.log` 与 `.1` 轮转副本, notice 走宿主读取链(live `sessions.get` → `readSession` → `readSurface`)抽 `source.form='notice'` 消息, 不直读 zstd 日志; `$` 模式仍把命令与输出写 `shell.log`(1 MiB 轮转 `.1`), notice 给路径与行区间。
  10. 服务数据面只读: 已接 `cFlow`(任务树与阶段)、`cBoundary` / `cConstrain` / `cGuide`(守卫面板与观察者)、`cMemory`(记忆面板)、`cSync`(会话别名)、`cCommand`(命令登记与补全)、宿主 `jobs`、`subagents`、`llm`、`agentDefaultModel`、`approval`、`permissionPresets`、`sessionQuery`、`sessions`、`sessionTitle`、`fileReferences`; 仅登记 cBoundary 观察者与命令, 其余只读。
  11. 复用边界: 排版与渲染层连同状态层共 110 件 / 30936 行从 `main` 原样复制(`renderer/`、`app/layout/` 含 `pipeline/`、`layout.ts`、`app/components/`、`app/state/`); 适配层与控制器按新架构重写, 现为 `adapter/host-*.ts` 与 `runtime/*`。
  12. 交付分段: 7a 输入 / 流式渲染 / 工具区 / 审批面板 / 状态行(提交 `48992096`); 7b 命令 / 面板 / 主题(提交 `0cf63ed3`); 7c cache 段 / 标题 / 用量统计加会话恢复、历史重放与 `$` 模式(提交 `1df2dccb`)。
- 依赖: 宿主 `agents` / `commands` / `cmdlineArgs` / `llm` / `agentDefaultModel` / `approval` / `permissionPresets` / `sessionQuery` / `sessions` / `sessionTitle` / `user-questions` / `fileReferences` / `jobs` / `subagents` / `guard` 事件与服务; 本仓 `cCommand`(命令登记与补全)、`cFlow`(任务树)、`cBoundary` / `cConstrain` / `cGuide`(守卫与观察者)、`cMemory`(记忆面板)、`cSync`(会话别名)。
- 参考: `main` 分支旧代 `TUI`(渲染层、布局、命令表、面板); 排版、渲染、组件与状态层从 `main` 复制, 适配层与控制器重写。
- 完成判据: 7a 在临时 profile 完成最小交互(输入、流式渲染、工具区、审批面板、状态行); 7b 命令与面板可用; 7c cache 段、标题与用量统计可用; 重启后恢复会话。本代验收结论: 四条机械判据(check / build / test 1294 例 / check:docs 0 错 0 警)全过; 临时 profile `profiles/new-gen-batch7/` 的 PTY 冒烟证明首帧可用(标题栏、会话区、回合区、状态行、输入区、提示行齐备, 状态行每秒刷新)。同时发现两项未达: 一是 20 个插件包在真实宿主里装配不全(缺 `inject` 声明, `c-tool` 抛错、五个包 pending、`c-command` 登记冲突), 二是 `c_log` 工具与本地旁路日志未实现; 两项都已登记 `docs/BACKLOG.md`, 不阻塞本批 TUI 判据（以上为批次 7 当时结论；两项未达后续已在批次 8 与 2026-12-12 修复，见完成索引）。

## 6. 横切约定

| 编号 | 事项     | 约定                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 服务面   | 一律 `ctx.cXxx`, 方法名与 5.0 的接口清单对齐, 不造别名                                                                                                                                                                                                                                                                                                                                                              |
| 2    | 模型面   | 14 个工具, 按包: c-memory 2(`c_memory` / `c_memory_retain`) / c-tool 1(`c_tool_query`) / c-spawn 1(`coagent`) / c-channel 1(`c_channel`) / c-file 3(`c_file_structure` / `c_file_search` / `c_file_refs`) / c-flow 3(`c_flow_run` / `c_flow_decompose` / `c_flow_status`) / c-group 1(`c_group`) / c-run 1(`c_run`) / TUI 1(`c_log`)                                                                                |
| 3    | 命令面   | 带 slash 命令的包(c-sync / c-memory / c-guide / c-push / c-flow)在装配期经 `cCommand.register` 交声明与回调, 按 inject 等 c-command 就绪; 命令树见 5.0.3; `preference-analysis` 本分支暂缓, 不注册命令; 界面只做本地命令与转发宿主注册表                                                                                                                                                                            |
| 4    | 工具冻结 | 工具列表在首条消息前定死; 揭示只投递全文, 不增删工具                                                                                                                                                                                                                                                                                                                                                                |
| 5    | 存储     | Redis(c-sync) / SQLite(c-memory, 库路径经 cPath, 与旧 memory-base 的库分开) / c-flow 任务树、阶段记录与变更日志用 cMemory 的 S 级, 细分到每条一条(分类 `flow-meta` / `flow-node` / `flow-stage` / `flow-log`, 见 5.15 第 6 条) / 文件读写经 c-file 包装的宿主 `read` / `edit` / 进程内保持位(c-memory); c-run 的输出溢写是内部临时文件例外, c-path 建目录是唯一会话目录写盘入口; catalog 等可再生状态留各包自身内存 |
| 6    | 宿主边界 | 只经 `ctx` 与宿主事件; 不直接读写宿主内部文件(c-path 复刻编码、c-run 输出溢写与 TUI 本地旁路日志是例外, 见第 5 条与 5.21)                                                                                                                                                                                                                                                                                           |
| 7    | 术语     | 文档与界面一律「验收」, 不用「审计」                                                                                                                                                                                                                                                                                                                                                                                |
| 8    | 文档     | 每包 `README.md`; 重包加 `DESIGN.md`; 每批包另写 `PLAN.md` / `TASKS.md`(见 4.1 与 4.3; `preference-analysis` 骨架只写暂缓清单); 根 `docs/PACKAGES.md`、`README.md`、`README.zh.md`、`AGENTS.md` 在批次 0 改到 21, `STATUS.md` 由用户择时更新                                                                                                                                                                        |
| 9    | 接口契约 | 服务接口、工具 I/O、命令树以 5.0 为准; 跨包类型由提供方导出, 消费方只 `import type`; 契约改动回对应批次重验                                                                                                                                                                                                                                                                                                         |

## 7. 现状包对照(工作树内删除清单)

现状 41 个包在批次 0 从工作树删除, 主分支保留原样; 本表只用于核对新版 21 包的能力覆盖, 不是退役顺序, 对照只到能力面, 不要求保持旧包 API。需要旧实现时从 `main` 读。本表不构成新代功能需求; 未列能力即不承接, 不因对照表新增包或接口。

| 编号 | 组               | 现状包                                                                                                                                               | 新版对应                                                                                                             |
| ---- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 1    | 底座             | `clock-base` / `shell-parse` / `session-paths` / `tool-surface` / `tool-consult` / `memory-base` / `rule-engine` / `pin-note` / `command-template`   | c-sync / c-parse / c-path / c-tool / c-memory / c-guide / c-command(仅命令登记); `command-template` 的模板体系不承接 |
| 2    | 文件与结构       | `ast-tools` / `md-logic` / `md-map` / `code-map` / `fs-digest` / `hash-edit`                                                                         | c-file(部分) / c-parse                                                                                               |
| 3    | 流程             | `task-engine` / `flow-track` / `plan-mode` / `flow-arbiter` / `goal-contract` / `metric-loop` / `background-daemon`                                  | c-flow / c-flow-plan / c-flow-pipeline8 / c-push                                                                     |
| 4    | 协作、执行与分析 | `session-channel` / `coagent` / `agent-group` / `herdr-use` / `herdr-integration` / `script-interpreter` / `preference-analysis` / `output-compress` | c-channel / c-spawn / c-group / c-run / preference-analysis(本分支暂缓); `output-compress` 不承接                    |
| 5    | 规则与守卫       | `security-guard` / `auto-approve` / `behavior-correction` / `escalation-hint` / `term-check` / `symbol-normalizer` / `md-table-check`                | c-constrain(仅承接 `security-guard` 的工具名单 + 固定提示); 其余无对应包(规则包留待后续)                             |
| 6    | 界面             | `TUI` / `cache-hit-monitor` / `session-title-cutoff` / `context-report`                                                                              | TUI(cache 段、标题与用量统计并入界面)                                                                                |

组 1 的 `command-template` 只借 `/playbook` 子命令分派写法, 模板体系不承接; 以后需要可复用提示流程, 用 c-flow 的固定模式表达。组 2 的 c-file 只承接结构 / 搜索 / 引用与 `read` / `edit` 包装; `code-map` 的 callees、`md-logic` 的按节替换、`md-map` 的断链检查、`fs-digest` 的 pruned 头尾裁剪、`ast-tools` 的 AST 替换不承接。组 4 的 `output-compress`(大输出摘要入库)不承接: 大输出仍由宿主 spill 与 c-run 的尾部落盘处理, 模型按提示 `read` / `grep` 原文; 摘要能力以后有需要再重新设计。组 5 的 7 个包删除后, `security-guard` 的工具名单 + 固定提示由 c-constrain 部分承接, 自动审批、行为纠正、升级提示、术语 / 符号 / 表格检查没有承接; 是否在分支完成前补规则包由用户定, 未定则按已知能力缺失记入风险 8。组 6 的 cache 段、标题与用量统计要在新 TUI 内消费或重做, 不能只删不接。

## 8. 风险与取舍

| 编号 | 风险                  | 影响                                                                  | 应对                                                                                      |
| ---- | --------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1    | 宿主契约漂移          | c-path 编码、c-tool 影子注册、c-command 接入都会踩空                  | 每批次开工前对照 `docs/host/DSH-CTX-API.md`; 宿主升级后先跑对照检查                       |
| 2    | Redis 成为单点        | c-sync 不可用时跨进程能力退化                                         | 进程内降级 + 告警一次; 部署文档写明 Redis 选址与备份                                      |
| 3    | tree-sitter 原生依赖  | 安装与打包成本, 平台差异                                              | 预编译二进制 + 安装脚本白名单; 失败时回退到无语法解析的降级路径                           |
| 4    | TUI 体量大            | 现状 4.3 万行, 重写易拖期                                             | 先打通 7a 最小闭环(输入 / 渲染 / 工具区 / 审批面板 / 状态行), 7b / 7c 分期补面板与统计    |
| 5    | c-flow 与 c-push 边界 | 两包互相越界会反复返工                                                | 以「结构归 c-flow、推进状态归 c-push」为准, 只经服务面交互                                |
| 6    | 工具面冻结与揭示冲突  | 想在会话中加工具会破坏缓存                                            | 揭示只投递全文; 新增工具一律在装配期注册                                                  |
| 7    | 工作树与主分支分叉    | 分支长期独立, 与主分支差异扩大                                        | 开发期主分支保持不动; 需要同步时等用户指令; 分支内检索旧包名                              |
| 8    | 新版本启用            | 41 包删除、组 5 其余规则与 output-compress 能力缺失、数据与配置不兼容 | 启用前完成能力对照与数据处置方案; 启用时先备份 profile 与旧库再装                         |
| 9    | 接口契约与构建序      | 同批包对类型 / 桩理解不一致, 构建序错                                 | 批次 1 前冻结接口清单; 构建按 `package.json` 拓扑序; 同批依赖先交桩, 批次验收替换真实实现 |
| 10   | 偏好分析暂缓          | 本分支无偏好提取与 `preference` 命令                                  | 保留 21 包骨架; 后续补实现与验收                                                          |
| 11   | herdr 不可用/版本差异 | c-spawn 无法拉起常驻会话                                              | 预装并固定版本; 拉起失败回明确失败, 不静默降级                                            |
| 12   | SQLite 多进程锁       | c-memory 的 G/P 库并发写可能锁等待                                    | 开 WAL 与 busy timeout; 两进程并发用例; 失败重试上限                                      |

## 9. 验收口径

1. 单包: `check` / `build` / `test` 三样通过; `test` 指本包用例(按第 2 节第 12 条, 原样复制或重写); 该包 `TASKS.md` 的验证命令逐项通过; 文档改动另跑 `check:docs`。
2. 批次: 第 4 节各批次的完成判据逐条核对; 该批各包 `TASKS.md` 全部命令通过; 全部成立才进入下一批。批次 0 只跑清单 / 脚本静态检查 / `install.sh --help` 冒烟 / `check:docs`, 根 `check` / `build` / `test` 从批次 1 起跑。
3. 机械验证: 判据是命令退出码或固定输出; 人工阅读判断、未执行的外部依赖任务都不算通过; 外部依赖未就绪时记「未执行」并留在批次风险里。
4. 底座两层以 5.0 的接口契约为准; 契约与构建波次先写进 `PLAN.md`(重包另写 DESIGN)再写代码; 契约改动必须回到对应批次重新验收。
5. 整体: 21 包全量装配后跑端到端 — 一轮完整对话、一条流程从建树到验收、一次跨会话消息、一次常驻会话拉起与退出、TUI 7a 最小交互、c-file 结构与引用、c-group 编组与回报; `preference-analysis` 只验骨架装配, 不验偏好提取。
6. 仓库级: 根 `check` / `build` / `test`、`test-install.sh`、`check:docs` 通过; `e2e` 旧用例已按第 9 节第 5 条场景重写, 新用例通过; 清单、脚本与根 README 两版只含 21 包, 旧包名无残留; 临时 profile 可装上并启动; `preference-analysis` 只要求骨架装配通过。
7. 交付: 记录分支与提交、全量检查结果、未决项与已知缺失; 后续动作另案。
8. 构建序: 清空 `dist` 后按 `package.json` 依赖拓扑序构建通过; 同批依赖先交桩, 批次验收替换真实实现。
9. 切换前置(不在本方案): 在用 profile 备份、数据迁移或明示丢弃、在用 profile 的替换步骤; 分支完成后另立方案。
