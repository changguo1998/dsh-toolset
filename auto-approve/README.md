# @dsh-toolset/auto-approve

## 定位

DSH（DeepSeek Harness）进程内集成插件：审批链自动裁定者。在 `approval/request` 上按优先级自动裁定（`allowed-once` / `rejected`），未命中交下一位应答者（TUI 人工审批面板）；在 `tools/pre-execute` 上记录 `callId → 参数`，并只执行不需要参数的拒绝名单，不提前放行；在 `session/event` 上观测会话，并从人工面板放行里学习——人工放行过的命令按词法拆段、抹掉易变值后记成「段形态集合」，经 LLM 准入审阅后，同会话内同形不同值的调用自动放行（详见「人工放行学习（形态层）」）。

> 自动放行不等于沙箱放行：本插件只回答「是否免去人工应答」；放行后的调用仍在宿主既有沙箱模式下执行。本插件不改沙箱模式与围栏，也不因放行而提升权限。

### 边界

1. 不做命令 / 敏感路径硬拒：不调用 `ctx.tools.guard`，也不读取 `guard` 服务；拒绝名单只表达「不自动批」。硬拒层另由 [`docs/BACKLOG.md`](../docs/BACKLOG.md) #2 承接（命令 / 敏感路径硬拒层，auto-approve 正式启用前置）。
2. 不挂载宿主 `dsh-experimental-auto-review`；不改宿主审批策略、沙箱与 permission presets；不新增 `ApprovalPolicy` 取值，不新增会话事件词汇。
3. 不改 TUI 审批面板与状态显示；`/autoapprove` 经 `cCommand` 命令面提供，只读查询另经 `autoApprove` 服务面。
4. 不做跨会话指纹 / 持久授权；学习层学来的形态只在**同一会话内**生效（重启后经回填恢复，不跨会话）。
5. 不改 `c-parse` 词法行为（学习层经其根入口复用 `splitCommandSegments` / `tokenizeSegment` 纯函数）；不提供会话巡检脚本（`/autoapprove log`、`service.recent()` 与追踪文档已覆盖主要排查）。
6. 不改 [`docs/BACKLOG.md`](../docs/BACKLOG.md) #2 / #3 的范围；不自动同步真实 profile。

## 状态

一期（2026-12-24，b1–b5）已实现并验收：确定性层（拒绝名单 / 指纹 / 只读类 / 路径与命令白名单 / 沙箱升级白名单 / 内置 `git-worktree-commit`）、LLM 灰区审查、审计双写（`cPath` 会话 JSONL + `c-memory` P 级 `approval_audit`）、`/autoapprove` 命令面、`autoApprove` 服务面、宿主接线，以及途中发现修复（`c_run` 的 `callId` 透传、TUI `/policy` 的 `never` 文案）。b1–b5 已验收；b5 一期收束完成（包文档、全仓验证 21 包 / 3417 用例、修复后 e2e 4/4（真放行，468 s）、test-install 107 项；提交检查点：实现后与测试通过后均选择合并到关闭后提交）。

二期（2026-12-24，b6）已实现学习层：形态规则（`learn-rules`：`c-parse` 词法复用、拆段 / 分词 / 抹值、A / B 两层、`FormStore`）、人工放行观测（`learn-observe`：`approval/asked` → `approval/decided` → `tool/result`、自裁排除、2 s 合并窗口、审阅闸门、回填）、LLM 准入审阅（`review.ts` 学习审阅块）、判定链形态层（`decide.ts` 第 2.5 层与自记）、`/autoapprove learn` 命令、学习配置键生效、`AutoApproveBundle.learn`、`forms` / `learnEnabled` 真值。b6 已完成（c1–c5 全过）。

b7 二期收束完成（提交检查点选择合并到关闭后提交）；b8 归档收尾完成（关闭后提交）：用户已外部 `sh scripts/install.sh --sync` 并重启 TUI（`fff` 19:27 同步到 b6）；真机验收按用户指示在临时 `DSH_HOME`（真实 profile 副本 + 真实模型网关）模拟执行，覆盖 status / `learn list` / `/policy`、`mode all`、`mode rules+llm`、人工放行学习、`c_run` ask 与 `callId`、项目审计落库；未写真实 `~/.dsh`。模拟中发现并修复 cMemory 晚绑定导致项目审计恒跳过（`ctx.inject` 晚绑定 + 审计延迟现取），修复已进仓库构建；用户已于 21:59 再次 `sh scripts/install.sh --sync` 并重启，`fff` 已纳入该修复（`audit.js` / `index.js` mtime 21:59:45；`cordis.patch.yml` 未改）。**真实 profile 上的逐项实测未执行**（用户指示以临时 `DSH_HOME` 模拟）；用户 2026-12-24 手动裁定 b7 通过。真实 `$HOME` 外部写入、回填与 `learn undo/off/on` 未在真机模拟逐项复测（由单测 / 集成与 e2e 覆盖）。b8 归档收尾进行中。

当前验证基线（2026-12-24，b7）：`auto-approve` 281 用例（含 audit 新增 3 例）、`c-parse` 95 用例、`c-run` 135 用例、`TUI` 1540 用例全过；全仓 `TEST_CACHE=0` check / build / test 21 包全 OK（合计 3486 用例 pass / 0 fail）；`pnpm run build` 通过；`pnpm run check:docs` 0 错 0 警；e2e 4/4（468 s，审批用例真放行）；`test-install` 107 项。过程与证据见追踪文档 [`docs/archived/2026-12-24-auto-approve.md`](../docs/archived/2026-12-24-auto-approve.md)（已完成关闭并归档）。

## 能力

### 挂载点

| 挂载点              | 注册方式                  | 职责                                                                                                                                                                                                                                  |
| ------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `approval/request`  | 普通注册（非 `prepend`）  | 应答者：命中即返回 `allowed-once` / `rejected`，未命中 `await next()` 交下一位。覆盖全部 ask 来源：策略式 ask、沙箱升级、`c_run` ask、任何插件的直连请求。`req.signal` 已中断直接回 `cancelled`；`next()` 抛错归一 `unavailable`。    |
| `tools/pre-execute` | 普通注册                  | 监听器：记录 `callId → 参数`（含会话 / 代理 / cwd / 参数里的 `sandbox_permissions` 升级目标）；只执行不需要参数的拒绝名单（`deny.tools`、`deny.escalation.to`），命中返回 `{ kind: "deny", reason }`；其余一律 `next()`，不提前放行。 |
| `session/event`     | 普通注册                  | 观测：按 `(session, event)` 收 `request/header`（模型路由）、`tool/call`（`callId → 参数` 反查）与 `session.header.cwd`；同时喂给学习层观测 `approval/asked` / `approval/decided` / `tool/result`（`learner.observe`）。              |
| `cCommand` 命令面   | 启动时登记 `/autoapprove` | 声明式命令树；缺 `cCommand` 面或登记抛错只告警一次，不打断装配；卸载幂等。                                                                                                                                                            |

加载顺序：`c-boundary` 以 `prepend` 订阅 `approval/request` 与 `tools/pre-execute`，始终排在最前；本包普通注册；TUI 普通注册且在本包之后，是事实上的最终应答者。因此期望顺序为 `c-boundary`（`prepend`）→ auto-approve → TUI，由 `scripts/install.sh` 的 `canonical_pkgs`、`scripts/test-parallel.sh` 的 `default_pkgs` 与 profile 的 `bundles` 固定（`auto-approve` 排在 `c-group` 后、`TUI` 前）。

宿主的调用顺序：审批策略 `never` 在审批服务内部、链分发之前短路为 `rejected`（不弹面板），优先于本包；`ask` 下本包先裁定，未命中落 TUI 面板，面板不可用或应答异常时宿主按 `unavailable` 拒绝（fail-closed）。即「谁最终裁定」为：`never` > 本包 > TUI 面板 > fail-closed。

### 判定优先级

第一个命中的规则胜出：

