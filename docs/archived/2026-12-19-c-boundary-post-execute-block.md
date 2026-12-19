# c-boundary 执行后拦下改宿主 block 并补真实宿主集成测试（接取条目：`docs/BACKLOG.md`「`c-boundary` 执行后拦下无效」）

状态：关闭　　开启：2026-12-19　　关闭：2026-12-19
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 修正 `c-boundary` 执行后（`tools/post-execute`）拦下无效的问题：按宿主 `PostToolDecision` 返回 `{ kind: "block", feedback: ContentBlock[] }`，保留判别者原因，使真宿主把被拦下的工具结果按失败处理。
2. 新增真实宿主集成测试：经 `@deepseek-ai/dsh/profile-boot` 的 `runProfile` 起只挂 `dsh-base` 与 `@dsh-toolset/c-boundary` 的宿主，真实注册并执行工具，断言 post-execute block 生效（不是只测假 ctx）。
3. 更新既有假宿主用例与断言；核对并更新 `c-boundary` README / TASKS / PLAN / DESIGN 中的过时描述。
4. 运行 `pnpm -C c-boundary run check`、`build`、`test`（含新集成测试实际运行），格式化改动文件；不提交，全仓构建与根文档回写由 lead 统一处理。

## 调研 （来源：宿主安装树源码、宿主仓库 git 标签对比、本仓源码与文档，2026-12-19）

1. **宿主版本与源码位置**：本机安装树 `~/.local/share/fnm/node-versions/v26.15.1/installation/lib/node_modules/@deepseek-ai/dsh` 为 `0.3.0-rc.4`；工具管线源码位于安装树 `node_modules/@deepseek-ai/dsh-tools/src/`（`contracts.ts`、`pipeline.ts`、`events.ts`、`registry.ts`）。
2. **`PostToolDecision` 精确形态**：`dsh-tools/src/contracts.ts:488-495` 定义只有三种形态：
   - `{ kind: "accept"; content?: ContentBlock[]; value?: never; additionalContexts?: UserMessage[] }`
   - `{ kind: "accept"; value: JsonValue; content?: never; additionalContexts?: UserMessage[] }`
   - `{ kind: "block"; feedback: ContentBlock[]; info?: ToolErrorInfo; additionalContexts?: UserMessage[] }`
     `feedback` 类型 `ContentBlock[]` 来自 `@deepseek-ai/dsh-llm`（`dsh-llm/src/types.ts:69-72,144-157`），文本块为 `{ type: "text", text: string }`。
3. **宿主对 `tools/post-execute` 返回词的处理**：`dsh-tools/src/pipeline.ts:612-661` 的 `postExecute`：
   - waterfall 默认返回 `{ kind: "accept" }`；
   - `decision.kind === "block"` 时把结果改写为 `{ isError: true, content: decision.feedback, error: { message: failureMessageFromContent(decision.feedback) } }`，`failureMessageFromContent`（`pipeline.ts:772-778`）按行拼接文本块，空反馈回退为 `tool result blocked by post-execute policy`；
   - 非 `block` 时只检查 `value` / `content` 自有属性，返回 `{ kind: "deny", reason }` 两者皆无，宿主原样返回已成功的结果，即按接受处理。
