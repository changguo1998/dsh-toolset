# 事件桥本地行交付 + 自动标题恢复 + e2e 两条用例

条目（`docs/BACKLOG.md` §2）：

1. TUI：事件桥的 notice / 本地行分支仍未投节缓存交付（压缩之外的同类项）〔进行中: 2026-12-11〕
2. TUI：自动生成会话标题恢复旧代语义（`all-prompts` + git 提交窗口，不新建插件）〔进行中: 2026-12-11〕
3. 新代 e2e 用例面：补工具、跨会话与审批三条用例〔进行中: 2026-12-11〕——跨会话一条按用户裁定不做

## 1. 现状与根因

### 1.1 条目 1（事件桥交付缺口）

真机构帧只读节缓存（`TUI/src/app/layout/pipeline/frame.ts:266-271`），事件桥 `planEvent`（`TUI/src/app/runtime/events.ts`）若不投 `BlockDelivery`，reducer 写进 `state.local` 的行在真机帧里看不到。逐个核对的缺口：

| 编号 | 事件              | 现状                                                    | 旧代可见性                         |
| ---- | ----------------- | ------------------------------------------------------- | ---------------------------------- |
| 1    | `retry`           | `planEvent` 无分支，连 action 都不派发                  | ✓ notice 带 `[hh:mm:ss tui]` 前缀  |
| 2    | `retry-started`   | 只有 action（`events.ts:388-393`）                      | ✓ 工具行 `↻ 重试中 (N)`            |
| 3    | `command`         | 只有 action（`events.ts:339-349`）                      | ✓ `/> <name>`、失败 `✗ /<name>: …` |
| 4    | `hook`            | 只有 action（`events.ts:350-360`）                      | ✓ `⌗ …` / `✓                       | ✗ …` |
| 5    | `workflow`        | 只有 action（`events.ts:361-370`）                      | ✓ 成员行 + run-end toast           |
| 6    | `rule-injection`  | 只有 notice action（`events.ts:416-423`）               | ✓ 但旧代是用户块全文，非 notice    |
| 7    | `approval-closed` | `approval(null)` + notice action（`events.ts:462-472`） | ✓ shortNotice                      |

关键约束：`text` 交付必须带 `turn/step`，`turn = 0` 会开 0/0 假节，需 `scoped(next)` 守卫（`events.ts:48-50`）；同 (turn, step, index) 会被并成一条，故辅助行需桥侧递增序号（仿 `assistantIndex`，`events.ts:33-37`）。

另有一层缺口：adapter `#normalize`（`TUI/src/app/adapter/host-events.ts:362` 起）没有 `llm/retry`、`llm/retry-started`、`tool-workflow/*` 的生产者，只补 `planEvent` 这三个事件仍到不了帧，故一并补归一。

### 1.2 条目 2（自动标题）

宿主 `@deepseek-ai/dsh-session-title` 只允许一个 provider，后注册者直接抛 `already registered`；宿主自带 `session-title-first-prompt-llm`（`automatic: "first-prompt"`）在 base 层注册（`dsh-base/cordis.patch.yml:55-59`），故 TUI 接管需在 `TUI/cordis.patch.yml` 追加 `- id: session-title-llm` + `disabled: true`。

`automatic: "all-prompts"` 下宿主每条真实用户消息都排一次生成，`request.route` 即当前会话模型路由，`request.messages` 为合格人类消息 `{ seq, text }`；`/rename` 的 pin 由宿主保证（`dsh-session-title/lib/index.js:381-386`）。旧代窗口口径：取最近一次会话内 `git commit` 之后的用户消息，无 cutoff 或过滤为空则回退全量；cutoff 按会话缓存（容量 256），重启经 `sessionQuery.readSession()` 重建。

### 1.3 条目 3（e2e）

`e2e/harness.ts` 子进程夹具已就绪，首帧与一轮对话两条用例为绿。剩 `c_log` 用例红（无运行现场残留，只知真宿主回合末态 `✗`）与审批面板用例缺失；跨会话用例按用户裁定不做。