| 序  | 判据                                                                                 | 结果                                                       | 说明                                                                                                                                                                                                                                                                                                                                                   |
| --- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0   | 未启用（`enabled: false`）/ `mode: off` / bypass 工具 / 不在 `gateTools` / 无会话 id | 不裁定                                                     | `next()`；`bypassTools` 优先于 `gateTools`；取不到会话 id 时无法落审计，结构面兜底不裁定。                                                                                                                                                                                                                                                             |
| 0.5 | 判据要求看参数而参数取不到                                                           | 不裁定（`deny.missingArguments: true` 时 `rejected`）      | 缺信息不猜，落人工面板；收紧时 `ruleId: deny.missingArguments`。                                                                                                                                                                                                                                                                                       |
| 1   | 拒绝名单（`deny.tools` / `deny.escalation.to`）                                      | `rejected`                                                 | 缺省全空；只表达「不自动批」；优先于一切放行与 LLM；`deny.tools` 与带 `sandbox_permissions` 的升级在 `tools/pre-execute` 侧即可终结，审批层同样拦截。                                                                                                                                                                                                  |
| 2   | 同会话精确指纹                                                                       | `allowed-once`                                             | 只单会话；记 `decision` 与 `manual` 两种来源；拒绝不记；容量到达上限近似 LRU；指纹 = 工具名 + 规范化参数 + 升级目标模式；`source: fingerprint`、`ruleId: fingerprint:<hash>`。                                                                                                                                                                         |
| 2.5 | 人工放行学来的形态覆盖                                                               | `allowed-once`                                             | 插在精确指纹之后；只对命令类工具 `bash` / `pwsh` / `shell`（`c_run` 暂不纳入）；每一段形态都在本会话表且目标模式一致（顺序无关、缺一段不命中）；`source: fingerprint`、`ruleId: fingerprint:form`；命中后顺手记原文精确指纹；`learnFromManual: false` 关闭；`/autoapprove learn off` 只停新学习、已有形态仍生效；空命令 / 引号不配对 / 段数 0 不命中。 |
| 3   | 只读类工具（`readonlyTools`，缺省 9 项）                                             | `allowed-once`                                             | 缺省含 `read` / `read_image` / `grep` / `glob` / `c_file_structure` / `c_file_search` / `c_file_refs` / `c_log` / `c_flow_status`；不含 `bash` / `c_run` 等可写面；`ruleId: readonly:<tool>`。                                                                                                                                                         |
| 4   | 路径白名单（`allow.paths`）                                                          | `allowed-once`                                             | 路径归一化后匹配（展开 `~` / `$HOME` / `${HOME}`、相对路径按会话 cwd、折叠 `//`、去末尾 `/`）；任一命中即放行；`ruleId: allow.paths:<tool>:<index>`。                                                                                                                                                                                                  |
| 5   | 命令白名单（`allow.commands`）                                                       | `allowed-once`                                             | `bash` / `pwsh` / `shell` 取 `command`，`c_run` 取 `script`；折叠空白、去首尾成对引号后匹配；`ruleId: allow.commands:<tool>:<index>`。                                                                                                                                                                                                                 |
| 6   | 沙箱升级白名单（`escalation.allow`）                                                 | `allowed-once`                                             | 两维：命令 / 路径命中**且**目标模式在 `to` 内；`justification` 不参与；`escalation.mode: any` 放行任何升级；`ruleId` 取规则 id（缺省 `escalation:<index>`）或 `escalation:any`。                                                                                                                                                                       |
| 6.5 | `mode: all`                                                                          | `allowed-once`                                             | 名单外与灰区也放行；`ruleId: mode:all`。仅建议封闭环境使用。                                                                                                                                                                                                                                                                                           |
| 7   | LLM 灰区审查（`review`）                                                             | `allow` → `allowed-once`；`deny` → `rejected`；失败 → 兜底 | 仅 `mode: rules+llm` 且 `review.enabled`；名单命中时不产生模型请求；风险超过 `maxRiskAllow` 的 allow 降级为拒绝（`ruleId: llm:<risk>`）。                                                                                                                                                                                                              |
| 8   | 以上都未命中                                                                         | 不裁定                                                     | `await next()` 照常弹审批面板；人工放行可被学习层观测、经审阅后入表。                                                                                                                                                                                                                                                                                  |

补充口径：

1. 裁定词表与宿主一致：`allowed-once` / `rejected`；不提供其它授权词。`next` 表示不裁定，交下一位应答者。
2. 缺省 `mode: rules`：灰区不调 LLM、直接落人工面板，零 token、零额外时延；`mode: rules+llm` 才调用灰区审查。
3. `allow.paths` / `allow.commands` 不检查升级目标模式：若一条升级请求同时命中命令或路径白名单，会按白名单放行（`deny.escalation.to` 仍优先）。要按目标模式收紧升级，请使用 `deny.escalation.to`，或不要把该命令 / 路径写进白名单。
4. 拒绝名单不是硬拒守卫：它只决定「不自动批」，被拒调用不执行；危险命令与敏感路径的最终否决仍归硬拒层（当前缺失，见边界与 [`docs/BACKLOG.md`](../docs/BACKLOG.md) #2）。
5. `tools/pre-execute` 只做参数记录与拒绝名单（第 1 层），其余层留给审批层；这样不会吞掉工具自己的 `ask` 决定。
6. 精确指纹优先于形态层；形态层命中后顺带记原文精确指纹，下一次完全相同的调用走更窄的精确层。
7. 学习层与 LLM 灰区审查解耦：形态层在 `mode: rules` 下仍生效；学习准入审阅只在学习候选入表时调用（受 `learnReview.enabled` 约束），不参与运行时裁定；两者路由解析同源（`review.provider` / `review.model` 覆盖优先，否则跟随会话模型）。
8. `c_run` 暂不纳入形态学习：只走精确指纹与 `allow.commands.c_run`（`script` 原文）。

### 人工放行学习（形态层）

把「用户在审批面板放行」也记进本会话的放行面，让同会话内**等价**调用不再弹面板。

1. **学习入口**：订阅 `session/event` 的 `approval/asked`（建配对表）→ `approval/decided`（收尾）→ `tool/result`（按 `toolCallId` 记执行成功）。只有 `decided` 为 `allowed-once` 且**不是本插件自己裁的**才算人工放行：本插件每次自动放行时自记 `callId`（容量 `selfDecidedCapacity` 缺省 512，TTL `selfDecidedTtlMs` 缺省 300000 ms），命中即跳过；拒绝 / `cancelled` / `unavailable` 不入表。取不到 `callId` 或参数原文不学也不报错。受 `enabled`、运行态非 `off`、`learnFromManual` 与 `/autoapprove learn off` 约束；关闭学习时人工放行不入表（精确指纹与形态都不学）。配对表容量 256，容量满时淘汰最早条目。
2. **同时记精确指纹**：人工放行会记一条精确指纹（`source: manual`，与 `decision` 共用同一张会话指纹表，重复批准幂等）；命令类工具再学形态。非命令工具只记精确指纹、不走形态学习。
3. **等价判定**：命令先经 `@dsh-toolset/c-parse` 的词法纯函数切段（`;` / `|` / `&` / 换行切，引号内不切）与分词（`-m"b"` 与 `-m "b"` 同形），再固定抹值：引号串 → `<msg>`、长十六进制（≥ 16 位）→ `<hex>`、纯数字 → `<n>`；**不抹**路径 / 分支名 / URL / 选项名；段首命令词永不抹成占位。引号不配对 / 空命令 / 段数 0 不学也不命中。一次调用**每一段**形态都在本会话形态表里才放行（顺序无关；缺一段不命中）；升级请求还要求目标模式一致（形态绑定当次升级目标）。
4. **A 层（基线）**：人工放行后每段形态入表即生效，**不看执行结果**。
5. **B 层（最小泛化，`learnGeneralize: off` 可关）**：同一段**第二次成功观测**（`tool/result` 的 `isError === false`）且仅值位不同时，把变化位升级为 `<v>`（如 `git push origin main` 与 `git push origin dev` → `git push origin <v>`）。段首命令词与子命令永不通配；单段变位至多 2 处（`MAX_VARIABLE_SLOTS = 2`）；路径 / 选项 / URL 不作值位；执行失败或拿不到 `tool/result` 只挡泛化、不挡 A 层。升级后清掉被新形态覆盖的旧条目。
6. **准入审阅**：候选（工具名 / 段形态 / 命令原文 / cwd / 人工放行理由 / 升级目标）批量合成**一次** LLM 请求，2 s 窗口（`LEARN_REVIEW_WINDOW_MS = 2000`）内多条候选合并；`bundle.learn.flush()` 可立即结算（测试用）。合法输出 `{results:[{id, allow, risk, reason?}]}`（单条亦接受 `{allow, risk, reason?}`）；`allow` 且 `risk ≤ review.maxRiskAllow` 才入表；单条非法 → 该条不入；整批失败 / 超时（`review.timeoutMs`）/ JSON 非法 / 路由不可用 / 审阅器缺失 → 整批不入（fail-closed，只告警）。`learnReview.enabled: false` 时跳过审阅直接按 A / B 入表；`learnReview.onFailure` 目前只有 `skip`。审阅只做准入、不参与运行时裁定；`llm.stream` 带 `purpose: "auto-approve"`、`sessionId`（有则带）、`temperature: 0`、`system: LEARN_POLICY`；路由沿用灰区审查（`review.provider` / `review.model` 覆盖优先，否则跟随会话模型）。
7. **重启回填（`learnRehydrate`，缺省 true）**：首次有命令调用走到形态层时，`coverageOf` 调 `ensureRehydrated(sessionId)` 异步触发回填，**不阻塞本次判定**（因此回填后的首次判定形态层可能尚未就绪，后续调用才生效）。回填经 `sessionQuery.readSession(sessionId)` 读会话事件（只有 `events` 为数组才采用；失败告警并按空集降级），经 `cPath.ensure(sessionId)` + 本包审计文件（`auto-approve-audit.jsonl`）的 `callId` 集排除本插件自裁；人工放行 = `approval/decided` 为 `allowed-once`、非自裁、且 `tool/result` 的 `isError === false`；只取最近 20 条（`REHYDRATE_LIMIT`），超出记一条日志；逐条过审阅（一批一次请求），通过才入表并记一次成功观测（`noteSuccess`）；一次性；数据源缺失 / 读失败 → 空集不抛。回填不重建精确指纹、不恢复升级目标（按无目标形态入表）。
8. **范围与收紧**：形态只对命令类工具 `bash` / `pwsh` / `shell` 生效（`c_run` 暂不纳入；`c_run` 的 `script` 仍可走 `allow.commands.c_run`）；非命令工具继续只走精确指纹。形态按会话共享、不按工具分表（`bash` 与 `pwsh` 在同一会话共用一张表，token 级精确比对）。每会话形态表容量 `formCapacity`（缺省 256，近似 LRU：超限淘汰最早入表条目；重复命中不重排）。形态比精确指纹宽：人工放行一次等于认可「这一类形态」；用 `/autoapprove learn off`（只停新学习，已有形态仍生效）、`/autoapprove learn undo` / `clear`、`/autoapprove clear-fingerprints` 或配置 `learnFromManual: false`（整条学习路径与形态层关闭）收紧；危险命令最终否决仍归硬拒层（当前缺失，见边界）。
9. **学习日志**：每会话首次新增形态时记一条 info 日志：`auto-approve 学习：会话 <8 位> 新增 N 条形态（本批审阅未通过 M 条；同会话后续等价调用免问）`；回填超限时另有日志。