4. **rc.4 与 rc.5 一致性**：在本机宿主仓库 `~/GithubRepos/deepseek-harness` 对比 `dsh-v0.2.2-rc.5` 与 `dsh-v0.3.0-rc.4` 的 `packages/core/tools/src/{contracts,pipeline,events}.ts`：`PostToolDecision` 三种形态与 `postExecute` 的 block 处理两版一致；rc.5 的 `contracts.ts` 同样只有 `accept` / `block`。
5. **pre-execute 契约核对**：`PreToolDecision`（`contracts.ts:476-486`）为 `allow` / `deny { reason, info? }` / `cancel` / `ask { reason?, displayReason? }`；`pipeline.ts:313-346` 对 `deny` 按原因生成 `Error: ${reason}` 失败结果。`c-boundary/src/host.ts:338-343` 返回 `{ kind: "deny", reason }` 与之一致，本次不改；新增真宿主用例时做一次负向对照，确认执行前拦未受连带影响。
6. **本包现状**：`c-boundary/src/host.ts:414-420` 在 post-execute 判定 `deny` 时返回 `{ kind: "deny", reason }`；`host.ts:6` 文件头注释把返回词笼统写成 `{kind:"deny"}`；`tests/host.test.ts:365-387` 断言 `{ kind: "deny", reason: "结果不合阶段要求" }`（其余 `deny` 断言 `:273,:335,:358,:562` 属执行前，保持）。文档侧 `README.md:11,40`、`DESIGN.md:89-101,139`、`PLAN.md:24,34,83`、`TASKS.md:4,17-19,34` 均记有「执行后拦下在 rc.4 下不生效 / 待修」或旧返回词。
7. **真宿主集成测试可行性**：
   - `c-path/tests/host-parity.test.ts:65-121` 已给出可复用做法：临时 `DSH_HOME` 下建 profile，把本包 `symlink` 到 profile 的 `node_modules/@dsh-toolset/<name>`，`package.json` 声明 `dsh.profile.bundles = ["@deepseek-ai/dsh-base", "@dsh-toolset/<name>"]`；动态 `import("@deepseek-ai/dsh/profile-boot")` 后调 `runProfile({ environment, profile, patchFiles, args })`；先检查本包 `dist/src/index.js` 在位，否则 skip；`ctx.fiber.dispose()` 后删除临时目录。
   - `dsh-base/cordis.patch.yml:541-546` 挂载 `dsh-tools` 与启用的 `tool-registry-native`，故宿主启动后 `ctx.get("tools")` 可用，且 `ToolsService.execute(input: ToolBatchInput)`（`dsh-tools/src/index.ts`）走真实 `ToolExecutionPipeline`（pre-execute → guards → 工具体 → post-execute）。
   - `ToolBatchInput`（`dsh-tools/src/registry.ts`）接受 `calls: ToolCallBlock[]` 与 `signal`，不传 `agent` 即独立调用（`scopeTarget(this.tools, undefined)` 命中全局监听者，`c-boundary` 的订阅即可收到）；`ToolCallBlock` 为 `{ type: "tool-call", id, name, arguments: JSON 字符串 }`（`dsh-llm/src/types.ts:112-119`）。
   - 通过 `ctx.get("tools").register(...)` 注册一个探针工具（带 `output.schema` / `output.render`），`ctx.get("cBoundary").register(...)` 登记 post-execute 判别者，再 `ctx.get("tools").execute(...)`；可断言工具体实际执行次数、返回 `isError`、`content` 为反馈文本块、`error.message` 等于原因文本。
   - 根 `node_modules/@deepseek-ai/dsh/lib/profile-boot.js` 已在本机在位；`c-boundary` 包本身无宿主依赖，运行时经仓库根解析；测试须保存并恢复 `DSH_HOME` / `DSH_TELEMETRY_DISABLED`，临时目录用完即删。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

用户 2026-12-19 裁定全部按推荐方案执行，本任务直接引用该裁定：

1. post-execute 返回词：
   - a 选定：**改为宿主规定的 `{ kind: "block", feedback: [{ type: "text", text: reason }] }`，保留原有原因文本（缺省仍为 `c-boundary: 拦下工具 ${toolName} 的结果`），不额外引入 `info` 或 `additionalContexts`**；
   - b 沿用 `{ kind: "deny", reason }` 仅改文档；
   - c 改为 `{ kind: "accept", content: [...] }` 或改写 value。
   - 理由：用户 2026-12-19 裁定按推荐方案 a；a 是宿主 `PostToolDecision` 唯一拦下形态，反馈文本会成为结果 `content` 且 `error.message` 取其文本，正好保留原因；b 不修缺陷；c 会把失败伪装成接受，违背「拦下」语义。
2. pre-execute 返回词：
   - a 选定：**保持 `{ kind: "deny", reason }`，本次不改，并用真宿主集成测试负向对照确认其仍生效**；
   - b 一并改成其他形态。
   - 理由：调研确认 `PreToolDecision` 的 `deny` 形态与本包一致，无缺陷；a 避免扩大改动面并留下回归证据。
3. 测试形态：
   - a 选定：**保留假 ctx 单测并更新断言；另增独立文件 `c-boundary/tests/host-integration.test.ts` 走真宿主 `runProfile`**；
   - b 只改假 ctx 单测；c 把真宿主用例混入 `tests/host.test.ts`。
   - 理由：用户裁定推荐方案；b 无法证明宿主真的拦下；c 混入会让原本不依赖宿主/构建的 `host.test.ts` 也受 dist 与根 devDep 影响；独立文件可按「dist 未构建或真宿主不可用」skip 并单列。
4. 文档范围：
   - 选定：**同步 `c-boundary/README.md`、`PLAN.md`、`TASKS.md`、`DESIGN.md` 的过时说明与本追踪文档；`docs/BACKLOG.md`、完成索引、`docs/host/**`、根文档由 lead 回写。**

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

