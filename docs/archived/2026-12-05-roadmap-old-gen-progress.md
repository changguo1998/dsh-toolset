# 旧代路线图进度（归档）

> **已归档**（2026-12-05）：本文件是旧代（41 包）`docs/ROADMAP.md` §2「方向」的原文快照，其中「已落地」括注均为旧代事实。新代（21 包）重建中，方向正文见 `docs/ROADMAP.md`。

> 归档原因：新代按批次从空树重建，旧代落地记录留在维护中的路线图里会误导读者。



## 2. 方向

> 依据一律用**文档路径**引用（`docs/BACKLOG.md` 的 `#n` 随整理重编，不作跨引用）；已完成项的完成记录见 `docs/BACKLOG.md` §1 索引与各层 `docs/archived/`。

### A. 工作流能力成为一等公民

- **目标**：把「多步 / 多角色 / 可复用」的工作流，从临时编排变成可声明、可复用、可观测的能力。
- **判据**：模板族可声明并复用（**已落地**：`/playbook` 统一入口 + 五族模板，见 `command-template/README.md`）；命令模板可组合（pre-steps / chain / best-of-N，已支持）；每步可指定模型并记账用量（模型覆盖 + 叶子 `executor` 的 `subagent` / `workflow` / `command` 后端与用量标注**已落地**，见追踪文档 `docs/archived/2026-10-02-task-engine-usage-metric.md`）；需要时能隔离执行（git worktree，**已落地**：`task-engine/README.md`「执行后端与隔离」、追踪文档 `docs/archived/2026-10-02-executor-worktree-isolation.md`）；流程可声明并按序执行（**已落地**：流程定义插件 `flow-track` / `plan-mode` + task-engine 节点基础工具——顺序强制、编程建树、当前节点推送，流程选择由 `flow-arbiter` 仲裁，见追踪文档 `docs/archived/2026-11-15-task-engine-template-framework.md`）。
- **边界**（2026-09-30 决策）：执行机制（并发 / 隔离 / 模型路由 / 计量）复用宿主 `workflow` / `subagents` / `llm` / `token-meter`；本仓只补「不变量与声明」——task-engine 自研帧栈、拆解门禁、验收与事件溯源，模板负责入口与内容，叶子用 `executor` 声明执行后端（见 `task-engine/README.md`「边界与外包」）。

### B. 会话之间可协作

- **目标**：多个 dsh 会话能互发消息、委托任务、同步状态，并在界面里可读。
- **判据**：消息通道可用（已落地）；会话别名支持可读寻址；委托-回收具备任务语义；插件状态可跨会话共享；界面能显示别名。
- **依据**：`session-channel/README.md`、`session-channel/docs/DESIGN.md`；追踪文档 `docs/archived/2026-09-29-cross-session-intercom.md`、`docs/archived/2026-09-30-cross-session-delegation.md`、`session-channel/docs/archived/2026-09-29-shared-kv.md`。

### C. 会话资产自动沉淀

- **目标**：会话过程里的决策、结论与工具结果自动进入知识库，并被巩固与淘汰。
- **判据**：事件入库具备过滤 / 去重 / 容量 / 隐私边界；记忆能自动提升、合并相似项、淘汰陈旧项。
- **依据**：`memory-base/README.md`、`memory-base/docs/DESIGN.md`、追踪文档 `docs/archived/2026-10-02-knowledge-events-and-memory-consolidation.md`。

### D. 宿主演进与文档资产

- **目标**：宿主演进（新版本、新契约）能被稳定跟进；调研结论沉淀为可复用文档；宿主能力按需接成插件（如 PDF / 文档结构视图）。
- **判据**：升级后有复核机制与记录（`docs/host/`）；规划文档分工明确（方向在本文、进度在 BACKLOG）；宿主能力接入有明确取舍（对照表见 `docs/ARCHITECTURE-REUSE.md`）。
- **依据**：`docs/host/HOST-UPGRADE-*.md`、`docs/ARCHITECTURE-REUSE.md`、`docs/BACKLOG.md` §1 索引。

### E. 界面与输出规范

- **目标**：界面体验与模型输出规范收敛到「确定、可预期」。
- **判据**：符号规范在会话开始即生效（推荐白名单 + 使用标准），且不误伤代码段与引用示例；会话标题随工作进展保持贴切。
- **依据**：`symbol-normalizer/README.md`（规则表）、`session-title-cutoff/README.md`。

