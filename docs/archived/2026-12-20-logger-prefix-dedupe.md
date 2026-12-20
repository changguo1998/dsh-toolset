# 告警消息前缀去重（接取条目：`docs/BACKLOG.md`「告警：9 包消息前缀在宿主 logger 下重复或缺失」）

状态：关闭　　开启：2026-12-20　　关闭：2026-12-20
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 9 个走宿主 logger 的包（c-boundary、c-constrain、c-tool、c-run、TUI、c-channel、c-group、c-sync、c-spawn）在宿主 logger 与 stderr 回落两条路径上的告警输出都只保留一个 `[包名]` 前缀（TUI scope 为 `tui`）。
2. 仅去掉重复或缺漏的 `[包名]`；其余文案、`warn:` / `info:` 字样与行格式保持原样。
3. 补齐测试替身与断言，使假 logger 按真宿主形态带 `[scope] ` 前缀，锁死单前缀输出；回写验证记录。

## 调研 （来源：本仓源码、2026-12-20 隔离真宿主复核记录、Cordis 4.2.1 `LoggerService` 实现）

1. 宿主 Cordis `LoggerService`（`node_modules/.pnpm/@deepseek-ai+cordis@4.2.1.../lib/index.js:1653-1715`）的 `ctx.logger(scope)` 返回具名 `Logger`，日志记录含 `name`（scope）与 `args`；2026-12-20 隔离真宿主复核按 `[name] args` 渲染，记录到 `[c-run] [c-run] warn: ...`、`[c-constrain] [c-constrain] ...`、`[c-tool] [c-tool] ...`、`[c-boundary] [c-boundary] ...`。
2. 9 包重复或缺失分为三类：
   - 出口自加前缀型：`c-boundary/src/index.ts:144`、`c-constrain/src/index.ts:153`、`c-tool/src/diagnostics.ts:133`、`TUI/src/app/runtime/context.ts:90` 在送宿主 logger 前自加 `[包名] `，而消息文案本身不含前缀；宿主 logger 再加 scope → 双前缀；stderr 回落分支自带 `[包名] warn: `，为单前缀。
   - 消息自带前缀型：`c-run` 的消息文案带 `[c-run] warn: `，`c-run/src/faces.ts:77` 的 stderr 回落又加 `[c-run] `，宿主分支透传后宿主再加 scope → 宿主与 stderr 均双前缀；`c-channel` / `c-group` / `c-sync` 的消息文案带 `[包名] warn: `（`c-channel` 另有一条 `info:`），其 `pickWarn` 宿主分支透传、stderr 回落原样写出 → 宿主双前缀、stderr 单前缀。
   - 混合型：`c-spawn` 的配置告警、部分服务告警文案不带前缀，另一些文案带 `[c-spawn] warn: `；`c-spawn/src/index.ts:74-93` 宿主分支透传、stderr 回落原样写出 → 带前缀者在宿主下双前缀，不带前缀者在 stderr 回落无前缀；`c-spawn/src/service.ts:95-98` 的默认 warn 兜底自加 `[c-spawn] warn: `，遇到带前缀消息会再重复。
   - 已单前缀（不改）：c-flow、c-push、c-flow-plan、c-flow-pipeline8（消息不带前缀，宿主 logger 只出 scope，stderr 出口统一加 `[包名] warn: `）。
   - 其余仅写 stderr 的包（c-guide / c-memory / c-parse / c-path / c-cascade / c-command / c-file 等）当前已是单前缀，不在本次范围。
3. 测试替身现状：四包 `tests/fake-ctx.ts` 的 logger 只收集原始消息、不加 scope 前缀，故未暴露重复；`c-channel` / `c-group` 的 `tests/helpers/fakes.ts` 用 `${scope}: ` 形态；`c-sync` / `c-spawn` 的 logger 用例直接收集原始消息；TUI 无 `pickWarn` 单测。因此现有用例不能锁死真宿主输出形态。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 修改范围：
   - a 选定（用户 2026-12-20 选定）：全部 9 个受影响包——c-boundary、c-constrain、c-tool、c-run、TUI、c-channel、c-group、c-sync、c-spawn。
   - b 只改上次报告的四包（c-boundary、c-constrain、c-run、c-tool）；
   - c 只改四包，其余五包登记待办。
   - 理由：a 一次消除所有走宿主 logger 包的同类重复/缺前缀，避免用户后续在真实日志再遇到。
