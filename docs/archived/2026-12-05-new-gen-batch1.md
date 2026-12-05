# 新代实现 批次 1: 底座甲（接取条目：docs/BACKLOG.md「新代实现 批次 1: 底座甲」）

状态：完成　　开启：2026-12-05　　关闭：2026-12-05

本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。关闭后归档于 `docs/archived/`，只作批次 1 的过程记录与验收依据。
工作树：`.worktree/new-gen`（分支 `next`）。方案依据：`docs/new-generation/IMPLEMENTATION.md` 第 3 节层表、第 4 节批次表第 1 行、第 4.1 节批次内流程、第 5.0.1 节服务接口与 5.1 / 5.3 / 5.5 / 5.6 / 5.8 / 5.9 各包要点。

## 目标

按层建底座甲 6 个包：`c-parse`（解析）/ `c-command`（命令注册）/ `c-path`（会话目录）/ `c-cascade`（事件订阅）/ `c-boundary`（边界）/ `c-sync`（同步）。每包先交 `PLAN.md` 与 `TASKS.md` 并经审阅，再写代码与用例；同批引用（`c-command` → `c-parse`）先交桩，批次验收替换真实实现。

## 计划改动文件清单

1. 新增包目录 6 个：`c-parse/`、`c-command/`、`c-path/`、`c-cascade/`、`c-boundary/`、`c-sync/`。
2. 每包统一骨架：`package.json`（`@dsh-toolset/<包名>`、`dsh.bundle.patch`、`check` / `build` / `test` 脚本）、`tsconfig.json`、`cordis.patch.yml`、`LICENSE`、`src/index.ts`、`tests/skeleton.test.ts`。
3. 每包文档：`PLAN.md`、`TASKS.md`；`README.md` 随实现补齐；`c-sync` 与 `c-boundary` 按 `docs/PACKAGES.md` 的 `DESIGN.md` 口径判重包（`c-sync` / `c-boundary` 为重包，需 `DESIGN.md`）。
4. 每包依赖安装产物：包内 `node_modules/` 与 `pnpm-lock.yaml`（不入库，`.gitignore` 已覆盖）。
5. 文档：`docs/BACKLOG.md`（本条目）、本文件。
6. 不动：根脚本（`scripts/*`）与根清单（21 包清单批次 0 已定）、`docs/new-generation/`（方案文档）、`docs/host/`（宿主面只读）、`docs/STATUS.md`（用户择时更新）。

## 接口与口径决定

1. 服务接口、工具 I/O 与命令树以 `IMPLEMENTATION.md` 第 5.0 节为准，本批不改接口清单；字段级校验、回执文案与内部结构写各包 `PLAN.md`（重包另写 `DESIGN.md`）。
2. 跨包公共类型由提供方在 `src/index.ts` 导出；`c-command` 对 `c-parse` 是运行时依赖（`import type` + 构建边），其余包之间本批无运行时依赖。
3. `c-sync` 的 `lived-sessions` 命令经 `cCommand.register` 登记，只声明服务名与结构类型，不 import `c-command`，不产生构建边。
4. `c-boundary` 只提供判别链与观察者框架，不写规则；静态名单规则归批次 3 的 `c-constrain`。
5. `c-parse` 的 tree-sitter 语法包按语言懒加载；方言覆盖 `ts` / `js` / `py` / `md` / `json` / `yaml` / `shell`，其余语言回 `unknown`。
6. 批次并行：6 个子代理各负责一个包目录与其两份文档；批内构建与联调按 `c-parse` → `c-command` → `c-sync` 三波（`scripts/pkg-order.sh` 自动分波，`c-path` / `c-cascade` / `c-boundary` 与 `c-parse` 同波）。

## 执行记录

1. 2026-12-05: 建 6 包骨架（`package.json` / `tsconfig.json` / `cordis.patch.yml` / `LICENSE` / `src/index.ts` 桩 / `tests/skeleton.test.ts` / `README.md`），各包 `pnpm install --ignore-workspace --store-dir ../.pnpm-store` 通过；骨架下 `check` / `build` / `test` 六包全绿，`check:docs` 通过。
2. 2026-12-05: 6 名文档作者并行写各包 `PLAN.md` 与 `TASKS.md`；主线按五类审阅清单（结构、可执行性、文档规范、事实核对、抽检）逐包审阅，退回修订一轮后全部通过，`check:docs` 与 `--strict` 均 0 错误 0 警告。
3. 2026-12-05: 用户裁定（回复「全部按推荐执行」）以下 7 项口径，各包 PLAN 据此定稿：
   1. `c-parse` 解析后端取原生 npm 语法包（`tree-sitter` 0.25.1 加五方言与 `@tree-sitter-grammars/tree-sitter-yaml` 0.7.1）；markdown 只装块级包 0.3.2，行内语法自写最小扫描；`ast-grep` 子进程只作降级路径。
   2. `c-sync` Redis 缺省专用实例 `redis://127.0.0.1:6379/0`。
   3. `c-path` 的 `ensure` 对新建与已存在目录都设 0700。
   4. `c-path` 不做装配期 `root` 对齐自检，靠宿主对照判据。
   5. `c-boundary` 执行前非末位判别者返回送审按拦处理并告警。
   6. `c-boundary` 执行前钩子订阅失败维持 fail-open，并由 `list()` 报告判别面不可用。
   7. `c-cascade` 表外事件名与类别不符在注册期拒绝并告警。
