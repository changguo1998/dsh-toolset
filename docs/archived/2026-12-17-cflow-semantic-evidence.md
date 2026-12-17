# c-flow：语义验收补充证据输入与口径约束（接取条目：`docs/BACKLOG.md`「c-flow：语义验收子代理只拿到节点文本，核验不了外部事实」；「c-flow：语义验收回执含推理文本时「不通过」子串误判打回」）

状态：关闭　　开启：2026-12-17　　关闭：2026-12-18
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 解决语义验收子代理只收到节点文本、核验不了外部事实的问题：让判定输入能带可核对的证据，或明确语义验收标准只写仓库内可核对的判据。
2. 方案由决策项 1 选定；不改机械验收与 `skipped` 的既有行为。
3. 修复真机验证发现的判词误判：子代理回执含推理文本时，「不通过」子串不应影响正文判词（用户 2026-12-17 选 b 纳入本次）。

## 调研 （来源：代码 / 文档 / 既有追踪文档，2026-12-17）

1. 现状：`c-flow/src/accept.ts:110-207` 的 `acceptSemantic` 只把「节点 id / 目标 / 验收标准」三行拼成提示词（`:133-140`），再经 `face.startActivation` 起一次性子代理；判定输入不含会话记录、阶段记录、命令输出或用户确认。`AcceptDeps` 虽有 `run` 与 `config`（`accept.ts:35-48`），`acceptSemantic` 一直未使用。
2. 节点字段：`FlowNode` / `FlowNodeSpec` 带 `acceptCommand` / `acceptCriteria` / `acceptKind`（`c-flow/src/types.ts:89-94,108-123`）；`buildNode` 落盘两个字段（`tree.ts:133-147`）；固定模式阶段子节点按 `semantic` 验收，`acceptCriteria` 取阶段 `accept` 文本（`c-flow/src/index.ts:205-212`）。
3. 校验：`assertChildSpecs`（`c-flow/src/index.ts:529-557`）要求 `mechanical` 带 `acceptCommand`、`semantic` 带 `acceptCriteria`，但不禁止 `semantic` 同时带 `acceptCommand`；工具描述写「mechanical 带 acceptCommand, semantic 带 acceptCriteria」（`c-flow/src/tools.ts:107-111,244-245`）。
4. 进入提示与父节点验收轮：`enterNote` 会展示「验收命令」「验收标准」（`c-flow/src/engine.ts:176-189`）；父节点验收轮提示「按验收命令/验收标准逐条核对（需要的检查自己执行）」（`:196-197`）。
5. 事故记录：`docs/archived/2026-12-14-c-flow-entry-prompt.md:62,73-75` 记录语义验收标准写成「用户确认新窗口三点: …」时子代理判定不通过；该轮改用 `/flow set <node> done` 人工放行，并登记本 BACKLOG 条目。实测子代理能读仓库文件、会引用追踪文档行号（BACKLOG 条内）。
6. 测试与文档：`c-flow/tests/accept.test.ts:123-148` 只断言语义提示含目标与标准；`c-flow/README.md:9,17,41-42,45`、`c-flow/DESIGN.md:185-198`、`c-flow/PLAN.md:233-238`、`docs/new-generation/IMPLEMENTATION.md:821`、`docs/new-generation/PACKAGES.md:353` 记验收口径。
7. 约束：`AcceptDeps` 没有会话记录读取面；`c-flow/src/index.ts:115-124` 的 `inject` 不含 `sessions`，若把会话记录带入判定，需新增宿主面依赖、裁剪与隐私边界；`c_flow_decompose` 工具 schema 目前未声明额外证据字段。
8. 真机验证（2026-12-17，详见「测试与证据」第 7 条）：验证树 `root6/a1` 的证据命令执行成功、提示词含证据、子代理最终回执为「通过」，但阶段记录被判 `failed`（`retries=1`）；`stdoutSummary` 尾部含子代理推理片段与「通过」。结合 `acceptSemantic` 先查 `FAIL_WORD` 再查 `PASS_WORD`，推断回执前文含「不通过」。
9. 根因：宿主 `SubagentResult.output: ContentBlock[]` 可含 `type: "reasoning"` 推理块与 `type: "text"` 正文块（宿主 `ContentBlockMap` 含 `reasoning: ReasoningBlock`）；`c-flow/src/hosts.ts:229-252` 的 `readResultText` 对数组逐项递归并拼接，未区分块类型，推理文本也进入 `outcome.text`；`acceptSemantic` 的 `text.includes(FAIL_WORD)` 先命中推理中的「不通过」。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 语义验收外部事实的处理路线：
   - a 只补规范（最小）：不改判定逻辑；在 `c_flow_decompose` 工具描述、c-flow 文档与验收提示词中明确「语义验收标准只写子代理可在仓库内机械核对的事实」；「用户确认」「真机验证通过」改用机械验收（命令核对产物）或人工 `/flow set <node> done`。代价是不提供命令输出等证据通道，仍依赖模型遵守规范。
   - b 复用 `acceptCommand` 作证据命令（推荐）：语义节点除 `acceptCriteria` 外可再带 `acceptCommand`；验收时先经 `cRun.exec({ language: "bash", approval: "never", timeoutMs })` 跑该命令，把命令、退出码与输出摘要作为证据写进子代理提示词；退出码非 0 直接按打回处理，不启动子代理；缺 `cRun` 按 `blocked`；阶段记录保留命令、退出码与输出摘要；同时补规范口径。
   - c 新增独立 `acceptEvidence` 字段（中到大）：在 `FlowNode` / `FlowNodeSpec`、存续与校验里新增独立证据声明（如证据命令，后续可扩到文件路径），不改变 `acceptCommand` 的既有含义；需同步 store / tree / index 校验 / 工具说明 / 进入提示与文档，改动面大于 b。
   - d 把会话记录与用户确认传入判定（大）：让 c-flow 读取宿主会话历史或用户消息，裁剪后写进子代理提示词，直接覆盖「用户确认」类口径；需新增宿主面读取与依赖、控制上下文长度与隐私边界，并处理宿主接口差异。
   - 选定：**b**（2026-12-17 用户选择）。
   - 理由：直接提供可执行、可审计的证据输入，覆盖验收命令输出与文件片段（以命令读取或检查）；复用既有 `acceptCommand` 与阶段记录字段，不新增节点字段；同时补规范口径，覆盖用户确认类无法由命令证明的情形。
