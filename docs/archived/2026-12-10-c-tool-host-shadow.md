# c-tool 宿主工具收编与影子注册（接取条目：`docs/BACKLOG.md`「c-tool：宿主工具未被收编与影子注册」）

状态：关闭　　开启：2026-12-10　　关闭：2026-12-11
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。
工作树：`.worktree/new-gen`（分支 `next`）。

## 目标

让 `c-tool` 按 `DESIGN.md` §4 的口径真正收编宿主工具并注册同名影子（短说明 + 宽松占位 + 派发前严格校验），使真机里 28 个宿主工具与 10 个 `c_*` 工具一样受揭示管制。

完成判据：真宿主里根代理出现后能收编到宿主工具；`c_tool_query` 能查到它们；`c-tool` 与全仓 `check` / `build` / `test`、`check:docs` 全绿。

## 调研 （来源：真宿主探针 + 本仓源码 + 宿主源码）

1. 现象：当前会话首请求头 42 个工具里，被包装（短说明 + 占位 schema）的只有 10 个 `c_*` 工具；28 个宿主工具保持完整定义（`bash` 说明 795 字符 / 7 个参数、`read` 56 字符 / 3 个参数）。
2. `c_tool_query` 查 `bash` / `web_search` 均回「catalog 里没有工具」——说明既没收编进 catalog，也没做影子注册。
3. 探针方法：在 `c-tool/src/host.ts` 临时插 `console.error` 诊断，`pnpm -C c-tool run build` 后用 `NEWGEN_DSH_HOME=$PWD/tmp/dsh-home sh scripts/run-new-gen.sh --skip-build`（`[link:]` 形态的 `new-gen-batch7` profile，不碰 `~/.dsh`）起一次真宿主，`script -qec` 抓 stderr，超时 90 秒后杀进程。
4. 探针实测（装配期）：`globalDefs=0`、`agents=none`、`rootAgents=0`、`targets=ctx`、`scopedDefs=0`、`installed=1 adopted=0 managed=0`。即装配期 `tools.definitions()` 全局视图为 0 个工具、`agents` 服务不可见。
5. 探针实测（根代理接入期）：`admit id=tui-mxhevpa4-… defs=41` → `installed adopted=22 managed=22`。即宿主工具在**根代理作用域**里可见（41 个，可收编 22 个）。
6. 根因：`installHostSurfaces` 在装配期用 `globalDefinitions(tools)` 快照一次名单，之后 `installTarget` 只用这份快照遍历；宿主工具在装配期全局视图里不可见，故永远收编不到。`c_*` 工具的包装走 `cTool.register` 的 `presented` 分支，与这份名单无关，于是出现「本仓工具被包装、宿主工具没有」的组合。
7. 宿主侧判据：`tools.restrict()` 要求 scoped ctx（`agent.ctx`），`tools.definitions(scope)` 才是按作用域可见的定义；`agent/created` 由宿主以 agent 为载体派发，`c-tool` 已订阅（`c-tool/src/index.ts:565`）。

## 决策

决策项 1：收编名单的来源

- (a) 装配期快照后定期重算（定时器 / 轮询）
- (b) 每次建立作用域时按该作用域重读 `definitions(scope)`，与全局视图合并
- 选定 **(b)**。理由：作用域建立点（apply 与 `agent/created`）正好是宿主工具可见的时机；不需要新定时器，也不引入轮询误差。

决策项 2：无作用域目标上的条件工具

- (a) 静态移出失败即整体不接管（`HostSurfaceError`，回到宿主默认）
- (b) 告警一次（`deny-unscoped`），保持宿主原样、不隐藏也不改呈现
- 选定 **(b)**。理由：装配期退回插件级目标时本就拿不到 agent 作用域，整体退出会连 `c_*` 的揭示门禁一起丢掉（回归面更大）；保持原样是安全侧。

## 规划

计划改动文件清单：

1. `c-tool/src/host.ts`：新增 `definitionsFor(tools, scope)`；`installTarget` 改为按作用域重读定义并重算条件分类 / 初始集 / 静态移出；无作用域时告警并按原样保留；作用域结果汇总进整包 `initial` / `denied`。
2. `c-tool/tests/host.test.ts`：新增两例 —— 装配期全局视图为空、根代理接入后按作用域重读并收编；无作用域时条件工具告警且保持原样（用例 76 → 78）。
3. `c-tool/README.md`：状态段补收编口径（按作用域重读、无作用域告警）。
4. `c-tool/DESIGN.md`：§2.2 第 2 条与 §4 时序改写为按作用域重读，补根因与实测数字。
5. `docs/BACKLOG.md`、本文件：条目与追踪文档。

