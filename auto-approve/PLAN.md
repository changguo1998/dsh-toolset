# auto-approve 实施计划

> 职责：本包的阶段划分、一期完成台账、二期计划清单与关键验收命令；是 `docs/archived/2026-12-24-auto-approve.md` 的实施侧摘要。
> 不负责：决策论证、调研与实现过程（见追踪文档）；机制口径（见 `DESIGN.md`）；使用与配置（见 `README.md`）。
> 口径：按追踪文档已定决策 1a / 2b 调整版 / 3a / 4a / 5a / 6a；状态更新于 2026-12-24（b1–b8 全部完成；关闭后提交）。节点状态以 `TASKS.md` 与 c-flow 为准。

## 1. 一期（b2–b5）：确定性 + LLM 灰区 + 审计 + 命令面

一期目标：交付可用的审批链自动裁定——确定性层（拒绝名单 / 指纹 / 只读类 / 路径与命令白名单 / 沙箱升级白名单 / 内置 `git-worktree-commit`）+ LLM 灰区审查 + 审计双写 + `/autoapprove` 命令面 + `autoApprove` 服务面 + 宿主接线，并修复途中发现（`c_run` 的 `callId` 透传、TUI `/policy` 的 `never` 文案）。**学习层不在本期。**

| 节点 | 内容                                                                                                                                                                          | 主要产出                                                                                                                                                                                                                        | 状态                             | 验证                                                                                                                                             |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| b2   | 确定性核心与配置：类型 / 配置归一 / 规则 / 指纹 / `callId` 表 / 判定链（不含学习与 LLM 调用）+ 单测                                                                           | `src/{types,config,patterns,rules,fingerprint,calls,decide}.ts`；`tests/{types,config,patterns,rules,fingerprint,calls,decide}.test.ts`                                                                                         | ✓ 完成（2026-12-24）             | `pnpm -C auto-approve run check` 退出码 0；tests 78 / pass 78 / fail 0                                                                           |
| b3   | 审计双写（`cPath` 会话 JSONL + `c-memory` P 级 + fail-closed + 16 MiB 截断）与 LLM 灰区审查（策略段 / 四段 / 严格 JSON / 超时 / 失败兜底 / 路由 / 项目指令 / 历史过滤）+ 单测 | `src/{audit,review,sessions}.ts`；`tests/{audit,review,sessions}.test.ts`、`tests/fakes.ts`                                                                                                                                     | ✓ 完成（2026-12-24）             | `pnpm -C auto-approve run check` 退出码 0；tests 113 / pass 113 / fail 0                                                                         |
| b4   | 宿主接线与命令面：`runtime` / `answerer` / `gate` / `index` / `command`；`c_run` 的 `callId` 透传；TUI `/policy` 的 `never` 文案；集成测试                                    | `src/{runtime,answerer,gate,index,command}.ts`；`tests/{answerer,gate,command,index,wiring,skeleton,bundle,plugin}.test.ts`、`tests/assemble.ts`；`c-run/src/{index,tool,service}.ts`；`TUI/src/app/runtime/status-panel.ts` 等 | ✓ 完成（2026-12-24；c1–c4 全过） | `auto-approve` 214 / `c-run` 135 / `TUI` 1540 用例全过；`pnpm run build` 退出码 0                                                                |
| b5   | 一期收束：包文档一期内容；追踪文档回写；全仓 check / build / test / check:docs；e2e / test-install；提交检查点                                                                | `auto-approve/{README,DESIGN,PLAN,TASKS}.md`；追踪文档；必要文档修正                                                                                                                                                            | ✓ 完成（c1、c2、c3 全过）        | 见第 4 节；`check:docs` 通过；全仓 21 包 / 3417 用例、e2e 4/4（审批用例修复后真放行）、test-install 107 项；两次提交检查点均选择合并到关闭后提交 |

一期交付面（已具备）：

1. 判定：拒绝名单、同会话指纹、只读类（9 项）、路径 / 命令白名单、沙箱升级白名单（两维 + 内置 `git-worktree-commit`）、`mode: all`、LLM 灰区审查、缺参降级、`mode: off` / `enabled: false`。
2. 审计：会话 JSONL（`cPath.ensure`、16 MiB 截断 / marker）+ `c-memory` P 级 `approval_audit`（唯一 key、会话成功后才写）；会话不可用 fail-closed 退回面板；项目份失败跳过。
3. 命令与服务：`/autoapprove`（`status` / `mode` / `on` / `off` / `log` / `clear-fingerprints`，无参等价 `status`）；`autoApprove`（`status` / `recent` / `fingerprints` / `forms` / `setMode`；一期 `forms()` 返回 `[]`）。
4. 宿主接线：`approval/request` 应答者、`tools/pre-execute` 记录与无参拒绝名单、`session/event` 观测；`cPath` / `cMemory` / `llm` / `cCommand` / `sessions` / `agents` 可选面读取；`cCommand` 命令登记；`auto-approve` 排在 `c-group` 后、`TUI` 前。
5. 途中修复：`c_run` 把执行上下文 `callId` 透传到审批请求；TUI `/policy` 的 `never` 展示改为「不弹审批面板；需审批的调用直接拒绝」。

