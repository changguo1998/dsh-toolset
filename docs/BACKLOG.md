# 待开发功能清单

> 职责：待办全集：缺陷 + 功能 + 里程碑 + 插件规划
> 不负责：现状描述（新代状态表待重建；旧代快照见 `docs/archived/2026-12-05-status-old-gen-snapshot.md`）
> 过期条件：无

> 本清单只列**未完成**项；已完成项不在此重复——新代完成登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`，旧代快照见 `docs/archived/`。
> 参考：旧代架构讨论见 `docs/archived/2026-12-15-agent-architecture-analogy-old-gen-snapshot.md` 与 `archive/PI-DSH-FEATURE-COMPARISON.md`（均只作历史参考）。实现时以根目录 `docs/host/DSH-CTX-API.md` 对齐宿主接口。
> 基线：dsh `0.2.2-rc.5`（2026-11-19 抬版：rc.3 → rc.5 无代码改动，`install.sh` 默认版本与版本串已抬到 rc.5；用户已于 2026-11-19 实装，实测见 `docs/host/HOST-UPGRADE-0.2.2-rc.5.md` §5；上一步 `0.2.2-rc.3` 见 `docs/host/HOST-UPGRADE-0.2.2-rc.3.md`）。
> 编号口径：`#N` **仅供阅读**——不用于追踪文档的命名与引用；**每次整理时按当前顺序从 1 起重新编号**（不保证稳定，勿作跨引用）；与其它层 BACKLOG 的编号互不关联，跨层引用须写明文件路径。
> 优先级：**P0** 架构主线；**P1** 核心体验补齐；**P2** 长尾。状态标记：`[x]` 已实现（仅归档的完成索引使用）、`[~]` 部分实现（注明未含部分）、无标记 = 未实现。

## 1. 未完成项

> 顺序依据：**修复类置顶 → 依赖链 → 工作量升序**（2026-11-03 用户裁定重排并重新编号, 取代 2026-10-18 的「修复类优先 → 依赖深度升序 → 工作量升序」; 组内先看前置关系, 有前置项排在各自前置之后, 再按工作量升序）；同工时任「缺陷优先于行为改动 → 高优先级优先 → 保持原相对顺序」。前置关系另写在各条行内；模块级条目在跨层引用时写明文件路径（如 `<包名>/docs/BACKLOG.md`）。优先级：P0 > P1 > P2 > P3。

- **流程：c-flow 节点未验收通过时仍并行实现后续批次**（登记 2026-12-17）：本任务中 c-flow 树 `root5` 仍停在 `a2`（批 1）时，工作区已并行完成批 2–5 的代码与测试，导致任务树状态与实际进度不一致；后续批测试引入的类型错误反过来阻塞 a2 验收（a2 自动验收失败两次）。根因是 c-flow 只做验收与追踪、不锁文件，执行时把「按批推进」做成了并行实现、事后补验收。期望：明确执行约束——每完成一个节点须先通过机械验收并推进，再实施下一节点；发现已越过节点时先停下按序补验收或回退，不得直接提交；可在 `AGENTS.md` / 流程文档或 c-flow 进入提示中补约束（或 c-flow 对未通过当前节点时的后续批次实施给出阻塞提示）→ 优先级 P2 → 来源: 2026-12-17 用户指出本任务树停留批 1 而后续批已实现（追踪文档 `docs/archived/2026-12-16-tui-parity-repair.md`）。

- **c-run：以解释器命令开头的 shell 脚本被误判为 node / python 脚本，语法检查必失败**（登记 2026-12-15）：c-run 自动语言识别在 cParse 嗅探得 `unknown` 后由 `scriptHint` 命中 `node`（`c-run/src/service.ts:62-68`），于是把 `node -e '…'` 这类 shell 命令整条当 node 脚本做语法检查，c-parse 报语法错（本任务 a5 验收命令即复现；c-flow 已改为机械验收与 command 后端显式传 `language: "bash"` 规避，见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 70 条）。直接经 `c_run` 自动识别时仍会误判。期望：`scriptHint` / `detectLanguage` 对「以解释器命令开头的 shell 行」优先判 bash（如首词为 `node` / `python` / `bash` / `sh` 等）；补 c-run 用例 → 优先级 P2 → 来源: 2026-12-15 本任务 a5 机械验收失败（追踪文档 `docs/archived/2026-12-15-tool-initial-set.md`）。
- **c-flow：语义验收子代理只拿到节点文本，核验不了外部事实**（登记 2026-12-14）：语义验收的一次性子代理只收到「节点 id / 目标 / 验收标准」三行（`c-flow/src/accept.ts:133`），拿不到会话记录与用户确认（实测时子代理能读仓库文件、会引用追踪文档行号），所以像「用户确认…」「真机验证通过」这类口径注定判 `不通过` 并重试到上限（本任务建树时踩到）。期望：语义验收的判定输入可以带证据来源（如验收命令输出、指定文件片段或一条 `acceptCommand` 先跑），或明确规范「验收标准只写可在仓库内机械核对的判据」→ 优先级 P2 → 来源: 2026-12-14 本任务任务树推进受阻（见 `docs/archived/2026-12-14-c-flow-entry-prompt.md`）。
- **c-push / c-flow：停住或完成回合仍可能多推一次收尾回合**（登记 2026-12-15）：c-push 回合末注入在 c-flow 异步验收完成前已通过模式闸，c-flow 随后 `pause` 只挡后续触发；因此整树完成或节点 blocked / failed 时可能多推一个回合（用于送达停住/完成提示），随后才停。期望：若需“完成即停、无多余回合”，把停 / 续决策前移或由 c-flow 协调 → 优先级 P2 → 来源: 2026-12-15 回合末唤醒修复的已知残余（追踪文档 `docs/archived/2026-12-15-c-push-turn-end-wake.md`）。

