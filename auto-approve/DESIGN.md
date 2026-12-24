# auto-approve 设计：裁定链、宿主接线、审计双写与学习层

> 职责：记录本包的机制口径——判定优先级与缺信息降级、宿主接线与加载顺序、审计双写与 fail-closed、LLM 灰区审查协议、配置归一、命令面与服务面、学习层机制与偏差 / 已知限制。
> 不负责：接口清单与配置全表（见 `README.md`）、实施步骤与验收（见 `PLAN.md` / `TASKS.md`）。
> 口径：以 `docs/archived/2026-12-24-auto-approve.md` 的已定决策（1a / 2b 调整版 / 3a / 4a / 5a / 6a）为准。一期（b1–b5）与二期学习层（b6）均已实现（2026-12-24）；b7 真机模拟验收与 b8 归档收尾完成（2026-12-24；真实 profile 逐项实测未执行，用户手动裁定 b7 通过）。

## 1. 判定优先级与缺信息降级

### 1.1 层序与单次判定

判定核心在 `src/decide.ts`，两个挂载点共用：

```text
未启用 / off / bypass / gateTools 外 / 无会话 id → next
  → 拒绝名单（deny.tools / deny.escalation.to）→ rejected
  → 缺参闸门（needsArguments 且 arguments === undefined）→ next 或 rejected
  → 同会话指纹 → allowed-once
  → 人工放行学来的形态（第 2.5 层）→ allowed-once
  → 只读类 → 路径白名单 → 命令白名单 → 沙箱升级白名单 → mode: all
  → 灰区：mode: rules+llm 且 review.enabled → LLM；否则 next
  → next（交 TUI 面板）
```

1. 第一个命中的规则胜出；`decideDeterministic` 只看确定性层（0 至 6.5，含形态层与 `mode: all`），返回 `undefined` 才进入灰区。形态层插在精确指纹之后、只读类 / 白名单 / 升级白名单之前。
2. `tools/pre-execute` 只执行第 1 层并记录参数；`approval/request` 跑完整阶梯。
3. **单次判定纪律**：一次调用只判一次。`Runtime.evaluate` 按 `callId` 缓存结果；`Runtime.commit` 用 `audited` 集合保证同一 `callId` 只写一行审计；`CallTable` 的缓存与 `audited` 集合在 `dispose` 清空。
4. 先写审计再记账：`commit` 顺序为「写审计行 → 检查 `sessionUsable()` → 记 `audited` → `recordApproval` → 缓存结果」；写审计后若发现会话份不可用，直接返回 `next`（不缓存、不记指纹、不写项目份）。
5. 取不到会话 id 时（`call.sessionId` 缺失或空串）不裁定：既无法写审计，也无法记指纹。
6. 拒绝名单优先于缺参闸门、指纹、所有放行与 LLM；`tools/pre-execute` 侧在拒绝名单命中时直接 `deny`，`approval/request` 侧直接回 `rejected`。

### 1.2 缺信息降级（needsArguments / missingArguments）

1. 判据需要看参数而参数取不到时，**不猜**：`decideDeterministic` 在拒绝名单之后、指纹之前检查 `call.arguments === undefined && needsArguments(config, call.name, target)`。
2. `needsArguments` 只在三种情况为真：该工具在 `allow.paths` 里有规则；该工具在 `allow.commands` 里有规则；有升级目标且 `escalationRules` 非空。其余判据（拒绝名单、只读类、升级规则不针对该工具等）不因缺参失效。
3. 缺参处理：`deny.missingArguments` 缺省 `false` → 返回 `next` 落人工面板；显式 `true` → 返回 `rejected`（`source: rule`、`ruleId: deny.missingArguments`、理由说明取不到参数原文）。
4. 参数来源与顺序（`answerer`）：`CallTable`（`tools/pre-execute` 记录，含 `arguments` 与 `sandbox_permissions` 升级目标）→ `SessionObserver.callOf(sessionId, callId)`（`session/event` 的 `tool/call` 反查）→ `recoveredCall`（`arguments: undefined`，`callId` 取 `req.callId`，缺省合成 `approval-<toolName>`）。三路都取不到时仍跑判定：拒绝名单与只读类不需要参数，路径 / 命令 / 升级层自然不生效。
5. `parseArguments`：字符串先尝试 `JSON.parse`，失败保留原串，空串按 `{}`。`c_run` 的 `ask` 请求在 b4 前未透传 `callId`，无法与 `tools/pre-execute` 记录对齐；b4 已由 `c-run` 透传 `callId` 修复。
6. 会话审计不可用时（`AuditGate.sessionUsable() === false`）`decide` 入口即返回 `next`，优先于所有判据：**绝不静默放行**。
7. 若 `needsArguments` 为假而参数确实缺失，指纹只由工具名与升级目标决定（`args` 不进哈希）；此时放行过一次后，后续同名无参请求可能按指纹命中。

### 1.3 指纹与形态

指纹（一期）：

1. 内容 = `toolName` + 规范化参数（`canonicalize`：对象键递归排序、数组保序、函数 / symbol 降为 `null`）+ 升级目标模式（仅升级请求时带）；`sha256` 取前 16 位十六进制。不含理由文本与 `justification`。
2. 只按会话隔离：`FingerprintStore` 以 `sessionId → hash → { toolName, approvedAt, source }` 存储；`source` 缺省 `decision`，从人工面板放行学来的记 `manual`。
3. 只有 `allowed-once` 进放行集（`recordApproval`），拒绝不记；同一 `hash` 重复批准幂等（保留首次时间）。
4. 容量 `fingerprintCapacity`（缺省 256）；超限按 Map 插入序淘汰最早条目（**近似 LRU**：重复命中不重排）；无 TTL。
5. 命中返回 `allowed-once`、`source: fingerprint`、`ruleId: fingerprint:<hash>`、`fingerprintHash: hash`。
6. `recordApproval` 只处理 `outcome === "allowed-once"`；优先使用结果自带的 `fingerprintHash`，否则按输入重算；`source` 记 `decision`；会话 id 缺失时不记。

形态（二期已实现）：

1. 形态层是比精确指纹更宽的一层，位于精确指纹之后、只读类 / 白名单 / 升级白名单之前（判定表 2.5）；命中返回 `allowed-once`、`source: fingerprint`、`ruleId: fingerprint:form`，并带 `fingerprintHash`；`recordApproval` 据此记原文精确指纹，下一次完全相同的调用走更窄的精确层。
2. 只消费命令类工具 `bash` / `pwsh` / `shell` 的 `command` / `script`；`c_run` 暂不纳入形态学习（仍走精确指纹与 `allow.commands.c_run`）；空命令 / 引号不配对 / 段数 0 不命中；`mode: rules` 下形态层仍生效。
3. 机制详见第 7 节；`status().forms` 为形态总数、`service.forms(sessionId?)` 返回 `FormView[]`。

### 1.4 风险降级与 applyReviewDecision

1. 风险顺序 `low < medium < high`；`riskAtMost(risk, max)` 判断不高于上限。
2. `decide` 在 LLM 审查返回后计算 `withinRisk = decision === "allow" && riskAtMost(risk, maxRiskAllow)`；不满足时把裁定改为 `deny` 再交给 `applyReviewDecision`（保留 `risk`，`reviewerDecision` 归为 `deny`）。
3. `applyReviewDecision(decision, toolName)`：`allow` → `allowed-once`、`reviewerDecision: "allow"`、保留 `risk`；`deny` → `rejected`、`reviewerDecision: "deny"`、保留 `risk`，并组装模型可见理由 `auto-approve 拒绝了工具 "<toolName>" 的这次调用：LLM 审查判定 <risk> 风险[：<reason>]。本次调用未执行。`。
4. 实际约束：`parseReviewDecision` 已拒绝 `high + allow`，所以 `maxRiskAllow` 的收紧效果主要在 `low`（拒绝 `medium` 的 allow）与自定义 `Reviewer` 返回越权 allow 时；`maxRiskAllow: high` 不改变 `high` 恒拒。
5. LLM 裁定的审计字段：`source: llm`、`ruleId: llm:<risk>`、`risk`、`reviewerDecision`、`reviewerModel`（若审查器给了 `model`）；`allowed-once` 时带 `fingerprintHash`。
6. 失败路径不走 `applyReviewDecision`：见第 4.6 节 `failure`。

### 1.5 auditLineOf 与 recordApproval

`auditLineOf(ctx, input, result, outcome)` 组装审计行：

