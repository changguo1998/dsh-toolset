# 承接 term-check：助手回复术语检查（并入 c-guide）（接取条目：`docs/BACKLOG.md`「承接 term-check：助手回复术语检查」）

状态：规划　　开启：2026-12-23　　关闭：-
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
3. `c-guide/src/index.ts`、`c-guide/src/faces.ts`、`c-guide/src/types.ts`、新文件 `c-guide/src/term-check.ts`、`c-guide/src/glossary.generated.ts`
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