2. 证据命令的判定与落盘口径（随 b 选定）：
   - 选定：
     1. 节点 `acceptKind === "semantic"` 且 `acceptCommand` 非空时，在子代理之前经 `cRun.exec({ language: "bash", approval: "never", timeoutMs: commandTimeoutMs })` 执行；退出码 0 才起子代理，并把命令、退出码、标准输出与标准错误摘要写进提示词（单条输出上限 4000 字符，超出保留首尾并标截断）；退出码非 0 直接打回、不起子代理；`cRun` 缺面回 `blocked`；命令执行抛错按打回处理。
     2. 阶段记录保留 `command` / `code` 与 `stdoutSummary` / `stderrSummary`：命令失败时直接记命令输出；命令成功时 `stdoutSummary` 合并验收命令输出与子代理结论，`stderrSummary` 记命令 stderr 或子代理诊断；沿用尾部 5 行 / 600 字符摘要口径。
     3. 子代理提示词在原有「节点 id / 目标 / 验收标准」之外补证据段与核对约束：验收只依据仓库内可核对的事实与上面的证据，可读取仓库文件核对，无法核验时回「不通过」并写明原因。
     4. 模型面口径：`c_flow_decompose` 工具说明与参数说明写明 semantic 可另带 `acceptCommand` 作证据命令，并写明语义验收标准只写仓库内可核对的事实；用户确认类改用机械验收（命令核对产物）或由用户用 `flow set` 人工置 `done`。
3. 判词误判的修法（用户 2026-12-17 选 b 后纳入本次）：
   - a 在 `acceptSemantic` 改按最后一行 / 末尾判词解析：不改文本提取，但正文末尾同时出现两种判词时仍可能误判，且需重定义既有「先判否定词」用例。
   - b 在 `readResultText` 过滤推理块（选定）：数组遍历跳过 `type: "reasoning"` 块，只拼接正文 / 无类型文本块；保持 `acceptSemantic` 的先判否定词规则与既有判词语义，从根因去掉推理文本干扰。
   - 选定：**b**。
   - 理由：`SubagentResult.output` 的推理块与正文块本就分开（`ContentBlockMap`），判词只应取正文；过滤后 `outcome.text` 只含最终正文，阶段记录摘要也不再混入推理；改动集中在 `hosts.ts` 一处，对 subagent 后端摘要与 workflow 文本归一同样生效。保留「先判否定词」是必要的：`不通过` 含 `通过` 子串，不能简单调换顺序。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

