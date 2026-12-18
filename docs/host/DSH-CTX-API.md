# DSH 核心 ctx API（跨插件共享参考）

> 职责：dsh-base 的 cordis ctx 接口研读笔记（跨插件契约；本目录 `docs/host/` 收全部宿主官方接口研读与升级文档，不限 dsh-base）
> 不负责：包清单与升级记录（见 `HOST-PACKAGES.md` 与 `HOST-UPGRADE-*.md`）
> 过期条件：契约变化时复核（只读参考；仅人工控制下更新）

> 来源：官方 `deepseek-harness` clone（`~/GithubRepos/deepseek-harness`），正文研读基线 `dsh-v0.1.7-rc.2` = commit `477b4f42`（2026-09-25 逐条复核；旧基线 `dsh-v0.1.5-rc.3` = commit `a4c74a91e0`，两版接口差异与判定见 `docs/host/HOST-UPGRADE-0.1.7-rc.2.md`）。后续增量按 tag 核对；核对时 clone 工作区在 `master`（`9e7a095561`，rc.4 之后 258 提交），读取历史版本用 `git show <tag>:…`。
> 用途：供 dsh-toolset 各包（TUI 与 20 个 `c-*` 插件）在与 DSH 宿主集成时对齐契约；本文件为研读沉淀，只读参考，非实现。
> 版本口径：当前宿主基线为 `dsh 0.3.0-rc.4`（2026-12-18 实装）；正文逐条研读基线为 `dsh-v0.1.7-rc.2`，rc.1 起的增量与复核结论见下方复核行与对应 `HOST-UPGRADE-*.md`，其中与 rc.4 冲突的条目已在正文按 2026-12-18 复核定点更新。
> 2026-10-27 rc.3 复核：`dsh-v0.2.1-rc.2..dsh-v0.2.1-rc.3` 对进程内接口面（ctx 服务 / 事件 / patch DSL / 启动契约 / 我们挂载的官方配置 schema）**零变更**——`packages/core` / `host` / `session` / `boot` / `interaction` / `compaction` 只有版本号变化，`bundle/base` patch 未变；唯一行为变更在 LLM 路由（官方 `/models` 列表，见 `HOST-UPGRADE-0.2.1-rc.3.md`）。故本文正文未改版，仍以 `dsh-v0.1.7-rc.2` 为逐条研读基线。
> 2026-11-04 rc.5 复核：`dsh-v0.2.1-rc.3..dsh-v0.2.1-rc.5` 同样**零接口面变更**（工具面 / 事件 / 服务面 / `bundle/base` patch 全无改动；非 manifest 变更只落在 web 客户端槽契约与 ACP / MCP 的 stdout 纪律），正文研读基线不变；见 `HOST-UPGRADE-0.2.1-rc.5.md`。
> 2026-11-07 rc.1 复核：`dsh-v0.2.1-rc.5..dsh-v0.2.2-rc.1` 是**首个有实质接口面变更的区间** —— 工具执行器拆分与 `ToolRuntime` → `ToolsService`（别名保留）、`agent/request` 弃用与 `Agent.model` 新增、`sessionProjections.stateOf` / `cachedSnapshot` 弃用、`fs-observation-policy` 在 base 缺省关闭 + 新增 `apply_patch`。正文逐条研读基线仍为 `dsh-v0.1.7-rc.2`（未逐条改版）；增量与影响判定见 `HOST-UPGRADE-0.2.2-rc.1.md`。
> 2026-11-16 rc.3 复核：`dsh-v0.2.2-rc.1..dsh-v0.2.2-rc.3` 有接口面增量（事件新增、工具面新增 `wait_agent` / `office_*` / `user_terminal_*`、`subagents` 服务再删若干方法等）；正文未逐条改版，增量与影响判定见 `HOST-UPGRADE-0.2.2-rc.3.md`。
> 2026-11-19 rc.5 复核：`dsh-v0.2.2-rc.3..dsh-v0.2.2-rc.5` **无结构性接口面变更**（包零增删；仅 `ctx.web` 选择语义、`llm-deepseek` 的 `safetyCheck` 与 refusal 处理等宿主侧行为），正文不变；见 `HOST-UPGRADE-0.2.2-rc.5.md`。
> 2026-12-18 rc.4 复核：`dsh-v0.2.2-rc.5..dsh-v0.3.0-rc.4`（5170 提交 / 374 → 443 包目录）接口面有**实质破坏性变更**：`ctx.sessions` 转由 `dsh-session-store` 提供且删 `create` / `fork`，新增 `ctx.sessionData`；工具执行改根注册表，`ctx.tools` 删 `definitions` / `schemas` / `executable` / `resolve` / `setExecutor` / `register(tool,{when})`，改 `get` / `getAll` 与 `AgentToolRegistry.set()`；`agent-loop` 的 `agents:` 配置废弃忽略；`subagent/descriptor` 写方收窄；`agent-preset-registry` 的 `default` 变可选并新增 `agentPresetSelectable` / `composed` 投影；SDK 协议扩方法/通知并支持 `approval/request`；`user-questions` 增 timeout / remember。会话事件词汇 64 → **66**（新增 `action-cards/decision`、`workspace-root/change`），本文件 §0/§1/§4/§5/§6/§8 已按 rc.4 定点更新，完整对照见 `HOST-UPGRADE-0.3.0-rc.4.md` §2/§3。
>
> 复核范围：正文宿主事实按 rc.2 逐条核对，rc.4 已按上述复核行修订相关条目（未逐条重写者沿用 rc.2 口径）；§6 的 TUI 实现建议与 §8 表的 TUI 列属本仓内部契约，不在宿主核对范围内。