明确不做：不改宿主行为（`restrict` / `definitions` 语义）；不改 `c_*` 工具的包装路径；不给 `c-tool` 新增 `agents` 硬依赖（仍用受保护读取）。

## 实现记录

1. 2026-12-10 `c-tool/src/host.ts`：新增 `definitionsFor(tools, scope)` —— 先取全局视图，`scope !== undefined` 时再读 `tools.definitions(scope)` 合并（读失败按全局视图）。
2. 2026-12-10 `installTarget` 重写为作用域内自洽：`local = definitionsFor(...)`、`localClass = classifyConditional(..., local, ...)`、`localInitial`（`initialTools` 通配 ∪ `declaredInitial`，去白名单外条件工具）、`hidden`（实际完成静态移出的名字）。
3. 2026-12-10 静态移出分支改按作用域：`scope === undefined` 时告警 `deny-unscoped:${target.key}` 并把 `hidden` 留空；有作用域且缺 `restrict` 仍抛 `HostSurfaceError`；残留核对改用 `hidden`。
4. 2026-12-10 影子循环改用 `local` 名单；收尾把 `localInitial` / `localClass.denied` 汇总进整包 `initial` / `denied`（`denied` 由 `ReadonlySet` 改为可变 `Set`）。
5. 2026-12-10 插桩复查：重建后用临时 profile 起真宿主，`admit` 时 `defs=41 adopted=22 managed=22`；确认修复生效后删除全部 `console.error` 插桩（`grep TEMP` 归零）。
6. 2026-12-10 用例：`host.test.ts` 追加两例（见计划清单第 2 项），`c-tool` 用例 76 → 78 全过。
7. 2026-12-10 回写 `README.md` / `DESIGN.md`。

## 偏差

1. 计划只写「按作用域重读」，实现时顺带把条件分类与初始集也改成按作用域重算（原实现只在装配期算一次）。原因：宿主工具在装配期不可见，装配期的条件分类与初始集同样是空集，不一起重算会把宿主侧条件工具当普通工具收编。
2. 计划未提 `denied` 的返回语义，实现改为「各作用域并集」（`HostSurfaces.denied`）；门禁只读 `managed`，故对外行为不受影响。
3. 未加 `agents` 注入依赖：仍用 `ctx.get("agents")` 受保护读取，装配期取不到就只在 `agent/created` 补做（与修复前一致）。

## 测试与证据

1. 真宿主探针（修复前）：`globalDefs=0 … adopted=0 managed=0`；修复后同一探针（日志落在工作树 `tmp/probe-run2.log`）记录 `admit id=tui-mxhevpa4-ur6hym3x defs=41` / `installed adopted=22 managed=22`。
2. `pnpm -C c-tool run check` / `run build`：退出码 0。
3. `sh scripts/test-parallel.sh c-tool`：`pass 78 fail 0`（改前 76）。
4. 全仓 `TEST_SCRIPT=check sh scripts/test-parallel.sh`：21 包全 `OK`；`TEST_SCRIPT=build`：退出码 0；`sh scripts/test-parallel.sh`：21 包全绿，合计 2505 例（`c-tool 78`、`TUI 1117`、`c-flow 148`、`c-run 130`、`c-spawn 98`、`c-channel 95`、`c-memory 90`、`c-guide 90` 等）；`pnpm run check:docs`：`✓ 97 篇现行 Markdown / 643 个 .ts, 错误 0 / 警告 0`。
5. 反向验证：新增用例「装配期全局视图为空」在修复前会绿在 `managed.size === 0` 且 `catalog` 无 `bash`（与真机现象一致）；修复后同一断言仍成立，但 `admit` 之后 `managed` 变为 `bash` / `read` 且 catalog 有条目。

## 收尾

1. 已回写：`c-tool/README.md`、`c-tool/DESIGN.md`。
2. 2026-12-11 真机复核：`fnew` 重装并重启会话后，`c_tool_query` 对宿主工具 `web_search` 回 `ok:true` / `revealed`，证实宿主工具已收编进 catalog（旧代码下该查询会失败）。
3. 2026-12-11 关闭：`docs/BACKLOG.md` 条目已移入 §1 已完成索引，本文件移入 `docs/archived/`；`STATUS.md` 由用户择时更新。
