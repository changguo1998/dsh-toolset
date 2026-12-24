# 承接 term-check：助手回复术语检查（并入 c-guide）（接取条目：`docs/BACKLOG.md`「承接 term-check：助手回复术语检查」）

状态：已关闭　　开启：2026-12-23　　关闭：2026-12-24
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 承接 `term-check`（按决策 1c 并入 c-guide）：扫描助手回复正文，命中 `docs/GLOSSARY.md` 禁止术语旧称时注入更正提示（只报不改；豁免口径与 `dev/standard` 一致）。
2. 判据、豁免、每回合每词首次、每会话一次去重、`maxHits` 截断与静态术语表段按旧代默认沿用。
3. 本文件写到任务列表（规划）部分，不实现代码，等用户指令。

## 调研 （来源：旧代 README / 源码 / 既有文档）

1. 旧代能力（`git 724af742^:term-check/README.md`）：扫描整回合助手正文，命中 `docs/GLOSSARY.md`「禁止术语」表的旧称即报；每回合每词只报首次出现；豁免与 `dev/standard` 一致（条件型术语整行跳过、含豁免标记行跳过、已知误配跳过、代码块照判）；超 `maxHits` 截断；同提醒每会话一次（`dedupeInRecord: 1`）；只报不改；注入方式为 `followup` 新回合，让模型重发修正后的回复；术语表经 `ctx.systemPrompt.section` 静态注入（`term-check/glossary`，order 4200）。
2. 术语表来源：旧代用构建期快照 `src/glossary.generated.ts`（`gen:glossary` 复用 `dev/standard/rules.mjs` 的 `loadGlossary`，`check:glossary` 校验漂移）。现行 `dev/standard/rules.mjs` 已导出 `loadGlossary`（150 行）、`isTermFalsePositive`（128 行）、`isExemptLine`（182 行）、`isTermExemptFile`（135 行）与 `CONDITIONAL_TERMS` / `INTERFACE_NAMES`；`docs/GLOSSARY.md:46-71` 为禁止术语表（21 行）。
3. 新代现状：无 `rule-engine`（`docs/host/HOST-PACKAGES.md:1122` 列旧代遗留名，非官方服务）；现有注入框架为 c-guide（`c-guide/README.md`）：`register(rule)` 仅接受静态 `match` 文本 + 静态 `text`，`nodes` 含 `assistant-text`，`delivery` 支持 `followup` / `steer` / `retain`，无动态正文或程序化投递接口。
4. 注入通道现状：c-guide 与 c-push 均经 `ctx.get("agents").get(sessionId)` 调 `followup` 投结构化 user 消息（`c-guide/README.md`「投递与去重」节；`c-push/README.md` 口径 7）；c-push 的 `register(judge)` 可动态生成正文，但回合末判定在 `state.mode !== "automatic"` 时直接返回 `paused`（`c-push/src/cycle.ts:74,100-101`），重启默认 `paused`，普通对话不触发。
5. 宿主 `systemPrompt` 服务已挂载（`docs/host/HOST-PACKAGES.md:754,1060`），支持 `section` / `context` / `variable` / `tools` / `assemble`，可承接静态术语表段。
6. 1c 落实补充：无新增包，本仓仍为 20 包，安装脚本、`test-parallel.sh` / `test-install.sh` 计数、profile 资产与 `dev/standard` 计数规则均不改；c-cascade 事件表已含 `turn/end`（notify，宿主实参 `(session, event)`）与 `assistant/message`（`c-cascade/README.md:23-32`）；c-guide 现有 `NODE_EVENTS` 只映射 `user-message` / `assistant-text` / `tool-call` / `tool-result` / `boundary`（`c-guide/src/subscribe.ts:15-24`），术语检查需新增独立 `turn/end` 订阅；c-guide 的 `Deliverer` 已实现 followup / steer 投递与「延后一拍」防重入（`c-guide/src/deliver.ts:1-80`），可复用为术语更正注入通道；服务面仅 `register` / `list`（`c-guide/src/index.ts:49-93`），配置解析与 `ResolvedGuideConfig` 在 `c-guide/src/types.ts:108-120`。

