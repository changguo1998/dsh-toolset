[English](README.md) | 中文

# dsh-toolset

DSH（DeepSeek Harness）进程内集成插件集: 一组以 cordis bundle 形式挂进 DSH 会话进程的 TypeScript 插件。它提供跨会话底座(同步、记忆、事件、边界、工具与命令注册)、组合与执行层(通信、注入引导、约束、自主推进、脚本执行)、带固定分解模式的流程引擎、文件与编排工具面, 以及自研终端界面(TUI)——Web UI 与命令行之外的第三种交互方式。

当前版本是**新代**: 旧代 41 个包已删除, 21 个包已从空树按批次重建完成; 2026-12-23 删除暂缓的 `preference-analysis` 骨架包后一度为 20 个包, 2026-12-24 新增 `auto-approve` 后现为 21 个包。方案来源是 `docs/new-generation/`(`PACKAGES.md` 定需求, `IMPLEMENTATION.md` 定接口与批次); 本文件按新代已建成的形态描述。

进度: 批次 0 至 8 均已完成, 21 个包目录全部落地(即下文七个层), 批次验收与文档回写已通过。已通过批次与后续完成项见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`。已记录的 rc.4 后续项(含 TUI `/tools` 与 `/fork`)均已完成; 未完成项见 `docs/BACKLOG.md` §1。

面向 agent 的协作规范见根 `AGENTS.md`; DSH 契约对照见 `docs/host/DSH-CTX-API.md`(只读参考, 最新一次对照是 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`)。

## 组成

本仓含 `TUI/` 终端界面包与 20 个进程内集成插件(共 21 个包), 全部是独立 npm 包(`@dsh-toolset/*`)。插件按七个层(L1–L7)自底向上构建, 另加界面包 TUI; 包只依赖下层或同层的包。

| 层   | 包                                  | 一句话职责                                                                                                                                                                                                                                                                                  |
| ---- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 界面 | **TUI**(`TUI/`, `@dsh-toolset/tui`) | 终端界面: 标题栏 / 状态列 / 会话区 / 回合区 / 输入区 / 提示行 / 状态行; 事件驱动渲染; 40 条本地 slash 命令(含 6 条旧代别名); 面板; 会话恢复与历史重放; 状态行的用量与 cache 段; 本地 shell 模式; herdr 面板状态上报(旧版 `herdr-integration`: working / blocked / idle); 零第三方运行时依赖 |
| L1   | **c-sync**                          | 跨会话共享资源管理: 登记、取号等待、唤醒、跨进程互斥租约、读钟与定时、会话别名映射(专用 Redis + 进程内底座)                                                                                                                                                                                 |
| L1   | **c-boundary**                      | 把工具调用的各步骤(执行前 / 审批时 / 执行后)按 `callId` 与 agent 汇聚成一份上下文, 整份交给判别者(放 / 拦 / 送审)与观察者                                                                                                                                                                   |
| L1   | **c-cascade**                       | 宿主事件的统一订阅面: 通知类原样转发, 钩子类按 `(payload, next)` 透传并保留 `prepend` 与改写语义                                                                                                                                                                                            |
| L1   | **c-command**                       | 命令结构声明(多级子命令 + 参数 schema + 校验)与解析、匹配、校验、路由; 词法来自 c-parse                                                                                                                                                                                                     |
| L1   | **c-path**                          | 复刻宿主会话目录编码作为唯一事实源; `resolve` 只算, `ensure` 是唯一写盘入口(0700、幂等)                                                                                                                                                                                                     |
| L1   | **c-parse**                         | 基于 tree-sitter 的多语言语法底座: 语言识别、规范化结构(符号树 / 节树 / 命令行)、调用点与引用点提取                                                                                                                                                                                         |
| L2   | **c-memory**                        | 四级记忆: G / P / S 三级落盘(SQLite, 重启不丢) + C 级保持位(进程内, 跨压缩、跨轮)                                                                                                                                                                                                           |
| L2   | **c-tool**                          | 统一工具登记入口(模型面只见短说明 + 宽松占位, 全文与完整 schema 收进 catalog)与 `c_tool_query` 揭示; 工具表在首条消息前冻结                                                                                                                                                                 |
| L2   | **c-spawn**                         | 经常驻进程会话的拉起与退出(herdr 开 tab, 就绪以 `cSync.report` 为准); 模型面只给 `coagent`                                                                                                                                                                                                  |
| L3   | **c-channel**                       | 会话之间的消息发送 / 接收 / 寻址; 接收由各包在后台定时拉取本会话收件箱, 不推送不唤醒                                                                                                                                                                                                        |
| L3   | **c-guide**                         | 按配置对会话节点文本做字符串匹配, 命中即注入; 同一回合多处命中按内容去重合并只注入一次                                                                                                                                                                                                      |
| L3   | **c-constrain**                     | 静态拦截规则汇总(工具名单 + 固定提示), 在 c-boundary 的「工具执行前」判别里拦                                                                                                                                                                                                               |
| L3   | **c-push**                          | 自主推进: 回合结束与定时到期两个时机询问上层是否需要注入并按结果注入; `advance` / `pause` 切换状态                                                                                                                                                                                          |
| L3   | **c-run**                           | bash 与其它解释器的统一执行入口(解释器解析、语法检查、审批方式、输出溢写), 单次执行不保状态                                                                                                                                                                                                 |
| L4   | **c-flow**                          | 流程引擎: 任务树(目标 / 执行规划 / 验收命令 / 验收标准 / 执行后端)、自动验收、变更日志与回滚; 固定模式经其服务面注册                                                                                                                                                                        |
| L5   | **c-flow-plan**                     | 三段固定模式(规划 / 执行 / 验收, 模式名 `plan`)                                                                                                                                                                                                                                             |
| L5   | **c-flow-pipeline8**                | 八段固定模式(目标 / 调研 / 决策 / 规划 / 任务 / 执行 / 验收 / 收尾, 模式名 `pipeline8`)                                                                                                                                                                                                     |
| L6   | **c-file**                          | 文件语义: 结构、搜索与引用三类模型工具(经 c-parse); 宿主 `read` / `edit` 不包装, 原地读写仍走宿主原名与行为                                                                                                                                                                                 |
| L6   | **c-group**                         | 多智仆群组编排的单工具入口: 建组、加成员、建连接、发指令与等待回报、广播、结算、移除与关闭                                                                                                                                                                                                  |
| L7   | **auto-approve**                    | 审批链自动裁定: 在 `approval/request` 上按优先级自动裁定(显式拒绝 / 同会话指纹 / 人工放行学习 / 只读工具 / 路径与命令白名单 / 沙箱升级白名单 / LLM 灰区), 审计双写, `/autoapprove` 命令与 `autoApprove` 服务面; 自动放行不等于沙箱放行                                                      |