## 0. 运行时总览

- DSH 进程内宿主 = vendored `@deepseek-ai/cordis`：`Context` + `Service` + `Fiber` + `EventsService`。
- 插件（bundle）约定：`export { name, inject, Config, apply(ctx, config) }`，无 default export。
- 装配：`cordis.yml`（顶层 YAML 数组，`!!js` 可用做环境变量插值）；`dsh plugin --profile <p> add <pkg>` 经 bundle patch 自动挂载。
- **配置树机制（rc.2 起退役）**：`dsh.configTrees` 原为 CLI 在 `package.json` 声明 agent preset 目录树的字段，现仅由镜像打包器 `webworker-packer` 内部持有（不属公共 manifest API）；agent preset 改由 `agent-preset-registry` 加若干 `@deepseek-ai/dsh-agent-preset` 声明行（`config.id` / `plugins`）在 profile YAML 供给，目录 roster 机制连同 `packages/preset/agent-presets` 整包删除。rc.4 起 `config.default` 变**可选**（`defaultId: string | undefined`，新增 `selectedDefault` volatile 与 `agentPresetSelectable` / `composed` 投影）；base 新增 `agent-preset-registry` 行且 `disabled: true`，web-app / headless 各自启用，新增 `sdk-preset` 组合包；TUI 这类单组合 profile 不启用 registry。
- SDK/外部桥是官方推荐的"进程外"对接面（JSON-RPC over stdio），进程内则直接 `apply(ctx)` + `ctx.on`。

## 1. 会话核心 `@deepseek-ai/dsh-session` / `@deepseek-ai/dsh-session-store`（`packages/core/session` + `packages/core/session-store`）

**服务**：`ctx.sessions: SessionStore`（`Service`，inject key `'sessions'`）由 `@deepseek-ai/dsh-session-store` 提供；rc.4 起 `@deepseek-ai/dsh-session` 为纯库（类型、校验、`Session` / `SessionStore` 接口与事件常量），不再注册服务（rc.2 及之前由 `dsh-session` 提供）。