一期不做（与追踪文档「明确不做」一致）：命令 / 敏感路径硬拒层（归 `docs/BACKLOG.md` #2）；TUI 审批并发单槽位（#3）；TUI 审批面板 / 状态显示改造；挂载 `dsh-experimental-auto-review`；改宿主审批策略 / 沙箱 / permission presets；跨会话指纹 / 持久授权；学习层；旧巡检脚本；自动同步真实 profile。

## 2. 二期（b6–b7）：人工放行学习（b6、b7 已完成）

二期目标：从人工面板放行的命令里学习本会话形态，让同形不同值的等价调用不再弹面板；候选先经 LLM 准入审阅（2 s 合并窗口），失败一律不学；重启后经会话历史 + 审计 `callId` 集回填。机制见 `DESIGN.md` 第 7 节；实现记录见追踪文档 31–34、39–40，偏差 15–28，证据 32–48。

| 节点 | 内容                                                                                                                                                                                                                                                                                                                                                                                         | 主要产出                                                                                                                                                                                                                                                                                                                                                           | 状态                                             | 验证                                                                                                                                                                                                                                                                                                                 |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| b6   | 二期学习层：`c-parse` 根导出切段 / 分词；`learn-rules`（抹值 / A、B 层 / `FormStore`）；`learn-decide`（`LearnHooks` / `admitLearnOutcome`）；`review` 学习审阅块；`learn-observe`（观测 / 自记 / 2 s 合并窗口 / 回填）；`decide` 形态层与自记；`index` 装配（`bundle.learn` / `historyOf` / `learnReviewerOf` / `service.forms` / `statusOf`）；`command` 的 `/autoapprove learn`；集成测试 | `c-parse/src/index.ts`（词法导出）与 `tests/commandline-exports.test.ts`；`auto-approve/src/{learn-rules,learn-decide,learn-observe}.ts`、`review.ts`（学习审阅块）、`decide.ts`、`index.ts`、`command.ts`；测试 `tests/{learn-rules,learn-decide,learn-review,learn-observe,learn}.test.ts` 与 `command` / `index` / `bundle` / `plugin` 二期更新；包文档二期回写 | ✓ 完成（2026-12-24；c1–c5 全过）                 | `pnpm -C c-parse run check && pnpm -C c-parse test`（tests 95 / pass 95）；`pnpm -C auto-approve run check && pnpm -C auto-approve test`（tests 278 / pass 278 / fail 0）；`pnpm run build` 退出码 0                                                                                                                 |
| b7   | 二期收束：文档定稿；全仓验证；真机验收（用户外部 `--sync` + 重启；按用户指示以临时 `DSH_HOME` 模拟：真实 profile 副本 + 真实模型网关；清单 A / D1 / D2 / E）；提交检查点                                                                                                                                                                                                                     | 包文档与追踪文档 b7 回写；真机模拟证据（`tmp/real-acceptance/`）；真机发现修复：`audit.ts` 延迟 cMemory + `index.ts` `ctx.inject` 晚绑定 + 3 例测试；`e2e/README.md` 复跑记录                                                                                                                                                                                      | ✓ 完成（2026-12-24；提交检查点合并到关闭后提交） | `TEST_CACHE=0 pnpm run check && TEST_CACHE=0 pnpm run build && TEST_CACHE=0 pnpm run test && pnpm run check:docs` 退出码 0（3486 用例）；e2e 4/4；真机模拟清单与修复见追踪文档 42–48；真实 `fff` 已由用户 21:59 再次 `--sync` 并重启纳入 cMemory 修复；真实 profile 逐项实测未执行，用户 2026-12-24 手动裁定 b7 通过 |

二期交付判据（b6 已满足，b7 补真机与最终文档）：

1. 学习键全部生效（`learnFromManual` / `learnGeneralize` / `learnReview.*` / `formCapacity` / `selfDecidedCapacity` / `selfDecidedTtlMs` / `learnRehydrate`）；`forms` / `learnEnabled` 返回真值；`AutoApproveBundle.learn` 可用；`/autoapprove learn` 五个子命令可用。
2. 判定链插入 2.5 形态层：只对命令类工具 `bash` / `pwsh` / `shell`（`c_run` 暂不纳入）、每段命中、升级目标一致、单会话生效；`mode: rules` 下仍生效；`learnFromManual: false` 关闭形态层；`learn off` 只停新学习。
3. 人工放行观测排除本插件自裁；准入审阅失败 / 超时 / 审阅器缺失不学（fail-closed）；回填排除自裁、只计成功、单次最多 20 条；`c-parse` 95 例与 `auto-approve` 281 例全过。
4. 文档中一期 / 二期口径同步更新；真机验收记录写入追踪文档（b7）：真实 profile 同步 / 重启核对、临时 `DSH_HOME` 模拟清单（status / `/policy` / `mode all` / `rules+llm` / 人工放行学习 / `c_run` ask）与 cMemory 晚绑定修复；真实 `$HOME` 写入、回填与 `learn undo/off/on` 未逐项复测（单测 / 集成 / e2e 覆盖）。

