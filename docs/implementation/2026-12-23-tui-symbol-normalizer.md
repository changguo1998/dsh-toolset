# 承接 symbol-normalizer：符号规范与 `/symbol-unify` 生效（并入 TUI）（接取条目：`docs/BACKLOG.md`「承接 symbol-normalizer：符号规范与 `/symbol-unify` 生效」）

状态：规划　　开启：2026-12-23　　关闭：-
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 承接 `symbol-normalizer`（按决策 1c 并入 TUI）：按符号规范做展示层归一、会话开局指南与回合审查；`/symbol-unify` 开关实际生效。
2. 展示层归一、回合审查、指南段、冷却与配置按旧代默认沿用；`symbolNormalizer` 服务面保留（`normalize` / `onReview` / `status`）。
3. 本文件写到任务列表（规划）部分，不实现代码，等用户指令。

## 调研 （来源：旧代 README / 源码 / 既有文档）

1. 旧代能力（`git 724af742^:symbol-normalizer/README.md`）：服务面 `symbolNormalizer` 提供 `normalize(text)`（别名表与 `dev/standard/rules.mjs:6,49` 的 `SYMBOLS` / `VARIANTS` 同源）、`onReview(listener)`、`status()`；回合审查（豁免代码段、逐符号冷却 10 分钟 / 3 run 按会话进程内记账、一行 notice 给展示层 + 合并一条模型反馈、`warnModel` 控制）；开局指南经 `ctx.systemPrompt.section`（`symbol-normalizer/guide`，order 4000，`injectGuide`）；配置含 `recommended` / `aliases` / `warnModel` / `injectGuide` / `cooldownMs` / `cooldownRuns`；TUI 在 `/symbol-unify` 开启时对每个流式段调用 `normalize`。
2. TUI 现状：已有 `SymbolNormalizerLike` 服务面类型（`TUI/src/app/adapter/types/memory.ts:86-99`：`normalize(text)` 与 `onReview(listener)`）；`/symbol-unify` 仅改本地开关并提示“未挂载 symbol-normalizer 服务，输出原文透传”（`TUI/src/app/runtime/local-commands.ts:471-497`），`symbolNormalizerAvailable()` 查服务挂载（`TUI/src/app/controller/panels.ts:259-260`）；渲染管线已有 `normalize` 选项（`TUI/src/app/layout/pipeline/route.ts:31`、`frame.ts:37,212-214`、`structure.ts:76`），但 App 未传参；TUI 未订阅 `onReview`（仅类型定义）。
3. 符号表：`dev/standard/rules.mjs:6,49` 的 `SYMBOLS` / `VARIANTS` 与 `AGENTS.md` 的 39 符号规范及变体映射同源，可作为内置表或构建期快照。
4. 宿主 `systemPrompt` 已挂载（`docs/host/HOST-PACKAGES.md:754,1060`），可承接指南段；旧代依赖的 `rule-engine` 在新代未承接。
5. 1c 落实补充：无新增包，本仓仍为 20 包，安装脚本、`test-parallel.sh` / `test-install.sh` 计数、profile 资产与 `dev/standard` 计数规则均不改；TUI 已 `inject = ["agents", "cmdlineArgs", "sessionTitle", "llm"]`（`TUI/src/main.ts:68`）；`agents` 消费类型目前只有 create / resume / createFromData（`TUI/src/app/adapter/host-agents.ts`），缺 `get(sessionId)` 与 `agent.followup` 结构面，需补；TUI 已处理 `assistant/message` 与 `turn/end`（`TUI/src/app/adapter/host-events.ts:706,888`）并有 `assistantMessageText`（`:237`），可累积整回合助手正文；TUI 当前无 `provide` 服务先例，需按 cordis 约定提供 `symbolNormalizer`（`export const provide` 或装配期 `ctx.provide`）；配置来源为 profile patch > 包内 `tui.config.json` > 内置默认（`TUI/src/main.ts:274`），`TuiConfig` 归一在 `TUI/src/app/config.ts:79,210`。

## 决策 （决策项编号沿用 2026-12-23 合表；用户选定 1c、2a、3a、7a；备选保留如下）