## 决策 （决策项编号沿用 2026-12-23 合表；用户选定 1c、2a、3a；备选保留如下）

| 编号 | 问题描述                                       | 备选方案                                                                                                                                                                                                          | 推荐方案和理由                                                                                                                                                                                                |
| ---- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | term-check 的包形态                            | a 各自新增独立包（`term-check`、`symbol-normalizer`，20 → 22 包）；b 合并为一个回复规则包（20 → 21 包，共用检查、注入与静态段）；c 并入现有包（term-check 入 c-guide、symbol-normalizer 入 TUI）                  | 选定 c（term-check 入 c-guide）：不新增包、不改 20 包计数与安装脚本；复用 c-guide 现有投递与配置体系。原推荐 a 的代价是包计数与安装脚本同步；b 需新包名与合并配置设计。                                       |
| 2    | 回合末模型反馈的注入通道（新代无 rule-engine） | a 订阅 `turn/end`，命中时经 `agents.get(sessionId).followup(结构化 user 消息)` 注入（参考 c-guide / c-push 的构造）；b 扩展 c-guide 增加动态投递接口；c 经 `c-push.register(judge)`；d 不注入模型反馈，仅静态提示 | 选定 a：c-guide 的 `Deliverer` 已具备 followup 投递与延后一拍能力，可直接复用；`c-push` 在非自动推进（缺省 `paused`）时直接返回、不跑判定（`c-push/src/cycle.ts:74`），不通用；b 需新增 API；d 无法即时纠正。 |
| 3    | 静态系统提示词段（术语表）                     | a 照旧代，经宿主 `ctx.systemPrompt.section` 注册静态段（`term-check/glossary`，order 4200，`interpolate: false`）；b 不注入静态段，只做回合末检查；c 改走 c-guide 首回合一次性提示                                | 选定 a：宿主 `systemPrompt` 已挂载；模型开局即知规则，减少反复触发；术语表约 21 行，token 可控；b 模型易反复犯规；c 一次性提示会随压缩或回合丢失。                                                            |

已定决策项（用户 2026-12-23 选定）：1c（term-check 并入 c-guide）、2a（订阅 `turn/end` 后经 `agents.followup` 注入）、3a（`ctx.systemPrompt.section` 静态段）。另按 1c 派生的归属：c-guide 内新增 `termCheck` 配置段（旧代键，缺省启用，固定 followup）、独立术语检查代码、术语表快照 `c-guide/src/glossary.generated.ts`、静态段 `term-check/glossary` order 4200；不改 c-guide 既有 `rules` 规则语义。其余口径按旧代默认沿用：豁免、每回合每词首次、`maxHits`、每会话一次去重。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务列表