2026-12-14 的三条 TUI 条目、16 条审计缺口条目、c-sync 的 `lived-sessions` 列对齐条目、c-tool 揭示授权落盘条目、c-flow / TUI 的多树条目、TUI 的 `-c` 恢复条目、2026-12-15 的 TUI 状态行性能采集条目、文档过时内容清理条目、TUI CLI 启动模型参数条目、初始工具集调整条目、c-push `/heartbeat on|off` 心跳命令条目、回合末唤醒竞态修复条目与 2026-12-16/17 的 TUI 旧代漏迁修复（审计条目 1-65）条目均已完成，登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 61–92 行。

## 2. 里程碑

新代里程碑即 `docs/new-generation/IMPLEMENTATION.md` 第 4 节的批次表（批次 0 骨架 → 1–7 逐层 → 8 收尾）；各批验收标准写在批次表与第 9 节「验收口径」，已通过批次登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`，未完成项在本文件 §1。

旧代里程碑与已完成项见 `docs/archived/2026-12-05-backlog-old-gen-index.md`。

## 3. 插件规划（未建包）

> 每个包 = 本仓库一个目录（`package.json` 的 `dsh.bundle` + `cordis.patch.yml` 集成契约）；命名与接口以 `docs/new-generation/PACKAGES.md` 为准，包清单见 `docs/PACKAGES.md`。

当前无未建包插件：新代 21 包全部由 `docs/new-generation/PACKAGES.md` 定名。

## 4. TUI 侧

→ TUI 随批次 7 重建完成，包内暂无独立 `docs/BACKLOG.md`；本清单只维护跨包条目，TUI 相关项记在 §1。

## 5. 挂起（未来计划，暂不接取）

> 用户裁定挂起、暂不接取；**保留调研结论备查**，避免以后重复排查。每条写明恢复条件；恢复后再挪回 §1 并重新排序编号。

- **TUI 旧代↔新代功能对照缺口：批次 B 面板族接线（余项）**（2026-12-12 用户裁定**不做**，2026-12-13 从 §2 移到此处）：`/jobs` `/skills` `/tools` `/search` 与列表 Enter 主操作已接（`919c334e`）；未接的 `/workflows` `/loop` `/group` `/contract` `/council` 五个面板（分别依赖 `workflow` 运行集合、`metricLoop`、`agentGroup`、goal-contract 与 `subagents.startActivation`，本仓无对应服务面）与历史面板只读浏览进入键（`history-view` action 与 reducer 已在，无派发方）按此裁定不做 → 恢复条件: 后续新增上述服务面，或明确提出历史会话只读浏览需求时再评估 → 来源: `docs/archived/2026-12-08-old-new-parity-audit.md` 第 2 节与 `docs/archived/2026-12-08-tui-parity-restore.md` 偏差 1。
- **TUI: Pin / Daemon / Group 三块缺数据面**（2026-12-12 用户裁定**不做**，2026-12-13 从 §2 移到此处）：状态列九块只接 Goal / Todo / Jobs / Agents / Task 五块与 Memory 块，Pin / Daemon / Group 整块省略——本仓 20 个插件无 `pin-note`、`background-daemon` 服务面，`c-group` 只有模型工具、无只读面；标题栏三处开关已另接真实服务（`935c6646` / `4cf9d93f` / `af2a4ce3`），详略符号已移除（`222f3091`）→ 恢复条件: 后续新增对应插件或只读服务面时再接三块 → 来源: 审计第 2.4 节第 51、55、56 项与第 3 节第 15、17 项，决策 8。