- `prepare(data: SessionData, options: { mode: 'create' | 'restore' })` / `enter(session)`（返回 detach 闭包）/ `announce(session)` —— 拆开的创建 / 恢复事务（agent 工厂用；rc.4 起 `prepare` 接收 `SessionData` 与构造选项，不再接收 `id`）
- `get(id): Session | undefined` / `list()`
- `flush(session): Promise<boolean>` —— 持久化屏障（await 全部监听者）
- `registerMessageProjection(projection: SessionMessageProjection): () => Promise<void>` / `get messageProjections()` —— 注册某事件类型的**纯解释器**（该事件的模型可见消息投影），Session 在 append / restore / fork 前校验并缓存；同类型重复注册抛错，随 fiber 卸载回收（rc.2 新增）。
- **rc.4 移除**：`create(id?, options?)` 与 `fork(source, boundary?, childSessionId?)` 已从 `ctx.sessions` 删除。新建 / 分叉 / 恢复改走 `ctx.sessionData`（`@deepseek-ai/dsh-session-data` 提供，base 经 `session-data-persisted` 挂载）：`create(id, meta?, options?)` / `open(...)` / `register(...)` / `getState(s)`；分叉为 `ReadonlySessionData.fork(childId, { at, meta? })`（`at` 必填，含端点 `[0..at]`），再由 `ctx.agents.createFromData(child, options)` 建立子 Agent。
- **会话元数据**（rc.4）：`CreateSessionOptions` 已不存在；`SessionHeaderMeta` 字段为 `cwd` / `parentSession` / `createdAt` / `isSeeded` / `origin` / `delegationDepth` / `agentPreset`。`SessionOrigin = 'subagent' | 'side' | 'rewind'`（rc.5 仅 `subagent`）；`agentPreset` 持久化进 `SessionHeader.agentPreset`，用于 resume 时保持组合一致。

**context 事件（`ctx.on(...)`，由 `session-store` 派发）**：`session/created` / `session/event` / `session/flush` / `session/disposed`。`session/created` 为只读播报：同步监听者全部返回前新事件被拒，同步抛错会回滚创建。

**Session 类**：

- `append(type, data, opts?)` / 数组重载 `append(inputs)`（rc.1 新增；同批提交与发布）—— 追加事件
- `seq` —— **`get seq(): SessionLogOffset`**（= 日志长度，即下一事件序号；注意与事件自身的 `seq: SessionSeq` 不是同一类型）/ `firstLiveSeq`（构造来源前缀偏移）/ `header` / `id` / `deriveMessages()` / `surface`
- rc.4 新增只读面：`firstLifecycleSeq`、`readEvents(fromSeq?, toSeqExclusive?)`（异步不可变快照）、`isOwnSeq(seq)`、`currentBatchPublication`（批量发布成员）、`readonlyView(): ReadonlySessionData`、`requestHeader(): EpochHeader | undefined`、`requestContext()`。
- **无公开 `events` 属性**（内部为私有 `eventsSnapshot` 缓存）；同步读 `eventAt` / `snapshotEvents` / `ownEvents` 自 rc.2 起标 `@deprecated`（禁止新调用，实现保留）；新代码用 `readEvents()` 或投影。
- `firstLiveSeq: SessionLogOffset`，与 `session/end-seed`（空载荷、位置+time 表义，定位最后一个）对应。

**序号模型**：事件逻辑序号 `SessionSeq` 与日志偏移 `SessionLogOffset` 分离。会话事件内 `seq: SessionSeq`（会话内单调）；持久化偏移为 `SessionLogOffset`（=事件数，可含 gap/prefix/read offset）。两者均为品牌数字类型。

**SessionEvent envelope**：

```ts
type SessionEvent = {
  type: K                       // 判别联合（switch(type) 收窄 data）
  seq: SessionSeq               // 逻辑序号（SessionSeq 品牌）
  time: number                  // Unix epoch 毫秒
  data: SessionEventMap[K]
  ignorable?: true              // 未知类型可安全跳过的标记
} & (surface 事件条件附加：sourceEventSeqs?: SessionSeq[]; surfaceOp?: SurfaceOp)
```