| 编号 | 任务                   | 做法                                                                                                                                                                                                                                                                     | 涉及文件                                                                                                   | 验收                                                                |
| ---- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 1    | 登记与本文档（已完成） | 条目置〔进行中〕；按「一个条目对应一份文档」建本文件，写到任务列表部分；决策 1c / 2a / 3a 回填                                                                                                                                                                           | 本文件、`docs/BACKLOG.md`                                                                                  | 条目状态正确；`pnpm run check:docs` 通过                            |
| 2    | 术语表快照             | 复用 `dev/standard/rules.mjs` 的 `loadGlossary` 生成 `c-guide/src/glossary.generated.ts`；`c-guide/package.json` 加 `gen:glossary` / `check:glossary`；快照与 `docs/GLOSSARY.md` 一致性用例                                                                              | `c-guide/src/glossary.generated.ts`、`c-guide/package.json`、`c-guide/tests/glossary.test.ts`              | `pnpm -C c-guide run check:glossary` 与单测通过                     |
| 3    | c-guide 术语检查判定   | 配置新增 `termCheck` 段（`enabled` / `dedupeInRecord` / `maxHits`，缺省启用、固定 followup，非法值回退告警）；订阅 `turn/end` 累积整回合助手正文；按旧代判据扫描（条件型术语整行跳过、豁免标记行、已知误配、代码块照判、每回合每词首次、`maxHits` 截断）；每会话一次去重 | `c-guide/src/index.ts`、`c-guide/src/types.ts`、`c-guide/src/faces.ts`、新文件 `c-guide/src/term-check.ts` | 单测覆盖判据、豁免、每回合每词首次、每会话一次、配置缺省与非法值    |
| 4    | 注入通道与静态段       | 命中经 c-guide `Deliverer`（延后一拍）followup 注入（结构化 user 消息，`source.kind` 标明术语检查）；经 `ctx.systemPrompt.section` 注册术语表静态段（`term-check/glossary`，order 4200，`interpolate: false`）；不改既有 `rules` 判定与投递                              | `c-guide/src/index.ts`、`c-guide/src/term-check.ts`                                                        | 注入延后一拍、无重入；静态段注册与注销正确；既有 c-guide 用例不退化 |
| 5    | 测试                   | 补 `c-guide/tests/term-check.test.ts`（判据、豁免、去重、注入、静态段、配置）并跑既有测试                                                                                                                                                                                | `c-guide/tests/*`                                                                                          | `pnpm -C c-guide run test` 通过                                     |
| 6    | 文档回写               | 更新 `c-guide/README.md`（定位、配置、判据、注入与静态段、边界）；按需同步 `docs/PACKAGES.md`、`docs/ROADMAP.md` 中 term-check 未承接表述                                                                                                                                | `c-guide/README.md`、`docs/PACKAGES.md`、`docs/ROADMAP.md`                                                 | `pnpm run check:docs` 通过；现行文档无“term-check 未承接”           |
| 7    | 验证与收尾             | `pnpm run check` / `build` / `test`、`check:docs`、`format`、`git diff --check`；用户批准后同步真实 profile、重启并真机验收（回帖写旧称触发术语更正）；关闭时清理条目、归档本文件、补完成索引；按检查点询问提交                                                          | 本文件与清单                                                                                               | 机械检查与真机验收通过                                              |

### 计划改动文件清单

1. `docs/BACKLOG.md`
2. `docs/implementation/2026-12-23-c-guide-term-check.md`（本文件，关闭后移入 `docs/archived/`）
3. `c-guide/src/index.ts`、`c-guide/src/faces.ts`、`c-guide/src/types.ts`、新文件 `c-guide/src/term-check.ts`、`c-guide/src/glossary.generated.ts`、`c-guide/scripts/gen-glossary.mjs`
4. `c-guide/package.json`
5. `c-guide/tests/*`（新增 term-check 用例与快照一致性用例）
6. `c-guide/README.md`、`docs/PACKAGES.md`（如需）、`docs/ROADMAP.md`（如需）
7. 收尾时：`docs/archived/2026-12-23-c-guide-term-check.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`

### 明确不做

1. 不新增包、不改 20 包计数 / 安装脚本 / profile 资产（决策 1c）。
2. 不改 c-guide 既有 `rules` 规则语义（术语检查作为独立配置段与判定代码）；不改 c-push 现有语义；不改 c-file 与 TUI（另外两条目各有自己的追踪文档）。
3. 不重写回复正文、不阻断回合（只报不改）。
4. 不改真实 `~/.dsh/profiles/fff` / `fff-test`（须用户批准后同步）；不提交、不推送（按检查点询问）。
5. 本次不实现代码，等用户指令。

## 实现记录