2. 输出口径：
   - a 选定（用户 2026-12-20 选定）：仅去掉重复的 `[包名]`；宿主 logger 与 stderr 回落都只留一个 `[包名]`，其余文字与 `warn:` / `info:` 字样不动。例：`[c-run] warn: 配置项…`、`[c-constrain] 静态约束…`；`c-spawn` 不带前缀的文案在 stderr 回落补 `[c-spawn] warn: `，在宿主下仍为 `[c-spawn] 正文`。
   - b 统一为 `[包名] warn: 正文`（需给 c-boundary / c-constrain / c-tool / TUI 补 `warn:`）；
   - c 统一为 `[包名] 正文`（去掉现有 `warn:` 字样）。
   - 理由：a 严格按用户指示，只动重复或缺漏的前缀，不改现有文案与其他包的既有格式。
3. 改法位置：
   - a 选定：保留各包消息文案；在告警出口归一——宿主 logger 分支剥离消息自带的 `[包名] `（由 logger scope 显示），出口自加前缀的包删掉自加；stderr 分支已有 `[包名] ` 原样输出、缺失补 `[包名] warn: `；不抽跨包共享模块。
   - b 把全部告警消息文案改成无前缀裸文案，由出口统一加前缀；
   - c 改宿主 logger / exporter 侧去重。
   - 理由：a 改动面最小且保持各包自包含、不新增跨包依赖，不触碰消息文案与大量既有单测断言；b 涉及 9 包几十条文案与大量断言，风险与工作量明显更大；c 改宿主不属于本仓且影响其他插件。
4. 验证口径：
   - a 选定：四包假 logger 按真宿主形态在收集前加 `[scope] `（对象 / 函数对象 `.warn` 路径用包名），断言最终行只有单个前缀；c-channel / c-group 假 logger 改为 `[scope] ` 形态并补前缀断言；c-sync / c-spawn 的 logger 用例改为返回 `[scope] ` 形态并补前缀断言；新增 TUI `pickWarn` 单测（宿主 logger 与 stderr 兜底）；按包跑 `check` / `build` / `test`，全仓跑 `check` / `build` / `test` 与文档检查；可选隔离真宿主复核若干典型告警；不改真实 profile、不同步、不重启。
   - b 只跑单测，不做真宿主复核。
   - 理由：a 让测试替身真正模拟宿主前缀，能直接抓回退；真宿主复核用于确认部署产物输出形态。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务           | 做法                                                                                                                                                           | 涉及文件                | 验收                                                                     |
| ---- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------ |
| 1    | 9 包出口去重   | 四包 + TUI 删掉宿主分支自加前缀；c-run 宿主剥前缀、stderr 去重；c-channel / c-group / c-sync 宿主剥前缀；c-spawn 宿主剥前缀、stderr 补缺、service 默认兜底去重 | 9 包源码（见清单 1–10） | 各包 `pnpm -C <包> run check` 退出码 0；源码路径审阅无 0 / 多前缀        |
| 2    | 测试替身与用例 | 四包假 logger 模拟 `[scope] `；四包、c-channel、c-group、c-sync、c-spawn 断言单前缀；新增 TUI `pickWarn` 用例；验证 c-spawn 前缀 / 裸文案两路                  | 清单 11–25              | 受影响包 `pnpm -C <包> run test` 全过；新增断言在改前能抓双前缀 / 缺前缀 |
| 3    | 全仓验证与收尾 | `format`、全仓 `check` / `build` / `test`、`check:docs:strict`、`git diff --check`；回写追踪文档与完成索引、清理 BACKLOG、归档追踪文档                         | 清单 26–28              | 全仓命令通过；追踪文档测试与证据、收尾两节补齐；获用户确认后提交         |

### 计划改动文件清单