- **`ignorable?: true` 兼容机制**：写方只在纯信息记录上置 true；缺省=必需——读取方遇到不认识且未标记可忽略的类型**必须拒绝重建**（防止静默丢失语义）。这是词汇增长的不依赖注册表的兼容机制。
- surface 语义：`SurfaceOp = 'append' | { op: 'replace', startSeq: SessionSeq, endSeq: SessionSeq }`（首尾**均含**；`startSeq === endSeq` 为单节点替换；字段名是 `startSeq`/`endSeq`，非 `start`/`end`）；`sourceEventSeqs` 引用来源事件（如 `assistant/attempt` seqs；`assistant/message` 可用空数组表已知空流）。

**事件词汇表**（`KNOWN_SESSION_EVENT_TYPES`，`packages/core/session/src/known-event-types.ts`，generated；rc.2 为 **59 项**，rc.4 当前 **66 项**，旧基线 0.1.5-rc.3 为 56 项）：

- **流式事件**：`assistant/attempt`（载荷 `{turn, step, stream: AssistantStreamRecord[]}`，流记录数组；早期 `assistant/chunk` 仅存于 v0 迁移器历史类型）。
- **工具派发**：`tool/ptc-dispatch` / `tool/ptc-dispatch-start`（PTC；早期 `tool/code-dispatch*` 更名）。
- **rc.2 新增（3 项，历史）**：`developer/message`（agent-loop 在工具注册表增删时写入的 developer-role 公告消息，载荷含 `headerSeq`）、`image/offload`（compaction-image-offload 的图片卸载决策，载荷 `{ targets: [{ seq, imageIndexes }] }`）、`workspace/changes`（deliverables 的每轮 git 快照差公告，载荷 `{ turn }`，摘要由宿主按 seq 提供）；同文件另导出 `MESSAGE_PROJECTION_EVENT_TYPES`（模型可见效果需显式纯解释器的事件类型，当前仅 `'image/offload'`）。
- **rc.2 后新增（7 项，无删除）**：`compaction/start`、`compaction/end`、`job/registered`、`job/settled`、`session/title`（rc.2 → rc.5 的 +5，rc.5 为 64 项），以及 rc.4 新增的 `action-cards/decision`、`workspace-root/change`（rc.4 共 66 项）。
- **其余主要事件**：`assistant/message`、`turn/start` / `turn/end`、`agent/status`（agent 层，不在会话词汇表）、`goal/change`、`todo/write`、`plan/mode`、`sandbox/mode`、`permission/preset`、`step/start` / `step/end`、`subagent/descriptor`、`subagent/catalog`、`subagent/model-selection-policy`、`compaction/summary` / `compaction/prune`、`model/selection`、`session-log-deepseek/delivery-accepted`、`deliverables/presented`、`feedback/record` / `feedback/message-delete` / `feedback/message-put`、`system/message`（system role 消息，requireOpenStep；rc.4 起按 section 增量）、`agent-preset/selected`、`llm/retry` / `llm/retry-started`、`tool-workflow/*`、`command/run` / `command/done`、`hook/*`、`schedule/change`、`approval/policy`、`approval/asked` / `approval/decided`、`agent/inbox/spliced`、`team/*`（实验包）、`session/end-seed`、`session/title-llm-request`、`request/header` / `request/context`、`web/deepseek-search-llm-request`、`working-directory/change`（仅读兼容，fold 忽略）。
- `agent-preset/selected`（连字符）为正确事件名，载荷 `{ agentPreset: string }`。
- 事件载荷要点：`assistant/message.interrupted?: true`（取消流中途已交付文本/reasoning 前缀标记）；`tool/result.meta?: JsonValue`（工具私有展示载荷，JSON-serializable，`Session.append` 运行时校验）；`turn/end` reason：`completed | aborted{reason} | blocked | error{error} | max-tokens | interrupted | forked`（`forked` 为 rc.2 新增，仅 fork seed 关闭源会话未闭合 turn 时携带；`interrupted` 在 rc.4 为崩溃孤儿回合的收尾标记）；`compaction/summary` 含 `shadowedRange{start, end: SessionSeq}`、`shadowedSeqs[]`、`shadowedTokenCount`、`sourceCommandId?`。rc.4 补充：`system/message` 按 section 增量追加/替换/退役（`sections` / `complete` / `reset`）；`subagent/descriptor` 写方收窄为 `{ version, mode, provider, label }`（历史字段仍可读，版本仍 3）；`workspace-root/change` 载荷 `{ cwd, host? }`。
- `SESSION_FORMAT_VERSION = 4`（rc.2 起；0.1.5-rc.3 为 3；rc.4 仍为 4）：resume 历史经 v0→v1→v2→v3→v4 迁移器后方可读；读打开只在**内存**转换（不写盘），写打开才在旧文件旁发布 V4 successor（不改写前代）。