### 沙箱升级白名单

1. **请求形态**：沙箱升级请求（`escalate sandbox to <mode>: <justification>` 或 rc.4 带主机的 `escalate sandbox to <mode> on <host> in <dir>: <justification>`）只带 `toolName` / `callId` / `reason` 等请求字段，不带工具参数与命令原文。命令 / 路径由本包的 `callId → 参数` 表提供（`tools/pre-execute` 记录，必要时回退 `session/event` 的 `tool/call`）；表未命中时该层不生效，落人工面板，不猜。
2. **目标模式**：优先从审批理由解析（兼容 rc.4 两种理由形态），其次取 `tools/pre-execute` 参数里的 `sandbox_permissions`。
3. **两维判定**：命令规则按归一化后的命令原文匹配 `match`；路径规则按归一化后的绝对路径匹配 `path`；同时目标模式必须在规则 `to` 内（规则未写 `to` 时取 `escalation.to`，两者都为空则该规则不生效）。`justification` 不参与判定（模型自陈理由可被话术诱导）。
4. **规则工具范围**：规则可写 `tools` 限定工具；缺省时命令规则适用于 `COMMAND_TOOLS`（`bash` / `pwsh` / `shell` / `c_run`），路径规则适用于带路径参数的工具。`c_run` 的普通 ask 理由是 `c-run 执行 …`，不是升级请求，也不会带升级目标。
5. **内置 `git-worktree-commit`**：`escalation.allow` 未给出时使用代码内置规则——`git add` / `git commit` / `git tag`（含 `-C <path>` 前缀）升到 `danger-full-access`，正则为 `^git +(?:-C +[^ ]+ +)?(?:add|commit|tag)(?: +[^;&|]*)?$`。主检出里的 git 写操作都在工作区内、不触发升级；worktree 的 git 目录（索引、objects、refs）在工作区外，才需要升级。正则锚定整串并排除 `;`、`&&`、`|`，避免 `git commit && <任意命令>` 被一并放行；`git commit` 会执行仓库 hook，属仓库内容、不在本层管辖。
6. **覆盖**：显式给出 `escalation.allow` 数组（含 `[]`）时整体替换内置规则，不追加；`escalation.allow` 不是数组时按空规则表 + 一条诊断处理，不回落内置。`deny.escalation.to` 优先于本层；`escalation.mode: any` 放行任何升级（仍受拒绝名单约束，不建议）。

### LLM 灰区审查

1. **触发与成本**：只在 `mode: rules+llm` 且 `review.enabled: true`，且确定性层全部未命中时调用；只对灰区调用加 1 次模型请求，名单 / 指纹 / 形态 / 只读 / 升级命中时不产生请求。`mode: rules` 与 `review.enabled: false` 下灰区直接落人工面板。
2. **请求形态**：固定策略段 `REVIEW_POLICY` + 四段数据 —— `ENVIRONMENT`（只有 cwd）/ `PROJECT_INSTRUCTIONS`（`AGENTS.md` 正文，从 cwd 向上最多 4 层、外层在前、带来源路径）/ `FILTERED_HISTORY`（只含人工指令与工具调用事实，最多 24 条、每条最多 1200 字；排除 assistant 正文、reasoning、工具结果与注入消息）/ `PENDING_ACTION`（工具名、参数、升级目标、审批理由）。`temperature: 0`，`purpose: "auto-approve"`。
3. **合法输出**（其它一律按失败处理，不猜）：

   ```json
   {"risk":"low","decision":"allow"}
   {"risk":"medium","decision":"allow"}
   {"risk":"medium","decision":"deny"}
   {"risk":"medium","decision":"deny","reason":"..."}
   {"risk":"high","decision":"deny"}
   {"risk":"high","decision":"deny","reason":"..."}
   ```

4. **非法组合**：`low` + `deny`、`high` + `allow`、`allow` 带 `reason`、成员数不对、非 JSON / 非对象、`risk` / `decision` 非法、`reason` 非字符串、流未以 `stop` 正常结束、`finish` 后仍有输出、缺终止帧、空正文，全部算失败。
5. **风险档与降级**：`low` 可直接放行；`medium` 仅在当前用户或直接父级指令明确授权动作、目标与范围且无冲突时放行；`high` 永远拒绝。解析器与策略段共同保证 `high` 恒拒。`maxRiskAllow`（缺省 `medium`）是额外上限：`allow` 且风险高于上限时降级为拒绝（`reviewerDecision: "deny"`，保留 `risk`）；设为 `low` 时 `medium` 的 allow 也会被拒绝。
6. **路由**：`review.provider` 与 `review.model` 同时非空时覆盖；否则跟随当前会话模型：观测到的 `request/header` 优先，其次会话对象的 `requestHeader()`，最后回退 `events` 旧式扫描。取不到路由按失败处理。
7. **失败兜底**（reviewer 报错 / 超时 / 输出非法 / 路由不可用 / 无 `llm` 服务 / 无审查器）：绝不静默放行。`onFailure: panel`（缺省）发一条告警并 `next()` 交人工面板；`onFailure: reject` 直接 `rejected`（`ruleId: llm:failure`、`fallback: reject`，理由告诉模型）。超时缺省 10 s；审批请求的 `signal` 会联动中止审查，超时另行结束等待，忽略 signal 的审查器也不会挂住判定。
8. **失败与面板不写审计行**：`onFailure: panel` 的判定结果是 `next`，不自动裁定、不写审计；`onFailure: reject` 写一行 `source: llm`、`ruleId: llm:failure`、`fallback: reject`。

### 审计双写

| 写入   | 载体                                                                               | 写入方式                                                                                                                                                                                                                                                                                                       | 不可用时                                                                                                                                                                                                                              |
| ------ | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 会话份 | `<会话目录>/auto-approve-audit.jsonl`（会话目录经 `cPath.ensure(sessionId)` 取得） | `appendFileSync` 同步追加；单文件达 `audit.maxBytes`（缺省 16 MiB）时保留最近一半并写一条 `truncated` marker 行，随后追加本行。                                                                                                                                                                                | **退回人工面板 + 一次警告**（fail-closed）：本次不自动裁定、不记指纹、不写项目份；`status().audit.sessionWritable = false` 并带 `degradedReason`；本进程内不再恢复。                                                                  |
| 项目份 | `c-memory` P 级，`category: approval_audit`                                        | 仅在会话份本次写入成功后异步 fire-and-forget 写入；`key = auto-approve:<sessionId>:<callId\|no-call>:<t>:<seq>`（唯一）；`text` 为同形 JSON，`tags: ["auto-approve"]`，带 `sessionId`。真实宿主里 c-memory 带 `inject` 且晚于本包 apply，故经 `ctx.inject(["cMemory"])` 晚绑定并在使用时现取（见补充口径 6）。 | 跳过（`projectSkipped` 计数 + 一次告警，**不影响裁定**）；`cMemory` 就绪前尝试会告警一次并暂标 `projectWritable=false`，服务晚到后恢复；写入失败不重试、`projectWritable` 转 `false`；`audit.project: false` 时不写、不告警、不计数。 |

审计行字段（两处同形）：

| 字段               | 类型                                                | 必填 | 说明                                                                                                                                                                                                                                                                                                                                      |
| ------------------ | --------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `t`                | ISO 时间字符串                                      | 是   | 写入时刻。                                                                                                                                                                                                                                                                                                                                |
| `sessionId`        | `string`                                            | 是   | 会话 id。                                                                                                                                                                                                                                                                                                                                 |
| `agentId`          | `string`                                            | 否   | 代理 id。                                                                                                                                                                                                                                                                                                                                 |
| `callId`           | `string`                                            | 否   | 宿主调用 id；取不到时省略。                                                                                                                                                                                                                                                                                                               |
| `toolName`         | `string`                                            | 是   | 工具名。                                                                                                                                                                                                                                                                                                                                  |
| `outcome`          | `allowed-once \| rejected`                          | 是   | 自动裁定的结果；人工放行不写审计行（见补充口径）。                                                                                                                                                                                                                                                                                        |
| `source`           | `rule \| fingerprint \| readonly \| upgrade \| llm` | 是   | 裁定来源（`upgrade` 即沙箱升级白名单；形态层命中记 `fingerprint`）。                                                                                                                                                                                                                                                                      |
| `ruleId`           | `string`                                            | 否   | 命中的规则 id 或合成 id：`deny.tools:<tool>`、`deny.escalation:<target>`、`deny.missingArguments`、`fingerprint:<hash>`、`fingerprint:form`、`readonly:<tool>`、`allow.commands:<tool>:<index>` / `allow.paths:<tool>:<index>`、升级规则 id（缺省 `escalation:<index>`）或 `escalation:any`、`mode:all`、`llm:<risk>`、`llm:failure` 等。 |
| `risk`             | `low \| medium \| high`                             | 否   | 仅 `source: llm`。                                                                                                                                                                                                                                                                                                                        |
| `reviewerDecision` | `allow \| deny`                                     | 否   | 仅 `source: llm`；被风险上限降级时为 `deny`。                                                                                                                                                                                                                                                                                             |
| `reviewerModel`    | `string`                                            | 否   | 仅 `source: llm`，形如 `<provider>/<model>`。                                                                                                                                                                                                                                                                                             |
| `fallback`         | `reject`                                            | 否   | 仅 LLM 失败且 `onFailure: reject` 时出现；`panel` 兜底不自动裁定、不写审计行。                                                                                                                                                                                                                                                            |
| `mode`             | `off \| rules \| rules+llm \| all`                  | 是   | 裁定时的运行态模式。                                                                                                                                                                                                                                                                                                                      |
| `fingerprintHash`  | `string`                                            | 否   | 等价调用的指纹（sha256 前 16 位）；仅 `allowed-once` 带（拒绝不带；形态层命中带原文精确指纹）；不记参数原文。                                                                                                                                                                                                                             |