## 2. 计划改动文件清单

| 编号 | 文件                                                                 | 改动                                                                                                                                                                                      |
| ---- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `TUI/src/app/runtime/events.ts`                                      | 补 `retry` 分支（action + notice）；`retry-started` / `command` / `hook` / `workflow` 补 `text`+`source:"tool"` 交付；`rule-injection` / `approval-closed` 补 notice 交付；新增辅助行序号 |
| 2    | `TUI/src/app/adapter/host-events.ts`                                 | 补 `llm/retry`、`llm/retry-started`、`tool-workflow/*` 归一                                                                                                                               |
| 3    | `TUI/src/app/adapter/types/session-events.ts`                        | 事件名与载荷类型补齐（若缺）                                                                                                                                                              |
| 4    | `TUI/tests/local-line-delivery.test.ts`                              | 新增：逐事件断言交付与真机帧可见，含「无交付不进帧」守成                                                                                                                                  |
| 5    | `TUI/tests/host-events-aux.test.ts`                                  | 新增：三类宿主事件的归一断言                                                                                                                                                              |
| 6    | `TUI/tests/runtime-events.test.ts`、`TUI/tests/layout4.test.ts`      | 补 `deliveries` 断言；retry toast 用例改真机口径                                                                                                                                          |
| 7    | 新增 `TUI/src/app/adapter/title-cutoff.ts`                           | 迁旧代纯函数：`isCommitCommand` / `commandOf` / `isCommitCall` / `selectSinceCommit` / `latestCommitSeq` / `CommitCutoffTracker`                                                          |
| 8    | 新增 `TUI/src/app/adapter/title-provider.ts`                         | provider 形状守卫、helper 运行时解析、`buildTitleProvider`（`automatic: "all-prompts"`，窗口扣 cutoff，走 `request.route`）                                                               |
| 9    | `TUI/src/main.ts`                                                    | 建 tracker、单开 `session/event` 订阅记提交、注册 provider、dispose 时注销                                                                                                                |
| 10   | `TUI/cordis.patch.yml`                                               | 追加 `- id: session-title-llm` + `disabled: true`                                                                                                                                         |
| 11   | `TUI/src/app/adapter/types/session.ts`                               | `SessionTitleLike` 补 `register?` 与 provider 请求/结果结构类型                                                                                                                           |
| 12   | `TUI/tests/title-cutoff.test.ts`、`TUI/tests/title-provider.test.ts` | 新增：切段判定、窗口三分支、缓存淘汰、provider 注册与路由回退                                                                                                                             |
| 13   | `e2e/harness.ts`                                                     | 增按键 `1`/`2`/`y`/`n`、失败落盘 `text`、`pnpm install` 超时                                                                                                                              |
| 14   | `e2e/new-gen.test.ts`                                                | `c_log` 用例断言改 `text` 并补回执级断言；新增审批面板用例                                                                                                                                |
| 15   | `e2e/README.md`、`docs/DEVELOPMENT.md`                               | 状态表与「`test:e2e` 仍是空面」的过时描述                                                                                                                                                 |
| 16   | `docs/BACKLOG.md`、本追踪文档                                        | 条目状态与记录                                                                                                                                                                            |

## 3. 决策（2026-12-11 用户裁定）

1. `rule-injection` 用新代 notice 形态（`规则注入：<首行>`），不还原旧代用户块全文。
2. 一并补 adapter 归一（`llm/retry`、`llm/retry-started`、`tool-workflow/*`）。
3. e2e 用任意非空 `TOLLGATE_API_KEY` 跑（本地网关不校验）。
4. 自动标题走「配置层禁用宿主 `session-title-llm`」接管。
5. 标题生成用运行时解析宿主 helper `generateSessionTitleWithLlm`（与宿主内部口径一致）。
6. 跨会话 e2e 用例不做。

## 4. 实现

### 4.1 条目 1（事件桥交付）