### 任务拆分

| 编号 | 任务                    | 做法                                                                                                                                                                                               | 涉及文件                                                   | 验收                                                                                     |
| ---- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 1    | post-execute block 映射 | 把 `#handlePostExecute` 的 `deny` 返回改为 `{ kind: "block", feedback: [{ type: "text", text: reason }] }`，更新文件头注释与函数注释                                                               | `c-boundary/src/host.ts`                                   | `pnpm -C c-boundary run check` 退出码 0；假 ctx 断言 block 形态                          |
| 2    | 假宿主用例更新          | 更新执行后用例断言；补执行后 `review` 按拦下处理并告警一次、缺省原因兜底的用例                                                                                                                     | `c-boundary/tests/host.test.ts`                            | `pnpm -C c-boundary run test` 通过，执行前/审批时断言不变                                |
| 3    | 真宿主集成测试          | 新增 `host-integration.test.ts`：临时 `DSH_HOME` + `dsh-base` + 本包起宿主，注册探针工具与判别者，真实调 `tools.execute`；覆盖 block、allow、pre-execute deny 对照；保存恢复环境变量并清理临时目录 | `c-boundary/tests/host-integration.test.ts`（新增）        | 本机实际执行（非 skip）通过；断言 `isError`、`content`、`error.message` 与工具体执行次数 |
| 4    | 包内文档同步            | 更新 README 能力/时机表/测试段；PLAN 返回词与追记；TASKS 新增本次任务与验证结论；DESIGN 返回词表与注记                                                                                             | `c-boundary/README.md`、`PLAN.md`、`TASKS.md`、`DESIGN.md` | 文档不再称「执行后拦下不生效」；与源码一致                                               |
| 5    | 验证与收尾              | `check`、`build`、`test` 实测；`format` 改动文件；补齐本追踪文档各节；不提交                                                                                                                       | 本文件与上述文件                                           | 三条命令退出码 0；记录原始 pass/fail 计数；工作区仅留计划内改动                          |

### 计划改动文件清单

1. `c-boundary/src/host.ts`
2. `c-boundary/tests/host.test.ts`
3. `c-boundary/tests/host-integration.test.ts`（新增）
4. `c-boundary/README.md`
5. `c-boundary/PLAN.md`
6. `c-boundary/TASKS.md`
7. `c-boundary/DESIGN.md`
8. `docs/implementation/2026-12-19-c-boundary-post-execute-block.md`（本文件；收尾由 lead 归档）

### 明确不做

1. 不改 pre-execute / approval 的返回词与 `c-boundary/src/chain.ts` / `context.ts` / `registry.ts` 的判定语义。
2. 不改其他包、根文档、`docs/BACKLOG.md`、完成索引与 `docs/host/**`。
3. 不跑全仓 `pnpm run build`（由 lead 统一构建）；不提交、不推送。
4. 不新增包依赖；集成测试对宿主 `profile-boot` 的引用沿用 `c-path` 的动态 import 方式。

## 实现记录

1. 2026-12-19：登记任务为〔进行中〕，建本追踪文档并完成调研 / 决策 / 规划。
2. `c-boundary/src/host.ts`：新增 `postExecuteBlock(reason)`（`host.ts:100-109`），返回宿主 `PostToolDecision` 的 block 形态；`#handlePostExecute` 在判定链 `deny` 时改回该回执并保留原原因与兜底文案（`host.ts:404-433`）；同步文件头返回词说明（`host.ts:4-9`）与 `#handlePostExecute` 注释。
3. `c-boundary/tests/host.test.ts`：执行后「拦即拦下」断言改为 `{ kind: "block", feedback: [{ type: "text", text: "结果不合阶段要求" }] }`（`host.test.ts:365-390`）；新增「送审按拦下处理并告警一次」与「判别者未给原因时用链兜底文案」两例（`host.test.ts:392-435`）；执行前与审批时既有断言未改。
4. 新增 `c-boundary/tests/host-integration.test.ts`：在临时 `DSH_HOME` 下建只挂 `@deepseek-ai/dsh-base` 与 `@dsh-toolset/c-boundary` 的 profile，动态 import `@deepseek-ai/dsh/profile-boot` 的 `runProfile` 起真宿主；保存并恢复 `DSH_HOME` / `DSH_TELEMETRY_DISABLED` / `DSH_USER_AGENT_SUFFIX`，`dispose` 与启动失败都删除临时目录；注册 `boundary_probe` 探针工具与 `cBoundary` 判别者后调 `ctx.tools.execute`，一例覆盖三个场景（post-execute deny → block、post-execute allow → accept、pre-execute deny 负向对照）；缺 `dist/src/index.js` 或宿主起不来时 `t.skip` 并打印原因。
5. 包内文档同步：`README.md:11,40,52-58`；`DESIGN.md:97-101,139`；`PLAN.md:24,34,59,83-85`；`TASKS.md:4,21,35`（新增任务 8 行）。现行描述不再称「执行后拦下不生效 / 待修」；历史追记保留 2026-12-18 事实并写明 2026-12-19 已修。
6. 负向对照：临时把 `#handlePostExecute` 改回 `{ kind: "deny", reason }` 并重建 `dist`，单独运行 `node --test tests/host-integration.test.ts`，用例在 `blocked.isError` 断言失败（`post-execute block 应使宿主把结果视为失败: false !== true`）；随后恢复实现并重建，用例通过。
7. 格式化：对全部改动 / 新增文件执行 `format`；代码文件与新增用例格式化后无变化，`TASKS.md` 表格因列宽重排、`DESIGN.md` 表格对齐微调。