补充口径：

1. **不记录参数原文、命令全文、提示词与模型原文**，只记指纹哈希与规则 id，避免把凭据 / 敏感路径写进日志。
2. 会话份是权威记录：创建审计写入器时 `cPath` 缺失即降级；`cPath.ensure` 失败、截断失败、追加失败都会降级并告警一次。写入当下才发现不可用时，本次判定退回人工面板（不缓存、不记指纹）。
3. 进程内保留最近 200 条成功写入的会话审计行（新 → 旧），供 `/autoapprove log` 与服务面 `recent(n)` 读取；`dispose` 清空。写失败的会话行不进入 `recent`。
4. 项目份写在项目目录的 `.dsh/memory/project.db`（`c-memory` P 级）；建议项目 `.gitignore` 加 `.dsh/memory/`，或用 `audit.project: false` 关闭。
5. **人工放行不写自动裁定审计行**：人工放行是 `next` 结果，不落审计；人工来源体现在精确指纹与形态的 `source: manual`、`forms()` / `learn list` 与每会话首次学习日志；`source` 仍保持五值（形态层命中复用 `fingerprint`）。回填同样不写审计行。
6. **项目份的 cMemory 晚绑定**：真实宿主里 `c-memory` 带 `inject: [cTool, cCommand, cPath]`，既晚于本包 apply，其服务又对未声明 inject 的插件上下文经 `ctx.get` 不可见；本包用 `ctx.inject(["cMemory"], …)` 晚绑定（无 inject 的极简 ctx 回落 `readService`），审计侧每次现取；cMemory 未就绪时项目份先告警一次并跳过，就绪后恢复为 `可用`。会话份仍是权威；项目份失败不影响裁定。

### `/autoapprove` 命令面

经 `cCommand` 登记，命令名为 `autoapprove`；只改当前进程运行态（重启回落配置），不写会话事件、不改 profile 文件。共 7 个子命令：`status` / `mode` / `on` / `off` / `log` / `clear-fingerprints` / `learn`。

| 子命令                                           | 参数                                      | 行为与回执                                                                                                                                                                                   |
| ------------------------------------------------ | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/autoapprove`（无参）                           | 无                                        | 等价 `status`。                                                                                                                                                                              |
| `/autoapprove status`                            | 无                                        | 渲染状态快照（见下）。                                                                                                                                                                       |
| `/autoapprove mode <rules\|rules+llm\|all\|off>` | `mode` 必填，枚举校验                     | 切运行态模式；成功回执 `auto-approve: 模式已切到 <mode>`，`off` 回执 `auto-approve: 已关闭（未命中的请求回到审批面板）`；非法值回执 `用法: /autoapprove mode <rules\|rules+llm\|all\|off>`。 |
| `/autoapprove on`                                | 无                                        | 等价 `mode rules`；回执 `auto-approve: 已开启（模式 rules）`。                                                                                                                               |
| `/autoapprove off`                               | 无                                        | 等价 `mode off`；回执 `auto-approve: 已关闭（未命中的请求回到审批面板）`。                                                                                                                   |
| `/autoapprove log [n]`                           | `n` 数字可选，缺省 10；非正 / 非法回落 10 | 最近 n 条进程内自动裁定：`<t> 放行\|拒绝 <toolName> 来源=<source> [规则=<ruleId>] [风险=<risk>]`；不含参数原文；无记录时回执 `auto-approve: 本进程还没有自动裁定记录`。                      |
| `/autoapprove clear-fingerprints`                | 无                                        | 清空进程内已批准的精确指纹（全部会话；含 `decision` 与 `manual` 来源；不动形态表），回执 `auto-approve: 已清空 N 条会话指纹`。                                                               |
| `/autoapprove learn ...`                         | 见下表                                    | 管理人工放行学来的形态；无 action 等价 `learn list`。                                                                                                                                        |

`learn` 子树（`/autoapprove learn` 无 action 等价 `learn list`）：

| 子命令                 | 参数        | 行为与回执                                                                                                                                                                                                                                                                      |
| ---------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `learn` / `learn list` | 无          | 列形态：只列当前会话（`activeSessionId`），取不到会话时列全部；每行 `<8 位形态 id> <段形态> · <工具> · 来源=<source>[ · 升级 <target>]`。空表回执 `auto-approve: 本会话 <8 位>没有学来的形态` 或 `auto-approve: 全部会话没有学来的形态`；非空首行 `<范围>学来的形态（N 条）:`。 |
| `learn off`            | 无          | 关闭运行态学习：回执 `auto-approve: 学习已关闭（人工放行不再入表；已有形态仍生效）`；不动已有形态与运行时裁定。                                                                                                                                                                 |
| `learn on`             | 无          | 重新开启学习：回执 `auto-approve: 学习已开启（人工放行照常入表）`。                                                                                                                                                                                                             |
| `learn undo <hash>`    | `hash` 必填 | 撤一条形态（支持完整 id 与 8 位前缀；只在当前会话内找，取不到会话则全部会话）；回执 `auto-approve: 已撤销 N 条形态`；未匹配 `auto-approve: 没有匹配 <hash> 的形态（支持完整 id 与 8 位前缀）`；缺参 `用法: /autoapprove learn undo <形态 id>（见 learn list）`。                |
| `learn clear`          | 无          | 清空本会话形态（取不到会话则全部会话）；回执 `auto-approve: 已清空 N 条学来的形态（本会话\|全部会话；不影响运行时裁定与精确指纹）`。                                                                                                                                            |

`/autoapprove status` 的输出逐行如下（`status()` 快照的文本渲染）：

```text
auto-approve: 已启用|已关闭
模式: <mode>（配置默认 <configuredMode>）
LLM 审查: 开启（路由 <llmRoute>）|关闭
名单: 只读类 N · 白名单 N · 拒绝名单 N · 升级白名单 N
本会话指纹: N
学习（人工放行）: 开启 · 形态 N|关闭
审计（会话）: <路径|可用|不可用（原因）> · N 行[ · 已截断]
审计（项目）: 可用|跳过（已跳过 N 行）
```

口径说明：

1. `enabled` 取 `config.enabled && runtime.mode !== "off"`；`llmEnabled` 取运行态模式为 `rules+llm` 且 `review.enabled`；`llmRoute` 为 `session`（跟随会话）或 `<provider>/<model>`（配置覆盖）。
2. 名单计数：`只读类` = `readonlyTools.length`；`白名单` = `allow.commands` 与 `allow.paths` 规则数之和；`拒绝名单` = `deny.tools` 与 `deny.escalation.to` 条目数之和；`升级白名单` = 归一后的升级规则数（缺省含内置 `git-worktree-commit`，故缺省为 1）。
3. `本会话指纹` 取进程内精确指纹总数（全部会话之和）；`学习（人工放行）` 由 `learnEnabled` 真值渲染：`learnFromManual && enabled && 运行态 mode !== off && learner.isEnabled()`；为真显示 `开启 · 形态 N`（N 为全部会话形态总数），否则显示 `关闭`（`/autoapprove learn off` 或 `learnFromManual: false` 时关闭；已有形态仍保留在形态表并计数，`learn off` 下仍生效）。
4. `clear-fingerprints` 与 `status` 的「本会话」文案沿用旧口径，实现按进程内全量指纹表清空 / 计数；`learn clear` / `learn undo` 在能取到活动会话时按会话收窄（见「已知边界」）。
5. `learn` 写操作不动运行时裁定与精确指纹表：`learn clear` 只清形态，`learn off` 只切学习开关；精确指纹用 `clear-fingerprints`。
6. `learn` 句柄由 `index` 装配始终注入：`learnFromManual: false` 时 `learn off/on` 仍可切换运行态开关，但学习路径因配置关闭而不生效（`learningActive()` 为假，`status().learnEnabled` 仍为 false）；`learn === undefined` 的「学习层不可用（配置 learnFromManual: false）」/「学习层不可用」分支只在直接调用 `buildAutoApproveCommand` / 注入未传 `learn` 句柄的场景出现。

### `autoApprove` 服务面

`apply` 经 `provide("autoApprove", service)` 暴露，并经 `ctx.get("autoApprove")` 可取；服务面与 `createBundle` 返回的 `bundle.service` 是同一份。

| 方法                | 返回 / 行为                                                                                                                                                                                                                                                       |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status()`          | `AutoApproveStatus`：`enabled` / `mode` / `configuredMode` / `llmEnabled` / `llmRoute` / `readonlyTools` / `allowRules` / `denyRules` / `upgradeRules` / `fingerprints` / `forms` / `learnEnabled` / `audit`；`forms` 为全部会话形态总数，`learnEnabled` 为真值。 |
| `recent(n?)`        | 进程内最近 n 条审计行（新 → 旧，上限 200；缺省 10）。                                                                                                                                                                                                             |
| `fingerprints()`    | 全部会话的指纹视图 `FingerprintView[]`（按会话 id 升序、会话内按批准时间升序；含 `sessionId` / `fingerprintHash` / `toolName` / `approvedAt` / `source`，`source` 为 `decision` 或 `manual`）。                                                                   |
| `forms(sessionId?)` | 学来的形态视图 `FormView[]`：缺省全部会话（按会话 id 升序、会话内按入表时间升序），给 `sessionId` 只取该会话；字段 `sessionId` / `formHash` / `form` / `toolName` / `source` / `target?` / `approvedAt`；无形态返回 `[]`。                                        |
| `setMode(mode)`     | 运行态切换模式（`off` 等价关闭）；只影响当前进程，立即生效。                                                                                                                                                                                                      |