4. 2026-12-05: 用户裁定方案文档冲突「以 5.3 为准并修订 5.5 表」。已改 `docs/new-generation/IMPLEMENTATION.md` 5.5：消费方表第 8、15、16 行删去 c-boundary（第 14 行只留 TUI），并补「补充口径（批次 1 定稿）」段，写明 c-boundary 直连宿主、hook 返回宿主判定对象、12 个会话事件经 `session/event` 按 `event.type` 分派、表外事件注册期拒绝；5.0.1 的 c-cascade `subscribe` 回调说明同步改为「返回宿主判定对象，原样交回」。
5. 2026-12-05: 6 名实现作者并行落地（每包一个子代理，只改本包目录）。各包产出：`c-parse` 7 个源文件加 11 个用例文件与 `tests/fixtures`（含 `pnpm-workspace.yaml` 用于批准原生包构建）；`c-command` 7 个源文件加 8 个用例文件；`c-path` 3 个源文件加 5 个用例文件与 `tests/fixtures/host-encoding.json`；`c-cascade` 5 个源文件加 9 个用例文件；`c-boundary` 6 个源文件加 `DESIGN.md` 与用例；`c-sync` 10 个源文件加 `DESIGN.md`、9 个用例文件与 `tests/helpers/worker.ts`。
6. 2026-12-05: 接口参数增补按 4.1 第 3 条回写本文档 5.0.1（新增「批次 1 参数增补」段）：`cParse` 的 `reason` / `commands` / 节点可选字段、`cSync` 的 `capacity` / `waitMs` / 错误码 / 配置键、`cBoundary` 的上下文增补字段与 `list` 联合项、`cCommand` 的 `definitionId` / `attachments` / `recordInput`。方法名与工具名均未变。
7. 2026-12-05: 批次验收全绿（详见下节）；`c-command` 与真实 `c-parse` 的联调用例已从桩期 `t.skip()` 转为真跑（`skipped 0`）。

## 验收

按 `IMPLEMENTATION.md` 第 4 节批次表第 1 行与第 9 节「验收口径」执行，实测结果全部通过：

| 编号 | 判据                                | 实测                                                                                                                                                                                                                                               |
| ---- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 六包 `check`                        | `TEST_SCRIPT=check sh scripts/test-parallel.sh c-parse c-command c-path c-cascade c-boundary c-sync` 六包全 `OK`                                                                                                                                   |
| 2    | 六包 `build`（先清空 `dist`）       | `rm -rf` 六包 `dist` 后 `TEST_SCRIPT=build ...` 六包全 `OK`（按 `scripts/pkg-order.sh` 拓扑分波）                                                                                                                                                  |
| 3    | 六包 `test`                         | 全 `OK`：`c-parse 86` / `c-command 75` / `c-path 41` / `c-cascade 56` / `c-boundary 63` / `c-sync 58`，合计 379 项，`fail 0`                                                                                                                       |
| 4    | 各包 `TASKS.md` 全部命令            | 各包「执行结论」列逐条回填；唯一外部依赖（Redis、tree-sitter 原生包、真宿主）均已就绪并真跑                                                                                                                                                        |
| 5    | `c-path` 与宿主路径对照一致         | 真宿主对照真跑通过：临时 `DSH_HOME` 起 profile 建会话，三例（普通目录、含中文与空格、`_no-cwd` 桶）的 `dirname(sessionPersistence.stat(id).location.path)` 均等于 `cPath.resolve(id)`；另留 `tests/fixtures/host-encoding.json` 7 条样本作守成基线 |
| 6    | 命令路由与补全可用                  | `c-command` 路由用例覆盖三级子命令与参数归约；与真实 `c-parse` 的 `structure` 联调用例真跑通过；`completions` 按词段路径分级过滤                                                                                                                   |
| 7    | `c-sync` 两进程互通                 | `tests/two-process.test.ts` 起两个独立进程经同一 Redis：登记（哈希 + `PTTL`）、取号等待（容量 1 占满后排队）、唤醒（`waitedMs 306`）、锁到期（`PTTL` 到期后键消失）、别名增删（双向映射）全部实测；证据跑完清键                                    |
| 8    | `c-boundary` 短路与观察者语义       | 63 项用例覆盖三时机逐个规则、观察者前置与异常隔离、审批取消、`callId` 唯一回退与多候选告警、TTL / LRU 与待审批不清理                                                                                                                               |
| 9    | `pnpm run check:docs` 与 `--strict` | 均通过：48 篇现行 Markdown / 101 个 `.ts`，错误 0 / 警告 0                                                                                                                                                                                         |

## 遗留项

1. `c-sync` 的 `exclusive` 在 Redis 不可用时按设计明确失败（`code: "unavailable"`），批次 2 起的消费方需按该错误码降级；已写入 `c-sync/PLAN.md` 第 7 节。
2. `c-parse` 的 `reason: "grammar-unavailable"` 服务层分支未构造用例（不破坏原生包安装无法触发），仅 loader 层用例覆盖原因捕获。
3. `c-parse` 缓存失效只到文件级（同尺寸同时间戳的原地改写可能命中旧树），属已记录的已知限制，细节留后续 `DESIGN.md`。
4. `c-boundary` 的 `BoundaryContext` 增补字段、`list` 联合项与各时机 `order` 口径已回写 `IMPLEMENTATION.md` 5.0.1「批次 1 参数增补」段，未改动 5.3 的语义描述。
5. 六包 README 已改为使用态，但配置键与边界说明随实现还会微调；批次 8 文档收尾时统一复核。