1. 任务拆分：
   1. 登记（已完成）：`docs/BACKLOG.md` 条目标〔进行中〕，建本追踪文档；
   2. 代码：`c-flow/src/accept.ts` 实现证据命令执行、输出截断、提示词与阶段记录；`c-flow/src/types.ts`、`c-flow/src/index.ts` 同步字段与校验注释；`c-flow/src/tools.ts` 更新工具与参数说明；
   3. 测试：`c-flow/tests/accept.test.ts` 新增证据命令用例（成功、非 0 打回且不起子代理、抛错、缺 `cRun`、输出截断与阶段记录）；`c-flow/tests/scaffold.test.ts` 验证 semantic + `acceptCommand` 可分解且落盘；视需要补 `c-flow/tests/tools.test.ts` 工具面用例；
   4. 文档：同步 `c-flow/README.md`、`c-flow/DESIGN.md`、`c-flow/PLAN.md`、`c-flow/TASKS.md` 与 `docs/new-generation/IMPLEMENTATION.md`、`docs/new-generation/PACKAGES.md`；
   5. 验证与收尾：跑 c-flow 与全仓 `check` / `build` / `test`、`check:docs`、`format`、`git diff --check`；归档追踪文档、清理 BACKLOG 条目、追加完成索引；按检查点询问真机确认与提交；
   6. 判词误判修复（用户选 b 后追加）：`c-flow/src/hosts.ts` 的 `readResultText` 过滤 `type: "reasoning"` 块；`c-flow/tests/executor.test.ts` 补推理块与正文块归一用例，`c-flow/tests/accept.test.ts` 补「推理含『不通过』、正文『通过』→ passed」用例；同步 `README` / `DESIGN` / `PLAN` / `TASKS` 与 `docs/new-generation/`，重跑 c-flow 与全仓验证；待重装重启后复验 `root6`。