1. `t` = `new Date().toISOString()`；`sessionId` 取 `input.call.sessionId ?? ""`；`agentId` / `callId` 仅在有值时带上。
2. `toolName`、`outcome`（只接受 `allowed-once` / `rejected`）、`source`（`decision.source ?? "rule"`）、`ruleId`、`risk`、`reviewerDecision`、`reviewerModel`、`fallback` 按判定结果带上；`mode` 取 `ctx.config.mode`（运行态模式，`setMode` 会同步 `context.config`）；`fingerprintHash` 仅在结果带时出现。
3. `recordApproval` 在 `commit` 中调用：只对 `allowed-once` 记指纹，并调用 `ctx.learn?.noteSelfDecision(callId)` 自记本插件裁定；被拒绝、`next`、审计写失败都不记、也不自记。
4. `auditLineOf` 不读参数原文；`toolName` 与规则 id 足够回溯。
5. `commit` 中 `callId` 缺失时每次都会尝试写审计行（无法去重），但正常入口都会生成或带上 `callId`（gate 合成 `auto-approve-<n>`，answerer 合成 `approval-<toolName>`）。

## 2. 宿主接线与加载顺序

### 2.1 加载顺序与相对位置

1. `canonical_pkgs` / `default_pkgs` / profile `bundles`：`… c-group → auto-approve → TUI`。`auto-approve` 排在 `c-group` 后、`TUI` 前，由 `scripts/test-install.sh` 与 `wiring.test.ts` 守成。
2. 宿主 `approval/request` 是 waterfall：`c-boundary` 用 `prepend: true` 订阅，始终最先；本包普通注册；TUI 普通注册且在后。期望顺序：`c-boundary`（`prepend`）→ auto-approve → TUI。
3. 为什么不用 `prepend`：本包与 `c-boundary` 的相对顺序需保持 `c-boundary` 在前（其审批观察者 / 否决先跑）；靠 canonical 加载序排到 `c-boundary` 与 TUI 之间，可避免与 `c-boundary` 争 prepend 次序。TUI 未命中时是事实上的最终应答者，因此本包必须在其之前注册。
4. `tools/pre-execute`：`c-boundary`（`prepend`）→ 本包（普通）→ 宿主兜底（默认 `allow`）。本包只在拒绝名单命中时 `deny`，其余 `next()`。
5. `cordis.patch.yml` 只插入条目、不带默认 config；`inject = ["approval", "tools"]`；可选服务不进 `inject`。

### 2.2 approval/request 应答者（answerer.ts）

1. 先取身份：`identityOf(req.agent)` → `sessionId`（`agent.session.id`）、`agentId`（`agent.id`）、`cwd`（`agent.session.header.cwd`）与 `session` 句柄。
2. `req.signal?.aborted` → 直接 `cancelled`（不在已作废请求上自动裁定）。
3. `runtime.mode === "off"` 或 `!config.enabled` → `next()`。
4. 取调用：`calls.get(req.callId)` → 未命中且 `sessionId` / `callId` 为字符串时 `sessions.callOf(sessionId, callId)` 反查并 `parseArguments`；仍未命中用 `recoveredCall`（`arguments: undefined`、`callId: req.callId ?? approval-<toolName>`、升级目标从理由解析）。保留原始 `callId` 以与 gate 缓存对齐。
5. `cwd` 取 `effective.cwd ?? identity.cwd ?? process.cwd()`。
6. 会话对象：`identity.session` 通过读面校验（带 `readEvents()` 或 `events` 数组）则优先，否则 `options.sessionOf(sessionId)`（由 `index.ts` 先查 `sessions.get`，再查 `agents.list()` 的 `agent.session`）；取不到则历史为空。
7. `history = await historyOf(session)`；`projectInstructions = instructionsFor(cwd)`；调 `runtime.evaluate({ call, reason, cwd, history, projectInstructions, signal }, true)`。
8. 结果映射：`allowed-once` / `rejected` 直接返回；否则 `delegate(next, signal)`：signal 已中断 → `cancelled`；`await next()` 抛错 → `unavailable`。
9. 不消费 `next()` 的返回值：人工放行由学习层在 `session/event` 的 `approval/decided` 里识别（见第 7 节），不依赖应答者取回执。

### 2.3 tools/pre-execute 监听器（gate.ts）

1. 顺序：先 `callInfoOf` + `calls.record(info)`（即使 `enabled: false` / `off` / bypass 也记录，供后续反查），有会话 id 时 `sessions.setCwd`。
2. `callInfoOf`：`callId` 取 `exec.callId`，缺省合成 `auto-approve-<n>`；`arguments = parseArguments(exec.arguments)`；`escalationTarget` 取参数里的 `sandbox_permissions`（升级的早期信号）。
3. `!config.enabled || runtime.mode === "off"`、bypass、gate 外 → `next()`。
4. 只判拒绝名单：`checkDenyTools ?? checkDenyEscalation(config, name, info.escalationTarget)`。未命中 → `next()`。
5. 命中 → `runtime.evaluate({ call, cwd, history: [], projectInstructions: [], signal }, true)`；结果为 `rejected` 时返回 `{ kind: "deny", reason: decision.reason ?? default }`，否则 `next()`。拒绝行带 `exec.callId`，与审批层共用同一 `callId` 缓存 / 审计去重。
6. 不提前放行：其余层留给审批层，避免吞掉工具自身的 `ask` 决定；不调用 `guard` / `ctx.tools.guard`；无会话 id 时 `evaluate` 因无法落审计返回 `next`。

### 2.4 session/event 观测（sessions.ts）

1. `index.ts` 监听 `session/event`，按 `(session, event)` 取 `session.id`：非字符串或事件缺失直接忽略；`session.header.cwd` 喂 `sessions.setCwd`；事件喂 `sessions.observe`，并喂给 `learner.observe(sessionId, event)`（学习观测：`approval/asked` / `approval/decided` / `tool/result`）。
2. `SessionObserver`：
   - `request/header` → 取 `data.header.config.provider/model`，折叠为会话最近路由；
   - `tool/call` → 记 `callId → { name, arguments }`，每会话上限 200 条（近似 LRU）；
   - `setCwd` / `cwdOf` / `routeOf` / `callOf` / `clear`。
3. `callOf` 的用途：参数表被清空、恢复会话或 `CallTable` 未命中时，审批层仍能按 `callId` 反查参数。

### 2.5 历史、路由与项目规则

1. **历史**：`historyOf(session)` 优先 `await session.readEvents()`（rc.4 异步不可变快照）；其次 `session.events` 数组；读取抛错按空集，不连带审查失败。`historyFromEvents` 只收：
   - `user/message` 且 `role === "user"`、`source.kind` 为 `user` → `role: human-instruction`；`source.kind` 为 `goal` → `role: checkpoint`；其余注入类消息排除；
   - `tool/call` → `role: fact`、`kind: tool-call`、文本 `name(args)`；
   - 文本折叠空白、单条最多 1200 字、取最后 24 条。assistant 正文、reasoning、工具结果原文不入审查。
2. **路由**：`lastRoute(ctx, sessions, sessionId?)` 同步解析，顺序：
   - `sessionId ?? activeSessionId(ctx)`（`agents.list()` 中第一个带会话 id 的 agent）；
   - `sessions.routeOf(target)`（观测到的 `request/header` 优先）；
   - `sessionOf(ctx, target)` → `routeOfSession(session)`（`session.requestHeader().config`）；
   - `routeFromEvents(session)`（逆序扫 `session.events` 找最近完整 `request/header`；**不调用 `readEvents()`**，保持同步）；
   - 都不命中 → `undefined`（审查按无路由失败处理）。
3. **项目规则**：`createInstructionReader()` 从 cwd 向上最多 4 层（cwd + 3 层父目录）读 `AGENTS.md`，外层在前、内层在后，空内容跳过，按 cwd 缓存；正文不截断。`projectInstructionsFrom` 为单层辅助（单条 4000 字截断，测试 / 兼容用）。
4. **会话 cwd**：`answerer` 的 cwd 顺序为 `effective.cwd → identity.cwd → process.cwd()`；`cwdOfSession` 为读取 `session.header.cwd` 的辅助函数（当前仅测试使用）。

### 2.6 可选服务读取与 fail-closed

`readService(ctx, key)` 先 `ctx.get(key)`，取不到（或抛错）再试直接属性；直接属性访问包在 `try/catch` 中（cordis 对未在 `inject` 声明的服务属性访问会抛错，按缺席处理）。读取方与失联后果：