## 2. 流式契约 `StreamChunk`（`packages/llm/llm/src/types.ts`）

```
block-start{index, blockType} / text-delta{index,text} / reasoning-delta{index,text}
tool-call-delta{index,id,name?,argumentsDelta} / block-end{index,block}
usage{usage} / finish{reason, replayState?}
```

- 7 变体；对应会话事件为 `assistant/attempt`（`stream: AssistantStreamRecord[]`）。
- ContentBlock **含 `FileBlock`**（`type: 'file'`，`attachment: FileAttachmentRef`）：文件以确定性句柄文本投递（名称/字节数/只读保存路径），持久化日志保留结构化引用。
- `SystemPromptUpdate = 'in-history'` 与 `LlmCallConfig.systemPromptUpdate?`；`system` prompt 语义区分 one-shot（直接映射 system slot）与 loop-built（leading system-role message）。
- **LLM 默认模型**：`agent-default-model` 默认 `deepseek-flash`（rc.4 的 `llm-deepseek` 目录名为 `DeepSeek-V4.1-Flash`；base 配置 `provider: deepseek-official`）；`llm-deepseek` 默认目录仅 `deepseek-flash` / `deepseek-v4-pro` 两项（旧 V4-Flash / V4-Flash-Vision-Exp 目录项已删除）；线协议由 0.1.5-rc.3 的 `/chat/completions` 改为 **Messages API**（`/messages`，附 files / images beta 头）。
- LLM 后端插件集（`packages/llm/`）：`llm`、`llm-deepseek`、`llm-deepseek-account`（rc.2 新增）、`llm-deepseek-api-key`（rc.2 新增）、`llm-pi-ai`、`llm-retry`、`deepseek-llm-api-extensions`、`token-meter`、`plugin-package-inventory-deepseek`；`llm-replay` 已移出本目录（现 `packages/test-support/llm-replay`）；model discovery 复用 profile headers、provider headers 校验。rc.4 另新增账号/凭据相关包（`deepseek-auth` 等，不在 `packages/llm/` 下），与 API key 路线并行。
- 消费端折叠范例：旧参考 `PartialAccumulator`（`packages/client/ui-chat/src/client/conversation-nodes/partial.ts`）在 rc.4 已不存在，需改看 `packages/client/ui-chat/src/client/conversation-nodes/`（如 `assistant.ts` / `chat-snapshot-builder.ts`）。

## 3. 审批 `@deepseek-ai/dsh-user-approval`（`packages/interaction/user-approval`）

- 服务：`ctx.approval: ApprovalService`（inject `'approval'`）。
- 应答链事件：**`approval/request`**（waterfall）——监听者返回 `ApprovalOutcome` 即裁定；无人应答 fail-closed → `'unavailable'`。
- `ApprovalRequest = { agent, toolName, callId?, reason?, displayReason?, signal? }`（rc.4 增 `displayReason?`，仅本地化展示、不落审计）；`id: ApprovalRequestId = randomUUID()`。
- `ApprovalOutcome = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'`（规范词汇；异常值统一 `unavailable`）。
- 会话审计对：`approval/asked {id, toolName, callId?, reason?}` / `approval/decided {id, outcome}`（log-only）。
- 策略：`ApprovalPolicy = 'ask' | 'never'`（`APPROVAL_POLICIES`）；`setApprovalPolicy(session, policy)` / `ctx.approval.setPolicy(agent, policy)`；会话事件折叠由服务内部私有 `effectivePolicy(session)` 完成（**无公开的 `effectiveApprovalPolicy` 函数**）；`approval/policy` 会话事件。
- **关键约束**：`approval.request()` 必须在 open turn 内（`turn/start` 未闭合前）——审计对必须 turn-enclosed（turn 间裸事件重载会成 crash-tail 垃圾），否则抛错。
- rc.4 的提问侧变化在 `user-questions`（非 `approval`）：`AskUserQuestionRequestEvent` 增 `timeout` 分支与 `watchTimeout` / `holdTimeout`；审批意图的 `always` 改为 `remember: { approve, reject }`（`TUI` 当前只读 `questions[]` 与 `signal`，会正常应答但无倒计时）。

