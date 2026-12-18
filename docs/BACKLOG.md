# 待开发功能清单

> 职责：待办全集：缺陷 + 功能 + 里程碑 + 插件规划
> 不负责：现状描述（新代状态表待重建；旧代快照见 `docs/archived/2026-12-05-status-old-gen-snapshot.md`）
> 过期条件：无

> 本清单只列**未完成**项；已完成项不在此重复——新代完成登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`，旧代快照见 `docs/archived/`。
> 参考：旧代架构讨论见 `docs/archived/2026-12-15-agent-architecture-analogy-old-gen-snapshot.md` 与 `archive/PI-DSH-FEATURE-COMPARISON.md`（均只作历史参考）。实现时以根目录 `docs/host/DSH-CTX-API.md` 对齐宿主接口。
> 基线：dsh `0.3.0-rc.4`（2026-12-18 抬版：Node 26.15.1 + `dsh 0.3.0-rc.4`；`install.sh` 默认版本、Node 门槛、根 devDep/锁与 21 包 engines 已抬到 rc.4；真实 `fff` / `fff-test` 已同步并在 15:54 重启验收（工具面 39 工具、21 初始完整 + 18 短说明/占位，`revealed-tools` 读回与 bash 门禁通过）；临时 `tmp/rc4-home` 与 `tmp/run-rc4.sh` 已清理；对照见 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`；上一步 `0.2.2-rc.5` 见 `docs/host/HOST-UPGRADE-0.2.2-rc.5.md`；Node 26 下全仓测试当前失败，见 §1 第 1 条）。
> 编号口径：`#N` **仅供阅读**——不用于追踪文档的命名与引用；**每次整理时按当前顺序从 1 起重新编号**（不保证稳定，勿作跨引用）；与其它层 BACKLOG 的编号互不关联，跨层引用须写明文件路径。
> 优先级：**P0** 架构主线；**P1** 核心体验补齐；**P2** 长尾；**P3** 可选 / 以后再评估。状态标记：`[x]` 已实现（仅归档的完成索引使用）、`[~]` 部分实现（注明未含部分）、无标记 = 未实现。

## 1. 未完成项

> 顺序依据：**修复类置顶 → 依赖链 → 工作量升序**（2026-11-03 用户裁定重排并重新编号, 取代 2026-10-18 的「修复类优先 → 依赖深度升序 → 工作量升序」; 组内先看前置关系, 有前置项排在各自前置之后, 再按工作量升序）；同工时任「缺陷优先于行为改动 → 高优先级优先 → 保持原相对顺序」。前置关系另写在各条行内；模块级条目在跨层引用时写明文件路径（如 `<包名>/docs/BACKLOG.md`）。优先级：P0 > P1 > P2 > P3。

- **P1 Node 26 全仓测试基础设施适配**（2026-12-18 强制全量测试登记，未开始修复）：
  1. 命令与结果：Node `v26.15.1` 下 `TEST_CACHE=0 pnpm run test` → 21/21 包失败，均为 `node: bad option: --experimental-transform-types`（21 包 `package.json` 的 `test` 脚本仍带该参数；Node 26 已移除）。Node 24.16.0 此前基线为 21 包全过（含 TUI 1337 例）。
  2. 手工去掉该参数诊断（仅定位，未改仓库）：TS 参数属性（strip-only 不支持）导致 5 包加载失败——`c-parse/src/index.ts:371`、`c-command/src/index.ts:121-125`、`c-sync/src/alias.ts:30` / `lock.ts:48` / `resource.ts:94` / `store.ts:468-471`、`c-push/tests/fake-host.ts:112,138`、`TUI/tests/helpers/screenEmu.ts:18-24`；对应 5 / 3 / 8 / 8 个测试文件失败（TUI `screen-residue.test.ts` 加载失败，用例数 1337 → 1331）。
  3. 测试内子进程仍带旧参数：`TUI/tests/layout-hang-guard.test.ts:77`、`TUI/tests/renderer-fatal.test.ts:67`（3 例退出码 9）、`c-channel/tests/live.test.ts:100`（2 例跨进程 10s 超时，`peer 未回 ready`）、`c-sync/tests/helpers/worker-client.ts:48`（当前被加载失败遮蔽，修语法后仍需处理）。
  4. 其余 14 包在 Node 26 下手工复跑全过（c-path 50、c-cascade 60、c-boundary 63、c-tool 101、c-memory 93、c-constrain 62、c-run 128、c-guide 91、c-flow 219、c-flow-plan 13、c-flow-pipeline8 13、c-file 43、c-group 68、preference-analysis 2）；c-spawn 为 97/98（见下条）。
  5. 修复面：21 包 `test` 脚本、4 处测试子进程参数、8 文件 9 处构造器参数属性（改为可擦除写法或调整测试运行方式）、配套文档命令（`docs/DEVELOPMENT.md:31`、`c-flow/TASKS.md`、`c-flow/tests/current-task.test.ts:8` 等）；修复后在 Node 26 复测全仓。