`status().audit` 为 `AuditHealth`：`sessionWritable` / `degradedReason?` / `sessionFilePath?` / `projectWritable` / `projectSkipped` / `sessionLines` / `truncated`。`AutoApproveBundle` 为 `{ dispose, service, runtime, learn }`：

1. `runtime`：含 `context.forms`（`FormStore`）与 `context.learn`（学习层钩子）；`statusOf(config, runtime, audit, fingerprints, forms?, learner?)` 为 5 / 6 参可省略的兼容签名。
2. `learn`（`Learner`）：`observe(sessionId, event)` / `setEnabled(on)` / `isEnabled()` / `rehydrate(sessionId)` / `flush()` / `dispose()`，以及 `LearnHooks` 的 `noteSelfDecision(callId?)` / `ensureRehydrated(sessionId)`；供测试、诊断与 `/autoapprove learn` 写操作句柄使用，不写盘、不发事件。
3. 启动日志（一次）：`auto-approve mounted: mode=… readonly=… allow=… deny=… upgrade=… llm=… learn=on|off forms=N audit.session=… audit.project=…`，其中 `learn` / `forms` 取 `status().learnEnabled` / `status().forms`。
4. 包入口 re-export 学习层公共符号：`createLearner`、`LEARN_REVIEW_WINDOW_MS`、`readAuditCallIds`、`REHYDRATE_LIMIT`、`admitLearnOutcome`、`commandOfCall`、`FormStore`、`formHash`、`formOfCommand`、`maskToken`、`matchesForm`、`mergeForm`、`segmentForm`、`splitCommandSegments`、`tokenizeSegment`、`MAX_VARIABLE_SLOTS`、占位符常量（`VALUE_PLACEHOLDER` / `QUOTED_PLACEHOLDER` / `HEX_PLACEHOLDER` / `NUMBER_PLACEHOLDER`）与相关类型（`Learner` / `LearnerOptions` / `LearnHistory` / `LearnHooks` / `CommandToken`），完整清单见 `src/index.ts:616-643`。

### `c_run` 的 `callId` 对齐

1. 审批请求载荷本身不带工具参数；本包靠 `tools/pre-execute` 记录的 `callId → 参数` 表反查命令 / 路径原文。
2. `c_run` 的审批请求（`c-run` 配置 `approval: ask` 时）由 `c-run` 经 `ctx.approval.request({ agent, toolName: "c_run", reason, callId? })` 发出。`c_run` 工具执行体从执行上下文取 `callId` 透传到 `RunExecInput.callId` → `CRunService.exec` → `ensureApproved` → 审批请求，因此本包可以把审批请求与 `tools/pre-execute` 记录的 `c_run` 参数对齐。
3. `c_run` 的参数键为 `language` / `script`；`allow.commands.c_run` 按 `script` 原文匹配（与 `bash` 的 `command` 同属 `COMMAND_TOOLS`）。`callId` 缺失或未配命令白名单时，`c_run` 的 ask 请求落人工面板。
4. `c_run` 缺省 `approval: never`，不经过审批链；要让它参与自动裁定，需在 `c-run` 配置里设 `approval: ask`。
5. `c_run` 暂不纳入形态学习：人工放行的 `c_run` 只记精确指纹（`script` 原文指纹），不产生形态候选；`c_run` 的 `script` 仍可走 `allow.commands.c_run`；`c_run` 审批不产生升级目标。

### TUI `/policy` 的 `never` 语义

1. 宿主审批策略只有 `ask` / `never`；`never` 在审批服务内部、链分发之前短路为 `rejected`，表现为「不弹审批面板；需审批的调用直接拒绝」，**不是**自动放行。
2. TUI 的 `/policy`（无参开两态面板、带参直写）已按此语义更正：`never` 选项标签为 `never`，说明为「不弹审批面板；需审批的调用直接拒绝」；直写提示共用同一文案。`TUI/README.md` 的命令表与状态选项面板说明同步。
3. `never` 下本包收不到审批请求；要让自动裁定生效，审批策略须为 `ask`（或某个 permission preset 写入的 `ask`）。

### 已知边界

以下为按当前实现写明的口径差异与风险（追踪文档偏差 16–19 与二期新增）：

1. **`clear-fingerprints` 清全部会话**：`clear-fingerprints` 清空进程内全部会话的精确指纹，`status().fingerprints` 与 `status().forms` 都是全部会话计数；命令描述文案仍写「本会话」（旧代同款；追踪文档偏差 16）。
2. **`enabled: false` 时 `llmEnabled` 仍可能为 `true`**：`enabled: false` 且 `mode: rules+llm` 时 `status.llmEnabled` 仍为 `true`（`reviewActive` 不叠加 `enabled`）；但运行时仍不裁定、不写审计（追踪文档偏差 17）。
3. **白名单不校验升级目标**：`allow.commands` / `allow.paths` 命中升级请求时不检查目标模式（`deny.escalation.to` 仍优先；追踪文档偏差 18）。
4. **缺参快照指纹退化**：`arguments === undefined` 时指纹只含工具名与升级目标；`needsArguments` 未命中的工具若经灰区 LLM 或 `mode: all` 放行一次，后续同名无参请求可能命中指纹（追踪文档偏差 19）。
5. **无硬拒层**（[`docs/BACKLOG.md`](../docs/BACKLOG.md) #2）：只读类、精确指纹、白名单、形态层与 LLM 放行都缺命令 / 敏感路径的最终否决；形态层比精确指纹更宽，人工放行一次等于认可一类形态；`mode: rules` 不调 LLM 时灰区不审。
6. **`c_run` 不纳入形态学习**；形态按会话共享、不按 shell 工具分表（`bash` 与 `pwsh` 同会话共用一张表）。
7. **回填的范围与时机**：`learnRehydrate` 默认开启；回填在首次有命令调用走到形态层时异步触发、不阻塞本次判定；只取最近 20 条人工放行，超出记日志后丢弃；不重建精确指纹、不恢复升级目标（按无目标形态入表）；`sessionQuery` 缺失 / 读失败 / 事件非数组 → 空集。
8. **`/autoapprove learn` 作用域依赖活动会话**：`learn list` / `undo` / `clear` 依赖 `activeSessionId(ctx)`（`agents.list()` 中第一个带会话 id 的 agent）；取不到会话时 `list` 列全部、`undo` / `clear` 作用于全部会话。
9. **`learn off` 只停新学习**：关闭后人工放行不再入表（精确指纹与形态都不学），已有形态仍生效；`learnFromManual: false` 关闭整条学习路径与形态层（已有形态仍保留在表中并计入 `status().forms`，但不参与匹配）。`learn` 句柄由 `index` 始终注入；`learn === undefined` 的「学习层不可用」只在单测 / 注入未传句柄时出现。
10. **人工放行不写自动裁定审计行**：审计 `source` 仍五值，人工来源只体现在 `source: manual` 的指纹 / 形态与学习日志；回填不写审计行。
11. **审阅输出 id 解析宽松**：`parseLearnDecisions` 沿用 `parseInt` 口径，字符串 id 如 `"1.5"` 会落到索引 1（`"1abc"` 同理）；非整数 / 越界 / 非数字 id 对应候选不入表。`learnReview.onFailure` 目前只有 `skip`（整批不入，fail-closed）；`learnReview.enabled: false` 跳过审阅直接入表，风险自负。
12. **学习审阅 fail-closed 偏保守**：宽形态叠加提权目标（如 `echo <msg>` + `danger-full-access`）会被 LLM 审阅拒绝（`allow: false, risk: medium/high`），不产生形态、同形第二次仍弹面板；窄只读形态（如 `git log -n <n> --oneline` + 同目标）可获 `allow: true, risk: low` 并入表。是否入表以实际审阅为准；`learnReview.enabled: false` 可显式跳过审阅（风险自负）。
13. **真机验收口径（b7）**：真实 profile 同步与重启已由用户完成并核对（`fff` 19:27 含 b6，`cordis.patch.yml` 未改）；按用户指示，验收在临时 `DSH_HOME`（真实 profile 副本 + 真实模型网关）模拟执行，未写真实 `~/.dsh`。真实 profile 上的逐项实测未执行，用户 2026-12-24 手动裁定 b7 通过；真实 `$HOME` 外部写入、回填、`learn undo/off/on`、`clear-fingerprints` 未在模拟逐项复测（由单测 / 集成与 e2e 覆盖）；模拟中发现并修复的 cMemory 晚绑定已由用户 21:59 再次 `--sync` 并重启纳入真实 `fff`（审计 / 入口 mtime 21:59:45）。

## 配置

写在 profile 的 `cordis.patch.yml` 该条目下的 `config`；宿主不校验，缺省由本包 `resolveConfig` 给出。包内 `cordis.patch.yml` 只声明 `- insert:` 条目，不带默认 `config`；缺省配置在代码中（包括内置 `git-worktree-commit` 升级规则）。

非法取值一律**回落缺省**并（多数键）记一条诊断，永不抛错：本插件的保守方向是「不自动批」，丢弃非法规则是安全方向；学习键非法同样回落缺省并记诊断。

### 完整配置示例

