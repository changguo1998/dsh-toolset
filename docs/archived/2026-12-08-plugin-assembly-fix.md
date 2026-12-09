# 插件包真实宿主装配缺口修复（接取条目：docs/BACKLOG.md「新代实现: 插件包在真实宿主里的装配缺口」）

状态：关闭　　开启：2026-12-08　　关闭：2026-12-12

本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。关闭后归档于 `docs/archived/`。
工作树：`.worktree/new-gen`（分支 `next`）。来源：批次 7 收尾时的临时 profile 冒烟（`docs/archived/2026-12-07-new-gen-batch7.md` 执行记录 5）。

## 目标

让新代 21 个包在同一真实宿主 profile 里全部激活：消灭「未激活条目」「永久 pending」与「读未 inject 属性抛错」三类现象，并保持既有降级语义与用例全绿。

判据：`profiles/new-gen-batch7/` 的 PTY 冒烟里 `did not activate` 归零（宿主自身的 `hmr` 文件监听上限除外）、无 `pending (waiting for services)`、无 `cannot get property ... without inject`、TUI 首帧仍正常、`check` / `test` / `check:docs` 全绿。

## 计划改动文件清单

1. 各包 `src/index.ts`：补或改 `export const inject`（`c-channel`、`c-command`、`c-constrain`、`c-file`、`c-flow`、`c-flow-plan`、`c-flow-pipeline8`、`c-group`、`c-guide`、`c-memory`、`c-push`、`c-run`、`c-spawn`、`c-sync`、`c-tool`）。
2. `c-tool/src/{host,index,diagnostics}.ts`：宿主服务只走 `ctx.get`，去掉裸属性回退。
3. `c-command/src/{host,index,parse}.ts`：登记同名命令前查宿主目录，冲突保留宿主命令并告警。
4. 受影响包的 `tests/`：补「服务缺失时降级不抛错」用例。
5. 不动：`TUI/src/**`、根脚本、其他 `docs/`、`profiles/new-gen-batch7/` 的声明文件。

## 调研（宿主事实，已核实）

1. cordis 的插件依赖 `inject` 是 `Dict<any>`（`@deepseek-ai/cordis/lib/types/fiber.d.ts:99`），运行时归一在 `Inject.resolve`（`lib/index.js:1564-1569`）：数组 = 逐个服务名且拦截配置为 `null`，字典 = 服务名 → 拦截配置。**没有 `required` / `optional` 概念**，写 `{ required: [], optional: [...] }` 会被当成两个名为 `required` / `optional` 的服务。
2. 未满足的 `inject` 服务让 fiber 停在 `PENDING`（`dsh-app-boot/lib/index.js:5155-5165` 的 `missing` 计算即 `Object.keys(fiber.inject)`），故凡写进 `inject` 的都是硬依赖。
3. cordis 严格模式下读未 inject 的服务属性会抛 `cannot get property "<name>" without inject`；`ctx.get(name)` 不受此限，因此**软依赖只能走 `ctx.get`，不能回退读裸属性**。

## 决策

1. 依赖分级
   - (a) 硬依赖写进 `inject` 数组，声明式等待就绪；软依赖只走 `ctx.get`，缺失时降级告警
   - (b) 一律走 `ctx.get` 加运行时重试
   - 选定 **(a)**（主线判定，无需用户裁定）。理由：cordis 的 `inject` 只有硬依赖语义，(b) 会把「装好了但服务没起」伪装成随机时序问题；且批次 7 已因运行时重试补过一次 TUI 的坑，声明式更可证伪。
2. `c-command` 与宿主同名命令
   - (a) 保留宿主命令，本包同名声明只留在自己的目录里，告警一次
   - (b) 覆盖宿主命令
   - 选定 **(a)**。理由：宿主自带 `goal` / `permission` 等命令属宿主契约，覆盖会让宿主侧行为悄悄变形。

## 执行记录

1. 2026-12-08: 复核 21 包，按上表补/改 `inject` 声明与宿主服务读取路径；`c-tool` 去掉裸属性回退（`resolveHostTools` / `toolsFaceOf` 两处，宿主 ctx 只走 `ctx.get`，仅对根本没有 `get` 的极简 ctx 读属性）；`c-command` 增登记前查重（冲突告警 `host-name-conflict:<name>`）。受影响包补降级用例。
2. 2026-12-08: 验收：根 `pnpm run check` 21 包全 OK；`pnpm run test` 21 包 1721 例全过（TUI 1296、c-flow 148、c-run 122 等）；`pnpm -C TUI run build` 与根 `pnpm run build` 退出码 0；`check:docs` 0 错 0 警。
3. 2026-12-08: 实机冒烟（`profiles/new-gen-batch7/`，`DSH_HOME=tmp/dsh-home` 隔离，`script` 造 PTY）：`did not activate` 由 6 条降为 1 条，唯一一条是宿主自身的 `hmr`（`ENOSPC: System limit for number of file watchers reached`），与 21 包无关；`pending (waiting for services)` 由 5 条降为 0；`cannot get property ... without inject` 由 4 条降为 0；只剩两条 `host-name-conflict` 告警（`goal`、`permission`），属新口径的预期行为。TUI 首帧正常（标题栏、会话区、回合区、状态行每秒刷新、输入区、提示行）。日志 `tmp/b9-pty.log`。

## 遗留

1. `hmr` 的 `ENOSPC` 是宿主文件监听上限（`fs.inotify.max_user_watches`），需要在宿主侧或系统侧调，不属本仓。
2. 各包把原先「缺面降级」的部分依赖改成了硬依赖，profile 若故意不装依赖包则该包不再激活（与「降级出永不生效的规则表」相比更可证伪）；如需保留软依赖形态，另开条目按 `ctx.get` 重写。

## 关闭

2026-12-12: 随批次 8 收尾关闭并归档；判据（21 包在同一 profile 全部激活、无 pending、无 `without inject`、TUI 首帧正常）已在执行记录中逐条实测通过，遗留两条不阻塞。