## 偏差

1. 新增的「判别者未给原因」用例初稿预期宿主兜底 `c-boundary: 拦下工具 bash 的结果`，实测链在 `chain.ts:179` 总会给出 `c-boundary: <judgeId> 拦下该工具结果`；已按实际行为把断言改为 `c-boundary: c-constrain:list 拦下该工具结果`，`host.ts` 的 `${toolName}` 兜底保留为防御性分支，不改源码。
2. `host.test.ts` 新增 2 例、新增集成用例 1 例，整包用例数 63 → 66；既有 63 例断言除上述 1 处执行后 block 形态外未改。
3. `TASKS.md` 经项目 `format`（mdformat）重排后整张任务表列宽变化，内容仅增任务 8 行、前置环境说明与真机验证追记。
4. 真宿主用例运行时，`dsh-base` 启动期向 stderr 打印一次 `dsh: all_proxy names a SOCKS proxy, which is not supported; ...`（本机 `all_proxy` 环境变量为 socks 代理），属环境告警，不影响用例结果与退出码。
5. `PLAN.md` §8 标题由「（2026-12-18）」改为「（2026-12-18 起）」以容纳 2026-12-19 追记。

## 测试与证据

### 真宿主关键断言（`c-boundary/tests/host-integration.test.ts`，实测通过）

| 编号 | 场景                 | 断言                                                           | 实测结果                                                                                                                                    |
| ---- | -------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | post-execute `deny`  | 工具体实际执行次数 `executions`                                | 1，通过                                                                                                                                     |
| 2    | post-execute `deny`  | `result.isError` 为真                                          | `true`，通过                                                                                                                                |
| 3    | post-execute `deny`  | `result.content` 等于 block feedback 文本块                    | `[{ type: "text", text: "结果不合阶段要求" }]`，通过                                                                                        |
| 4    | post-execute `deny`  | `result.error.message` 取 feedback 文本                        | `结果不合阶段要求`，通过                                                                                                                    |
| 5    | post-execute `deny`  | 被拦下结果不保留成功 `value`                                   | `undefined`，通过                                                                                                                           |
| 6    | post-execute `deny`  | 判别者看到真实执行结果：`seen.result`                          | `{ value: { ran: true }, error: undefined }`，通过                                                                                          |
| 7    | post-execute `allow` | 交 `next()` 后宿主按接受处理，保留返回值                       | `isError === false`、`value` 为 `{ ran: true }`、`error === undefined`，通过                                                                |
| 8    | pre-execute `deny`   | 负向对照：工具体不执行，宿主按 `PreToolDecision.deny` 返回失败 | `executions` 仍为 2、`isError === true`、`error.message` 为原因、`content` 为 `[{ type: "text", text: "Error: 命中执行前检验名单" }]`，通过 |

### 命令与原始输出摘要