1. `TUI/src/app/runtime/events.ts`：新增 `case "retry"`（action + 带前缀 `warn` notice）；`retry-started` / `command` / `hook` / `workflow`（非 `run-end`）改投 `{kind:"text", source:"tool", index: auxIndex, full:true}` 辅助行；`workflow` 的 `run-end`、`rule-injection`、`approval-closed` 投 `notice`（均过 `formatNoticeLine(text, now)`）。
2. `auxRow()` 统一构造辅助行并复用 `scoped()`：`turn = 0` 时不投（不开 0/0 假节）；桥侧新增 `auxIndex`（step 开始时归零、每遇 `retry-started` / `command` / `hook` / `workflow` 递增），避免同 (turn, step, index) 并成一条。
3. `TUI/src/app/adapter/host-events.ts`：补 `llm/retry`（`retry`/`maxRetries`/`delayMs`/`failure.code|message`）、`llm/retry-started`（`retry`）、`tool-workflow/run-start|agent-start|agent-end|run-end` 四相归一。
4. 行文本复用 `TUI/src/app/layout/tool-line.ts` 的 `commandRunLine` / `commandErrorLine` / `hookLine` / `retryStartedLine` / `workflowLine`，与 reducer 落缓冲的文本同源。

### 4.2 条目 2（自动标题）

1. 新增 `TUI/src/app/adapter/title-cutoff.ts`：`isCommitCommand` / `commandOf` / `isCommitCall` / `selectSinceCommit` / `latestCommitSeq` / `CommitCutoffTracker`（容量 256、先删再 set 保 FIFO），语义对齐旧代 `git show 1.0.0:session-title-cutoff/src/index.ts:54-310`。
2. 新增 `TUI/src/app/adapter/title-provider.ts`：`buildTitleProvider`（`id = tui-title-cutoff`、`automatic: "all-prompts"`）、helper 运行时解析、窗口与去重、`registerTitleProvider`（缺服务 / 已注册只 warnOnce 并返回 disposer）。
3. 生成路线改为**双形态分派**：先取宿主 0.2.2-rc.5 的 `executeSessionTitleLlm(ctx, config, request, titleProviderId, prepared)`（prepared 的 system/input 与宿主 `session-title-first-prompt-llm` 逐字同款），再回退 0.1.5-rc.2 的 `generateSessionTitleWithLlm`。原计划的「只调 generate helper」在运行时版本上不可达（该导出已不存在），本机实际走 execute 分支。
4. `TUI/src/main.ts`：另开一条 `session/event` 订阅记提交 cutoff（不经过单活跃会话过滤，会话 id 取事件自带），注册 provider，disposer 并入 `unbinds`。
5. `TUI/cordis.patch.yml`：追加 `- id: session-title-llm` + `disabled: true`（宿主只允许一个标题 provider；服务本体 `session-title` 保留）。
6. `TUI/tests/main-assemble.test.ts`：原断言「`session/event` 监听器恰好 1 条」改为 2 条并逐条派发。

### 4.3 条目 3（e2e）

1. `e2e/harness.ts`：`writeModelPatch` 补 `api: openai-completions` / `reasoning: max` / `compat.supportsDeveloperRole: false` / `models: [ds41f]`（含 `reasoningEfforts`）；`InputStep.key` 增 `2` / `y` / `n`；`runTui` 增 `dumpAs`（失败与成功都落 `tmp/e2e/<名>.log` 与 `.ansi.log`）；`pnpm install` 加 10 分钟超时。
2. `e2e/new-gen.test.ts`：`c_log` 用例断言改去 ANSI 的 `text`，并加「回执文本」与「未揭示门禁不应拦」两条；新增审批面板用例（`c_run` → `△ 等待审批` → 按 `1` → `approval-ok`）。
3. 实测红因是覆盖层缺 `models`：宿主 0.2.2 报 `llm-pi-ai: provider "tg" resolves no models ... (INVALID_CONFIG)`，回合只留下 `✗`，看起来像「模型没调工具」。补上 `models` 后四条全绿。

## 5. 验证