## 4. Agent（`packages/core/agent` + `dsh-agent-loop`）

- `ctx.agents: AgentRegistry`（inject `'agents'`）；创建由 loop 插件注册的 `AgentFactory` 提供（`setFactory`）。
- `AgentFactory.createAgent(ownerCtx, options): Promise<AgentHandle>` / `resume(ownerCtx, options)` / `createFromData(ownerCtx, data, options)`（rc.4 新增）；`AgentHandle = { agent, dispose(): Promise<void> }`。`AgentRegistry` 同步提供 `create` / `resume` / `createFromData` / `get` / `list`；`register()` 在 rc.4 仍保留（master 才移除）。
- 发送消息：`agent.followup(message)` → loop 端 `session.append('user/message', …, {surfaceOp:'append'})` → `turn/start` → `assistant/attempt`\* → `turn/end`。
- `agents.create` 支持 `{ sessionId, meta: { cwd, parentSession?, isSeeded?, origin?, delegationDepth?, agentPreset? }, inheritedEventCount?, seed?, parentSource?, agentOptions: { provider, model, reasoningEffort?, maxTokens? }, setup? }`；`agentOptions` 仍为四个字段（rc.4）。
- 事件 `agent/status({agent, status})` — **agent 层事件，不在 session 日志词汇表**。
- **inbox 模块化**：`agent/inbox/inserted`、`agent/request`、`agent/pre-step` 事件仍在（`runtime-types.ts`）；rc.4 起 `agent/request` 仍可用但已 `@deprecated`（rc.1 起，模型/推理档改走 `agent.model.select()`）；inbox 实现位于 `agent-loop/src/inbox.ts`，持久化投影 `inbox = {next-turn, next-step}`（wire 层 `InboxWireState` JSON 安全形，rc.4 `stateVersion: 3`）。时序：projection registry 提交事件先于 `Session.append()` 返回。`agent/pre-step` 载荷含 `modelSelection`（rc.1 起）。
- **model-selection 模型切换通知**：provider/model 变化时经 `agent/pre-step`（`{prepend: true}` 监听者）向下一 request 注入 user-role 通知消息；rc.4 文案为 `[model changed: assistant turns above this point were generated by A; the session continues with B]`；effort 级变化、空决策不注入。`agent/pre-step` 出现官方 prepend 监听者，监听顺序语义注意。
- **scope 事件表**：`agent/assistant-stream`（agent 作用域事件，载荷 `{ agent, frame }`，与 `assistant/attempt` 分属两条线）；remotes 含 `goal/activation-changed`。
- **工具可见性与声明式 agent（rc.4）**：`agent-loop` 的 `agents:` 配置标废弃并被忽略（非空仅告警一次，不阻止加载）；条件工具不再经 `register(tool, { when })` 过滤，改由提供方调用 `AgentToolRegistry.set(agent, names)` 按 Agent 添加；`ctx.tools` 删 `definitions` / `schemas` / `executable` / `resolve` / `setExecutor`，改 `get(name, scope?)` / `getAll(scope?)` 与 `setRoot()` / `include()` / `setHosts()`（详见 `HOST-UPGRADE-0.3.0-rc.4.md` §2.1）。

## 5. 官方外部桥（进程外对接，`packages/sdk/{client,protocol,server}`）