| 编号 | 问题描述                                                    | 备选方案                                                                                                                                                                                                                            | 推荐方案和理由                                                                                                                                                                                                                               |
| ---- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | symbol-normalizer 的包形态                                  | a 各自新增独立包（`term-check`、`symbol-normalizer`，20 → 22 包）；b 合并为一个回复规则包（20 → 21 包，共用检查、注入与静态段）；c 并入现有包（term-check 入 c-guide、symbol-normalizer 入 TUI）                                    | 选定 c（symbol-normalizer 入 TUI）：不新增包、不改 20 包计数与安装脚本；TUI 已预留 `SymbolNormalizerLike` 与 `normalize` 选项，接线改动小。原推荐 a 的代价是包计数与安装脚本同步；b 需新包名与合并配置设计。                                 |
| 2    | 回合末模型反馈的注入通道（新代无 rule-engine）              | a 订阅 `turn/end`，命中时经 `agents.get(sessionId).followup(结构化 user 消息)` 注入（参考 c-guide / c-push 的构造）；b 扩展 c-guide 增加动态投递接口；c 经 `c-push.register(judge)`；d 不注入模型反馈，仅静态提示                   | 选定 a：TUI 已 `inject` 含 `agents`，补 `get` 与 `followup` 结构面即可；`c-push` 在非自动推进（缺省 `paused`）时直接返回、不跑判定（`c-push/src/cycle.ts:74`），不通用；b 需改共享包；d 无法即时纠正。                                       |
| 3    | 静态系统提示词段（符号规范指南）                            | a 照旧代，经宿主 `ctx.systemPrompt.section` 注册静态段（`symbol-normalizer/guide`，order 4000，`interpolate: false`）；b 不注入静态段，只做回合末审查；c 指南改走 c-guide 首回合一次性提示                                          | 选定 a：宿主 `systemPrompt` 已挂载；模型开局即知规范，减少反复触发；指南按配置生成，token 可控；b 模型易反复犯规；c 一次性提示会随压缩或回合丢失。                                                                                           |
| 7    | symbol-normalizer 在 TUI 的接线范围（展示层归一与审查提示） | a 服务面 `normalize` + `onReview`；TUI 在 `/symbol-unify` 为 on 且服务可用时把 `normalize` 传入渲染管线（正文文本），off 或服务缺失原文透传；TUI 订阅 `onReview` 并写提示；b 只接归一、不接审查提示；c 不接展示层归一、只在包内审查 | 选定 a：TUI 已预留 `SymbolNormalizerLike` 类型与管线 `normalize` 选项（`route.ts:31`、`frame.ts:37`），接线改动小，`/symbol-unify` 实际生效。b 少一处接线但模型审查结果无人可见；c 则 `/symbol-unify` 仍原样透传，未达成条目“开关实际生效”。 |

已定决策项（用户 2026-12-23 选定）：1c（symbol-normalizer 并入 TUI）、2a（订阅 `turn/end` 后经 `agents.followup` 注入）、3a（`ctx.systemPrompt.section` 静态段）、7a（服务面 `normalize` + `onReview`，TUI 接线并订阅审查提示）。另按 1c 派生的归属：TUI 内新增 `symbolNormalizer` 配置段（旧代键）、符号规范代码与 `symbolNormalizer` 服务（`normalize` / `onReview` / `status`，TUI 内部直接调用并对外提供），静态段 `symbol-normalizer/guide` order 4000，`/symbol-unify` 本地开关沿用。其余口径按旧代默认沿用：符号表与变体映射、代码段审查豁免、冷却、`warnModel` / `injectGuide` 等配置键、`/symbol-unify` 开关语义。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务列表