```yaml
- id: auto-approve
  name: "@dsh-toolset/auto-approve"
  config:
    enabled: true # 缺省 true；仅显式 false 关闭
    mode: rules+llm # off | rules | rules+llm | all（缺省 rules）
    readonlyTools:
      [
        read,
        read_image,
        grep,
        glob,
        c_file_structure,
        c_file_search,
        c_file_refs,
        c_log,
        c_flow_status,
      ]
    bypassTools: [run_code]
    gateTools: []
    fingerprintCapacity: 256 # 单会话指纹表容量（1..4096）
    callTableCapacity: 256 # callId → 参数 表容量（1..4096）
    learnFromManual: true # 是否从人工面板放行学习（缺省 true；false 关闭整条学习路径与形态层）
    learnGeneralize: on # 最小泛化 B 层：on（缺省）| off
    learnReview:
      enabled: true # 学习结果先经 LLM 准入审阅（缺省 true）
      onFailure: skip # 目前只有 skip（整批不入，fail-closed）
    formCapacity: 256 # 单会话形态表容量（1..4096）
    selfDecidedCapacity: 512 # 自记集合容量（1..4096）
    selfDecidedTtlMs: 300000 # 自记集合保留窗口（1000..86400000 毫秒）
    learnRehydrate: true # 重启后首次用到形态层时回读会话历史回填
    allow:
      paths:
        read: ["^/var/log/"]
        write: ["^/w/tmp/"]
      commands:
        bash: ['^git (status|diff|log|show)\b']
        c_run: ["^echo "]
    deny:
      tools: ["mcp__*"] # 永不自动批的工具
      escalation:
        # 任何工具升到这些档一律拒绝（优先于 escalation.allow 与内置规则）
        # to: ['danger-full-access']
      missingArguments: false # 缺参时：false 落面板；true 直接拒绝
    escalation:
      mode: match # match（缺省）| any（不建议）
      # to: [workspace-write] # 规则未写 to 时的目标模式兜底
      allow:
        - id: git-worktree-commit # 缺省内置规则；此处显式给出即覆盖内置（不再追加）
          match: "^git +(?:-C +[^ ]+ +)?(?:add|commit|tag)(?: +[^;&|]*)?$"
          to: [danger-full-access]
        - id: logs-write
          path: "^/var/log/"
          to: [workspace-write]
    review:
      enabled: true # 缺省 true；只有 mode: rules+llm 时才真的调用
      # provider: some-provider # provider + model 同时给出才覆盖；缺省跟随当前会话模型
      # model: some-model
      timeoutMs: 10000 # 单次审查超时（100..600000）；学习审阅同样沿用
      maxRiskAllow: medium # low | medium | high（允许自动放行的最高风险档；学习准入同用）
      onFailure: panel # panel（缺省，交人工 / 原路径）| reject（直接拒）
    audit:
      project: true # 项目份（c-memory P 级）；false 关闭跨会话留痕
      maxBytes: 16777216 # 会话份单文件上限（64 KiB..1 GiB；缺省 16 MiB）
```

### 配置键表

| 键                                 | 类型                               | 缺省                                        | 作用                                                                                                             |
| ---------------------------------- | ---------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `enabled`                          | `boolean`                          | `true`                                      | 总开关；仅显式 `false` 关闭。关闭后不裁定、不写审计、不记指纹、不学习。                                          |
| `mode`                             | `off \| rules \| rules+llm \| all` | `rules`                                     | 生效模式；`off` 等价关闭；`all` 放行灰区与名单外调用（仍受拒绝名单、bypass / gateTools、缺参闸门约束；不建议）。 |
| `readonlyTools`                    | `string[]`                         | 9 项内置清单（见下）                        | 只读类工具清单；覆盖内置清单，空数组即关闭该层。                                                                 |
| `bypassTools`                      | `string[]`                         | `["run_code"]`                              | 不参与自动裁定的工具名（精确或 `*` 结尾前缀通配）；`run_code` 是传输层，内层调用各自单独判；优先于 `gateTools`。 |
| `gateTools`                        | `string[]`                         | `[]`                                        | 非空时只审这些工具；空 = 不过滤（除 `bypassTools`）。                                                            |
| `fingerprintCapacity`              | `number`                           | `256`（1..4096）                            | 单会话指纹表容量（近似 LRU）。                                                                                   |
| `callTableCapacity`                | `number`                           | `256`（1..4096）                            | `callId → 参数` 表容量（近似 LRU）；学习层成功执行标记表同样沿用此容量。                                         |
| `allow.paths`                      | `{ [tool]: string[] }`             | `{}`                                        | 路径白名单：按工具名分节的路径正则表；匹配归一化后的绝对路径。                                                   |
| `allow.commands`                   | `{ [tool]: string[] }`             | `{}`                                        | 命令白名单：按工具名分节的命令正则表；匹配归一化后的命令原文（`c_run` 取 `script`）。                            |
| `deny.tools`                       | `string[]`                         | `[]`                                        | 永不自动批的工具；精确或 `*` 结尾前缀通配；命中即 `rejected`，优先于一切放行与 LLM。                             |
| `deny.escalation.to`               | `string[]`                         | `[]`                                        | 禁止升级到的目标模式；优先于 `escalation.allow` 与内置规则。                                                     |
| `deny.missingArguments`            | `boolean`                          | `false`                                     | `false`：判据需要参数而取不到时落人工面板；`true`：直接拒绝（`ruleId: deny.missingArguments`）。                 |
| `escalation.mode`                  | `match \| any`                     | `match`                                     | `match` 须命中 `allow` 规则；`any` 放行任何升级（不检查 `match` / `to`，仍受拒绝名单约束）。                     |
| `escalation.to`                    | `string[]`                         | `[]`                                        | 规则未写 `to` 时的目标模式兜底。                                                                                 |
| `escalation.allow`                 | `(CommandRule \| PathRule)[]`      | `undefined`（用内置 `git-worktree-commit`） | 沙箱升级白名单；显式数组（含 `[]`）整体替换内置；非数组按空规则 + 诊断处理。                                     |
| `review.enabled`                   | `boolean`                          | `true`                                      | 灰区审查开关；只有 `mode: rules+llm` 时才真的调用。                                                              |
| `review.provider` / `review.model` | `string`                           | 未设置                                      | 审查路由覆盖；两者同时非空才生效，否则跟随当前会话模型；学习准入审阅沿用同一路由。                               |
| `review.timeoutMs`                 | `number`                           | `10000`（100..600000）                      | 单次审查超时（毫秒）；学习审阅沿用同一超时。                                                                     |
| `review.maxRiskAllow`              | `low \| medium \| high`            | `medium`                                    | 允许自动放行的最高风险档；超出上限的 allow 降级为拒绝；学习准入审阅同用。                                        |
| `review.onFailure`                 | `panel \| reject`                  | `panel`                                     | 审查失败 / 超时 / 非法输出 / 无路由的兜底；两者都不静默放行。                                                    |
| `audit.project`                    | `boolean`                          | `true`                                      | 项目份（`c-memory` P 级 `approval_audit`）开关；`false` 时不写、不告警、不计数。                                 |
| `audit.maxBytes`                   | `number`                           | `16777216`（64 KiB..1 GiB）                 | 会话份单文件上限；达上限保留最近一半并写 `truncated` marker。                                                    |

学习键（人工放行学习，均已生效；非法值回落缺省并记诊断）：

| 键                      | 类型        | 缺省     | 作用                                                                                   |
| ----------------------- | ----------- | -------- | -------------------------------------------------------------------------------------- |
| `learnFromManual`       | `boolean`   | `true`   | 是否从人工面板放行学习；`false` 时整条学习路径（人工精确指纹与形态）与形态层都不启用。 |
| `learnGeneralize`       | `on \| off` | `on`     | 是否做最小泛化（B 层）；`off` 只保留逐段精确形态。                                     |
| `learnReview.enabled`   | `boolean`   | `true`   | 学习结果是否先经 LLM 准入审阅；`false` 时按 A / B 直接入表。                           |
| `learnReview.onFailure` | `skip`      | `skip`   | 审阅失败兜底；目前只有 `skip`（整批不入表，fail-closed）。                             |
| `formCapacity`          | `number`    | `256`    | 单会话形态表容量（1..4096，近似 LRU）。                                                |
| `selfDecidedCapacity`   | `number`    | `512`    | 「本插件自己裁过」的自记集合容量（1..4096）。                                          |
| `selfDecidedTtlMs`      | `number`    | `300000` | 自记集合保留窗口（1000..86400000 毫秒）。                                              |
| `learnRehydrate`        | `boolean`   | `true`   | 首次用到形态层时回读会话历史做回填（一次性、最多 20 条、不阻塞本次判定）。             |

### 内置只读清单与行为开关

1. **默认只读清单（9 项）**：`read` / `read_image` / `grep` / `glob` / `c_file_structure` / `c_file_search` / `c_file_refs` / `c_log` / `c_flow_status`。按新代工具面适配：不含 `bash`（只读性在文本层面不可靠）、`c_run` / `c_memory` 等可写面；`c_tool_query` 会改变工具揭示面，不列入。用户给 `readonlyTools` 时整体覆盖；给空数组关闭只读层。
2. **`bypassTools`**：缺省 `["run_code"]`。`run_code` 是传输层，内层调用已各自单独判一次；被 bypass 的工具一律 `next()`（连拒绝名单也不判）。
3. **`gateTools`**：非空时只审白名单里的工具；与 `bypassTools` 同时命中时 bypass 优先。
4. **路径 / 命令参数键**：路径键 `file_path` / `path` / `target` / `file` / `root` / `paths`；命令键 `command`（`bash` / `pwsh` / `shell`）与 `script`（`c_run`）。命令 / 路径类工具为 `bash` / `pwsh` / `shell` / `c_run`（`COMMAND_TOOLS`）；`SHELL_TOOLS`（不含 `c_run`）是学习层形态学习范围（`commandOfCall` 只认 `bash` / `pwsh` / `shell`）。
5. **白名单正则**：规则 id 按序合成 `allow.paths:<tool>:<index>` / `allow.commands:<tool>:<index>`；非法正则被忽略并记一条诊断；非字符串项被过滤。
6. **升级规则字段**：`{ id?, match?, path?, to?, tools? }`；`match`（命令）与 `path`（路径）二选一，同时给出时按 `match` 生效并记诊断；两者都无或 `to` 为空（含兜底后）时该规则被忽略并记诊断；`id` 缺省为 `escalation:<index>`。
7. **学习词法**：`splitCommandSegments` / `tokenizeSegment` 来自 `@dsh-toolset/c-parse` 根入口（词法纯函数，本包不维护副本）；`c-parse` 的 `balanced: false`（引号不配对）直接判为不可学 / 不命中。