- JSON-RPC over stdio：stdout 全留给协议帧（**不得加载 stdout logger**）；rc.4 起客户端可显式启用 `approvalRequests: true` 与 `capabilities: { userQuestions: true }`，由服务端反向调用 `approval/request`、`user-questions/request`，未启用时保持原进程内应答者。
- **Methods**：`initialize{cwd, provider, model, reasoningEffort?, maxTokens?, approvalRequests?, capabilities?}`（rc.4 起 `cwd` 必填；readiness 界，await loader settle；校验 reasoningEffort 非空、maxTokens 正安全整数、provider 有注册 adapter）→ `session/prompt {sessionId, contentBlocks, timeZone?} → {messageId}`（sessionId 惰性创建、并发去重）→ `session/query` / `session/resume` / `session/wait` / `session/working-directory/get` / `session/working-directory/set` → `shutdown`（flushes、dispose 根、exit 0）。未知方法回 JSON-RPC error。
- **Notifications**：`session.event {sessionId, event}`、`session.status {sessionId, idle|running}`、`user-question.cancelled`、`session.query.completed`、`subagent.started` / `subagent.finished`。
- **Server-to-client request**：`approval/request`（仅在客户端显式启用后发送；结果限 `allowed-once` / `rejected` / `cancelled`）。
- 参考实现：根 `examples/` 目录已退役（0.1.5-rc.3 起即无此目录），对应入口为 `python/sdk/examples/`、`packages/acp`、`apps/cli`；rc.4 新增 `sdk-preset` 组合包。

## 6. 对 dsh-toolset（特别是 TUI）插件的落点

- Adapter 契约：`onEvent`（订阅 `session/event` 转 `{sessionId, event}`）+ `sendMessage`（`session/prompt` / `agent.followup`）+ `approve(allow)`（`approval/request` 应答）。
- **seq 守卫**：改用事件内 `seq: SessionSeq` 做会话内单调去重/防倒序；日志偏移（offset）不参与。
- **未知事件处理**：TUI 只消费已知子集，词典外事件若 `ignorable` 缺省时「上游负责拒重建」，TUI 可安全忽略并旁路展示。
- **tool/result.meta**：TUI tool 行可借用 `meta` 展示 `+N/-M` 类工具私有 diff。
- **assistant/message.interrupted**：TUI 流式区对取消流中途前缀做中断标记展示。
- **agent-preset/selected {agentPreset}**：per-session 预设选择事件；TUI preset 目录/当前值数据源（`agentPresetCatalog`）对应 `agent-preset/selected` 与 `agent-preset-registry`（preset 配置树已随目录 roster 机制删除，改 profile YAML 的声明行）。rc.4 起 registry 的 `default` 可选、启用时无预设会话首轮前自动补记 `agent-preset/selected`；新代 TUI 命令表已无 `/preset` 命令，仅保留目录/标题段数据面，base 的 registry 仍 `disabled: true`。
- Mode 块载荷：`plan/mode {active}`、`sandbox/mode {mode, source?}`、`permission/preset {preset}`。
- 状态标注：`session.status`(idle/running) 与 `agent/status` 用于 header。
- **流式归一化**：消费 `assistant/attempt` 的 stream 数组；工具派发匹配 `tool/ptc-dispatch*`。`assistant/message` / `turn/start` / `turn/end` / `agent/status` 不变。
- **FileBlock**：消息渲染按块类型分发时需覆盖 `type:'file'` 块。
- **模型切换 notice**：0.1.5 起切模型注入 user-role notice 消息块，消息列表/流式区需容忍展示；rc.4 文案见 §4；当前模型经 `session.requestHeader()?.config` 读取（返回 `EpochHeader`，含 `config` / `adapterDefaults?` / `tools?`）。
- **format v4**：resume 历史经 v0→…→v4 迁移后方可读（读内存转换、写发布 successor）；TUI 只展示不重建。
- **rc.4 适配现状（2026-12-18）**：`/tools` 依赖的 `tools.schemas` 已移除，需改读 `getAll(scope?)`；`/fork` 依赖的 `sessions.fork` 已移除，需改走 `sessionData.fork` + `agents.createFromData`（或 `sessionController`）；两者当前仍失效，详见 `HOST-UPGRADE-0.3.0-rc.4.md` §3.1。

