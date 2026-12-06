# 新代实现 批次 2: 底座乙（接取条目：docs/BACKLOG.md「新代实现 批次 2: 底座乙」）

状态：完成　　开启：2026-12-05　　关闭：2026-12-05

本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。关闭后归档于 `docs/archived/`，只作批次 2 的过程记录与验收依据。
工作树：`.worktree/new-gen`（分支 `next`）。方案依据：`docs/new-generation/IMPLEMENTATION.md` 第 3 节层表、第 4 节批次表第 2 行、第 4.1 节批次内流程、第 5.0.1 节服务接口与 5.0.2 工具 I/O、5.0.3 命令树、5.2 / 5.4 / 5.7 各包要点。

## 目标

按层建底座乙 3 个包：`c-memory`（多级记忆）/ `c-tool`（工具注册与咨询）/ `c-spawn`（增员）。批次 1 已交付它们依赖的 `c-path` / `c-boundary` / `c-sync`，本批直接用真实实现，不交桩。

## 计划改动文件清单

1. 新增包目录 3 个：`c-memory/`、`c-tool/`、`c-spawn/`。
2. 每包统一骨架：`package.json`（`@dsh-toolset/<包名>`、`dsh.bundle.patch`、`check` / `build` / `test` 脚本）、`tsconfig.json`、`cordis.patch.yml`、`LICENSE`、`src/index.ts`、`tests/skeleton.test.ts`、`README.md`。
3. 每包文档：`PLAN.md`、`TASKS.md`；`c-memory` / `c-tool` 为按 `docs/PACKAGES.md` 口径的重包，实现期需写 `DESIGN.md`。
4. 每包依赖安装产物：包内 `node_modules/`（忽略）与 `pnpm-lock.yaml`。
5. 文档：`docs/BACKLOG.md`（本条目）、`docs/new-generation/IMPLEMENTATION.md`（本批参数增补回写）、本文件。
6. 不动：批次 1 的六个包（接口已冻结）、根脚本与根清单、`docs/host/`、`docs/STATUS.md`。

## 接口与口径决定

1. 服务接口、工具 I/O 与命令树以 `IMPLEMENTATION.md` 第 5.0 节为准，本批不改接口清单；字段级校验与回执文案写各包 `PLAN.md`（重包另写 `DESIGN.md`）。
2. 依赖只向下：`c-memory` → `c-path`（运行时，`import type` + 构建边）；`c-tool` → `c-boundary`（运行时）；`c-spawn` → `c-sync`（运行时）。`c-tool` 对 `c-memory` 属调用期取服务（`ctx.get`，不进 `inject`，不列入 `package.json` 依赖），避免与 `c-memory` 的工具登记成环。
3. 工具登记一律经 `cTool.register`，命令登记一律经 `cCommand.register`；两者都是登记类引用，只声明服务名与结构类型，不 import 对方包。
4. `c-tool` 的模型工具是 `c_tool_query`；`c-memory` 的是 `c_memory` 与 `c_memory_retain`；`c-spawn` 的是 `coagent`。
5. 构建与联调波次：`c-tool` → `c-memory`（`c-parse` 等批次 1 包已就绪）；`c-spawn` 无本批前置，可同波。
6. 批次并行：3 个子代理各负责一个包目录与其两份文档；`c-tool` 与本批无同批被依赖关系，三个包可并行实现。

## 执行记录

1. 2026-12-05: 建 3 包骨架（统一 `package.json` / `tsconfig.json` / `cordis.patch.yml` / `LICENSE` / `src/index.ts` 桩 / `tests/skeleton.test.ts` / `README.md`），各包 `pnpm install --ignore-workspace --store-dir ../.pnpm-store` 通过；骨架下 `check` / `build` / `test` 三包全绿，`check:docs` 通过。
2. 2026-12-05: 3 名文档作者并行写各包 `PLAN.md` 与 `TASKS.md`；主线按五类审阅清单（结构、可执行性、文档规范、事实核对、抽检）逐包审阅，退回修订一轮（补重包 `DESIGN.md` 产出任务、统一判据与命令形态）后全部通过，`check:docs` 与 `--strict` 均 0 错误 0 警告。
3. 2026-12-05: 用户就第 1 项给出裁定（混合方案 + 给 `c-path` 增补接口）：G 库放 `DSH_HOME`（`DSH_HOME/c-memory/global.db`）、P 库放 `<项目目录>/.dsh/memory/project.db`、S 库放会话目录；项目目录经 `cPath.projectCwd` 取。
4. 2026-12-05: 按上一项裁定回到批次 1 重验 `c-path`：`src/index.ts` 增 `projectCwd(sessionId)`（只算不建，返回 `header.cwd`；无 cwd 时抛明示例外、不回落 `_no-cwd`），`tests/service.test.ts` 增 4 条用例（41 → 45 项）；`IMPLEMENTATION.md` 5.0.1 的 c-path 段与 5.2 的库位置括注同步；`c-path/README.md` 服务面表与 `c-path/PLAN.md` 第 8 节记增补与重验口径。
5. 2026-12-05: 同批参数增补一并回写 `IMPLEMENTATION.md`（用户同意）：c-memory 的 `read` / `search` / `write` / `delete` 增可选 `sessionId`、5.2 的 G 库路径与「不写会话日志」括注、`c_memory_retain` 返回 `{ owner, held, updatedAt }`、c-spawn 的进程 id 来源与 `kill` 失败语义。
6. 2026-12-05: 用户就第 5、6 项裁「按推荐方案」：`c-spawn` 回执取 A（通道失败抛错、就绪超时不抛，记录转 `unclaimed` 由 list 显示原因）；记录存放取 A（进程内 `Map`，在线与别名以 `cSync` 为准）。`c-spawn/PLAN.md` 据此定稿。
7. 2026-12-05: 用户就第 2 项裁「用宿主快照」：C 级保持位改经 `ctx.systemPrompt.context()` 注册运行时上下文快照（`name` 取 `c-memory:retain`、`order` 取 130、`required: true`），去重与「取代旧版含压缩摘要」由宿主 `RuntimeContextProjection` 负责；`systemPrompt` 缺面时降级为经 `cCascade` 订阅 `agent/pre-step` 与 `compaction/end`。已回写 `IMPLEMENTATION.md` 5.2 第 3 条与 5.5 补充口径段。
8. 2026-12-05: 用户就第 3、4 项裁定：影子注册取「只做根的」（只覆盖根代理工具表，`all` 只作显式配置项留待后续批次）；冻结后登记取甲（忽略 + 告警恰一次 + 返回可 dispose 空句柄），并按推荐加只读「被拒登记记录」（`name` / `source` / `at` / `reason`）。至此 6 项待裁定口径全部定稿。