## 安装与挂载

1. **包形态**：独立包 `@dsh-toolset/auto-approve`（`name = "auto-approve"`，`provide = ["autoApprove"]`，`inject = ["approval", "tools"]`）。`package.json` 声明 `dsh.bundle.patch: ./cordis.patch.yml`；依赖 `c-command` / `c-memory` / `c-path` / `c-parse`（`link:`）：`c-command` / `c-memory` / `c-path` 运行时经 `readService` 可选读取，不直接 import 这些包的服务面；`c-parse` 经根入口 import 词法纯函数（`splitCommandSegments` / `tokenizeSegment`，编译期纯函数依赖，不调用其服务面）。另可选读取 `llm`（灰区审查与学习准入审阅）、`sessions` / `agents`（路由、会话对象与活动会话）、`sessionQuery`（回填读会话事件）。
2. **包内 `cordis.patch.yml`**：只做一条 `- insert:`（`id: auto-approve`、`name: '@dsh-toolset/auto-approve'`），不带默认 `config`；缺省由 `resolveConfig` 给出。
3. **加载顺序与清单**：`scripts/install.sh` 的 `canonical_pkgs` 与 `scripts/test-parallel.sh` 的 `default_pkgs` 已将 `auto-approve` 排在 `c-group` 后、`TUI` 前；`profiles/new-gen-batch7/package.json` 的 `dependencies` 与 `dsh.profile.bundles` 同样顺序；`scripts/test-install.sh` 与 `dev/standard` 的 21 包 / 20 插件计数断言同步。期望运行顺序：`c-boundary`（`prepend`）→ auto-approve → TUI。
4. **安装与更新**：仓库根执行 `sh scripts/install.sh`（默认全量 21 包；生成主 profile 与伴随 profile，后者 `link:` 便于开发）；真实 profile 的同步与重启需用户同意，不在插件安装范围内自动执行。开发期只改本包时：`pnpm -C auto-approve run build`。
5. **用户层配置**：在 profile 的 `cordis.patch.yml` 按 `id` 覆盖该条目的 `config`（`name` 必须与原条目一致）；`config` 是整键替换，未重述的键由本包 `resolveConfig` 回落缺省。示例：

   ```yaml
   - id: auto-approve
     name: "@dsh-toolset/auto-approve"
     config:
       mode: rules+llm
       learnReview:
         enabled: false # 没有可用 LLM 时可跳过学习准入审阅（风险自负）
       review:
         timeoutMs: 15000
   ```

## 快速上手

1. 挂载后查看状态：`/autoapprove` 或 `/autoapprove status`。缺省 `mode: rules`，只读类与内置 `git-worktree-commit` 升级规则可自动放行，其余灰区落人工面板；`升级白名单` 计数应为 1；`学习（人工放行）` 缺省显示 `开启 · 形态 0`。
2. 运行态切换（只影响当前进程，重启回落配置）：
   - `/autoapprove mode rules+llm`：灰区交给 LLM 审查（需 `llm` 服务可用且路由可得）。
   - `/autoapprove off`：立刻关闭自动裁定，未命中请求全部回到审批面板；`/autoapprove on` 恢复 `rules`。
3. 查看最近自动裁定：`/autoapprove log` 或 `/autoapprove log 20`；只显示时间、放行 / 拒绝、工具名、来源、规则 id、风险，不含参数原文。
4. 清空精确指纹：`/autoapprove clear-fingerprints`（全部会话）；之后同类调用重新判定。
5. 让 `c_run` 参与自动裁定：在 `c-run` 条目配置 `approval: ask`，并按需配置 `allow.commands.c_run`（如 `['^echo ']`）；否则 `c_run` 缺省 `never`，不经过审批链。
6. 人工放行学习：
   - 在审批面板放行一次 `bash` / `pwsh` / `shell` 命令后，等待 2 s 审阅窗口结算（或测试中 `bundle.learn.flush()`），`/autoapprove learn` 查看本会话形态；`/autoapprove status` 的形态计数同步增加。
   - 同会话内同形不同值的命令（如 `git commit -m "a"` 之后 `git commit -m "b"`）直接命中形态层，不再弹面板；上线前可先看 `/autoapprove learn list` 核对形态。
   - 收紧：`/autoapprove learn undo <8 位 id>`、`/autoapprove learn clear`、`/autoapprove learn off`（只停新学习、已有形态仍生效）；要整条关闭学习与形态层，配置 `learnFromManual: false`。
   - 没有可用 LLM 时，学习准入审阅会按 `skip` 整批不入；可配 `learnReview.enabled: false` 跳过审阅直接入表（风险自负）。
7. 确认审批策略：`/policy ask` 下自动裁定才生效；`/policy never` 会让所有需要审批的调用直接拒绝（不弹面板、也不是自动放行）。
8. 配置示例（按需写入 profile）：
   - 只放行某类命令：`allow.commands: { bash: ['^git (status|diff|log|show)\b'] }`。
   - 只允许升级到 `workspace-write` 的日志写入：`escalation.allow: [{ id: logs, path: '^/var/log/', to: [workspace-write] }]`（显式数组会覆盖内置 `git-worktree-commit`，需要保留时请一并写出）。
   - 拒绝某些工具并禁止升到全权沙箱：`deny.tools: ['mcp__*']`、`deny.escalation.to: ['danger-full-access']`。
   - 灰区审查与学习审阅固定路由：`review: { provider: <provider>, model: <model> }`。

## 目录结构