## 7. 验证口径

- 词汇表：`grep -r "KNOWN_SESSION_EVENT_TYPES" packages/core/session/src/known-event-types.ts`（绝对数以 generated 文件为准；rc.4 为 66 项）。
- 审批：`grep "approval/request" packages/interaction/user-approval/src`。
- 格式版本：`SESSION_FORMAT_VERSION`（`packages/core/session/src/types.ts`，rc.4 仍为 4；迁移器 `packages/session/session-format-v3-to-v4`，v0–v2 链式升级）。
- seq/offset 品牌：`SessionSeq` / `SessionLogOffset`（同文件）。
- 会话服务归属：`ctx.sessions` 在 `packages/core/session-store/src/index.ts`；`ctx.sessionData` 在 `packages/core/session-data/src/data.ts`；`dsh-session` 本身不注册服务。
- preset：`packages/preset/agent-preset-registry/src/index.ts`（`default` 可选、`defaultId`、`selectedDefault`）。

## 8. 事件载荷与 TUI 映射

| 事件                      | 载荷                                                                                                                                                                                                                           | TUI DshEvent                                     | 存储                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ | --------------------- |
| `goal/change`             | `GoalChangeMeta` 含 `version: 1`：非 clear 带 `{operation, goal: GoalSnapshot, roundsStarted, createdAt, updatedAt}`；clear 带 `{cleared, clearedAt}`                                                                          | `goal-change` 判别联合                           | `goalBySession`       |
| `todo/write`              | `{todos: TodoItem[]}`（全量快照 last-write-wins）                                                                                                                                                                              | `todo-write {todos}`                             | `todoBySession`       |
| `plan/mode`               | `{active: boolean}`                                                                                                                                                                                                            | `mode {kind:'plan'}`                             | `modeBySession`       |
| `sandbox/mode`            | `{mode: 'read-only'\|'workspace-write'\|'danger-full-access', source?: 'delegation'}`                                                                                                                                          | `mode {kind:'sandbox'}`                          | 同上                  |
| `permission/preset`       | `{preset: string}`；`PresetSpec{sandbox, approval, name?, description?}`（rc.4 由 `label?` 改为 `name?` / `description?`）                                                                                                     | `mode {kind:'permission'}`                       | 同上                  |
| `step/start` / `step/end` | `{turn, step}`                                                                                                                                                                                                                 | `step {turn, step, phase}`                       | 透传                  |
| `subagent/descriptor`     | `SUBAGENT_DESCRIPTOR_VERSION = 3`；rc.4 写方收窄为 `{version, mode: one-shot\|continuable, provider, label?}`（`agentReasoningEffort` / `agentProvider` / `agentModel` / `persona` / `toolFilter` 等历史字段仍可读，不再写入） | `subagent {label(无 label 回落 provider), mode}` | 透传                  |
| `compaction/summary`      | `{compactionId, summary: ContentBlock[], shadowedSeqs[], shadowedTokenCount, shadowedRange{start,end}: SessionSeq, sourceCommandId?, provider, model, usage?}`                                                                 | `compaction-summary {text, raw}`                 | `compactionBySession` |
| `agent-preset/selected`   | `{agentPreset: string}`，服务层另以 `ctx.emit('agent-preset/selected', sessionId, preset)` 转播；启用 registry 时无预设会话首轮前自动补记                                                                                      | `agent-preset {preset}`                          | `presetBySession`     |

- seq 守卫：adapter 按 sessionId 记 lastSeq（`SessionSeq`），`event.seq <= lastSeq` 丢弃；非当前活跃会话沿用丢弃。
- 事件词汇表来源：`packages/core/session/src/known-event-types.ts`（rc.4 为 66 项；同文件含 `MESSAGE_PROJECTION_EVENT_TYPES`，当前仍仅 `'image/offload'`）。