1. `c-boundary/src/index.ts`
2. `c-constrain/src/index.ts`
3. `c-tool/src/diagnostics.ts`
4. `c-run/src/faces.ts`
5. `TUI/src/app/runtime/context.ts`
6. `c-channel/src/faces.ts`
7. `c-group/src/service.ts`
8. `c-sync/src/index.ts`
9. `c-spawn/src/index.ts`
10. `c-spawn/src/service.ts`
11. `c-boundary/tests/fake-ctx.ts`
12. `c-boundary/tests/host.test.ts`
13. `c-constrain/tests/fake-ctx.ts`
14. `c-constrain/tests/apply.test.ts`
15. `c-tool/tests/fake-ctx.ts`
16. `c-tool/tests/apply.test.ts`
17. `c-run/tests/fake-ctx.ts`
18. `c-run/tests/apply.test.ts`
19. `TUI/tests/warn-sink.test.ts`（新增）
20. `c-channel/tests/helpers/fakes.ts`
21. `c-channel/tests/apply.test.ts`
22. `c-group/tests/helpers/fakes.ts`
23. `c-group/tests/apply.test.ts`
24. `c-sync/tests/service.test.ts`
25. `c-spawn/tests/service.test.ts`
26. `docs/BACKLOG.md`
27. `docs/implementation/2026-12-20-logger-prefix-dedupe.md`（本文件，关闭时移入 `docs/archived/`）
28. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`

### 明确不做

1. 不改 c-flow、c-push、c-flow-plan、c-flow-pipeline8，也不改仅写 stderr 的其余包；不统一各包 `warn:` 字样或日志级别。
2. 不抽跨包告警出口公共模块，不改宿主 logger / exporter。
3. 不改 `~/.dsh` 真实 profile、不自动同步 / 重启真实宿主；未获用户明确同意不 commit / push。

## 实现记录

1. 2026-12-20：登记 `docs/BACKLOG.md` 条目并建本追踪文档；按用户选定范围（9 包）与口径（仅去重）实现。
2. 告警出口改动（仅改出口归一，消息文案与其余格式保持原样）：
   - c-boundary / c-constrain / c-tool / TUI：宿主分支不再自加 `[包名] `（`c-boundary/src/index.ts:144`、`c-constrain/src/index.ts:153`、`c-tool/src/diagnostics.ts:133`、`TUI/src/app/runtime/context.ts:72-108`）；TUI `pickWarn` 另行支持消息自带 `[tui] ` 的剥离与回落去重。
   - c-run：`c-run/src/faces.ts:75-101` 宿主分支剥离消息自带的 `[c-run] `；stderr 兜底已有前缀原样输出、缺失补 `[c-run] warn: `（旧回落为 `[c-run] [c-run] warn:`）。
   - c-channel / c-group / c-sync / c-spawn：`c-channel/src/faces.ts:54-90`、`c-group/src/service.ts:78-114`、`c-sync/src/index.ts:70-104`、`c-spawn/src/index.ts:73-107` 宿主分支剥离消息自带的 `[包名] `；stderr 兜底已有前缀原样输出、缺失补 `[包名] warn: `（c-spawn 裸文案由此补齐）。`c-spawn/src/service.ts:93-101` 默认 warn 兜底同样按前缀有无归一。
3. 测试改动：
   - 四包 `tests/fake-ctx.ts` 假 logger 按真宿主形态在收集前补 `[scope] `（`scopedLog`）：`callable` 用传入 scope，对象 / 函数对象 `.warn` 用包名；c-boundary / c-constrain / c-tool / c-run 的日志断言据此验证单前缀。
   - c-run 回落断言改为单个 `[c-run]`；c-boundary / c-constrain / c-tool 增加不出现 `[包名] [包名]` 的断言；c-channel / c-group 假 logger 改 `[scope] ` 形态并补前缀断言；c-sync / c-spawn logger 用例改 `[scope] ` 形态并补前缀断言。
   - 新增 `TUI/tests/warn-sink.test.ts`（4 例：宿主单前缀、logger.warn 抛错回落、缺 logger 回落、消息自带 `[tui] ` 不重复）；`c-spawn/tests/service.test.ts` 新增无前缀配置宿主路径、无 logger 回落补前缀、service 默认兜底不重复 3 例。
4. 独立只读审计（子代理）按最终改动核对 9 包可达告警路径，未发现剩余 0 / 多前缀；另记录非阻断观察，见「偏差」第 2 条。

## 偏差

1. 未逐包做「改前旧实现运行新断言」的负向对照（规划验收里的措辞）；新增断言以真宿主形态锁死单前缀，旧双前缀现象由 2026-12-20 复核记录与本轮真宿主探针交叉印证。
2. 审计发现的非阻断观察，本次均未改（不属当前可达的重复 / 缺前缀，且不在计划文件内）：
   - `TUI/src/app/adapter/title-provider.ts:434-437,609-612` 无 `deps.warn` 时默认兜底写 `[tui-title-cutoff] warn: …`（独立子系统标签；主路径 `main.ts` 已注入 `warn`，不产生 `[tui]` 重复）。
   - `c-spawn/src/config.ts:203-207` 默认兜底无条件写 `[c-spawn] warn: ${message}`（当前配置文案均为无前缀，输出单前缀；若未来传入带前缀消息会重复）。
   - `c-channel` / `c-group` / `c-sync` / `c-spawn` 宿主 `.info` 调用未包 `try/catch`（旧行为，非前缀问题）。
   - TUI 致命异常直写 fd 2 属崩溃输出，按非告警排除。

## 测试与证据

1. 全仓机械验收（2026-12-20，最终改动后）：
   - `pnpm run check`：21 包全部 OK（CACHE 9 包、OK 12 包；无失败）。
   - `pnpm run build`：21 包全部 OK（CACHE 20 包、OK 1 包；无失败）。
   - `TEST_CACHE=0 pnpm run test`：21 包全过（`pass 2969 / fail 0`）；受改包：c-boundary 71、c-constrain 67、c-tool 107、c-run 133、c-channel 100、c-group 68、c-sync 74、c-spawn 101、TUI 1379。
2. 目标用例：
   - 改后首轮 8 包并行测试：c-boundary 71 / c-constrain 67 / c-tool 107 / c-run 133 / c-channel 100 / c-group 68 / c-sync 74 / c-spawn 101，均 `fail 0`。
   - `pnpm -C TUI exec node --test tests/warn-sink.test.ts`：`tests 4 / pass 4 / fail 0`。
3. 真宿主隔离探针（`tmp/prefix-probe.mjs`，临时 `DSH_HOME` + `@deepseek-ai/dsh/profile-boot`，加载仓库构建产物，不写真实 `~/.dsh`）：
   - profile 1（configs）：6 条告警——`[c-tool] 配置回退缺省: scope 只能是 root / all...`、`[c-run] warn: 配置项 approval 非法...`、`[c-channel] warn: 配置项 pollIntervalMs 非法...`、`[c-spawn] 配置 maxLive 非法...`、`[c-group] warn: 配置项 instructTimeoutMs 非法...`、`[tui] probe tui warning`。
   - profile 2（runtime）：3 条告警——`[c-constrain] 静态约束名单项含大写字母 Read...`、`[c-boundary] 观察者 probe:observer 回调异常（已隔离）：Error: probe-observer-boom`、`[tui] probe tui warning`。
   - profile 3（sync）：1 条告警——`[c-sync] warn: 服务面创建失败：RangeError: c-sync: 配置 redisUrl 必须是非空字符串...`。
   - 汇总：`10 条告警均只带一个 [包名] 前缀；stderr 0 条`；探针收集的 stderr 中 9 包告警行为空。
4. 文档与格式检查：`format` 已对改动源码 / 测试与 `docs/BACKLOG.md`、本追踪文档执行（完成索引仅追加一行，未整体重排）；`pnpm run check:docs:strict` 输出 `✓ check:docs 通过: 97 篇现行 Markdown / 713 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`git diff --check` 退出码 0。
5. 残留检查：`tmp/` 已清空，`/tmp/dsh-prefix-probe-*` 无残留；真实 `~/.dsh` 未改（12:40 后仅当前会话日志目录有变动）；真实 profile 未同步、未重启。

## 收尾

1. 回写：`docs/BACKLOG.md` 清理已完成条目并更新基线与完成摘要；`docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 追加第 103 条；本追踪文档移入 `docs/archived/`。不改各包 README / PLAN / DESIGN（输出前缀未写入这些文档）；历史归档追踪文档不回改。
2. 遗留：见「偏差」第 2 条的非阻断观察；真实 profile 同步 / 重启与提交由用户决定（本轮未同步、未重启、未提交）。
3. 临时物：`tmp/prefix-probe.mjs`、临时 DSH_HOME 与 `/tmp/dsh-prefix-probe-*` 已清理。