2. 计划改动文件清单：
   1. `docs/BACKLOG.md`、`docs/implementation/2026-12-17-cflow-semantic-evidence.md`；
   2. `c-flow/src/accept.ts`、`c-flow/src/hosts.ts`、`c-flow/src/types.ts`、`c-flow/src/index.ts`、`c-flow/src/tools.ts`；
   3. `c-flow/tests/accept.test.ts`、`c-flow/tests/executor.test.ts`、`c-flow/tests/scaffold.test.ts`（必要时含 `c-flow/tests/tools.test.ts`、`c-flow/tests/integration.test.ts`）；
   4. `c-flow/README.md`、`c-flow/DESIGN.md`、`c-flow/PLAN.md`、`c-flow/TASKS.md`；
   5. `docs/new-generation/IMPLEMENTATION.md`、`docs/new-generation/PACKAGES.md`；
   6. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`（收尾追加完成条目）。
3. 明确不做：
   1. 不新增节点字段或阶段记录字段，不改 `FlowNode` / `FlowNodeSpec` / `FlowStageRecord` 结构；复用既有 `acceptCommand`、`command`、`code`、`stdoutSummary`、`stderrSummary`；
   2. 不读取会话记录或用户消息，不新增宿主 `sessions` 面依赖；
   3. 不改机械验收、`skipped` 与语义无证据命令时的既有路径，不改 `resolveAcceptKind` / `assertChildSpecs` 的拒绝规则（语义仍必须有 `acceptCriteria`）；
   4. 不改进入提示文案（`enterNote` / `PARENT_ENTRY_LINE`）；语义节点的 `acceptCommand` 在进入提示中仍按现有「验收命令」行展示；
   5. 不改 `c-flow-plan` / `c-flow-pipeline8` 与 `docs/archived/` 历史文档；
   6. 不改 `acceptSemantic` 的先判否定词顺序，不改按最后一行 / 末尾判词重写解析，不读 `SubagentResult.structured`；只在 `readResultText` 过滤推理块；
   7. 不提交、不推送（按检查点询问）；真机确认待用户重装重启后进行（若用户选择直接收尾则记入偏差）。

## 实现记录

1. 2026-12-17：登记 `docs/BACKLOG.md` 条目为〔进行中〕，建本追踪文档，完成调研与决策项 1、2；用户选方案 b 并同意计划，决策检查点选「不先提交文档」。
2. `c-flow/src/accept.ts`：新增 `EVIDENCE_MAX_CHARS`（4000）、`clipEvidence`、`runEvidenceCommand`、`semanticPrompt`、`semanticOutputs`；`acceptSemantic` 在 `subagents` / `parent` 校验后先跑证据命令（`language: "bash"`、`approval: "never"`、`timeoutMs: commandTimeoutMs`）：退出码非 0 直接打回且不起子代理，执行抛错按打回，缺 `cRun` 回 `blocked`；退出码 0 则把命令、退出码、裁剪后的标准输出与标准错误写进判定提示词，并补「只依据仓库内可核对事实与证据、无法核验回不通过」约束；阶段记录保留 `command` / `code` / `stdoutSummary` / `stderrSummary`（命令成功时合并命令输出与子代理结论，命令失败时直接记命令输出）；无证据命令的既有输出格式不变。
3. `c-flow/src/types.ts`、`c-flow/src/index.ts`、`c-flow/src/tools.ts`：字段与校验注释同步；`c_flow_decompose` 工具说明与节点参数说明写明 semantic 可另带 `acceptCommand` 作证据命令、语义验收标准只写仓库内可核对事实、用户确认类用机械验收或由用户经 `flow set` 人工置 `done`。
4. 测试：`c-flow/tests/accept.test.ts` 新增 6 例（证据成功、非 0 打回、抛错、缺 `cRun`、子代理判不通过、输出裁剪）；`c-flow/tests/scaffold.test.ts` 新增 1 例（semantic + `acceptCommand` 可分解落盘）；`c-flow/tests/tools.test.ts` 新增 1 例（工具说明口径）；`c-flow/tests/integration.test.ts` 新增 1 例（装配后全链路证据命令）；c-flow 用例 202 → 211。
5. 文档同步：`c-flow/README.md`、`c-flow/DESIGN.md`、`c-flow/PLAN.md`（字段表、第 6 节、7.6、9.4、9.5、9.7）、`c-flow/TASKS.md` 与 `docs/new-generation/IMPLEMENTATION.md`（5.0.1、5.0.2、5.15）、`docs/new-generation/PACKAGES.md`（第 15 节）。
6. 验证：见「测试与证据」；`format` 仅对本次改动文件执行。
7. 2026-12-17 测试检查点：用户选「先不提交；我重装重启验证后再收尾」，偏差 1 的 `integration.test.ts` 用例选「保留」；当前不提交、不关闭，待真机确认后收尾。
8. 2026-12-17 真机验证（用户重装重启后）：安装副本与仓库 dist 一致；建验证树 `root6`（语义节点 `root6/a1`，`acceptCommand` 为 `printf 'LIVE-EVIDENCE-7f3a\n'`）并开启推进；回合末证据命令实际执行（阶段记录 seq 31：`command` 与 `code: 0`），子代理提示词含证据块且最终回执为「通过」；但节点被判 `failed`（`retries=1`），推断为回执推理文本含「不通过」触发先判否定词；详见「测试与证据」第 7 条。
9. 2026-12-18 判词误判修复（用户选 b 后）：`c-flow/src/hosts.ts` 新增 `isReasoningBlock`，`readResultText` 跳过 `type: "reasoning"` 块；`c-flow/tests/executor.test.ts` 的「回执文本归一」补推理块断言（`output` / `lastAssistantMessage` / 直接推理块）；`c-flow/tests/accept.test.ts` 新增「语义验收: 回执推理块含「不通过」、正文「通过」时仍判通过」；`docs/BACKLOG.md` 新条目置〔进行中〕；同步 `README` / `DESIGN` / `PLAN` / `TASKS` 与 `docs/new-generation/IMPLEMENTATION.md`、`PACKAGES.md`。

## 偏差

1. 计划外新增 `c-flow/tests/integration.test.ts` 1 例（全链路证据命令：装配后回合末 → 证据命令 → 子代理提示词 / 阶段记录）；`c-flow/tests/tools.test.ts` 1 例属计划中「视需要补」项。两处均为测试文件，原因分别为补装配链路覆盖与锁定模型面说明口径，未扩大生产改动范围。
2. 真机确认已完成：安装副本与仓库 `c-flow/dist` 逐字节一致；第一次（2026-12-17 22:35）证据命令与提示词证据段生效，但 `root6/a1` 被既有判词解析误判打回；按用户 2026-12-18 选 b 修复 `readResultText` 过滤推理块并再次重装重启后，06:04 `root6/a1` 重试通过，06:23 `root6` 整树完成并暂停（见「测试与证据」第 7、9 条）。
3. `enterNote` / `PARENT_ENTRY_LINE` 未改（计划已明确不做）：语义节点带 `acceptCommand` 时进入提示仍按「验收命令」行展示，验收时该命令实际作为证据命令先跑；README / DESIGN / PLAN 已说明口径。
4. 未读取会话记录 / 用户消息（计划已明确不做）；用户确认类口径由工具说明与文档引导到机械验收或人工 `flow set`。
5. 验证树 `root6` 已收束为完成树（2/2 节点 `done`，推进已暂停），不再阻挡新建树；保留在 S 级作真机证据。
6. 工作区同期存在 c-tool 异步拒绝任务改动（`c-tool/*`、`docs/implementation/2026-12-18-c-tool-persist-async-rejection.md` 与 `docs/BACKLOG.md` 的 c-tool 条目），不属本任务范围，本任务未修改这些内容；提交时只纳入本任务文件。

## 测试与证据

1. `pnpm -C c-flow run check` → 退出码 0（`tsc -p tsconfig.json --noEmit` 无报错）；`pnpm -C c-flow run build` → 退出码 0。
2. `pnpm -C c-flow run test` → `tests 211 / pass 211 / fail 0`（原 202，新增 9 例）；关键新用例：
   - `✔ 语义验收: 带 acceptCommand 时先跑证据命令, 输出写进提示词与阶段记录`
   - `✔ 语义验收: 证据命令非 0 直接打回, 不启动子代理`
   - `✔ 语义验收: 证据命令抛错按打回处理, 不启动子代理`
   - `✔ 语义验收: 带证据命令但缺 cRun 回 blocked, 不启动子代理`
   - `✔ 语义验收: 证据命令成功但子代理判不通过, 记录保留证据输出与结论`
   - `✔ 证据输出裁剪: 短输出原样, 超长保留首尾并标注截断`
   - `✔ 语义验收全链路: 证据命令先跑, 输出进提示词与阶段记录`
   - `✔ 语义验收可带 acceptCommand 作证据命令: 分解保留两个验收字段`
   - `✔ c_flow_decompose 说明写明语义证据命令与仓库内核对口径`
3. `pnpm -C c-flow exec node --experimental-transform-types --test tests/accept.test.ts` → `tests 23 / pass 23 / fail 0`（可运行检查样例：聚焦验收链 7 条新用例）。
4. `pnpm run check` → 21 包全部 `OK`；`pnpm run build` → 21 包全部 `OK`；`pnpm run test` → 21 包全部 `OK`（c-flow `pass 211 fail 0`、c-run `pass 128 fail 0`、TUI `pass 1335 fail 0`、c-spawn `pass 98 fail 0`，其余各包 `fail 0`）。
5. `pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 706 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
6. `format` 已对改动文件执行（`c-flow/src/accept.ts`、`c-flow/tests/scaffold.test.ts`、`c-flow/TASKS.md` 有格式化变更，其余 `unchanged`）；`git diff --check` → 退出码 0。
7. 真机验证（2026-12-17 22:35 建树；2026-12-18 05:57 用户重启后核对）：
   - 安装核对：`diff -rq c-flow/dist ~/.dsh/profiles/fff/node_modules/@dsh-toolset/c-flow/dist` → 退出码 0；`accept.js` / `tools.js` / `types.js` / `index.js` SHA-256 全部一致；安装副本 mtime `2026-12-17 23:10:46`，`cordis.yml` mtime `2026-12-18 05:53:43`。
   - 验证树：`c_flow_run new` 建 `root6`；`c_flow_decompose` 挂 `root6/a1`（`acceptKind: "semantic"`，`acceptCriteria` 要求证据块标准输出含 `LIVE-EVIDENCE-7f3a` 且退出码 0，`acceptCommand: "printf 'LIVE-EVIDENCE-7f3a\n'"`）；`c_flow_run continue` 后回合末自动验收。
   - 证据命令生效：阶段记录 seq 31（`result: failed`）含 `command: "printf 'LIVE-EVIDENCE-7f3a\n'"` 与 `code: 0`；子代理会话投影缓存（`~/.dsh/storages/session_projcache/sessions/5ac6d250-067c-48fa-b940-c3c0a4f901ef.json`）的 `titleInput.first.text` 显示提示词含「验收证据（验收命令已执行，退出码 0）: / 命令: printf 'LIVE-EVIDENCE-7f3a\n' / 标准输出: / LIVE-EVIDENCE-7f3a / 标准错误: / （空）」，`turnOutline.response` 为「通过」。
   - 判定结果：`result: failed`、`root6/a1` 状态 `pending`、`retries=1`；`stdoutSummary` 尾部为子代理推理片段加「通过」，推断回执前文出现「不通过」触发 `accept.ts` 先判否定词；`root6` 未完成，`loop` 为 idle、`message` 为「推进已暂停，本次回合末不推进」（重启后状态）。
   - 结论：本次改动的证据命令执行、提示词证据段与阶段记录已在真机生效；干净通过的自动验收被既有判词解析问题阻断，已登记新 BACKLOG 条目并纳入本次修复。
8. 判词修复验证（2026-12-18）：
   - `pnpm -C c-flow run check` → 退出码 0；`pnpm -C c-flow run build` → 退出码 0；`pnpm -C c-flow run test` → `tests 212 / pass 212 / fail 0`（新增「回执推理块含「不通过」、正文「通过」时仍判通过」；`executor.test.ts` 扩充分支断言，用例数仍 14）。
   - 关键新用例输出：`✔ 语义验收: 回执推理块含「不通过」、正文「通过」时仍判通过`、`✔ 回执文本归一: 字符串、对象、块数组（跳过推理块）与嵌套 Promise`。
   - `pnpm run check` → 21 包全部 `OK`；`pnpm run build` → 21 包全部 `OK`；`pnpm run test` → 21 包全部 `OK`（c-flow `pass 212 fail 0`，其余同前）；`pnpm run check:docs` → `错误 0 / 警告 0`；`git diff --check` → 退出码 0。
9. 真机复验（判词修复后）：
   - 2026-12-18 06:04 用户重装重启（`hosts.js` mtime 06:04:10，`cordis.yml` 06:04:11；仓库与安装 `hosts.js` / `accept.js` / `tools.js` SHA-256 一致）；`c_flow_run continue` 后回合末重试 `root6/a1`：阶段记录 seq 32 `result: passed`、`command: "printf 'LIVE-EVIDENCE-7f3a\n'"`、`code: 0`、`stdoutSummary: "验收命令输出:\nLIVE-EVIDENCE-7f3a\n验收结论:\n通过"`、`stderrSummary: ""`；`root6/a1` 转 `done`（`retries=1`，首次误判遗留计数）。
   - 2026-12-18 06:23 用户再次重装重启（`hosts.js` mtime 06:23:06，`cordis.yml` 06:23:07；哈希仍一致），`c_flow_run continue` 后回合末验收根节点 `root6`：阶段记录 seq 33 `result: skipped`；`root6` 整树 `status: done`（2/2 节点完成），循环 `state: paused`、`message: "节点 root6 已通过，整树推进完成"`。
   - 结论：证据命令先跑、提示词证据段、阶段记录保留命令 / 退出码 / 证据输出、推理块不参与判词均在真机生效；验证树收束。

## 收尾

1. 已回写：`c-flow/README.md`、`c-flow/DESIGN.md`、`c-flow/PLAN.md`、`c-flow/TASKS.md`、`docs/new-generation/IMPLEMENTATION.md`、`docs/new-generation/PACKAGES.md`；`docs/BACKLOG.md` 移除本任务两个已完成条目并更新完成范围；完成索引追加第 76、77 条（第 95–96 行），完成范围更新为第 61–96 行。
2. 已归档：本追踪文档移入 `docs/archived/2026-12-17-cflow-semantic-evidence.md`；`docs/implementation/` 因仍有 c-tool 任务文档而保留。
3. 提交：本次提交 `feat(c-flow): 语义验收支持证据命令并修复推理块误判`（含源码、测试、包文档、新代方案文档、追踪文档、BACKLOG 清理与完成索引；不含同期 c-tool 任务改动）。
4. 真机确认：2026-12-18 06:04 `root6/a1` 重试通过（seq 32），06:23 `root6` 整树完成并暂停（seq 33）；详见「测试与证据」第 9 条。
5. 遗留：`c-flow/TASKS.md` 旧批次计数仍为历史值（如任务 15 的 182 例，非本任务范围，不改）；`docs/archived/` 历史文档不改；同期 c-tool 任务改动由该任务自行收尾。