1. 2026-12-23：开工登记并建本追踪文档（状态：规划）；按用户指示从合并追踪文档拆出，写到任务列表部分；未改代码、未同步 profile。
2. `root2/a2/b1/c1`：新增 `c-guide/scripts/gen-glossary.mjs`（复用 `dev/standard/rules.mjs` 的 `loadGlossary`，支持 `--check` / `--root`，产物标记 `/* prettier-ignore */ [`）；`c-guide/package.json` 增 `gen:glossary` / `check:glossary`；生成 `c-guide/src/glossary.generated.ts`（21 行）。
3. `root2/a2/b1/c2`：新增 `c-guide/tests/glossary.test.ts`（5 例：快照一致、GLOSSARY 漂移反向验证、豁免标记与已知误配同口径、行数一致、条件型与界面名称标记）。
4. 2026-12-24：首次分解误把 24 个细项平铺为 `a2` 直接子节点（`c_flow_decompose` 只建一层子节点）；经用户 `/flow rollback root2/a2` 回退后，按任务列表重新逐层分解为 `b1`–`b6`（`b1` 再拆 `c1` / `c2`）；已生成文件保留并重新验收。

5. `root2/a2/b2/c1`：`types.ts` 增 `TermCheckConfig` / `ResolvedTermCheckConfig`、`DEFAULT_TERM_DEDUPE_IN_RECORD`（1）/ `DEFAULT_TERM_MAX_HITS`（8）与 `resolveTermCheckConfig`（enabled / dedupeInRecord / maxHits，非法值回退缺省并告警）；`resolveConfig` 接受告警出口；`index.ts` 导出新类型与常量并把告警出口传入（按消息去重）。
6. `root2/a2/b2/c2`：新增 `term-check.ts` 判定与文案（`checkTerms` / `renderFeedback` / `TERM_FEEDBACK_SUMMARY` / `EXEMPT_MARKERS` / `FALSE_POSITIVES` / `FALLBACK_SUGGESTION`；条件型术语行跳过、豁免标记行、已知误配、每回合每词首次、`maxHits` 截断与 `total`、代码块照判）。
7. `root2/a2/b2/c3`：`term-check.ts` 增 `TermChecker`（按会话累积 `assistant/message` 正文、`turn/end` 结算扫描、按会话按 summary 计数 `dedupeInRecord`、0 = 不限；`onFeedback` 回调供任务 4 接投递）；`index.ts` 装配 `TermChecker` 并订阅 `assistant/message` / `turn/end`（`{ ctx }` 自动释放 + dispose 幂等清理；cCascade 缺面告警降级）；`assemble.test.ts` 3 处订阅数期望随术语检查默认订阅更新（1→3、规则摘除后 2）。

