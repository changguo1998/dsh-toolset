# TUI `time-context` 注入在实时与历史统一折叠为一行提示（接取条目：`docs/BACKLOG.md`「TUI `time-context` 注入在实时与历史统一折叠为一行提示」）

状态：关闭　　开启：2026-12-20　　关闭：2026-12-20
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 按用户 2026-12-20 选定的「折叠为提示行」口径，让 `source.kind === "time-context"` 的注入消息在实时路径与历史路径一致显示为一行 notice `时间上下文已更新`。
2. 不显示原始 `<system-reminder>` 外框与英文时间上下文正文，不占用户块、不参与人工输入终态回填。
3. 补辅助函数单测、实时事件归一测试与历史重放测试；同步 `HOST-UPGRADE` §3.2 第 7 行、TUI README / DESIGN 与追踪文档。

## 调研 （来源：宿主 `dsh-time-context` 与 TUI 注入链源码，2026-12-20）

1. 宿主 `dsh-time-context/src/index.ts:213-224` 在 pre-step 追加 `user/message`：`content: [{ type: "text", text: "<system-reminder>\n${text}\n</system-reminder>" }]`，`source: { kind: "time-context", form: "snapshot", sections: [{ name: "time-context", text }] }`；`text` 为英文时间信息（首行 `Time sampled while preparing turn X, step Y: ...`）。
2. TUI 实时路径（`host-events.ts:975-1008`）：`ruleInjectionTextOf` 只认 `USER_BLOCK_INJECTION_KINDS`；`noticeSummaryOf` 只认 `source.form === "notice"`；`time-context` 两者都不命中 → 当前被忽略。
3. TUI 历史路径（`history-normalize.ts:167-180` 与 `:227-252`）：`user/message` 与 `spliced` 均按普通 user 消息 `pushText` → 显示含 `<system-reminder>` 外框的用户块；两路不一致。
4. 真实 `fff` profile 当前未挂 `time-context`（仅 `dsh-sdk-app` / `dsh-sdk-preset` 挂载）；`HOST-UPGRADE` §3.2 第 7 项仍要求先定口径并保证两路一致，故本轮以 TUI 代码与合成宿主事件形态验证。
5. 现有可复用机制：`normalize.ts` 的 `noticeSummaryOf` / `ruleInjectionTextOf` 模式；实时路径的 `#renderedNoticeIds` 按 id 去重；历史路径 `userIds` / `userTexts` 预扫描去重与 `role: "notice"` 行。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 显示口径（用户 2026-12-20 已定）：
   - a 过滤；b 选定：**折叠为提示行**；c 显式展示；d 暂不处理。
   - 理由：用户选择；保留可见性同时不占用户块、不露 `<system-reminder>` 外框。
2. 折叠文案与内容：
   - a 选定：**固定中文单行 `时间上下文已更新`，不拼接宿主英文正文 / 时间戳**；
   - b 截取 `source.sections[0].text` 首行或解析时间。
   - 理由：a 简洁、语言一致、与既有 notice 行同形制；b 混合中英文且依赖宿主文案格式，宿主改文案即漂移。
3. 识别边界：
   - a 选定：**只认 `source.kind === "time-context"`（宿主插件名）；不扩大匹配 `form: "snapshot"` 通用 snapshot 注入**；
   - b 按 `form: "snapshot"` 匹配全部快照注入。
   - 理由：a 精确对应宿主 `dsh-time-context` 的来源 kind，避免把 runtime-context 等其他 snapshot 注入误折叠。
4. 去重：
   - a 选定：**实时沿用 `#renderedNoticeIds` 按 id 去重；历史在 `spliced` 分支先按 `userIds` 丢弃与 `user/message` 同 id 的副本，再输出提示行**；
   - b 不去重。
   - 理由：与现有 notice 注入双通道去重口径一致，避免同 id 出现两行提示。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务           | 做法                                                                                                                                                           | 涉及文件                                                                                                                                                                | 验收                                                                |
| ---- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 1    | 辅助函数与单测 | `normalize.ts` 增 `TIME_CONTEXT_NOTICE` 与 `timeContextNoticeOf`；`notice-form.test.ts` 补判定用例                                                             | `TUI/src/app/adapter/normalize.ts`、`TUI/tests/notice-form.test.ts`                                                                                                     | 目标单测通过；非 time-context 返回 undefined                        |
| 2    | 实时路径       | `host-events.ts` 在注入分流前识别 time-context，按 id 去重后推 `{type:"notice", text:"时间上下文已更新", tone:"log"}`；补 `host-events-injection.test.ts` 用例 | `TUI/src/app/adapter/host-events.ts`、`TUI/tests/host-events-injection.test.ts`                                                                                         | 实时归一返回 notice、非 rule-injection；重复 id 只出一行            |
| 3    | 历史路径       | `history-normalize.ts` 的 `user/message` 与 `spliced` 分支对 time-context 输出 notice 行（不露外框、不计人工输入）；`app-session-replay.test.ts` 补重放用例    | `TUI/src/app/adapter/history-normalize.ts`、`TUI/tests/app-session-replay.test.ts`                                                                                      | 重放文本含「时间上下文已更新」，不含 `<system-reminder>` / 英文正文 |
| 4    | 文档与收尾     | 更新 `HOST-UPGRADE` §3.2 第 7 行与 §5.3 第 19 行；TUI README / DESIGN 注入说明；清理 BACKLOG、完成索引、追踪文档归档；format / check / build / test / docs     | `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`TUI/README.md`、`TUI/docs/DESIGN.md`、`docs/BACKLOG.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`、本文件 | 检查全部通过；`fff` 仍待用户同步 / 重启（本任务不改真实 profile）   |

### 计划改动文件清单

1. `TUI/src/app/adapter/normalize.ts`
2. `TUI/src/app/adapter/host-events.ts`
3. `TUI/src/app/adapter/history-normalize.ts`
4. `TUI/tests/notice-form.test.ts`
5. `TUI/tests/host-events-injection.test.ts`
6. `TUI/tests/app-session-replay.test.ts`
7. `TUI/README.md`
8. `TUI/docs/DESIGN.md`
9. `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`
10. `docs/BACKLOG.md`
11. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`
12. `docs/archived/2026-12-20-tui-time-context-fold.md`（本文件；关闭时由 `docs/implementation/` 移入）