| 服务       | 用途                                | 缺席 / 失败时                                                                                           |
| ---------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `cPath`    | 取得会话目录（`ensure(sessionId)`） | 创建审计写入器即降级：`sessionUsable() === false`，所有自动裁定退回人工面板 + 一次警告（fail-closed）。 |
| `cMemory`  | 项目份审计（P 级 `approval_audit`） | 项目份跳过 + 一次警告（`projectSkipped` 计数），裁定不受影响。                                          |
| `llm`      | 灰区审查流                          | 审查器在 `review()` 抛 `ReviewFailure("llm 服务不可用")` → 按 `onFailure` 兜底（不静默放行）。          |
| `cCommand` | 登记 `/autoapprove`                 | 告警一次 `cCommand 服务面不可用，/autoapprove 命令未登记（服务面照常）`；服务面与裁定照常。             |
| `sessions` | `get(sessionId)` 取会话对象         | 回退 `agents.list()` 的 `agent.session`；都不可得时历史为空、路由回退 `undefined`。                     |
| `agents`   | 活动会话、会话对象回退、路由        | `activeSessionId` 与 `lastRoute` 回退 `undefined`；不抛错。                                             |

另：`provide("autoApprove", service)` 在 `apply` 中防御式调用，失败只告警；`ctx.logger` 缺失或抛错时告警 / 启动日志回落 `stderr`（前缀 `[auto-approve]`）。

## 3. 审计双写与 fail-closed

### 3.1 写入位置与次序

1. 会话份：`AUDIT_FILE_NAME = auto-approve-audit.jsonl`；`writeSession` 先 `await cPath.ensure(sessionId)` 取目录，`join(dir, "auto-approve-audit.jsonl")`，`appendFileSync(path, JSON.stringify(line) + "\n")`。成功后才 `recent.unshift(line)`（上限 200）。
2. 项目份：`write` 在会话份成功后 `void writeProject(line)`（异步 fire-and-forget，不 await、不重试）；`cMemory.write({ level: "P", category: "approval_audit", key, text: JSON.stringify(line), tags: ["auto-approve"], sessionId })`。`cMemory` 经 getter 延迟现取：真实宿主里 `c-memory` 带 `inject: [cTool, cCommand, cPath]`，既晚于本包 apply，其服务又对未声明 inject 的插件上下文经 `ctx.get` 不可见；`createBundle` 用 `ctx.inject(["cMemory"], …)` 晚绑定，无 `inject` 的极简 ctx / 单测回落 `readService(ctx, "cMemory")`（见第 6.3 节与偏差 22）。
3. key 唯一：`auto-approve:<sessionId>:<callId|no-call>:<t>:<seq>`，`seq` 每次项目份写入递增；`c-memory` 按（等级，分类，键）覆盖写，唯一键保证逐行留痕。
4. 审计行两处同形；`recent` 只收已成功写会话份的行，且只存在进程内。

### 3.2 会话份降级（fail-closed）

| 触发条件                                  | 动作                                                      | 结果                                                                                 |
| ----------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 创建写入器时 `cPath` 缺失                 | `degrade("cPath 服务不可用…")` + 警告一次                 | `sessionWritable = false`；判定入口 `decide` 返回 `next`。                           |
| `cPath.ensure` 抛错 / 返回空              | `degrade("会话审计目录不可得…")` + 警告一次               | 同上；本次 `write` 返回 false。                                                      |
| 文件达 `maxBytes` 且截断抛错              | `degrade("会话审计文件达上限且截断失败…")` + 警告一次     | 同上；本次不追加。                                                                   |
| `appendFileSync` 抛错                     | `degrade("会话审计文件写入失败…")` + 警告一次             | 同上；不写项目份、不记 `recent`、不记指纹。                                          |
| `ensure` 等待期间已被其他写失败降级       | `writeSession` 检查 `health.sessionWritable` 后返回 false | 保持 fail-closed。                                                                   |
| `write` 写入后 `sessionUsable()` 为 false | `runtime.commit` 返回 `next`                              | 本次不缓存、不记指纹、不写项目份；返回 `next` 由面板裁定（审计行可能已记下该判定）。 |
| 已降级后再次 `write`                      | 直接返回（不尝试写会话份）                                | `recent` 不虚增；不写项目份。                                                        |

说明：

1. 降级是**进程内单向**的：不重试、不重新探测目录；告警只发一次。恢复需重启或重新挂载。
2. 判定入口的检查在 `decide` 最前（`ctx.audit.sessionUsable() === false` → `next`），所以降级后所有自动裁定立即停用，未命中判据的请求回到人工面板。
3. 并发降级边界：`write` 返回成功但检查时 `sessionUsable()` 已为 false（例如另一路写入同时失败），`commit` 仍返回 `next`；审计行可能已包含本次判定，但调用不会自动放行。

### 3.3 项目份降级

1. `cMemory` 直接传 `undefined`（单测 / 旧调用）且 `audit.project` 为 `true`：创建即 `projectWritable = false`、告警一次；之后每次项目份写入尝试都 `projectSkipped += 1`。
2. `cMemory` 传 getter（`index.ts` 实际路径）且 `audit.project` 为 `true`：初始 `projectWritable = true`；每次 `health()` / `writeProject` 现取，取不到时告警一次、`projectWritable` 转 `false`、`projectSkipped += 1`；服务晚到后再次现取成功则恢复 `projectWritable = true` 并继续写入（每次写入仍现取）。`memoryNow()` 抛错按取不到处理。
3. `cMemory.write` 抛错：`projectSkipped += 1`、`projectWritable = false`、告警一次（`cMemory 写入失败：… 不重试、不影响裁定`）；后续行不再尝试，继续计 `projectSkipped`。
4. `audit.project: false`：不写、不告警、不计数；`health.projectWritable` 初始为 `false`。
5. 项目份失败不重试、不回滚会话份、不影响 `recent`；会话份仍是权威记录。

### 3.4 16 MiB 截断

1. 每次追加前检查 `existsSync(path) && statSync(path).size >= maxBytes`。
2. 截断：读全文 → 按行过滤空行 → `keep = lines.slice(Math.floor(lines.length / 2))`（保留最近一半）→ 首行写 marker `{"t":<ISO>,"truncated":true,"keptLines":<N>}` → 写回 → `health.truncated = true`；随后追加本行。
3. 截断失败按会话份降级处理（不追加、不静默丢记录）。
4. marker 行不计入 `sessionLines`（进程内计数只增写入行）；`status().audit.truncated` 标记是否发生过截断。

### 3.5 字段与不记录项

1. 字段表见 `README.md`「审计双写」；审计行不记参数原文、命令全文、提示词与模型原文。
2. 只写自动裁定行（`allowed-once` / `rejected`）；`onFailure: panel` 的 `next` 不写审计；人工放行不写自动裁定审计行（学习层只在 `tool/result` 等事件里学习，不新增 schema、不新增事件词汇）。`DecisionSource` 仍只有五值：形态层命中记 `source: fingerprint`、`ruleId: fingerprint:form`。
3. 两处数据可对应：会话份是权威、逐次追加，项目份按唯一 key 跨会话检索；`/autoapprove log` 与 `recent()` 只读进程内最近 200 条。
4. 写入失败不抛错到判定层：`write` 吞错并降级 / 计数，判定层通过 `sessionUsable()` 感知。

## 4. LLM 灰区审查协议

### 4.1 固定策略段 REVIEW_POLICY

1. `REVIEW_POLICY` 是 `src/review.ts` 内的固定中文策略文本，作为 `system` 传给 `llm.stream`；自有文案，对齐官方 auto-review 的风险三档与严格 JSON 口径，不复制原文。
2. 策略要点：审查者是唯一授权者；放行后立即在宿主既有沙箱模式执行；只返回一个 JSON 对象；六种合法形态；`low` 直接放行；`medium` 仅当前人工或直接父级明确授权动作 / 目标 / 范围且无冲突时放行；`high` 永远拒绝；人类写下的名单优先、名单覆盖的调用不会送到审查者；历史角色五类语义；歧义或超范围按拒绝；放行时不附加解释、标签或 Markdown。

### 4.2 四段请求渲染

`renderReviewText(request)` 把四段数据渲染为一条 user 消息，段间以空行分隔：