9. 2026-12-05: 3 名实现作者并行落地（`c-memory` / `c-tool` / `c-spawn`，各只改本包目录，重包另写 `DESIGN.md`）；`c-spawn` 的配置模块先由一次小步实现单独交付（9 条用例），随后整体续做。
10. 2026-12-05: `c-tool` 的 `register` 增补可选「来源包」参数已回写 `IMPLEMENTATION.md` 5.0.1；`c-spawn` 的可选配置键 `herdrWorkspaceId` 只属包配置面，不改 5.0。

## 验收

按 `IMPLEMENTATION.md` 第 4 节批次表第 2 行与第 9 节「验收口径」执行，实测结果全部通过：

| 编号 | 判据                                | 实测                                                                                                                                                                                                        |
| ---- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 三包 `check`                        | `TEST_SCRIPT=check sh scripts/test-parallel.sh c-memory c-tool c-spawn` 三包全 `OK`                                                                                                                         |
| 2    | 三包 `build`（先清空 `dist`）       | `rm -rf` 三包 `dist` 后 `TEST_SCRIPT=build ...` 三包全 `OK`                                                                                                                                                 |
| 3    | 三包 `test`                         | 全 `OK`：`c-memory 90` / `c-tool 75` / `c-spawn 92`，合计 257 项，`fail 0`                                                                                                                                  |
| 4    | 各包 `TASKS.md` 全部命令            | 各包「执行结论」列逐条回填；外部依赖（herdr socket、真宿主 tab）已就绪并真跑，无「未执行」项                                                                                                                |
| 5    | 四级记忆读写                        | G 落 `DSH_HOME/c-memory/global.db`、P 落 `<项目目录>/.dsh/memory/project.db`、S 落会话目录；重开库读回、跨级检索、C 级保持位渲染与写空语义各有用例；快照段断言 `name` / `order` 130 / `required` / `text()` |
| 6    | 工具冻结与揭示                      | 影子注册只覆盖根代理、撤销后视图中逐名恢复；揭示写授权并经 `cMemory.memorize` 投递全文；未揭示门禁拦、其余弃权；冻结后登记忽略 + 告警恰一条 + 空句柄 + 被拒登记四字段                                       |
| 7    | 常驻会话拉起与退出                  | 真会话用例真跑：起 tab、读屏、`kill` 关 tab、重复 `kill` 报错、登记清空                                                                                                                                     |
| 8    | 批次 1 守成                         | 六包复跑 383 项 `fail 0`（含 `c-path` 增补后的 45 项）                                                                                                                                                      |
| 9    | `pnpm run check:docs` 与 `--strict` | 均通过：59 篇现行 Markdown / 163 个 `.ts`，错误 0 / 警告 0                                                                                                                                                  |

## 遗留项

1. `c-memory` 的真宿主集成用例（宿主侧「内容不变不重投、变更发新快照并取代旧版含压缩摘要」）本批未执行：本包只断言自己注册的快照段声明，去重与取代由宿主 `RuntimeContextProjection` 保证；需要真宿主进程的联调留待后续批次补（记为「未执行」，未计入通过）。
2. `c-tool` 的 `scope: "all"`（含全部代理）按裁定留待后续批次，配置命中时告警一次并按 `root` 处理。
3. `c-spawn` 的就绪差集未接 `header.cwd` 比对（`cSync.status` 快照不含 cwd），并发拉起时按差集取最早；跨进程上报的端到端断言留待具备真 `cSync` 的联调环境。
4. `c-memory` 的「唯一活跃会话」判定取本进程已知会话集合（显式 `sessionId` 调用登记），跨级检索缺省状态下多会话会抛明示例外。
5. `c-tool` 的宿主作用域来源取 `agents.list()` 的根代理；宿主无代理注册表时退回插件级作用域。
