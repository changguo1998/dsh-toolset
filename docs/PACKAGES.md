# 包清单与职责

> 职责：21 个包（TUI + 20 个插件）的一句话职责、TUI 目录要点、`DESIGN.md` 轻重包口径
> 不负责：各包的详细用法 / 配置 / 契约（见各包 `README.md` 与其 docs/）；面向人的能力表见根 `README.md` 的 `Composition` 一节
> 过期条件：新增 / 删改包时随仓库维护

本仓 21 个包 = `TUI/` 终端界面包 + 20 个进程内集成插件（`c-sync` / `c-memory` / `c-boundary` / `c-tool` / `c-cascade` / `c-command` / `c-spawn` / `c-path` / `c-parse` / `c-channel` / `c-guide` / `c-constrain` / `c-push` / `c-file` / `c-flow` / `c-flow-plan` / `c-flow-pipeline8` / `c-group` / `c-run` / `auto-approve`）。

新代按层构建（`docs/new-generation/IMPLEMENTATION.md` 第 3 节）：L1 底座甲（`c-parse` / `c-command` / `c-path` / `c-cascade` / `c-boundary` / `c-sync`）→ L2 底座乙（`c-tool` / `c-memory` / `c-spawn`）→ L3 组合与执行（`c-constrain` / `c-run` / `c-channel` / `c-guide` / `c-push`）→ L4 流程（`c-flow`）→ L5 固定模式（`c-flow-plan` / `c-flow-pipeline8`）→ L6 工具面（`c-file` / `c-group`）→ L7 业务级（`TUI` / `auto-approve`）。层内允许互相引用，依赖只向下或同层。