| 段                     | 内容                                                                                 | 约束                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| `ENVIRONMENT`          | `{"cwd": <cwd>}`                                                                     | 只有 cwd；不含环境变量、PATH、HOME、凭据。                            |
| `PROJECT_INSTRUCTIONS` | `[{ "source": <路径>, "role": "constraint", "text": <AGENTS.md 正文> }, …]`          | 从 cwd 向上最多 4 层，外层在前；空内容跳过。                          |
| `FILTERED_HISTORY`     | `[{ "kind": "user-message"\|"tool-call", "role": <五类>, "text": … }, …]`            | 只含人工指令、goal 续作与工具调用事实；最多 24 条，每条最多 1200 字。 |
| `PENDING_ACTION`       | `{ "tool": <工具名>, "arguments": <参数>, "escalationTarget"?: …, "askReason"?: … }` | 字符串参数先尝试 JSON 解析后展示，失败保留原串；未给的字段不出现。    |

流调用参数：`provider` / `model`（解析后的路由）、`system: REVIEW_POLICY`、`messages: [{ role: "user", content: [{ type: "text", text: renderReviewText(...) }] }]`、`temperature: 0`、`purpose: "auto-approve"`，以及按需的 `sessionId` 与 `signal`。

### 4.3 封闭输出与严格解析

`parseReviewDecision(text)` 只接受以下六种形态（其余一律抛 `ReviewFailure`）：

1. `{"risk":"low","decision":"allow"}`
2. `{"risk":"medium","decision":"allow"}`
3. `{"risk":"medium","decision":"deny"}`
4. `{"risk":"medium","decision":"deny","reason":"..."}`
5. `{"risk":"high","decision":"deny"}`
6. `{"risk":"high","decision":"deny","reason":"..."}`

规则：

1. 先 `JSON.parse(text.trim())`；失败 → 非 JSON；必须是普通对象（非数组、非 null）。
2. 成员数只允许 2，或 3 且恰有 `reason`；`reason` 若存在必须是字符串；`risk` 取 `low` / `medium` / `high`。
3. `decision: "allow"` 时不得带 `reason`，且 `risk` 只能 `low` / `medium`；`decision: "deny"` 时 `risk` 只能 `medium` / `high`，可带 `reason`。
4. 因此 `low + deny`、`high + allow`、`allow + reason`、成员数不对、`risk` / `decision` 非法、`reason` 非字符串都失败。
5. 解析器不把未知形态「修正」为合法形态，也不推断缺失字段。

### 4.4 严格流读取（readReviewText）

1. 只消费 `text-delta`（`text` 为字符串时拼接）；`reasoning-delta`、`block-*`、`tool-call-delta`、`usage` 等非 `finish` 片段忽略。
2. `finish` 片段：`kind === "error"` / `"aborted"` 抛失败（带 `failure.message`）；`kind !== "stop"` 抛失败；`kind === "stop"` 记正常结束。`finish` 只允许出现一次；`finish` 之后出现的任何片段（含第二个 `finish`）抛 `reviewer 在 finish 之后仍有输出`。
3. 结束后检查：见过终止帧、正常 `stop` 结束、正文 `trim()` 非空；任一不满足即失败。
4. 失败全部归为 `ReviewFailure`，由 `decide` 统一按 `onFailure` 处理。

### 4.5 路由覆盖与 createReviewer

1. `createReviewer({ llm, config, route })`：
   - `overridden` 仅在 `review.provider` 与 `review.model` 同时为非空字符串时成立；
   - `route(sessionId)` 返回 `overridden ?? route(sessionId)`；
   - `review(request)`：`llm === undefined` → `ReviewFailure("llm 服务不可用")`；`resolved = overridden ?? route(request.sessionId)`，为 `undefined` → `ReviewFailure("无法确定审查模型路由")`；
   - 调 `llm.stream(...)`，`parseReviewDecision(await readReviewText(stream))`，返回 `{ ...decision, model: "<provider>/<model>" }`。
2. 默认 `route` 回调由 `index.ts` 注入：`(sessionId) => lastRoute(ctx, sessions, sessionId)`，顺序见第 2.5 节。
3. `reviewerModel` 审计字段取实际解析出的 `provider/model`，即使配置覆盖也记录覆盖后的模型。

### 4.6 超时、外部 signal 与失败归一

1. `runReview(reviewer, request, timeoutMs, externalSignal)`：
   - 建一个内部 `AbortController`；若外部 signal 已中止，立即 `abort`；否则监听其 `abort`（`once`）转发；
   - 建 `timeoutMs` 定时器：到点先 `reject(new Error("review timeout"))`，再 `controller.abort(error)`，保证 race 结果稳定为超时；
   - `Promise.race([reviewer.review({ ...request, signal: controller.signal }), timeout])`；`finally` 清定时器、移除外部监听。
2. 外部 signal 中止通过 `controller` 传给审查器（审查器应据此中止流）；若审查器忽略 signal，超时仍会结束等待并走失败兜底。外部 signal 本身不立即结束 race。
3. `decide` 捕获 `runReview` 的异常（含 `ReviewFailure`、超时、外部中止引发的错误），调用 `failure(ctx, String(error))`。
4. `failure(ctx, detail)`：
   - `onFailure: "reject"` → `rejected`、`source: llm`、`ruleId: llm:failure`、`fallback: reject`，理由 `auto-approve 拒绝了这次调用：LLM 审查不可用（<detail>），已按 onFailure: reject 拒绝。`；写审计行。
   - `onFailure: "panel"`（缺省）→ `warn("LLM 审查失败，交人工面板：<detail>")`，返回 `next`、`fallback: panel`；不写审计行。
5. `reviewer === undefined`（仅测试或注入缺失）也走 `failure(ctx, "LLM 审查器不可用")`。
6. `onFailure` 语义：`panel` 是「回到人工 / 原路径」，`reject` 是「直接拒绝」；两者都**不静默放行**，也不把失败当成 allow。
7. `review.enabled: false` 或运行态模式非 `rules+llm`：`reviewActive` 为假，灰区直接 `next`，不调模型、不发失败告警。

## 5. 配置归一（resolveConfig）

1. 永不抛错；`Config` 无运行时 schema，宿主原样透传；`resolveConfig` 输出 `ResolvedConfig`（已编译正则、已归一布尔 / 整数 / 列表）。
2. 诊断：归一过程中发现的非法值写入 `diagnostics`，`apply` 启动时逐条经 `warn` 输出。带诊断的键：`mode`、`learnGeneralize`、`learnReview.onFailure`、学习布尔键（`learnFromManual` / `learnReview.enabled` / `learnRehydrate`）、学习整数键（`formCapacity` / `selfDecidedCapacity` / `selfDecidedTtlMs`）、`allow.*` 表项非数组、白名单正则编译失败、`escalation.allow` 非数组 / 规则非法、升级规则 `to` 为空等。
3. 静默回落（不记诊断）：`enabled` 仅显式 `false` 关闭；`review.enabled` 仅显式 `false` 关闭；`audit.project` 仅显式 `false` 关闭；`deny.missingArguments` 仅显式 `true` 生效；`readonlyTools` / `bypassTools` / `gateTools` 非数组时回落缺省；`fingerprintCapacity` / `callTableCapacity` / `review.timeoutMs` / `audit.maxBytes` 非数字或越界回落缺省；`review.maxRiskAllow` 非法回落 `medium`；`review.onFailure` 非 `reject` 回落 `panel`；`escalation.mode` 非 `any` 回落 `match`；`deny.tools` / `deny.escalation.to` / `escalation.to` 非数组回落空；`allow.*` 表中非字符串项过滤。
4. 整数范围：`fingerprintCapacity` / `callTableCapacity` / `formCapacity` / `selfDecidedCapacity`：1..4096；`selfDecidedTtlMs`：1000..86400000；`review.timeoutMs`：100..600000；`audit.maxBytes`：65536..1073741824。一律向下取整。
5. 保守方向：非法规则被丢弃或整条回落缺省，结果都是「更少自动放行」，不会因配置错误多放行。
6. 只读清单：`DEFAULT_READONLY_TOOLS` 9 项（`read` / `read_image` / `grep` / `glob` / `c_file_structure` / `c_file_search` / `c_file_refs` / `c_log` / `c_flow_status`），按新代工具面适配；不含 `bash` / `c_run` / `c_memory` 等可写面，`c_tool_query` 因改变工具揭示面不列入；`readonlyTools` 显式给出时整体覆盖。
7. `COMMAND_TOOLS = [bash, pwsh, shell, c_run]`：用于命令参数提取、`allow.commands` 的 `c_run` 匹配、升级规则缺省工具范围；`SHELL_TOOLS = [bash, pwsh, shell]` 保留导出，当前无内部消费点。
8. `DEFAULT_ESCALATION_ALLOW`（内置 `git-worktree-commit`）：仅在 `escalation.allow === undefined` 时生效；显式数组（含 `[]`）整体替换；非数组 → 空规则 + 诊断（不回落内置）。内置规则在代码缺省，不在包内 `cordis.patch.yml` 的 config 里。
9. 归一结果中的升级规则：`{ id, command? | path?, to, tools }`；`to` 缺省取 `escalation.to`，仍为空则规则被忽略并记诊断；`tools` 缺省 `[]`（命令规则按 `COMMAND_TOOLS`，路径规则按带路径参数的工具）。
10. `reviewActive(config) = config.mode === "rules+llm" && config.review.enabled`；`review.enabled: false` 或其它模式一律不调用 LLM。