各包 `package.json` 带 `dsh.bundle` 集成契约与 `cordis.patch.yml`; 各包详细用法见其 `README.md`, 全量清单见 `docs/PACKAGES.md`。

## 目录结构

```
dsh-toolset/
├── TUI/                        # 终端界面包(渲染层 / 排版管线 / 状态层 / 宿主适配层)
├── c-sync/ c-boundary/ ...     # 20 个插件, 一包一目录(见 docs/PACKAGES.md)
├── profiles/                   # profile 配置示例(example: 清单 + 用户层 patch + pnpm 配置)
├── scripts/                    # install.sh(一键安装); 测试调度; pkg-order.sh(拓扑构建序)
├── e2e/                        # 真宿主端到端用例(子进程形态, 见 e2e/README.md)
├── docs/                       # 待办、变更流程、开发手册、包清单、宿主面知识
├── docs/new-generation/        # 新代方案来源(需求 + 接口与批次)
├── archive/                    # 归档的已完成任务清单与历史调研
├── AGENTS.md                   # 面向 agent 的协作规范
└── package.json                # 根脚本, 委托全部子包做 check / build / test
```

## 快速开始(构建与测试)

根 `package.json` 委托全部子包:

```sh
pnpm run check   # 全部子包类型检查(tsc --noEmit; 与 test 同款并行调度)
pnpm run build   # 全部子包编译到 dist/(并行; 按 scripts/pkg-order.sh 的拓扑分波)
pnpm run test    # 全部子包测试并行运行(scripts/test-parallel.sh; Node 26 基线, Node 24.16 同样可运行, 见 docs/DEVELOPMENT.md)
pnpm run test:tui          # TUI 单包测试快捷入口
pnpm run check:docs        # 文档与注释标准检查
sh scripts/run-new-gen.sh  # 人工验收: 在临时 DSH_HOME + 临时 profile 里起 TUI
```

构建序由各包 `package.json` 的 `@dsh-toolset/*` 依赖推导(`scripts/pkg-order.sh`, 测试调度与安装脚本共用); 包清单本身仍显式维护在 `scripts/test-parallel.sh`(`default_pkgs`)与 `scripts/install.sh`(`canonical_pkgs`)。单个子包内可直接跑它自己的 `pnpm run check / build / test`; 命令全量与并行调度开关见 `docs/DEVELOPMENT.md`。

## 接入 DSH profile

新机器一键安装(装 dsh → 构建全部插件 → 建挂载 21 个包的 profile):

```sh
git clone <本仓> && cd dsh-toolset
scripts/install.sh                 # profile 名默认 fff; 同时生成 fff-test
scripts/install.sh --help          # --profile/--profile-test/--no-test-profile/--mode/--plugins/--dsh-version/--skip-dsh/--skip-build/--force/--sync/--dry-run/--skip-verify
```

需要 Node `^24.22.3 || >=26.13.1`(与随包宿主 `dsh 0.3.0-rc.4` 一致); `scripts/install.sh` 缺省 `--dsh-version 0.3.0-rc.4`, 低版本 Node 会直接退出。

21 包已齐备, 缺省 `--plugins all` 可用; 只装子集时仍用 `--plugins <列表>`。

一次运行生成**两个** profile, 只有插件链接方式不同:

| profile    | 依赖协议         | 是否跟随仓库改动                                       | 用途                |
| ---------- | ---------------- | ------------------------------------------------------ | ------------------- |
| `fff`(主)  | `file:` 快照     | 不跟随; 重跑 `scripts/install.sh --profile fff --sync` | 正在跑的会话 / 验收 |
| `fff-test` | `link:` 符号链接 | 改完 `pnpm run build` 即生效                           | 新窗口实时开发      |

主 profile 装成真实副本(pnpm 对 `file:` 目录依赖建硬链接, 脚本逐包再复制一份断开链接); 伴随 profile 复用主 profile 的 bundles / `cordis.patch.yml` / `pnpm-workspace.yaml`, 只把依赖值改写成 `link:`。脚本幂等: 已存在的配置默认保留(`--force` 才覆盖), 内容确有变化才写入并留 `.bak.<时间戳>` 备份。

`profiles/example/` 是可直接复制的 profile 三件套示例(清单 + 用户层 patch + pnpm 配置), 演示 `- id:` 覆盖与 `- insert:` 新增两种写法; 部署步骤与边界见 `profiles/README.md`。

### agent 面组合(不使用 preset)

本项目只用 TUI, agent 面由 profile 全局组合提供(`dsh-base` + 本仓 bundles + `cordis.patch.yml`), **不配置也不加载 agent preset**: 官方设计里 TUI 就是「不带 preset 的单一组合面」, 故 `/preset` 提示「agent 预设服务不可用」属正常。官方依据见 `docs/host/AGENT-COMPOSITION.md`。

## 文档

本文件是唯一索引(`AGENTS.md` 不重复清单); 每份维护中的文档开头三行写明「职责 / 不负责 / 过期条件」。

两条变更流程: `docs/WORKFLOW-STANDARD.md`(标准)与 `docs/WORKFLOW-FAST.md`(小改动), 简版在 `AGENTS.md`。

**项目级(`docs/`)**

- `docs/new-generation/PACKAGES.md` — 新代需求: 功能边界、技术方案、接口工具(历史 21 包规划; 现行 21 包清单见 `docs/PACKAGES.md`)。
- `docs/new-generation/IMPLEMENTATION.md` — 新代接口与批次: 分层、批次、逐包契约、风险与验收。
- `docs/ROADMAP.md` — 后续方向与完成判据。
- `docs/BACKLOG.md` — 可执行条目: 跨包功能与缺陷(P0/P1/P2) + 里程碑 + 插件规划。
- `docs/WORKFLOW-STANDARD.md` / `docs/WORKFLOW-FAST.md` — 内容变更规范 · 标准 / 快速流程。
- `docs/GLOSSARY.md` — 术语: 口径选择与替换表(包 / 插件、追踪文档、符号、界面名)。
- `docs/DEVELOPMENT.md` — 面向 agent 的开发手册: 命令全量、一键安装、构建与部署到 profile。
- `docs/PACKAGES.md` — 包清单: 21 个包的一句话职责、TUI 目录要点与 `DESIGN.md` 口径。
- `docs/implementation/`, `docs/archived/` — 跨包任务的追踪文档(开工时在 `docs/implementation/` 新建, 关闭后归档到 `docs/archived/`), 以及旧代快照与历史资料(状态表、复用审计、路线图进度、待办完成索引, 只作历史对照)。

**宿主面(`docs/host/`, 不参与变更流程, 升宿主后必复核)**

官方接口学习笔记与升级文档的存放处。

- `docs/host/DSH-CTX-API.md` — 宿主 ctx 接口笔记(跨插件契约, 只读参考)。
- `docs/host/HOST-PACKAGES.md` — 官方宿主包与服务词典(生成物; 升宿主后重生成)。
- `docs/host/HOST-UPGRADE-0.3.0-rc.4.md` — 当前升级对照与实装状态。
- `docs/host/AGENT-COMPOSITION.md` — 当前 agent 面组合及其官方依据。

**模块级(包根与 `TUI/docs/`)**

- `TUI/README.md`, `<包>/README.md` — 模块入口: 用法、配置、契约、边界。
- `<包>/DESIGN.md` — 架构设计与机制取舍(重包; 清单见 `docs/PACKAGES.md`); TUI 的是 `TUI/docs/DESIGN.md`, 渲染与折行的逐条算法在 `TUI/docs/SPEC.md`。
- `<包>/PLAN.md`, `<包>/TASKS.md` — 单包开发计划与可机械验证的任务清单(按批次写)。

**协作与历史**

- `AGENTS.md` — 面向 agent 的协作规范(语言、符号、格式化、变更流程、结构指针、Git)。
- 根 `archive/` — 根级历史; 模块历史进 `<模块>/docs/archived/`。
- `docs/archived/2026-12-15-agent-architecture-analogy-old-gen-snapshot.md` — 旧代 41 包时期的架构讨论(历史参考)。
- 不维护 `CHANGELOG.md`: 变更记录在 `git log`(Conventional Commits)与 `docs/host/HOST-UPGRADE-*.md`。