8. `root2/a2/b2/c4`：新增 `c-guide/tests/term-check.test.ts`（29 例：判据与豁免、文案、`maxHits`、配置缺省 / 透传 / 非法值回退告警、整回合正文累积、`enabled=false`、每会话去重 `1 / 2 / 0`、缺会话 id 告警、回调隔离、`dispose` 清状态、跨会话不串扰）。
9. `root2/a2/b3/c1`：`term-check.ts` 导出 `TERM_CHECK_RULE_ID`（`term-check`）；`index.ts` 建 `Deliverer`（复用 `agents` / `cMemory` / `textMaxChars` / `warn`），在 `TermChecker.onFeedback` 调 `deliverOnce({ ruleId, delivery: "followup", text, sessionId })`；`source.kind` 为 `c-guide:term-check`，保持延后一拍与异常隔离。
10. `root2/a2/b3/c2`：`term-check.ts` 增 `GLOSSARY_SECTION_NAME`（`term-check/glossary`）/ `GLOSSARY_SECTION_ORDER`（4200）/ `recommendedTerms` / `renderGlossarySection`（推荐术语 + 禁止术语稳定文本，保序去重、跳过空 / `-` / 占位）；`index.ts` 经 `readService(ctx, "systemPrompt")` 注册（`interpolate: false`）并随 dispose 注销，缺面或抛错告警一次降级；导出段常量与渲染函数。
11. `root2/a2/b3/c3`：`c-guide/tests/term-check.test.ts` 扩到 41 例（新增 12 例：followup 注入、`source.kind`、注入时机与跨会话、`dedupeInRecord` 经 `apply`、`enabled=false`、延后一拍、`maxHits` 透传、无 agent 告警、静态段注册 / 稳定文本 / 卸载注销、缺 `systemPrompt` 与注册抛错降级）。
12. `root2/a2/b4/c1`：覆盖核对六项（判据、豁免、去重、注入、静态段、配置）均已有对应用例；补缺口：`resolveTermCheckConfig` 对 `termCheck` 非对象（字符串 / 数字 / `null` / 数组）回退缺省并告警；新增 3 例（非对象回退、小数取整与字符串数字回退、`apply` 收到非法配置回退后检查照常）。`term-check.test.ts` 41 → 44 例。
13. `root2/a2/b5/c1`：更新 `c-guide/README.md`（新增「术语检查」节、`termCheck` 配置段与三项缺省、判据与豁免表、静态段与快照生成命令、降级与边界、文件划分、测试覆盖说明）；`check:docs` 通过。
14. `root2/a2/b5/c2`：`docs/PACKAGES.md` 的 `c-guide` 行补「另承接旧代 `term-check`（整回合助手回复术语检查与静态术语表段）」；核对 `docs/ROADMAP.md` 第 51 行未承接清单已只列组 5 其余规则包（`behavior-correction` / `escalation-hint` / `md-table-check`），无需改。
15. `root2/a2/b6/c1`：对全部改动文件跑 `format`（均 unchanged）；全仓 `check` / `build` / `test` / `check:docs` / `git diff --check` 全部通过（`test` 中 `c-guide` OK 140 pass / 0 fail）。
16. `root2/a2/b6/c2`：用户自行同步真实 profile 并 08:05 重启；真机验证静态术语表段注册、首次旧称命中注入 `[term-check]` followup、第二次命中按 `dedupeInRecord: 1` 不再注入（详见测试与证据第 19–20 条）。
17. `root2/a2/b6/c3`：`docs/BACKLOG.md` 移除 `承接 term-check：助手回复术语检查` 条目，其余 3 条重编号为 #1–#3，更新 §1 说明、基线与完成汇总；本文件移入 `docs/archived/`；完成索引补第 111 条。

## 偏差

1. `root2/a2/b1/c1` 新增计划外文件 `c-guide/scripts/gen-glossary.mjs`（旧代 `term-check/scripts/gen-glossary.mjs` 迁入，`gen:glossary` / `check:glossary` 需要），已补入计划改动文件清单第 3 项；未改其他计划外文件。

## 测试与证据