- **P1 TUI `/tools` 与 `/fork` 适配宿主 0.3.0-rc.4**：宿主已移除 `ctx.tools.schemas` 与 `ctx.sessions.fork`，两命令当前分别报不可用 / 服务不可用；TUI/README 已标注暂不可用待适配。可选方向见 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.1（`/tools` 改读 `getAll` / `get`；`/fork` 走 `sessionData.fork` + `agents.createFromData` 或增挂 session-controller）。
- **P2 测试环境外部依赖与隔离**（2026-12-18 强制全量测试登记）：
  1. `c-spawn/tests/live.test.ts:90` 真会话用例依赖本机 `~/herdr/herdr.sock`；当前环境无 herdr 服务，Node 24 与 Node 26 均失败（97/98），属环境依赖而非 Node 26 引起的退化。
  2. TUI 退出链 2 例对 `DSH_RESTART_FILE` / `DSH_TUI_RESTART_FILE` 敏感：当前 DSH 会话环境带该变量时失败（4 选项 / 退出 75），`env -u` 后全过；测试可考虑隔离或补充说明。
  3. `c-path` 宿主用例在本机触发 inotify `ENOSPC` 告警（hmr watcher 上限），用例仍 50/50 通过。
- **P2 `apply_patch` 等 D4 裁定与 profile 配置核对**：`apply_patch` 在 rc.4 默认开启，旧裁定已失效，待定是否在 profile 保留；同时核对 `message-feedback` 冷会话、`workspace-changes.timeoutMs`、`subagent-model-selection-settings` 注释与 `profiles/new-gen-batch7/cordis.patch.yml` 的 `task-engine` 陈旧行（详见 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.2、§5.3）。
- **P2 e2e 在 rc.4 重跑与状态更新**：`e2e/README.md` 的通过状态为 2026-12-11（rc.5 时期）实测，升 rc.4 后未重跑；需按当前 c-tool 工具面与审批流程复跑并回填（`e2e/new-gen.test.ts:7` 的依赖说明也需与 README 前置核对）。
- **P2 既有缺陷（宿主升级调研登记，非 rc.4 引入）**：① TUI 空会话清理的 live 集合读 `entry.sessionId`（`sessions.list()` 为 `id` / `header.id`），live 集合恒空；② `c-boundary` post-execute 返回 `{kind:"deny"}` 被宿主按接受处理（`PostToolDecision` 仅 `accept` / `block`）；③ `TUI/src/app/config-hot-update.ts` 的 `internal/update` 签名与注释过时；详见 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.3。

2026-12-14 的三条 TUI 条目、16 条审计缺口条目、c-sync 的 `lived-sessions` 列对齐条目、c-tool 揭示授权落盘条目、c-flow / TUI 的多树条目、TUI 的 `-c` 恢复条目、2026-12-15 的 TUI 状态行性能采集条目、文档过时内容清理条目、TUI CLI 启动模型参数条目、初始工具集调整条目、c-push `/heartbeat on|off` 心跳命令条目、回合末唤醒竞态修复条目、2026-12-16/17 的 TUI 旧代漏迁修复（审计条目 1-65）条目、c-flow 节点推进顺序约束条目、c-run 取消语言自动识别条目、c-flow 语义验收证据命令 / 判词误判修复条目、c-tool 揭示授权异步拒绝修复条目、TUI 致命异常文本绕过 stderr 桥条目、c-push / c-flow 停住或完成回合零收尾回合条目与测试 / 检查 / 构建按包哈希跳过未变包条目均已完成；2026-12-18 的 c-tool 适配宿主 0.3.0-rc.4 工具根注册表条目与宿主抬版（安装默认、Node 门槛、engines、锁与文档）条目亦已完成，登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 61–102 行。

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