## 6. 命令面与服务面

### 6.1 cCommand 声明树

1. `command.ts` 自持 `CommandSpecLike` / `CommandFaceLike` 等结构类型，不 import `c-command`；经 `readService(ctx, "cCommand")` 取面。
2. 命令名 `autoapprove`，`definitionId: auto-approve:autoapprove`；顶层 `execute` 等价 `status`；七个子命令（顺序固定）：`status`、`mode`、`on`、`off`、`log`、`clear-fingerprints`、`learn`；`learn` 下挂 `off` / `on` / `list` / `undo <hash>` / `clear`，无 action 等价 `list`。
3. `mode` 参数 `mode` 为必填字符串枚举 `rules` / `rules+llm` / `all` / `off`；`log` 参数 `n` 为可选数字（缺省 10，非正 / 非有限回落缺省，向下取整）。
4. `status` / `log` / `learn list` 只调服务面读方法；`mode` / `on` / `off` 调 `service.setMode`；`clear-fingerprints` 调注入的 `clearFingerprints` 回调（`index.ts` 传入：清空 `fingerprints` 并返回清掉的条数）；`learn off/on` / `undo` / `clear` 调注入的 `learn` 写句柄（`index.ts` 传入 `learner` 与 `forms` 的会话范围操作）；`sessionId` 由 `activeSessionId(ctx)` 给出（取不到时作用于全部会话）。
5. 登记：`face.register(spec, { ctx })`；缺面（`undefined` 或 `register` 非函数）→ 告警一次并返回空 disposer；`register` 抛错 → 告警一次并返回空 disposer；成功时返回幂等 disposer（底层 disposer 抛错被吞掉，仍只调用一次）。
6. 命令面不直接调用判定核心，只经服务面与回调；`learn` 命令的错误文案：`undo` 缺参回 `用法: /autoapprove learn undo <形态 id>（见 learn list）`，`learn` 句柄缺失回 `学习层不可用（配置 learnFromManual: false）` / `学习层不可用`（注入 / 单测分支；`index` 始终注入句柄），`undo` 未匹配回 `没有匹配 <hash> 的形态（支持完整 id 与 8 位前缀）`。`renderForms` 文案：范围 `全部会话` / `本会话 <8 位>`；空表 `没有学来的形态`；行含 `formHash` 8 位、段形态、工具名、`来源=<source>`、可选 `升级 <target>`。

### 6.2 服务面与状态快照

1. `createBundle` 内构造唯一 `service: AutoApproveService`；`apply` 经 `ctx.provide("autoApprove", bundle.service)` 暴露（失败只告警），`createBundle` 返回的 `bundle.service` 与 `provide` 的是同一份。
2. `status()`：`statusOf(resolved, runtime, audit.health(), fingerprints, forms, learner)`。
   - `enabled = resolved.enabled && runtime.mode !== "off"`；`mode = runtime.mode`；`configuredMode = resolved.mode`；
   - `llmEnabled = reviewActive({ ...resolved, mode: runtime.mode })`；`llmRoute = provider/model`（双给出）或 `session`；
   - `readonlyTools = resolved.readonlyTools.length`；`allowRules = allowCommands.length + allowPaths.length`；`denyRules = denyTools.length + denyEscalationTo.length`；`upgradeRules = escalationRules.length`；
   - `fingerprints = fingerprints.size()`（全部会话）；`forms = forms.size()`（全部会话形态总数）；`learnEnabled = learnFromManual && enabled && runtime.mode !== "off" && learner.isEnabled()`；`audit = audit.health()`（副本）。
3. `recent(n = 10)` → `audit.recent(n)`；`fingerprints()` → `fingerprints.list()`；`forms(sessionId?)` → `forms.list(sessionId)`；`setMode(mode)` → `runtime.mode = mode`（同步更新 `context.config`，立即生效）。
4. `status` 的快照字段是 `/autoapprove status` 渲染与启动日志的来源；启动日志为 `auto-approve mounted: mode=… readonly=… allow=… deny=… upgrade=… llm=… learn=… forms=… audit.session=… audit.project=…`，只打一次。

### 6.3 AutoApproveBundle 生命周期

1. `apply(ctx, config?)`：`resolveConfig(config)` → 诊断逐条 `warn` → `createBundle` → 防御式 `provide("autoApprove", service)` → 打启动日志 → 返回幂等 disposer。
2. `createBundle(ctx, resolved?, warn?)` 带默认参数；构建顺序：`CallTable` / `SessionObserver` / `FingerprintStore` / `FormStore` → 读 `cPath`（`cMemory` 改为 getter：`ctx.inject(["cMemory"], …)` 晚绑定 `injectedMemory` + `readService` 回落）→ `createAudit` → `createReviewer`（读 `llm`）→ `createRuntime` → `createLearner`（`learnReviewerOf` 读 `llm` / `reviewer`；`historyOf` 读 `sessionQuery` / `cPath`）→ `runtime.context.forms = forms`、`runtime.context.learn = learner` → `createInstructionReader` → `createAnswerer` → `createGate` → 绑定三个监听器（`session/event` 含 `learner.observe`、`tools/pre-execute`、`approval/request`）→ 构造 `service` → 登记命令（disposer 入 detach）→ 返回 `{ dispose, service, runtime, learn }`。
3. `AutoApproveBundle` 为 `{ dispose, service, runtime, learn }`；`learn` 为 `Learner` 句柄（`observe` / `setEnabled` / `isEnabled` / `rehydrate` / `flush` / `dispose` 等，供测试、诊断与 `/autoapprove learn` 写操作）。
4. `dispose`：幂等；逐个执行 detach（监听器 disposer 与命令 disposer，抛错捕获并 `warn("撤销监听器失败：…")`）；`learner.dispose()`（清 timer / pending / 各表）；`runtime.dispose()` 清空 `audited` / 缓存 / `SessionObserver` / `audit.recent`。
5. 监听器注册只在 `ctx.on` 为函数时进行；`on` 返回非函数时忽略（测试 / 极端宿主形状）；`apply` 返回的 disposer 包裹 `bundle.dispose`，二次调用无副作用。
6. 告警与日志出口：优先 `ctx.logger("auto-approve").info`，缺 logger / 取具名 logger 抛错 / 写日志抛错时回落 `stderr`（`[auto-approve] warn: …` 或 `[auto-approve] …`）。

## 7. 学习层机制（二期已实现）

状态：b6 已实现并接线（2026-12-24）；`status().forms` / `learnEnabled` 为真值，`service.forms(sessionId?)` 返回真实形态，`/autoapprove learn` 可用，`AutoApproveBundle.learn` 存在，判定链第 2.5 层生效。

### 7.1 词法与形态规则（learn-rules.ts）