1. 本次改动为追踪文档拆分：新建本文件、删除旧合并文档 `2026-12-23-refs-term-symbol.md`、同步 `docs/BACKLOG.md` 两处追踪文档引用；未改代码、未同步 profile。
2. `/home/guochang/fff/scripts/format docs/BACKLOG.md docs/implementation/2026-12-23-c-file-refs-doc-anchor.md docs/implementation/2026-12-23-c-guide-term-check.md docs/implementation/2026-12-23-tui-symbol-normalizer.md` → 退出码 0。
3. `pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 719 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
4. `git diff --check` → 退出码 0，无输出。
5. `docs/implementation/` 现有 4 份文档：`2026-12-23-c-log-local-notices.md` 与本任务三份（一个条目一份）；旧合并文档已删除。
6. `root2/a2/b1/c1`：`pnpm -C c-guide run gen:glossary` → `wrote src/glossary.generated.ts (21 rows)`；`pnpm -C c-guide run check:glossary` → `ok: 快照与 GLOSSARY 一致（21 行）`；`format` 对 `c-guide/src/glossary.generated.ts`、`c-guide/scripts/gen-glossary.mjs` 退出码 0（均 unchanged）；`pnpm -C c-guide run check` 退出码 0；`pnpm run check:docs` 暂 1 错（`comment.path-missing`：注释引用的 `c-guide/tests/glossary.test.ts` 尚未创建，待 b1/c2 建后复跑）。
7. `root2/a2/b1/c2`：`format` 对 `c-guide/tests/glossary.test.ts` 退出码 0（unchanged）；`pnpm -C c-guide exec node --test tests/glossary.test.ts` → `tests 5 / pass 5 / fail 0`，退出码 0；`pnpm -C c-guide run check:glossary` → `ok: 快照与 GLOSSARY 一致（21 行）`；`pnpm -C c-guide run check` 退出码 0；`pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 723 个 .ts, 规则 0 项, 错误 0 / 警告 0`。

8. `root2/a2/b1/c1`（回退重展开后复验）：`pnpm -C c-guide run check:glossary` → `ok: 快照与 GLOSSARY 一致（21 行）`；`test -f c-guide/src/glossary.generated.ts` 退出码 0；产物未变。

9. `root2/a2/b1/c2`（回退重展开后复验）：`pnpm -C c-guide exec node --test tests/glossary.test.ts` → `tests 5 / pass 5 / fail 0`；`pnpm -C c-guide run check:glossary` → `ok: 快照与 GLOSSARY 一致（21 行）`；`pnpm run check:docs` → `✓ 96 篇 / 723 个 .ts, 0 错 0 警`。

10. `root2/a2/b2` 判定段：`format` 对 `c-guide/src/types.ts`、`index.ts`、`term-check.ts`、`tests/assemble.test.ts` 退出码 0；`pnpm -C c-guide run check` 退出码 0；`pnpm -C c-guide run test` → `tests 96 / pass 96 / fail 0`（含 glossary 5 例与既有 91 例；先因术语检查默认多出 2 个订阅导致 3 个装配用例失败，更新订阅数期望后全过）；`pnpm run check:docs` → 96 篇 / 724 个 .ts，0 错 0 警。

11. `root2/a2/b2/c4`：`format` 对 `c-guide/tests/term-check.test.ts` 退出码 0；`pnpm -C c-guide exec node --test tests/term-check.test.ts` → `tests 29 / pass 29 / fail 0`；`pnpm -C c-guide run check` 退出码 0；`pnpm -C c-guide run test` → `tests 125 / pass 125 / fail 0`；`pnpm run check:docs` → `✓ 96 篇现行 Markdown / 725 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
12. `root2/a2/b3/c1`–`c3`：`format` 对 `c-guide/src/term-check.ts`、`index.ts`、`tests/term-check.test.ts` 退出码 0；`pnpm -C c-guide run check` 退出码 0；`pnpm -C c-guide exec node --test tests/term-check.test.ts` → `tests 41 / pass 41 / fail 0`；`pnpm -C c-guide run test` → `tests 137 / pass 137 / fail 0`；`pnpm run check:docs` → `✓ 96 篇现行 Markdown / 725 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`grep -q 'term-check/glossary' c-guide/src/term-check.ts` 退出码 0。

13. `root2/a2/b3/c4`：`c-guide/tests/` 共 13 个用例文件（既有 11 个 + `glossary.test.ts` + `term-check.test.ts`）；`pnpm -C c-guide run test` → `tests 137 / pass 137 / fail 0`，既有用例无退化。
14. `root2/a2/b4/c1`：`format` 对 `c-guide/src/types.ts`、`tests/term-check.test.ts` 退出码 0；`pnpm -C c-guide exec node --test tests/term-check.test.ts` → `tests 44 / pass 44 / fail 0`；`pnpm -C c-guide run test` → `tests 140 / pass 140 / fail 0`；`pnpm -C c-guide run check` 与 `pnpm run check:docs`（96 篇 / 725 个 `.ts`）通过。

15. `root2/a2/b4/c2`：`pnpm -C c-guide run test` → `tests 140 / pass 140 / fail 0`（`term-check.test.ts` 44 例 + `glossary.test.ts` 5 例 + 既有 91 例）。
16. `root2/a2/b5/c1`：`format` 对 `c-guide/README.md` 退出码 0；`pnpm run check:docs` → `✓ 96 篇现行 Markdown / 725 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`grep -q 'termCheck' c-guide/README.md` 退出码 0。
17. `root2/a2/b5/c2`：`format` 对 `docs/PACKAGES.md` 退出码 0；`pnpm run check:docs` → `✓ 96 篇现行 Markdown / 725 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`grep -q '术语检查' docs/PACKAGES.md` 退出码 0；`! grep -q 'term-check 未承接' docs/PACKAGES.md docs/ROADMAP.md c-guide/README.md` 退出码 0。
18. `root2/a2/b6/c1`：`format` 对 12 个改动文件退出码 0（均 unchanged）；`pnpm run check`、`pnpm run build`、`pnpm run test`（`c-guide` OK `pass 140 / fail 0`，其余包缓存或 OK）、`pnpm run check:docs`（`96 篇现行 Markdown / 725 个 .ts, 规则 0 项, 错误 0 / 警告 0`）、`git diff --check` 全部退出码 0。

19. `root2/a2/b6/c2` 真机实测（第一次注入，2026-12-24 08:05 重启后）：用户自行同步 `~/.dsh/profiles/fff` / `fff-test` 并重启；`fff` 的 `c-guide` 快照 08:04 更新（含 `term-check.js` 与 `glossary.generated.js`），`fff-test` 的 `c-guide` 为指向仓库的 link。静态术语表段在真机生效：本回合请求上下文出现 `[术语表] 本仓口径（静态术语表；回复与文档按此写）` 与推荐 / 禁止术语两段；`c_log({source:"runtime"})` 返回 `ok: true, count: 0`（无 `c-guide` 注册告警）。回复第 3 行含一处旧称后，回合末收到 followup 注入：`[term-check] 上一条回复正文里出现了「禁止术语」表里的旧称（本提示只针对回复正文，与仓库文件无关）：- 第 3 行：「过程记录」→ 用「追踪文档」…`（行号、旧称与应当使用均与原回复一致）。
20. `root2/a2/b6/c2` 真机验收（2026-12-24）：用户自行同步 `fff` / `fff-test` 并 08:05 重启；重启后 `c_log({source:"runtime"})` 持续 `count: 0`（无 `c-guide` 注册告警），请求上下文含 `[术语表]` 静态段；第一次触发（回复含旧称）收到一次 `[term-check]` followup 注入；第二次触发（回复末行含「决策点」）后未再收到 `[term-check]` 注入（同会话 `dedupeInRecord: 1` 生效），且 `c_log({source:"runtime"})` 仍 `count: 0`；真机验收通过。
21. `root2/a2/b6/c3`：`docs/BACKLOG.md` 清理后余 3 条（#1 symbol-normalizer、#2 c_file_refs doc-anchor、#3 auto-approve），`grep -c '承接 term-check：助手回复术语检查' docs/BACKLOG.md` → 0；完成索引补第 111 条；本文件移入 `docs/archived/2026-12-23-c-guide-term-check.md`；c3 验收命令三条件均满足，`pnpm run check:docs` → `✓ 96 篇现行 Markdown / 725 个 .ts, 规则 0 项, 错误 0 / 警告 0`。

## 收尾

1. `docs/BACKLOG.md`：移除 `承接 term-check：助手回复术语检查` 条目；其余 3 条按当前顺序重新编号为 #1–#3（symbol-normalizer / c_file_refs doc-anchor / auto-approve）；§1 说明、基线与完成汇总更新为「已完成并清理」，并指向完成索引第 111 条。
2. 本文件移入 `docs/archived/2026-12-23-c-guide-term-check.md`；`docs/implementation/` 保留其余进行中追踪文档。
3. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 新增第 111 条。
4. 残留：无计划外改动；`docs/ROADMAP.md` 无须改（未承接清单已不含 `term-check`）；真实 `fff` / `fff-test` 已由用户同步并重启，无临时物残留。
5. 提交检查点（2026-12-24）：按流程询问「现在提交？」，用户选择「是：现在提交」；已提交 `feat(c-guide): 承接 term-check 助手回复术语检查`（含 `c-guide` 代码 / 测试 / 脚本 / 快照 / README、`docs/PACKAGES.md`、`docs/BACKLOG.md` 整理、本归档文件、完成索引第 111 条；未 push）。