构建进度：21 个包目录已全部落地，批次 0 至 8 已完成（批次与后续条目登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`）。`preference-analysis` 骨架包已于 2026-12-23 删除；`auto-approve` 独立包于 2026-12-24 新增并完成一期 / 二期（b1–b7 完成）；`docs/new-generation/` 的 21 包规划保留历史口径。

## TUI

`TUI/src/app/` 状态与纯函数层（state / layout / 符号规范 `symbol-normalizer.ts`），`TUI/src/app/controller/` 控制器可拆件（panels / lifecycle / restore / session-switch / command-actions，各自只经结构面工作），`TUI/src/renderer/` 终端渲染层，`TUI/src/app/adapter/` 插拔适配层（含宿主事件适配与 herdr 面板状态上报）。旧代 `symbol-normalizer` 插件已于 2026-12-24 并入：TUI 自带符号规范（展示层归一、会话开局指南段、回合审查与 `followup` 注入），并对外提供 `symbolNormalizer` 服务面（`normalize` / `onReview` / `status`），配置段为 `symbolNormalizer`；`/symbol-unify` 开关实际生效。

## 插件（20 个）

| 包               | 一句话职责                                                                                                                                                                                                                               |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| c-sync           | 同步：共享资源的统一管理（登记 / 取号与等待 / 唤醒 / 跨进程互斥 / 读钟与定时 / 会话别名映射），对象是专用 Redis + 进程内底座                                                                                                             |
| c-memory         | 多级记忆：G / P / S 三级落盘（SQLite，重启不丢）+ C 级保持位（进程内，跨压缩、跨轮）                                                                                                                                                     |
| c-boundary       | 边界：订阅宿主工具调用与执行链三步，按 `callId` / agent 汇聚成一份上下文整份喂给判别者与观察者，并按时机转交判定                                                                                                                         |
| c-tool           | 工具注册与咨询：统一工具登记入口（短说明 + 宽松占位呈现、全文与完整 schema 进 catalog）+ `c_tool_query` 按需揭示；会话期工具表冻结                                                                                                       |
| c-cascade        | 事件订阅：通知类（notify，原样转发）与钩子类（hook，透传 `(payload, next)`）统一订阅面，覆盖会话 / 回合 / 步骤 / 工具 / 审批 / 压缩                                                                                                      |
| c-command        | 命令注册：命令结构声明（多级子命令 + 参数 schema + 校验）与解析 / 匹配 / 校验 / 路由，词法经 c-parse                                                                                                                                     |
| c-spawn          | 增员：常驻独立进程会话的拉起与退出（herdr 开 tab + c-sync 上报判就绪），模型面只给 `coagent`                                                                                                                                             |
| c-path           | 会话目录：复刻宿主目录编码，按会话 id 取 `header.cwd` 推导目录；`ensure` 是唯一写盘入口                                                                                                                                                  |
| c-parse          | 解析：多语言语法理解底座（tree-sitter）——语言识别、规范化结构（符号树 / 节树 / 命令行）、调用点与引用点提取                                                                                                                              |
| c-channel        | 通信：消息发送 / 接收 / 寻址，接收由本包后台定时拉取本会话收件箱，不推送不唤醒                                                                                                                                                           |
| c-guide          | 注入引导：按配置对会话节点文本做字符串匹配，命中即注入；同一规则多处命中按内容去重合并只注入一次；另承接旧代 `term-check`（整回合助手回复术语检查与静态术语表段）                                                                        |
| c-constrain      | 约束：静态拦截规则的汇总处（工具名单 + 固定提示），在 c-boundary 的「工具执行前」判别里按名单拦                                                                                                                                          |
| c-push           | 自主推进：回合结束与定时到期两个时机调上层判定回调并按结果注入（回合末门闸等上层结算后再复查模式），`advance` / `pause` 由上层切换                                                                                                       |
| c-file           | 文件交互：结构 / 搜索 / 引用三类模型工具（符号与搜索经 c-parse，文档 / 锚点引用自扫 Markdown）；宿主 `read` / `edit` 不包装，原地读写仍走宿主原名与行为                                                                                  |
| c-flow           | 流程控制：任务树（目标 / 执行规划 / 验收命令 / 验收标准 / 执行后端）+ 自动验收 + 变更日志 + 回滚，固定模式经服务面注册；终态提示写保持位、零收尾回合                                                                                     |
| c-flow-plan      | 三段固定模式（规划-执行-验收，模式名 `plan`）的注册与入口，只注册模式骨架                                                                                                                                                                |
| c-flow-pipeline8 | 八段固定模式（目标-调研-决策-规划-任务-执行-验收-收尾，模式名 `pipeline8`）的注册与入口                                                                                                                                                  |
| c-group          | 编排合作：多智仆组合的单工具管理（建组 / 加成员 / 建连接 / 发指令与等待回报 / 广播 / 结算 / 关闭），只负责组合与投递                                                                                                                     |
| c-run            | 脚本执行：bash 与其它解释器的统一执行入口（解释器选择、语法检查、审批方式、输出溢写），单次执行不保状态                                                                                                                                  |
| auto-approve     | 审批链自动裁定：在 `approval/request` 上按优先级自动裁定（显式拒绝 / 同会话指纹 / 人工放行学习 / 只读工具 / 路径与命令白名单 / 沙箱升级白名单 / LLM 灰区），审计双写，`/autoapprove` 命令与 `autoApprove` 服务面；自动放行不等于沙箱放行 |

## DESIGN.md 口径

有独立架构与机制沉淀的包必须有 `DESIGN.md`（跨组件协议 / 状态机 / 时序契约这类内容），**轻量包不留 `DESIGN.md`（只留 `README.md`，`BACKLOG.md` 按需）**。新代现行：`c-sync` / `c-memory` / `c-boundary` / `c-tool` / `c-flow` / `c-file` / `c-group` / `auto-approve` 与 `TUI` 已备 `DESIGN.md`；其余 12 个插件包为轻量包，机制变厚时再补。`PLAN.md` / `TASKS.md` 是批次实现期的计划与任务记录（19 个 `c-*` 包均有，`TUI` 未生成；现状以 README / DESIGN 与源码为准）；批次完成后按需沉淀 `DESIGN.md`。