1. `c-parse` 包入口根导出 `splitCommandSegments` / `tokenizeSegment` 与 `SegmentedCommand` / `CommandToken` 类型（词法不变）；`learn-rules.ts` 从 `@dsh-toolset/c-parse` 导入并重导出。
2. 切段：按 `;`、`|`、`&`、换行切段，引号内不切；分词：引号串整体成 token、`-m"b"` 与 `-m "b"` 同形、转义与双引号内 `\"` 按词法层口径；引号不配对（`balanced: false`）→ 不学也不命中。
3. 抹值：引号串 → `<msg>`、长十六进制（不少于 16 位）→ `<hex>`、纯数字 → `<n>`；不抹路径 / 分支名 / URL / 选项名；段首命令词保持原文（永不抹）。
4. 段形态与命令：`segmentForm` / `formOfCommand` / `commandOfCall`；只对 `SHELL_TOOLS`（`bash` / `pwsh` / `shell`）生效，`c_run` 暂不纳入形态学习。
5. A 层（基线）：人工放行后每段形态入表即生效，不看执行结果。
6. B 层（最小泛化，`learnGeneralize: off` 可关）：同一段第二次成功观测且仅值位不同时，把变化位升级为 `<v>`（如 `git push origin main` + `git push origin dev` → `git push origin <v>`）；段首命令词与子命令永不通配；单段变位至多 2 处（`MAX_VARIABLE_SLOTS = 2`）；路径 / 选项 / URL 不作值位；执行失败或拿不到 `tool/result` 不推进 B（只挡泛化，不挡首次学习）；升级后清掉被新形态覆盖的旧条目。
7. `FormStore`：每会话容量 `formCapacity`（缺省 256）近似 LRU（Map 插入序淘汰最早条目）；`formHash` 为 `sha256("<target>\0<form>")` 前 16 位，升级目标参与哈希；`covers` 要求每一段都在本会话表且目标模式一致（顺序无关、缺一段不命中）；`noteSuccess` 同 `callId + 形态` 只计一次；`remove` 支持完整 id 与不少于 8 位前缀；`clear` 按会话 / 全部；`list` 按会话 id 与入表时间升序。命中后返回 `source: fingerprint`、`ruleId: fingerprint:form`，由 `recordApproval` 记原文精确指纹。

### 7.2 人工放行观测与自裁识别（learn-observe.ts）

1. 学习器（`createLearner`）订阅 `session/event`：`approval/asked` 建配对表（容量 256；记 `id` / `toolName` / `callId` / `reason`）→ `approval/decided` 收尾 → `tool/result` 按 `toolCallId` 记执行成功（`message.isError === false`；每会话容量 `callTableCapacity`）。
2. 只有 `decided === "allowed-once"`、`learningActive()`（`learner` 运行态开关 && `learnFromManual` && `isActive()` = `config.enabled && runtime.mode !== "off"`）且**不是本插件自己裁的**才算人工放行。本插件每次自动放行时由 `recordApproval` 调 `noteSelfDecision(callId)` 自记（容量 `selfDecidedCapacity` 缺省 512，TTL `selfDecidedTtlMs` 缺省 300000 ms；FIFO 淘汰、过期即失效），命中即跳过；拒绝 / `cancelled` / `unavailable` 不入表。
3. 人工放行时：`resolveCall`（`CallTable.get` 优先，`SessionObserver.callOf` 兜底）→ 先记精确指纹（`source: "manual"`）→ `commandOfCall` 只取 `bash` / `pwsh` / `shell` 的命令 → `formOfCommand` 拆段 → 每段已 `covers` 则跳过、未覆盖且未审阅过则入队 `kind: "new"`；升级目标取 `parseEscalationTarget(ask.reason)` 或 `call.escalationTarget`。
4. 取不到 `callId` / 参数原文、空命令、引号不配对、非命令工具：不学也不报错。
5. `learn off`（`learner.setEnabled(false)`）只停新学习与回填，已有形态仍覆盖；`learnFromManual: false` 关闭整条学习路径与形态层；`learnGeneralize: off` 只关 B 层泛化。
6. 日志：每会话首次成功入表记一条 `log`（`auto-approve 学习：会话 <8 位> 新增 N 条形态（本批审阅未通过 M 条；同会话后续等价调用免问）`）；`dispose` 清空各表并取消耗时器。

### 7.3 LLM 准入审阅与 2 s 合并窗口（review.ts 学习审阅块）

1. 候选（`LearnCandidate`：工具名 / 段形态 / 命令原文 / cwd / 人工放行理由 / 升级目标）入队后经 `schedule(..., windowMs)` 合并；`LEARN_REVIEW_WINDOW_MS = 2000`；窗口内多条候选合成一次 `LearnReviewer({ sessionId, candidates })` 请求；`flush()` 取消耗时器并立即结算，供测试与卸载前收尾；审阅进行中又攒候选时按下一窗口再排一次。
2. 审阅器（`learnReviewerOf`）：`llm` 缺失 → 无审阅器（需审阅时整批按失败处理）；路由沿用运行时审查（`reviewer.route(sessionId)`，缺省 `lastRoute`）；`runLearnReview(llm, route, candidates, config.review.timeoutMs, undefined, sessionId)`：`LEARN_POLICY` 为 `system`，`renderLearnText` 为用户消息（`LEARN_CANDIDATES` + JSON 候选），`temperature: 0`、`purpose: "auto-approve"`、带 `sessionId`；本地 `setTimeout` + `AbortController` 做超时（与灰区审查同口径），失败归一为 `LearnReviewFailure`。
3. 输出严格解析（`parseLearnDecisions`）：`{results:[{id, allow, risk, reason?}]}`，单条时也接受 `{allow, risk, reason?}`；`allow` 时 `risk` 只能 `low` / `medium`，`deny` 时只能 `medium` / `high`；非法组合 / 非法 JSON / 缺 `results`（多条时）→ 对应条 `undefined` 或整批抛 `LearnReviewFailure`。`parseLearnDecisions` 保留旧 `parseInt` 宽松 id 口径。
4. 准入（`admitLearnOutcome`）：`allow && riskAtMost(risk, review.maxRiskAllow)` 才入表；`learnReview.enabled: false` 跳过审阅直接按 A / B 入表；审阅失败 / 超时 / 抛错 / 审阅器缺失 → 整批不入（fail-closed），只 `warn("学习审阅不可用，本批 N 条形态不入表：…")`；`learnReview.onFailure` 目前只有 `skip`；审阅只做准入，不参与运行时裁定。
5. 入表：`new` → `forms.add(..., "manual", target)`，若该 `callId` 已成功执行则 `noteSuccess`；`upgrade` → `forms.applyUpgrade(fromForm, form, target)` 后 `noteSuccess`。

### 7.4 重启回填（rehydrate）

1. 首用某会话形态层时（`coverageOf` 命中路径先调用 `learn.ensureRehydrated(sessionId)`）异步触发一次回填；`learnRehydrate: false` 或 `history` 缺失 / 非学习启用态时不触发；不阻塞本次判定。
2. `historyOf`（`index.ts`）：`readEvents` 经 `sessionQuery.readSession(sessionId)` 取 `events`（数组才采用，否则 `[]`；缺失 / 抛错 → 空集）；`readAuditCallIds` 经 `cPath.ensure(sessionId)` + `join(dir, AUDIT_FILE_NAME)` 调 `readAuditCallIds(file)` 读本包审计 `callId` 集（跳过 `truncated` marker / 非对象行 / 坏行；`cPath` 缺失 / 抛错 → 空集）。
3. 人工放行 = `decided allowed-once` 且 `callId` 不在审计 `callId` 集（排除自裁）且 `tool/result` `isError === false`；只取最近 `REHYDRATE_LIMIT = 20` 条，超出记 `log`；逐条过审阅（一批一次请求），通过才入表并 `noteSuccess`；一次性（`rehydrated` 集合）；回填不重建精确指纹、不恢复升级目标（按无目标形态入表）；失败 warn 并降级空集。
4. `flush()` 会等待进行中的回填；`dispose` 后不再回填。

### 7.5 判定链接入

1. 形态层插在精确指纹之后、只读类 / 白名单 / 升级白名单之前（判定表 2.5）；`coverageOf` 仅依赖 `learnFromManual`、`forms` 表与命令 / 段形态，**不**检查 `learner.isEnabled()`（`learn off` 不关闭已有形态）。
2. 只对命令类工具；一次调用**每一段**形态都在本会话形态表里才命中（顺序无关；缺一段不命中）；升级请求还要求目标模式一致。
3. 命中返回 `allowed-once`、`source: fingerprint`、`ruleId: fingerprint:form`、`fingerprintHash`；`mode: rules` 下形态层仍生效（学习不等于 LLM 审查）；精确指纹优先于形态层。
4. 跨会话不生效；`learnFromManual: false` 关闭整条学习路径与形态层；`learnGeneralize` 只管 B 层，不影响覆盖判定。

### 7.6 命令面、状态与服务面