### 明确不做

1. 不匹配 `runtime-context` 等其他 `form: "snapshot"` 注入；不改它们当前的上屏行为。
2. 不解析、不展示宿主英文时间上下文正文；不添加新配置开关。
3. 不改宿主 `time-context` 插件或真实 `fff` / `fff-test` profile；不执行 `--sync`、不重启宿主、不 commit（待用户确认）。
4. 不改 `docs/BACKLOG.md` 的 `Session.events` 条目。

## 实现记录

1. 2026-12-20：用户选定「折叠为提示行」；登记条目为〔进行中〕，建本追踪文档并完成调研 / 决策 / 规划。
2. `TUI/src/app/adapter/normalize.ts`：新增 `TIME_CONTEXT_NOTICE = "时间上下文已更新"` 与 `timeContextNoticeOf`（只认 `source.kind === "time-context"`，非对象 / 缺 kind / 其他 snapshot 来源回 `undefined`）。
3. `TUI/src/app/adapter/host-events.ts`：在 `user/message` 与 `agent/inbox/spliced` 候选循环中、规则注入 / notice 形态分流前识别 time-context；复用 `#renderedNoticeIds` 按 id 去重，推 `{ type: "notice", text, tone: "log" }`。
4. `TUI/src/app/adapter/history-normalize.ts`：`user/message` 分支优先识别 time-context 并推 notice 行（不占用户块、不计 `humanUsers`）；`spliced` 分支同 id 副本按 `userIds` 丢弃，新 id 注入同样推 notice 行。
5. 测试：
   - `notice-form.test.ts` 增 `timeContextNoticeOf` 判定用例（命中 / 其他 snapshot / 缺 kind / 非对象）；
   - `host-events-injection.test.ts` 增实时归一与同 id spliced 去重用例；
   - `app-session-replay.test.ts` 增历史重放用例：`user/message` 与 `spliced` 新 id 各出一行（共 2 行），同 id 副本不重复，输出不含 `<system-reminder>` / `Time sampled`，后续正文照常重放。
6. 文档：`HOST-UPGRADE` 头部、§3.2 第 7 行、§5.2 状态行、§5.3 第 19 行、§8 第 6 项；`TUI/README.md` 事件归一说明与 `TUI/docs/DESIGN.md` 注入条；`docs/BACKLOG.md` 清理条目、顺序说明 / 完成历史（第 61–116 行）；完成索引第 97 条；本追踪文档归档。

## 偏差

1. 真实 `fff` profile 当前未挂 `time-context`（仅 `dsh-sdk-app` / `dsh-sdk-preset` 挂载），无法在真实 TUI 会话直接观察；本轮以宿主 `dsh-time-context/src/index.ts:213-224` 的真实事件形态（`source.kind: "time-context"`、`form: "snapshot"`、`<system-reminder>` 正文）做合成事件验证，并在 `HOST-UPGRADE` §3.2 第 7 行写明。
2. 折叠文案采用固定中文「时间上下文已更新」，不展示宿主英文正文与时间戳；与决策 2a 一致。
3. 只改 TUI 与相关文档；未改宿主插件、真实 profile；未重跑全仓 21 包测试（仅 TUI 改动，另跑根 `check` / `build`）。

## 测试与证据

1. 目标 3 文件：`node --test tests/notice-form.test.ts tests/host-events-injection.test.ts tests/app-session-replay.test.ts`（`TUI/`）→ `tests 14 / pass 14 / fail 0`。
2. TUI 全量（干净环境）：`tests 1362 / pass 1362 / fail 0 / skipped 0`（新增 3 例）。
3. `pnpm -C TUI run check` 退出码 0；`pnpm -C TUI run build` 退出码 0；根 `pnpm run check` / `pnpm run build` 通过。
4. `pnpm run check:docs:strict` → `✓ check:docs 通过: 97 篇现行 Markdown / 712 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`git diff --check` 退出码 0；`format` 作用于全部改动文件。

## 收尾

1. 文档回写：`TUI/README.md`、`TUI/docs/DESIGN.md`、`docs/host/HOST-UPGRADE-0.3.0-rc.4.md`、`docs/BACKLOG.md`、完成索引第 97 条；本追踪文档归档至 `docs/archived/2026-12-20-tui-time-context-fold.md`。
2. 遗留：
   - 真实 `fff` / `fff-test` 未同步本轮 TUI 构建（`fff` 仍为 08:32 构建，`fff-test` link 指向仓库新构建）；需 `--sync` + 重启后生效；当前 `fff` 未挂 `time-context`，若以后挂载则按本口径折叠显示。
   - `docs/BACKLOG.md` 仍余 `Session.events` 读取面条目；`origin: side/rewind` 与 workflow/子代理真机运行仍待验证。
