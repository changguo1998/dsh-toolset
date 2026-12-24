# dsh-toolset 路线图

> 职责：项目的**方向**与完成判据（本仓 = DSH 进程内集成插件集 + 自带终端界面）
> 不负责：进度、排期、条目编号与依赖——未完成项见 `docs/BACKLOG.md` §1、里程碑见 §2、插件规划见 §3，已完成索引见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`
> 过期条件：新增或废弃方向时更新本文；未列入的方向不代表不做，只表示尚未成形

## 1. 定位与边界

- 本仓是 DSH 的**进程内集成插件集**加一套自带终端界面（TUI）：能力在本机单用户、进程内生效，经 cordis 服务面与宿主交互。
- 现有基座：本仓 20 个包 = TUI 与 19 个插件（新代按批次从空树重建，分层为底座甲 / 底座乙 / 组合与执行 / 流程 / 固定模式 / 工具面 / 业务级，见 `docs/new-generation/IMPLEMENTATION.md` 第 3 节；包与能力清单见 `docs/PACKAGES.md`）。集成契约以各包 `cordis.patch.yml` + `package.json` 的 `dsh.bundle` 为准。
- 边界（沿用既有裁定）：不做跨机传输、不复用系统 Redis、不做离线消息队列、不引入**进程外**常驻守护（进程内定时投递由 c-sync 的定时资源与 c-push 承担）；需要时先在 `docs/BACKLOG.md` 立项讨论。

## 2. 方向

> 依据一律用**文档路径**引用（`docs/BACKLOG.md` 的 `#n` 随整理重编，不作跨引用）；已完成项的完成记录见各层 `docs/archived/`。
> 旧代（41 包）的方向进度快照已归档：`docs/archived/2026-12-05-roadmap-old-gen-progress.md`。下列判据是**新代目标**，批次落地情况登记在 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`；未完成项见 `docs/BACKLOG.md` §1（本节不写进度）。

### A. 工作流能力成为一等公民

- **目标**：把「多步 / 多角色 / 可复用」的工作流，从临时编排变成可声明、可复用、可观测的能力。
- **判据**：流程结构可声明并按阶段顺序推进（c-flow 的任务树 + 阶段门禁）；节点验收由引擎按声明的验收命令自动执行；固定分解模式可复用（三段 `plan` / 八段 `pipeline8`）；需要时能按节点指定执行后端（command 经 c-run，subagent / workflow 经宿主面）；拆解出的任务可机械验证。
- **依据**：`docs/new-generation/IMPLEMENTATION.md` §5.15–5.17（c-flow 与两个固定模式）。

### B. 会话之间可协作

- **目标**：多个 dsh 会话能互发消息、被作为成员编组、同步状态，并在界面里可读。
- **判据**：跨会话共享资源与别名可登记与寻址（c-sync，含 `lived-sessions` 命令）；消息可收发（c-channel）；成员可建组、发指令并结算（c-group）；常驻会话可拉起与退出（c-spawn）；界面能显示在线会话与别名（TUI 标题栏别名、`/agents` 面板与状态列）。
- **依据**：`docs/new-generation/IMPLEMENTATION.md` §5.1 / §5.7 / §5.10 / §5.18。

### C. 会话资产自动沉淀

- **目标**：会话过程中值得留下的内容进入分层记忆，并被后续会话与流程复用。
- **判据**：全局 / 项目 / 会话 / 上下文四级记忆可读写（c-memory）；工具全文的按需揭示与上下文保持走同一套保持位（c-tool + c-memory）；上下文与用量可按两种口径查看（TUI 的 `/stats`：最近一次调用 + 本会话累计；`/usage`、`/context` 为别名）。
- **依据**：`docs/new-generation/IMPLEMENTATION.md` §5.2 / §5.4 / §5.21。

### D. 宿主演进与文档资产

- **目标**：宿主演进（新版本、新契约）能被稳定跟进；调研结论沉淀为可复用文档；宿主能力按需接成插件。
- **判据**：升级后有复核机制与记录（`docs/host/`）；规划文档分工明确（方向在本文、需求与接口在 `docs/new-generation/`、未完成项在 `docs/BACKLOG.md`、已完成登记在完成索引）；宿主能力接入有明确取舍（写进对应包 `DESIGN.md` / `README.md`）。
- **依据**：`docs/host/HOST-UPGRADE-*.md`、`docs/PACKAGES.md`、`docs/new-generation/IMPLEMENTATION.md` 第 3 节。

### E. 界面与输出规范

- **目标**：界面体验与模型输出规范收敛到「确定、可预期」。
- **判据**：符号规范在会话开始即生效且不误伤代码段与引用示例（仓库内文档由 `dev/standard` 守护；会话内由 TUI 自带的符号规范承担：静态指南段 + 展示层归一 + 回合审查与反馈，`/symbol-unify` 开关实际生效）；会话标题由 TUI 自带的唯一 provider 承担；术语口径由 `docs/GLOSSARY.md` 与检查器统一守护。
- **依据**：`dev/standard/README.md`、`docs/GLOSSARY.md`、`TUI/README.md`（符号规范节）、`docs/new-generation/IMPLEMENTATION.md` §5.21。

## 3. 当前非目标

1. 跨机传输、复用系统 Redis、离线消息队列、常驻守护进程、云端同步。
2. 旧代未承接能力（2026-12-23 裁定不做）：组 5 其余规则包（`behavior-correction` / `escalation-hint` / `md-table-check`）、`command-template` 模板体系、`code-map` callees、`md-logic` 按节替换、`md-map` 断链检查、`fs-digest` pruned 头尾裁剪、`ast-tools` AST 替换。
3. TUI 旧代↔新代对照缺口：批次 B 余项（`/workflows` `/loop` `/group` `/contract` `/council` 五个面板与历史面板只读浏览进入键）。

## 4. 与 BACKLOG 的分工

- 本文：方向、完成判据、依据文档（不写编号状态）。
- `docs/BACKLOG.md`：条目、优先级与依赖（§1）、里程碑（§2）；方向落地时在这里拆条目。