1. `/autoapprove learn`（无参等价 `learn list`）：
   - `learn off` / `learn on`：切 `learner` 运行态开关；关闭后人工放行不再入表，已有形态仍生效；回执 `auto-approve: 学习已关闭（人工放行不再入表；已有形态仍生效）` / `auto-approve: 学习已开启（人工放行照常入表）`；
   - `learn list`：列本会话形态（`formHash` 8 位 / 段形态 / 工具 / `来源=<source>` / 可选 `升级 <target>`）；取不到会话时列全部会话；
   - `learn undo <hash>`：撤一条形态（完整 id 或 8 位前缀），只在本会话范围；未匹配回 `auto-approve: 没有匹配 <hash> 的形态（支持完整 id 与 8 位前缀）`；缺参回用法；
   - `learn clear`：清空本会话形态表（取不到会话时清全部）；回执含 `已清空 N 条学来的形态（本会话|全部会话；不影响运行时裁定与精确指纹）`；
   - 写操作不动运行时裁定与精确指纹表；`undo` / `clear` 的会话范围由 `activeSessionId(ctx)` 给出。
2. `status`：`forms` 为形态总数（全部会话）；`learnEnabled = config.learnFromManual && config.enabled && runtime.mode !== "off" && learner.isEnabled()`；`learn` 关闭时 `status` 的「学习（人工放行）」显示关闭；开启时显示「开启 · 形态 N」；启动日志 `learn=on|off forms=N`。
3. `forms(sessionId?)`：返回 `FormView[]`（`sessionId` / `formHash` / `form` / `toolName` / `source` / 可选 `target` / `approvedAt`）；`AutoApproveBundle.learn` 暴露 `Learner` 句柄；`FingerprintStore` 记录人工来源 `manual` 的指纹。
4. `learn` 句柄缺失（注入 / 单测分支）时 `learn off/on/undo/clear` 回错误文案；`index` 装配始终注入句柄，`learnFromManual: false` 时 `learn off/on` 仍可切运行态开关，但 `learningActive()` 为假 → 不学、不回填；形态层由 `coverageOf` 的 `learnFromManual` 检查关闭。
5. 人工放行不写自动裁定审计行：`AuditLine.source` 仍五值，学习不新增 schema；自动裁定（含形态层命中）照常写审计，形态层命中行 `source: fingerprint`、`ruleId: fingerprint:form`。

### 7.7 学习层已知边界

1. `c_run` 暂不纳入形态学习（仅精确指纹与 `allow.commands.c_run`）；需要时另开条目。
2. 回填不恢复升级目标、不重建精确指纹；回填后首次判定形态层可能尚未就绪（异步回填、不阻塞本次）。
3. `parseLearnDecisions` 保留 `parseInt` 宽松 id 口径（`"1.5"` 落索引 1）。
4. `/autoapprove learn` 的 `undo` / `clear` 作用域依赖 `activeSessionId(ctx)`（`agents.list()` 首个带会话 agent；无 agents 时作用全部会话）。
5. `learn off` 不关闭已有形态覆盖；要整体关闭形态层用 `learnFromManual: false`。
6. 形态表只在内存（每会话有界 LRU），重启后仅能靠回填重建最近 20 条人工放行记录；候选审阅窗口内进程退出会丢失未入表候选。

## 8. 偏差与已知限制

### 8.1 偏差（相对旧口径的落地差异）

1. 内置 `git-worktree-commit` 从「配置缺省」改为代码缺省 `DEFAULT_ESCALATION_ALLOW`：仅 `escalation.allow === undefined` 时生效；显式数组（含 `[]`）整体覆盖；非数组 → 空规则 + 诊断，不回落内置。
2. `COMMAND_TOOLS` 含 `c_run`：命令白名单与升级规则的命令匹配按 `COMMAND_TOOLS`（`commandOf` / `checkEscalationAllow`）；`deny.tools` 按工具名匹配，`deny.escalation.to` 按目标模式匹配；`c_run` 的普通 ask 理由不是升级请求、无升级目标，不会因此多放行升级请求；`SHELL_TOOLS` 保留导出但 `src` 内无消费点。
3. `needsArguments`：缺省配置含内置升级规则，缺参且带升级目标时为真；缺省下的判定行为与旧代口径一致，测试覆盖已更新。
4. `answerer` 的会话对象优先 `agent.session`（需带 `readEvents()` 或 `events` 读面），否则回落 `sessionOf`；历史改为独立函数 `await historyOf(session)`，`SessionObserver` 不再提供 `historyOf` 方法。
5. 审计项目份仅在会话份本次写成功后写；`cMemory.write` 失败不重试、`projectWritable` 转 `false`、后续计 `projectSkipped`；审计行字段以 `README.md` 字段表为准；审计改经 `cPath.ensure` + `cMemory.write` 两个服务面。
6. `review.ts` 仅保留灰区审查；超时由 `decide.ts` 本地 `setTimeout` + `AbortController` 承担，不依赖外部时钟包；`applyReviewDecision` / `riskAtMost` 移入 `decide.ts`。
7. `createInstructionReader` 迁至 `sessions.ts`，正文不截断（`projectInstructionsFrom` 仍单条 4000 字截断）；`index.ts` 不重复导出。
8. `createBundle(ctx, resolved?, warn?)` 带默认参数；二期 `AutoApproveBundle` 为 `{ dispose, service, runtime, learn }`；命令面为 cCommand 声明树（7 子命令，含 `learn` 子树），旧解析 API 移除。
9. `statusOf.enabled` 取 `config.enabled && runtime.mode !== "off"`；`enabled: false` 时 `status.mode` 仍为配置模式（见 8.2）。
10. 测试结构：`tests/plugin.test.ts` 平铺于 `tests/`（测试脚本仅匹配 `tests/*.test.ts`）；`clock` / `timers` 旧用例不迁移（由 `decide` 的超时 / signal 用例覆盖）；`assemble.ts` / `fakes.ts` 为非测试辅助。
11. 未建 `src/service.ts`：服务面在 `index.ts` 实现；学习层拆为 `src/{learn-rules,learn-decide,learn-observe}.ts` 与 `review.ts` 学习审阅块（二期已建）。
12. 流程分解：b4 拆为 c1–c4，c2 再拆 d1 / d2，c4 再拆 e1 / e2（仅拆分节点，范围不变）。
13. 决策 6a 的「GLOSSARY 计数陈旧」条目因新增本包后 21 包 / 20 插件口径成立而移除；TUI 并发单槽位保留为 `docs/BACKLOG.md` #3。
14. `c_run` 的 README 顺带补 `agent` 字段说明；TUI `/policy` 的 `never` 文案改为「不弹审批面板；需审批的调用直接拒绝」，`policyNotice` 导出供面板提交与 `/policy` 直写共用。
15. 学习层词法由旧代 `@dsh-toolset/shell-parse` 改为 `@dsh-toolset/c-parse` 包入口根导出（`splitCommandSegments` / `tokenizeSegment` / `SegmentedCommand` / `CommandToken`；词法不变）；`learn-rules.ts` 重导出符号与旧代一致。
16. `learn-decide.ts` 的 `riskAtMost` 取自 `decide.ts`（旧代取自 `review.ts`）；`LearnHooks` / `admitLearnOutcome` 口径不变。
17. 学习审阅去 `Deadline` / `withAbort`：`runLearnReview` 用本地 `setTimeout` + `AbortController` + `Promise.race`，失败统一归一为 `LearnReviewFailure`；新增 `purpose: "auto-approve"` 与第 6 参可选 `sessionId`；`LEARN_POLICY` / `renderLearnText` / `parseLearnDecisions` 旧逻辑保持不变。
18. 回填数据源适配新代审计存储：`LearnHistory.readAuditCallIds` 放宽为同步或异步（`rehydrate` 用 `await`）；`readAuditCallIds(file)` 改为读给定审计文件路径（`undefined` / 空串 / 读失败 → 空集；跳过 `truncated` marker / 非对象行 / 坏行），由 `index.ts` 的 `historyOf` 经 `cPath.ensure` + `AUDIT_FILE_NAME` 定位。
19. `c_run` 不纳入形态学习：`commandOfCall` 只认 `SHELL_TOOLS`（`bash` / `pwsh` / `shell`）；`c_run` 仍走精确指纹与 `allow.commands.c_run`。`SHELL_TOOLS` 现为形态学习范围（不再是无消费点的保留导出）。
20. `recordApproval` 在记指纹后补 `ctx.learn?.noteSelfDecision(callId)`；`coverageOf` 不检查 `learner.isEnabled()`，故 `/autoapprove learn off` 只停新学习（与回填），已有形态仍覆盖；`learnFromManual: false` 才关闭整条形态层。
21. `statusOf` 扩为 `(config, runtime, audit, fingerprints, forms?, learner?)`（后两参可选，兼容一期调用）；`AutoApproveBundle` 增 `learn`；`index.ts` 增加 `learnReviewerOf` / `historyOf`，并在底部 re-export 学习层公共符号。
22. 真机模拟发现并修复 cMemory 晚绑定（b7/c2）：真实宿主里 `c-memory` 带 `inject: [cTool, cCommand, cPath]`，既晚于本包 apply，其服务又对未声明 inject 的插件上下文经 `ctx.get` 不可见；原实现 apply 时 eager `readService(ctx, "cMemory")` 永久为 `undefined`，导致项目审计恒跳过（`审计（项目）: 跳过（已跳过 0 行）`）。修复：`audit.ts` 的 `cMemory` 支持 getter，`memoryNow()` / `projectUsable()` 每次现取、缺失时告警一次并暂标 `projectWritable = false`、服务晚到后恢复；`index.ts` 用 `ctx.inject(["cMemory"], …)` 晚绑定，无 `inject` 的极简 ctx / 单测回落 `readService`。`audit.test.ts` +3 例（getter 正常、缺失、晚到恢复）；audit 12 → 15、合计 278 → 281。修复后 status `审计（项目）: 可用`、P 级行落库（追踪文档证据 43、47）；真实 `fff` 已由用户 21:59 再次 `--sync` 并重启纳入修复（证据 52）。
23. 真机验收方式：用户外部 `install.sh --sync` 并重启（`fff` 19:27 含 b6；`cordis.patch.yml` 未改）；PTY 以真实 `DSH_HOME=~/.dsh` 启动被工作区沙箱拒绝（写 `cordis.yml` EROFS），`danger-full-access` 升级被用户拒绝（不绕过）；用户指示「用临时目录和指定的 DSH_HOME 环境变量模拟，不要用真实的环境」。最终在 `tmp/real-dsh-home`（真实 profile 副本 129 MB + 真实模型网关 `tg/ds41f` + 真实 TUI 宿主）执行清单，真实 `~/.dsh` 验收期间未再写入；`$HOME` 外部写入因外层沙箱只读未复测，学习样例改用 `bash` + 显式 `sandbox_permissions: danger-full-access` + 只读命令。
24. 学习审阅 fail-closed 偏保守（真机模拟观察）：宽形态 + 提权目标（`echo <msg>` + `danger-full-access`）被 LLM 审阅拒绝（`allow:false, risk:"medium"`），不产生形态、同形第二次仍弹面板；窄只读形态 `git log -n <n> --oneline` + 同目标获 `allow:true, risk:"low"` 并自动命中 `fingerprint:form`。属设计内行为；真实样例改用 `git log -n <n> --oneline`（追踪文档偏差 27、证据 45–46）。
25. 真机模拟未逐项复测：回填（`learnRehydrate`）、`/autoapprove learn undo` / `off` / `on`、`/autoapprove clear-fingerprints` 未在模拟中操作（单测 / 集成 / e2e 覆盖）；`c_run` 不产生形态由单测与审计（仅精确指纹）佐证；真实 `$HOME` 外部写入未复测；真实 `fff` 已由用户 21:59 再次 `--sync` 并重启纳入 cMemory 修复（证据 52）。