1. `pnpm -C c-boundary run check`：退出码 0，stderr 仅 `$ tsc -p tsconfig.json --noEmit`，无 `error TS`。
2. `pnpm -C c-boundary run build`：退出码 0，stderr 仅 `$ tsc -p tsconfig.json`，生成 `dist/src/index.js` 等产物。
3. `pnpm -C c-boundary run test`：退出码 0，输出尾部计数为 `ℹ tests 66`、`ℹ pass 66`、`ℹ fail 0`、`ℹ skipped 0`、`ℹ duration_ms 538.699277`；全量运行中真宿主用例行约 `✔ 真宿主集成：post-execute 拦下经宿主 block 回执生效 (476.312151ms)`（多次运行 467–476ms）。
4. 单独真宿主用例：`cd c-boundary && node --test tests/host-integration.test.ts` 退出码 0，`✔ 真宿主集成：post-execute 拦下经宿主 block 回执生效 (467.745791ms)`，`ℹ tests 1 / pass 1 / fail 0 / skipped 0`。
5. skip 口径实测：临时把 `c-boundary/dist` 移开后运行同一用例，输出 `﹣ 真宿主集成：post-execute 拦下经宿主 block 回执生效 (0.42522ms) # 未执行：本包 dist 未构建（缺 /home/guochang/Projects/dsh-toolset/c-boundary/dist/src/index.js），先 pnpm -C c-boundary run build`，计数 `ℹ tests 1 / pass 0 / fail 0 / skipped 1`，退出码 0；随后恢复 `dist`。
6. 负向对照（旧实现）：真宿主用例退出码 1，`✖ 真宿主集成：post-execute 拦下经宿主 block 回执生效`，失败原因为 `AssertionError [ERR_ASSERTION]: post-execute block 应使宿主把结果视为失败`（`false !== true`）；验证了该用例能抓住原缺陷。
7. 临时目录清理核对：`ls -d /tmp/c-boundary-host-*` 命中 0 个。
8. `git diff --check`：退出码 0；`pnpm run check:docs`：退出码 0，输出 `✓ check:docs 通过: 97 篇现行 Markdown / 711 个 .ts, 规则 0 项, 错误 0 / 警告 0`。

## 收尾

1. 清理：负向对照的临时改动已恢复并重建；`c-boundary/dist` 已按最终源码重建；`/tmp/c-boundary-host-*` 0 个残留；未在仓库 `tmp/` 留下临时文件。
2. 文档：`c-boundary/README.md`、`DESIGN.md`、`PLAN.md`、`TASKS.md` 与本追踪文档已同步；未改其他包、根文档、`docs/BACKLOG.md`、完成索引与 `docs/host/**`。
3. 验证：`pnpm -C c-boundary run check`、`build`、`test` 均退出码 0（66 例通过、0 失败、0 skip）；`git diff --check` 与 `pnpm run check:docs` 退出码 0；`format` 已作用于全部改动 / 新增文件；按要求未提交。
4. 需 lead 回写：
   - `docs/BACKLOG.md` §1「`c-boundary` 执行后拦下无效」：标完成并清理，完成索引登记。
   - `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`：§3.3 第 1 项与 §8 第 7 项标注已修（2026-12-19，链接本追踪文档）；§5.3 可补一行进展。
   - 追踪文档归档：`docs/implementation/2026-12-19-c-boundary-post-execute-block.md` → `docs/archived/`（本任务写范围未含 `docs/archived/`，由 lead 移动）。
   - 全仓 `pnpm run build`；真实 profile `fff` / `fff-test` 如需生效需同步新 `dist` 并重启（本次未同步）。
5. 遗留风险：
   - 真宿主集成用例覆盖执行前 `deny` 与执行后 `deny` / `allow`；执行后 `review` 告警、审批时否决、审批 `signal` 取消与执行前送审仍以假 ctx 用例作代理证据。
   - 真宿主用例依赖仓库根 devDep `@deepseek-ai/dsh` 的 `profile-boot` 与本包 `dist`；缺失时按 skip 处理（不会失败），在未构建或无根依赖环境下需注意不要把 `skipped 1` 当作通过。
   - 修正后执行后拦下真正生效：真实 profile 中 c-flow 等注册的 post-execute 门禁表现可能从「实际未拦」变为「真正拦下」，同步真实 profile 后建议人工确认。
   - pre-execute 送审 `ctx.approval.request({ agent, toolName, callId?, reason })` 与真宿主审批服务的交互本次未在真宿主实测，仅调研确认结构兼容。

## 关闭与 lead 追记（2026-12-19）

1. 全仓集成验证：`pnpm run check` / `build` 21 包 OK；干净环境全量 21 包 `OK`（`pass 2898 / fail 0 / skipped 1`），c-boundary 66/66 含真宿主集成用例通过；`check:docs:strict` 通过；`git diff --check` 通过。
2. `docs/BACKLOG.md` 条目已清理并登记完成索引第 92 条；`docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.3 第 1 项、§5.3 第 15 行、§8 第 7 项已标注；本追踪文档归档至 `docs/archived/2026-12-19-c-boundary-post-execute-block.md`。
3. 真实 `fff` / `fff-test` profile 未同步，遗留风险见上；同步后建议人工确认 c-flow 等 post-execute 门禁行为。