| 编号 | 任务                   | 做法                                                                                                                                                                                                                                                                                            | 涉及文件                                                                                                                                                                    | 验收                                                        |
| ---- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| 1    | 登记与本文档（已完成） | 条目置〔进行中〕；按「一个条目对应一份文档」建本文件，写到任务列表部分；决策 1c / 2a / 3a / 7a 回填                                                                                                                                                                                             | 本文件、`docs/BACKLOG.md`                                                                                                                                                   | 条目状态正确；`pnpm run check:docs` 通过                    |
| 2    | 符号表与配置           | TUI 内新增符号规范代码：推荐符号表与变体映射（与 `dev/standard/rules.mjs` 同源）、`normalize(text)`；配置新增 `symbolNormalizer` 段（`recommended` / `aliases` / `warnModel` / `injectGuide` / `cooldownMs` / `cooldownRuns`，非法值回退告警）                                                  | 新文件 `TUI/src/app/symbol-normalizer.ts`、`TUI/src/app/config.ts`                                                                                                          | 归一函数单测通过（别名替换、无替代符号记入、配置合并）      |
| 3    | 服务面与展示层接线     | TUI 提供 `symbolNormalizer` 服务（`normalize` / `onReview` / `status`）；`/symbol-unify` on 且服务可用时把 `normalize` 传入渲染管线（正文文本），off 或缺失原文透传；`onReview` 写入提示；`/symbol-unify` 文案改为实际生效                                                                      | `TUI/src/main.ts`、`TUI/src/app/index.ts`、`TUI/src/app/layout/pipeline/frame.ts` / `route.ts`、`TUI/src/app/runtime/local-commands.ts`、`TUI/src/app/controller/panels.ts` | on/off 展示不同；服务面可读；`/symbol-unify` 提示与实际一致 |
| 4    | 指南段、审查与注入     | 经 `ctx.systemPrompt.section` 注册指南段（`symbol-normalizer/guide`，order 4000，`interpolate: false`）；订阅 `turn/end` 取整回合助手正文审查（豁免代码段、逐符号冷却、合并反馈、`warnModel` 控制）；经 `agents.get(sessionId).followup` 注入（延后一拍）；补 `agents.get` 与 `followup` 结构面 | `TUI/src/main.ts`、`TUI/src/app/index.ts`、`TUI/src/app/symbol-normalizer.ts`、`TUI/src/app/adapter/host-agents.ts`                                                         | 审查命中、冷却、注入与静态段用例通过                        |
| 5    | 测试                   | 新增 TUI 用例覆盖归一、配置、指南段、审查 / 冷却 / 注入、`/symbol-unify` on/off 与渲染管线接线                                                                                                                                                                                                  | `TUI/tests/*`                                                                                                                                                               | `pnpm -C TUI run test` 通过                                 |
| 6    | 文档回写               | 更新 `TUI/README.md`、`TUI/docs/DESIGN.md`、`TUI/docs/SPEC.md` 中 `/symbol-unify` 与符号规范表述；按需同步 `docs/PACKAGES.md`、`docs/ROADMAP.md`                                                                                                                                                | `TUI/README.md`、`TUI/docs/DESIGN.md`、`TUI/docs/SPEC.md`、`docs/PACKAGES.md`、`docs/ROADMAP.md`                                                                            | `pnpm run check:docs` 通过；现行文档无“待实现 / 未承接”     |
| 7    | 验证与收尾             | `pnpm run check` / `build` / `test`、`check:docs`、`format`、`git diff --check`；用户批准后同步真实 profile、重启并真机验收（`/symbol-unify` 归一与违规符号审查）；关闭时清理条目、归档本文件、补完成索引；按检查点询问提交                                                                     | 本文件与清单                                                                                                                                                                | 机械检查与真机验收通过                                      |

### 计划改动文件清单

1. `docs/BACKLOG.md`
2. `docs/implementation/2026-12-23-tui-symbol-normalizer.md`（本文件，关闭后移入 `docs/archived/`）
3. `TUI/src/main.ts`、`TUI/src/app/config.ts`、`TUI/src/app/index.ts`、新文件 `TUI/src/app/symbol-normalizer.ts`、`TUI/src/app/adapter/host-agents.ts`
4. `TUI/src/app/layout/pipeline/frame.ts`、`TUI/src/app/layout/pipeline/route.ts`、`TUI/src/app/runtime/local-commands.ts`、`TUI/src/app/controller/panels.ts`
5. `TUI/tests/*`
6. `TUI/README.md`、`TUI/docs/DESIGN.md`、`TUI/docs/SPEC.md`、`docs/PACKAGES.md`（如需）、`docs/ROADMAP.md`（如需）
7. 收尾时：`docs/archived/2026-12-23-tui-symbol-normalizer.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`

### 明确不做

1. 不新增包、不改 20 包计数 / 安装脚本 / profile 资产（决策 1c）。
2. 不改 c-guide、c-push 现有语义；不改 c-file（另外两条目各有自己的追踪文档）。
3. 不重写回复正文、不阻断回合（展示层归一除外）；标点与间距只做指南引导，不做替换与审查（按旧代口径）。
4. 不改真实 `~/.dsh/profiles/fff` / `fff-test`（须用户批准后同步）；不提交、不推送（按检查点询问）。
5. 本次不实现代码，等用户指令。

## 实现记录

1. 2026-12-23：开工登记并建本追踪文档（状态：规划）；按用户指示从合并追踪文档拆出，写到任务列表部分；未改代码、未同步 profile。

## 偏差

无。

## 测试与证据

1. 本次改动为追踪文档拆分：新建本文件、删除旧合并文档 `2026-12-23-refs-term-symbol.md`、同步 `docs/BACKLOG.md` 两处追踪文档引用；未改代码、未同步 profile。
2. `/home/guochang/fff/scripts/format docs/BACKLOG.md docs/implementation/2026-12-23-c-file-refs-doc-anchor.md docs/implementation/2026-12-23-c-guide-term-check.md docs/implementation/2026-12-23-tui-symbol-normalizer.md` → 退出码 0。
3. `pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 719 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
4. `git diff --check` → 退出码 0，无输出。
5. `docs/implementation/` 现有 4 份文档：`2026-12-23-c-log-local-notices.md` 与本任务三份（一个条目一份）；旧合并文档已删除。

## 收尾

未开始（任务未关闭）：条目未移除、追踪文档未归档、完成索引未补记。