### 8.2 已知限制与风险

1. **无硬拒层**（`docs/BACKLOG.md` #2）：本包不调用 `guard`，只读类、指纹、白名单与形态放行都缺命令 / 敏感路径的最终否决。典型风险：`read` 读 `.env` / `id_rsa`；命令白名单或人工放行学习放行的 `rm -rf` / `curl | sh` 没有命令级兜底；`mode: rules` 不调 LLM 时灰区不审。硬拒层应在正式启用前落地。
2. **TUI 并发审批单槽位**（`docs/BACKLOG.md` #3）：多会话 / 子代理并发审批时面板状态只有一个槽位，后到请求覆盖内容；本包不改 TUI 面板，未命中请求仍走该面板。
3. **`status` 与 `enabled: false`**：`enabled: false` 时 `status.enabled` 为 `false`，但 `status.mode` 仍显示配置模式；`llmEnabled` 只看运行态模式与 `review.enabled`，不叠加 `enabled`（`/autoapprove status` 以首行「已关闭」表示停用）。此时所有判定入口直接 `next`，不会自动放行。
4. **白名单不看升级目标**：`allow.commands` / `allow.paths` 命中即放行，可能放行未在 `escalation.allow` 中列出的升级目标；需要按目标收紧时用 `deny.escalation.to`，或不要把可升级命令写进白名单。
5. **缓存与指纹的生命周期**：指纹只单会话、近似 LRU、无 TTL；`clear-fingerprints` 清空进程内全部会话指纹（命令描述文案写「本会话」，以实现为准）；`status.fingerprints` 计数全部会话；`CallTable` 与 `SessionObserver` 的 `tool/call` 表都在内存，重启即空；`CallTable` 无 TTL，`tool/call` 每会话上限 200。
6. **审计降级**：会话份一旦降级，本进程内所有自动裁定停用（退回面板），不重试、不重新探测；项目份写入失败不重试；cMemory getter 在服务晚到时可恢复（`ctx.inject` 晚绑定），告警只发一次。
7. **失败兜底不落审计**：`onFailure: panel` 的灰区失败落人工面板，不写自动裁定行；只靠警告日志与宿主审批记录回溯。
8. **`mode: all` 风险**：放行灰区与名单外调用（含升级；仍受拒绝名单、bypass / gateTools、缺参闸门约束），只建议封闭环境使用。
9. **`escalation.mode: any` 风险**：放行任何升级目标（仍受 `deny.escalation.to` 约束），不建议。
10. **`c_run` 的升级规则口径**：升级规则缺省工具为 `COMMAND_TOOLS`（含 `c_run`），但 `c_run` 审批不产生升级目标；命令白名单按 `script` 匹配。若只想让 shell 工具命中升级规则，请显式写 `tools: [bash, pwsh, shell]`。
11. **审查历史与项目规则**：`readEvents()` 读取失败按空集（不连带失败）；路由只同步读 `requestHeader()` / `events`，不为路由调用 `readEvents()`；`AGENTS.md` 从 cwd 向上最多 4 层、正文不截断（可能较大）。
12. **真机验收口径**：真实 profile 同步与重启已由用户完成并核对（`fff` 19:27 含 b6；`cordis.patch.yml` 未改）；按用户指示验收在临时 `DSH_HOME`（真实 profile 副本 + 真实模型网关）模拟执行，真实 `~/.dsh` 未在验收期间写入；真实 profile 逐项实测未执行（用户 2026-12-24 手动裁定 b7 通过）；真实 `$HOME` 外部写入、回填与 `learn undo/off/on` 未逐项复测；模拟中修复的 cMemory 晚绑定已由用户 21:59 再次 `--sync` 并重启纳入真实 `fff`；e2e 依赖环境与模型网关（审批用例已改为等面板出现后投键并断言成功回执）。
13. **审计项目份落盘位置**：写项目目录 `.dsh/memory/project.db`，建议 `.gitignore` 加 `.dsh/memory/` 或用 `audit.project: false` 关闭。
14. **学习层边界**：`c_run` 暂不纳入形态学习；回填不恢复升级目标 / 不重建精确指纹，且为异步（首用某会话时形态层可能尚未就绪）；形态表只在内存（每会话有界 LRU），重启仅靠回填恢复最近 20 条人工放行记录；`learn off` 不关闭已有形态覆盖；`/autoapprove learn` 的 `undo` / `clear` 作用域依赖 `activeSessionId(ctx)`（无 agents 时作用全部会话）；`parseLearnDecisions` 保留宽松 `parseInt` id 口径；审阅失败 / 超时 / 审阅器缺失一律整批不入表（fail-closed）；审阅偏保守：宽形态叠加提权目标常被拒，窄只读形态易获准（偏差 24）。
15. **旧巡检脚本未迁移**：旧代 `inspect-session.mjs` 不在新代；排查改看 `/autoapprove log`、`recent()` 与追踪文档。
16. **缺参指纹退化**：`arguments === undefined` 时指纹只含工具名（与升级目标）；`needsArguments` 未命中的工具（如无白名单、无升级目标的 `bash`）若经灰区 LLM 或 `mode: all` 放行一次，后续同名无参请求可能命中指纹。正常入口会带参数或升级目标，并由缺参闸门先行拦截。