| 编号 | 命令                                                       | 结果                                       |
| ---- | ---------------------------------------------------------- | ------------------------------------------ |
| 1    | `pnpm run check`                                           | 退出码 0（21 个包 OK）                     |
| 2    | `pnpm run build`                                           | 21 个包 OK                                 |
| 3    | `pnpm run test`                                            | 见收尾记录（TUI 1159 pass 前，含新增用例） |
| 4    | `TOLLGATE_API_KEY=e2e-dummy E2E_TOOLS=1 pnpm run test:e2e` | `pass 4 / fail 0`，438 秒                  |
| 5    | `pnpm run check:docs`                                      | 见收尾记录                                 |

e2e 现场证据（`tmp/e2e/`）：`tools.log` 含 `✓ c_log` 与「命令记录（会话目录下没有 …）」回执；`approval.log` 含 `△ 等待审批` 与放行后的 `approval-ok`。

## 6. 遗留与后续

1. 标题子系统未做真机端到端（要真实 LLM 路由）：只到「helper 可解析 + config 可校验 + 单测覆盖」；`TUI/cordis.patch.yml` 的禁用效果只做了 YAML 解析验证，未跑 `dsh --dump-config`。
2. helper 解析依赖 `$DSH_HOME/profiles/node_modules/@deepseek-ai/dsh-session-title-llm`；`scripts/run-new-gen.sh` 的临时 home 是否带 `@deepseek-ai/*` 未验证，真机若见 `[tui] warn: 未能加载宿主 @deepseek-ai/dsh-session-title-llm` 即此条成立（需登记跟进）。
3. 自动标题的两项去重以 provider reject（`TitleSkipError`）实现，宿主可能每次打一条 provider 失败日志，真机需确认噪声可接受。
4. e2e 审批用例的时间点（90 秒按 `1`）为经验值，模型慢时报文可能落到面板出现之前；后续可改成「先断言面板、再按键」的两段式。

## 7. 真机复盘：标题 provider 注册成功但从不产出标题（2026-12-11 重启后）

现象：重启后启用的 TUI 里，`session/title` 只有一条 `source.kind = "fallback"`（宿主本地的首句截断标题），会话日志里没有任何 `session/title-llm-request`，即 `generate` 未跑成。

定位链（临时在 `title-provider.ts` 打 stderr 标记，定位后还原）：

1. `ZZR`（注册成功）与 `ZZ0`（generate 被调用）、`ZZ1`（窗口消息数 1）、`ZZ2`（路由 `tg/ds41f`）都出现 ⇒ 注册与触发都正常，失败在调用宿主 helper 之后。
2. 错误信息为 `cannot get property "llm" without ...`：宿主 helper 内部按属性访问 `ctx.llm`，而 TUI 插件 `inject` 只声明了 `["agents", "cmdlineArgs"]` ⇒ cordis 拒绝该访问，`generate` 每轮抛错，宿主只记日志、界面无感（`fallback` 标题照旧）。
3. 旧代 `session-title-cutoff` 的注入面是 `["sessionTitle", "llm"]`，本次漏了这两项。

修法：`TUI/src/main.ts` 的 `inject` 改为 `["agents", "cmdlineArgs", "sessionTitle", "llm"]`，并在 `TUI/tests/main-assemble.test.ts` 补守成用例（断言 `inject` 含这两项，防再次漏注入导致静默失效）。

修复后同一夹具实测（`tmp/e2e/dsh-home`）：

```
{"type":"session/title-llm-request","seq":15,"data":{"titleProvider":"tui-title-cutoff","messageSeqs":[9],"route":{"provider":"tg","model":"ds41f"},...}}
{"type":"session/title","seq":19,"data":{"title":"Basic acknowledgement request","messageSeqs":[9],"source":{"kind":"provider","provider":"tui-title-cutoff","model":{"provider":"tg","model":"ds41f"}}}}
```

验证：`cd TUI && pnpm run check` 退出码 0；`cd TUI && pnpm run test` → `pass 1160 fail 0`。