| 路径                                               | 职责                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/index.ts`                                     | 插件入口：`apply` / `createBundle`、三处监听绑定（`session/event` 同时喂学习层）、`autoApprove` 服务面、`/autoapprove` 登记与学习句柄注入、`learnReviewerOf` / `historyOf` 装配、启动日志与告警出口、路由解析 `lastRoute`、状态快照 `statusOf`（`forms` / `learnEnabled` 真值）、`dispose`、学习层符号 re-export。 |
| `src/types.ts`                                     | 公开契约与宿主结构类型：模式 / 裁定 / 审计行 / 服务面 / 状态（含 `forms` / `learnEnabled`）/ 视图类型（`FingerprintView` / `FormView` / `FormSource`），`readService` 受保护读取。                                                                                                                                 |
| `src/config.ts`                                    | 配置归一 `resolveConfig`（含全部学习键）、缺省值与诊断、`DEFAULT_READONLY_TOOLS`、`COMMAND_TOOLS` / `SHELL_TOOLS`、内置升级规则 `DEFAULT_ESCALATION_ALLOW`、`reviewActive`。                                                                                                                                       |
| `src/patterns.ts`                                  | 纯函数：命令 / 路径归一、升级目标解析、参数解析、参数取值、工具名通配、目标模式比较。                                                                                                                                                                                                                              |
| `src/rules.ts`                                     | 纯规则层：拒绝名单、只读类、路径 / 命令 / 升级白名单、`needsArguments`、拒绝文案、bypass / gate 判定。                                                                                                                                                                                                             |
| `src/fingerprint.ts`                               | 等价指纹计算（对象键排序规范化 + sha256 前 16 位）与单会话有界指纹表（`source: decision \| manual`）。                                                                                                                                                                                                             |
| `src/calls.ts`                                     | 有界 `callId → 参数` 表、裁定缓存与并发去重标记。                                                                                                                                                                                                                                                                  |
| `src/decide.ts`                                    | 判定编排：确定性层（含形态覆盖 `coverageOf`）→ LLM 灰区 → 失败兜底；`runReview` 超时与外部 signal 联动；`applyReviewDecision`、`riskAtMost`、`recordApproval`（记指纹 + 自记裁定）、`auditLineOf`。                                                                                                                |
| `src/learn-rules.ts`                               | 学习规则：`c-parse` 词法复用、抹值（`<msg>` / `<hex>` / `<n>`）、段形态（A / B 层与 `<v>` 泛化）、`FormStore`（每会话近似 LRU、覆盖判定、`undo` / `clear` / `list`）、`formHash`、`commandOfCall`。                                                                                                                |
| `src/learn-decide.ts`                              | 学习判定面：`LearnHooks` 契约（`noteSelfDecision` / `ensureRehydrated`）与 `admitLearnOutcome`（`allow` 且风险不超 `maxRiskAllow`）。                                                                                                                                                                              |
| `src/learn-observe.ts`                             | 学习观测面：`createLearner`（`approval/asked` → `approval/decided` → `tool/result`、自记集合、成功观测、2 s 合并窗口、审阅闸门、回填）、`readAuditCallIds`、`LEARN_REVIEW_WINDOW_MS` / `REHYDRATE_LIMIT`。                                                                                                         |
| `src/audit.ts`                                     | 审计双写：会话 JSONL（经 `cPath.ensure`）、项目 `c-memory` P 级 `approval_audit`、16 MiB 截断、降级与 `recent`。                                                                                                                                                                                                   |
| `src/review.ts`                                    | LLM 审查协议：灰区审查（固定策略段、四段渲染、封闭输出解析、严格流读取、`createReviewer`）与学习准入审阅块（`LEARN_POLICY` / `renderLearnText` / `parseLearnDecisions` / `runLearnReview`）。                                                                                                                      |
| `src/sessions.ts`                                  | 会话观测器（路由 / cwd / `tool/call` 反查）、历史过滤 `historyFromEvents` / `historyOf`、`routeOfSession`、项目规则读取 `createInstructionReader`。                                                                                                                                                                |
| `src/runtime.ts`                                   | 运行时：运行态模式、单次判定缓存与审计去重、`commit` 的 fail-closed、`dispose`。                                                                                                                                                                                                                                   |
| `src/answerer.ts`                                  | `approval/request` 应答者：取参数（参数表 → 会话反查 → 最小快照）、取历史与项目规则、交下一位与信号归一。                                                                                                                                                                                                          |
| `src/gate.ts`                                      | `tools/pre-execute` 监听器：记录参数、执行不带参数的拒绝名单、不提前放行；`identityOf` / `callInfoOf`。                                                                                                                                                                                                            |
| `src/command.ts`                                   | `/autoapprove` 声明式命令树（7 子命令：`status` / `mode` / `on` / `off` / `log` / `clear-fingerprints` / `learn`，`learn` 下 `off` / `on` / `list` / `undo <hash>` / `clear`）、文本渲染（含 `renderForms`）与 `cCommand` 登记。                                                                                   |
| `tests/*.test.ts`                                  | 23 个测试文件（281 例）；`tests/assemble.ts` 为集成装配器、`tests/fakes.ts` 为假宿主 / 假服务面（非测试文件）。                                                                                                                                                                                                    |
| `package.json` / `tsconfig.json`                   | 包清单与构建脚本（`build` / `check` / `test`）、TypeScript 严格配置。                                                                                                                                                                                                                                              |
| `cordis.patch.yml`                                 | dsh bundle 声明：只插入 `auto-approve` 条目，无默认 `config`。                                                                                                                                                                                                                                                     |
| `README.md` / `DESIGN.md` / `PLAN.md` / `TASKS.md` | 使用说明、机制设计、实施计划、任务记录。                                                                                                                                                                                                                                                                           |
| `LICENSE`                                          | 包许可证。                                                                                                                                                                                                                                                                                                         |

测试文件分组（共 281 例）：

| 分组       | 文件与用例数                                                                                                                         | 覆盖重点                                                                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 核心判定   | `config` 15 / `patterns` 7 / `rules` 15 / `fingerprint` 6 / `calls` 6 / `decide` 24                                                  | 缺省与归一（含学习键）、纯规则、指纹、参数表、优先级、缺参降级、升级两维、LLM 决策矩阵、超时与失败兜底、审计闸门、学习配置诊断。                          |
| 审计与审查 | `audit` 15 / `review` 11 / `sessions` 12                                                                                             | 双写与降级、16 MiB 截断、项目份 key 唯一与 cMemory 晚绑定（getter / 晚到恢复）、四段渲染、封闭解析、流读取、路由覆盖、历史过滤、项目规则读取。            |
| 学习层     | `learn-rules` 12 / `learn-decide` 3 / `learn-review` 17 / `learn-observe` 19                                                         | 词法根导出与抹值、A / B 层与 `FormStore`、准入判定、策略段与批量 / 单条解析、超时与中止、观测 / 自裁 / 审阅窗 / 回填与截断。                              |
| 接线与集成 | `answerer` 11 / `gate` 7 / `command` 21 / `index` 23 / `wiring` 5 / `skeleton` 3 / `types` 2 / `bundle` 29 / `plugin` 13 / `learn` 5 | 应答者、gate、命令树（含 `learn` 子树与回执）、宿主装配与路由、契约、不调 guard 反向验证、端到端裁定与审计降级、学习端到端与回填、`c_run` `callId` 对齐。 |

脚本与文档：

1. 包脚本：`pnpm -C auto-approve run check`（`tsc --noEmit`）、`test`（`node --test 'tests/*.test.ts'`）、`build`（`tsc -p tsconfig.json`）；`c-parse` 同构。
2. 仓库脚本：`scripts/install.sh`（canonical 包序与 profile 生成）、`scripts/test-parallel.sh`（根 `check` / `build` / `test` 调度）、`scripts/test-install.sh`（安装脚本守成测试）、`scripts/test-e2e.sh`（真宿主 e2e）。
3. 文档：本文件、[`DESIGN.md`](DESIGN.md)、[`PLAN.md`](PLAN.md)、[`TASKS.md`](TASKS.md)、追踪文档 [`docs/archived/2026-12-24-auto-approve.md`](../docs/archived/2026-12-24-auto-approve.md)，以及 [`docs/PACKAGES.md`](../docs/PACKAGES.md)、[`docs/BACKLOG.md`](../docs/BACKLOG.md)、[`docs/GLOSSARY.md`](../docs/GLOSSARY.md)。

## 测试与验证

```sh
pnpm -C auto-approve run check     # 类型检查
pnpm -C auto-approve test          # 281 用例：tests 281 / pass 281 / fail 0
pnpm -C auto-approve run build     # 编译到 dist/
pnpm -C c-parse run check && pnpm -C c-parse test   # 95 用例（词法根导出守成）
pnpm -C c-run run check && pnpm -C c-run test       # 135 用例（callId 透传守成）
pnpm run test:tui                  # 1540 用例（/policy never 文案守成）
pnpm run build                     # 21 包构建
pnpm run check:docs                # 文档与注释标准检查
```

1. 一期验收记录（2026-12-24，详见追踪文档「测试与证据」）：`auto-approve` 214 / `c-run` 135 / `TUI` 1540 全部通过；`pnpm run build` 退出码 0；`pnpm run check:docs` 0 错 0 警。
2. 二期 b6/c5 历史记录（2026-12-24，当时基线 278 例；当前 281 见下条）：`auto-approve` 278 用例（基线 214 + 学习与命令 / 装配新增 64）全过；`c-parse` 95 用例（基线 93 + 词法导出 2）全过；`pnpm -C auto-approve run build` 与 `pnpm run build` 通过；`pnpm run check:docs` 0 错 0 警。
3. b7 验证（2026-12-24）：`auto-approve` 281 用例（278 + `audit.test.ts` 的 cMemory getter / 晚到恢复 3 例；23 个测试文件分组：核心 73、审计审查 38（audit 15 + review 11 + sessions 12）、学习层 51（learn-rules 12 + learn-decide 3 + learn-review 17 + learn-observe 19）、接线与集成 119（answerer 11 + gate 7 + command 21 + index 23 + wiring 5 + skeleton 3 + types 2 + bundle 29 + plugin 13 + learn 5））全过；`TEST_CACHE=0` 全仓 check / build / test 21 包全 OK（合计 3486 用例 pass / 0 fail）；`check:docs` 0 错 0 警；e2e 4/4（468 s，修复后复跑）；`test-install` 107 项。真机验收（真实 profile 同步 + 重启 + 临时 `DSH_HOME` 模拟）逐项证据见追踪文档 42–48；模拟中发现并修复 cMemory 晚绑定（实现记录 40、偏差 26）。
4. 测试结构：`tests/*.test.ts` 为 23 个测试文件（一期 18 + 学习 `learn-rules` / `learn-decide` / `learn-review` / `learn-observe` / `learn`），`tests/assemble.ts` 装配假宿主 / 假 `cPath` / `cMemory` / `cCommand` / `llm` 做端到端裁定，`tests/fakes.ts` 为共用假件（含假 `sessionQuery` 用于回填）；不依赖真实宿主、网络或真实会话目录（临时目录由系统 tmp 创建）；学习测试用 `flush()` 与手控调度器结算 2 s 窗口与回填，不依赖真实时间。
5. 真机验收（b7）：真实 profile 同步与重启已核对；按用户指示在临时 `DSH_HOME`（真实 profile 副本 + 真实模型网关）模拟执行清单，证据见追踪文档 42–48。真实 profile 逐项实测未执行（用户 2026-12-24 手动裁定 b7 通过）；真实 `~/.dsh` 未在验收期间由主代理写入；真实 `$HOME` 写入、回填与 `learn undo/off/on` 未逐项复测（见「已知边界」13）。

## 文档指针

1. 追踪文档：[`docs/archived/2026-12-24-auto-approve.md`](../docs/archived/2026-12-24-auto-approve.md) —— 调研、6 项决策（1a / 2b 调整版 / 3a / 4a / 5a / 6a）、规划、实现记录（含 31–34 二期实现）、偏差、测试与证据；是口径唯一来源。已完成关闭并归档为 `docs/archived/2026-12-24-auto-approve.md`。
2. 包内文档：[`DESIGN.md`](DESIGN.md)（判定链、宿主接线、审计、LLM 协议、学习层机制、配置归一、命令面与服务面、偏差与已知限制）、[`PLAN.md`](PLAN.md)（一期完成台账、二期执行台账、b8 收尾与关键验收命令）、[`TASKS.md`](TASKS.md)（节点状态、验收命令与证据索引）。
3. 仓库文档：[`docs/PACKAGES.md`](../docs/PACKAGES.md)（包清单与职责）、[`docs/BACKLOG.md`](../docs/BACKLOG.md)（#2 硬拒层、#3 TUI 审批并发单槽位）、[`docs/GLOSSARY.md`](../docs/GLOSSARY.md)（术语与界面名）、[`docs/DEVELOPMENT.md`](../docs/DEVELOPMENT.md)（命令全量、构建与部署）。
4. 相关包：[`TUI/README.md`](../TUI/README.md)（`/policy` 的 `never` 语义）、[`c-run/README.md`](../c-run/README.md)（`approval: ask` 与 `callId` 透传）、[`c-parse/README.md`](../c-parse/README.md)（词法纯函数根导出）。