## 3. 收尾（b8）

| 项  | 内容                                                                  | 状态   |
| --- | --------------------------------------------------------------------- | ------ |
| 1   | 清理 `docs/BACKLOG.md` #1（保留 #2 硬拒层、#3 TUI 并发单槽位）        | ✓ 完成 |
| 2   | 追踪文档移入 `docs/archived/2026-12-24-auto-approve.md`；完成索引补记 | ✓ 完成 |
| 3   | 最终提交检查点、提交与关闭（按用户裁定）                              | ✓ 完成 |

## 4. 关键验收命令

在仓库根 `/home/guochang/Projects/dsh-toolset` 执行：

| 范围              | 命令                                                                                                               | 判据 / 当前结果（2026-12-24 基线）                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| 包类型检查        | `pnpm -C auto-approve run check`                                                                                   | 退出码 0，无 `error TS`                                                        |
| 包用例            | `pnpm -C auto-approve test`                                                                                        | 281 用例：tests 281 / pass 281 / fail 0（一期 214 + 二期学习 64 + b7 audit 3） |
| `c-parse` 词法    | `pnpm -C c-parse run check && pnpm -C c-parse test`                                                                | tests 95 / pass 95 / fail 0（含根导出 2 例）                                   |
| 包构建            | `pnpm -C auto-approve run build`                                                                                   | 退出码 0，生成 `dist/src/index.js` 等                                          |
| `c_run` 守成      | `pnpm -C c-run run check && pnpm -C c-run test`                                                                    | 退出码 0；tests 135 / pass 135 / fail 0                                        |
| TUI 守成          | `pnpm run test:tui`                                                                                                | tests 1540 / pass 1540 / fail 0                                                |
| 全仓构建          | `pnpm run build`                                                                                                   | 21 包全部 OK（退出码 0）                                                       |
| 全仓验证（b7/c2） | `TEST_CACHE=0 pnpm run check && TEST_CACHE=0 pnpm run build && TEST_CACHE=0 pnpm run test && pnpm run check:docs`  | 退出码 0；21 包 OK；3486 用例 pass / 0 fail；`check:docs` 0 错 0 警            |
| b6 验收           | `pnpm -C c-parse run check && pnpm -C c-parse test && pnpm -C auto-approve run check && pnpm -C auto-approve test` | 退出码 0；`c-parse` 95 / `auto-approve` 278 用例全过                           |
| 安装脚本守成      | `sh scripts/test-install.sh`                                                                                       | 退出码 0；含「canonical_pkgs 与仓库包目录一致且为 21 个包」                    |
| 真宿主 e2e        | `pnpm run test:e2e`                                                                                                | 4/4 pass（468 s；审批真放行）；依赖真宿主与本机模型网关                        |
| 文档检查          | `pnpm run check:docs`                                                                                              | 0 错 0 警（严格模式 `pnpm run check:docs:strict`）                             |

说明：上表数字为一期实现与验收时（2026-12-24）的实测基线，详见追踪文档「测试与证据」；后续变更以最新输出为准。全仓命令默认按包哈希缓存跳过未变包，强制全跑用 `TEST_CACHE=0`。

## 5. 与追踪文档的分工

1. 追踪文档 [`docs/archived/2026-12-24-auto-approve.md`](../docs/archived/2026-12-24-auto-approve.md)：调研、6 项决策的论证与裁定、规划定稿、实现记录、偏差、测试与证据、收尾；是口径唯一来源。已完成关闭并归档为 `docs/archived/2026-12-24-auto-approve.md`。
2. 本文件（`PLAN.md`）：实施侧的阶段划分、一期完成台账、二期计划清单、关键验收命令；不重复决策论证与实现过程。
3. [`TASKS.md`](TASKS.md)：节点与子节点状态、验收命令与证据索引；节点状态以 c-flow 为准，由主代理在节点推进后更新。
4. [`DESIGN.md`](DESIGN.md)：机制口径与已知限制；[`README.md`](README.md)：使用者视角的接口、配置与用法。
5. 变更顺序：实现期只写追踪文档；收束（b5 / b6 / b7）时把结论回写到包文档；本文件即一期与 b6 收束回写产物，后续变更同步更新。
